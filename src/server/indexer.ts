import {
  experimental_threadDisplayTitle,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import type { SearchDatabase } from "./db.js";
import { collapseWhitespace } from "./local-search.js";
import {
  REALTIME_INDEX_UPDATED,
  type IndexStatus,
  type IndexedMessageRow,
  type IndexedThreadRow,
} from "./types.js";

const LIST_PAGE_SIZE = 200;
const INDEX_CONCURRENCY = 5;
const MAX_USER_MESSAGE_CHARS = 1200;
const MAX_ASSISTANT_MESSAGE_CHARS = 550;
const MAX_USER_PROMPTS_TOTAL = 6000;
const MAX_ASSISTANT_SUMMARY_TOTAL = 3000;
const MAX_COMPACT_DIGEST_CHARS = 280;
const MAX_MESSAGES_PER_THREAD = 80;

interface ProjectInfo {
  id: string;
  name: string;
  kind: "personal" | "standard";
}

interface IndexableThread {
  id: string;
  projectId: string;
  providerId: string;
  status: string;
  title: string | null;
  titleFallback: string | null;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
  deletedAt: number | null;
  visibility: "hidden" | "visible";
  originPluginId: string | null;
}

function truncate(value: string, maxChars: number): string {
  const clean = collapseWhitespace(value);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

export function buildThreadDigestFields(args: {
  title: string;
  messages: readonly IndexedMessageRow[];
}): {
  userPrompts: string;
  assistantSummary: string;
  compactDigest: string;
} {
  const userMsgs = args.messages.filter((m) => m.role === "user");
  const assistantMsgs = args.messages.filter((m) => m.role === "assistant");

  const userParts: string[] = [];
  let userLen = 0;
  for (const msg of userMsgs) {
    const clean = truncate(msg.text, MAX_USER_MESSAGE_CHARS);
    if (!clean) continue;
    if (userLen + clean.length + 3 > MAX_USER_PROMPTS_TOTAL && userParts.length > 0) {
      break;
    }
    userParts.push(clean);
    userLen += clean.length + 3;
  }

  // Prefer the first and most recent assistant replies for high-signal outcomes
  const selectedAssistant: IndexedMessageRow[] = [];
  if (assistantMsgs.length <= 6) {
    selectedAssistant.push(...assistantMsgs);
  } else {
    selectedAssistant.push(assistantMsgs[0]!);
    selectedAssistant.push(...assistantMsgs.slice(-5));
  }

  const assistantParts: string[] = [];
  let assistantLen = 0;
  for (const msg of selectedAssistant) {
    const clean = truncate(msg.text, MAX_ASSISTANT_MESSAGE_CHARS);
    if (!clean) continue;
    if (
      assistantLen + clean.length + 3 > MAX_ASSISTANT_SUMMARY_TOTAL &&
      assistantParts.length > 0
    ) {
      break;
    }
    assistantParts.push(clean);
    assistantLen += clean.length + 3;
  }

  const userPrompts = userParts.join(" | ");
  const assistantSummary = assistantParts.join(" | ");

  const digestSegments: string[] = [];
  if (userParts[0]) {
    digestSegments.push(`问: ${truncate(userParts[0], 110)}`);
  }
  if (userParts.length > 1) {
    const lastUser = userParts[userParts.length - 1]!;
    if (lastUser !== userParts[0]) {
      digestSegments.push(`追问: ${truncate(lastUser, 80)}`);
    }
  }
  if (assistantParts.length > 0) {
    digestSegments.push(
      `答: ${truncate(assistantParts[assistantParts.length - 1]!, 90)}`,
    );
  }
  const compactDigest = truncate(
    digestSegments.join(" / ") || args.title,
    MAX_COMPACT_DIGEST_CHARS,
  );

  return { userPrompts, assistantSummary, compactDigest };
}

export class ThreadIndexer {
  private readonly bb: BbPluginApi;
  private readonly db: SearchDatabase;
  private syncing: Promise<IndexStatus> | null = null;
  private lastIndexedAt: number | null = null;
  private lastError: string | null = null;
  private readonly pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private projectCache = new Map<string, ProjectInfo>();
  private disposed = false;

  constructor(bb: BbPluginApi, db: SearchDatabase) {
    this.bb = bb;
    this.db = db;
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
  }

  getStatus(): IndexStatus {
    const stats = this.db.getStats();
    return {
      totalThreads: stats.totalThreads,
      activeThreads: stats.activeThreads,
      archivedThreads: stats.archivedThreads,
      messageCount: stats.messageCount,
      indexing: this.syncing !== null,
      lastIndexedAt: this.lastIndexedAt,
      lastError: this.lastError,
      projects: stats.projects,
    };
  }

  private publishIndexUpdated(): void {
    if (this.disposed) return;
    try {
      this.bb.realtime.publish(REALTIME_INDEX_UPDATED, {
        version: this.db.getVersion(),
        indexing: this.syncing !== null,
        totalThreads: this.db.getStats().totalThreads,
      });
    } catch {
      // Ignore during teardown/reload
    }
  }

  shouldSkipThread(thread: Pick<IndexableThread, "visibility" | "originPluginId" | "deletedAt">): boolean {
    if (thread.deletedAt !== null) return true;
    if (thread.visibility === "hidden") return true;
    if (thread.originPluginId === this.bb.pluginId) return true;
    return false;
  }

  private async refreshProjects(signal?: AbortSignal): Promise<Map<string, ProjectInfo>> {
    const projects = await this.bb.sdk.projects.list({
      includePersonal: true,
      signal,
    });
    const map = new Map<string, ProjectInfo>();
    for (const project of projects) {
      map.set(project.id, {
        id: project.id,
        name: project.name || (project.kind === "personal" ? "Personal" : project.id),
        kind: project.kind === "personal" ? "personal" : "standard",
      });
    }
    this.projectCache = map;
    return map;
  }

  private async fetchAllVisibleThreads(signal?: AbortSignal): Promise<IndexableThread[]> {
    const all: IndexableThread[] = [];
    const seen = new Set<string>();

    for (const archived of [false, true]) {
      let offset = 0;
      while (!signal?.aborted) {
        const page = await this.bb.sdk.threads.list({
          archived,
          includeHidden: false,
          limit: LIST_PAGE_SIZE,
          offset,
          signal,
        });
        for (const thread of page) {
          if (seen.has(thread.id) || this.shouldSkipThread(thread)) continue;
          seen.add(thread.id);
          all.push(thread);
        }
        if (page.length < LIST_PAGE_SIZE) break;
        offset += page.length;
      }
    }

    return all;
  }

  private async extractThreadMessages(
    thread: IndexableThread,
    signal?: AbortSignal,
  ): Promise<IndexedMessageRow[]> {
    const bySeq = new Map<number, IndexedMessageRow>();

    // 1) Conversation outline gives full-thread coverage of user & assistant messages with exact messageSeq.
    try {
      const outline = await this.bb.sdk.threads.conversationOutline({
        threadId: thread.id,
        signal,
      });
      for (const item of outline.items) {
        const preview = collapseWhitespace(item.preview);
        if (!preview) continue;
        bySeq.set(item.messageSeq, {
          threadId: thread.id,
          messageSeq: item.messageSeq,
          role: item.role,
          text: preview,
          createdAt: thread.updatedAt,
        });
      }
    } catch (error) {
      this.bb.log.debug(
        `conversationOutline skipped for ${thread.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // 2) Latest timeline page enriches recent messages with fuller text (up to per-role caps).
    try {
      const timeline = await this.bb.sdk.threads.timeline({
        threadId: thread.id,
        deferContent: true,
        includeNestedRows: false,
        signal,
      });
      for (const row of timeline.rows) {
        if (row.kind !== "conversation") continue;
        const maxLen =
          row.role === "user" ? MAX_USER_MESSAGE_CHARS : MAX_ASSISTANT_MESSAGE_CHARS;
        const text = truncate(row.text, maxLen);
        if (!text) continue;
        const existing = bySeq.get(row.messageSeq);
        if (!existing || text.length >= existing.text.length) {
          bySeq.set(row.messageSeq, {
            threadId: thread.id,
            messageSeq: row.messageSeq,
            role: row.role,
            text,
            createdAt: row.createdAt,
          });
        }
      }
    } catch (error) {
      this.bb.log.debug(
        `timeline skipped for ${thread.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const sorted = [...bySeq.values()].sort((a, b) => a.messageSeq - b.messageSeq);
    if (sorted.length <= MAX_MESSAGES_PER_THREAD) return sorted;

    // Keep first 15 messages (initial task framing) + latest 65 messages.
    return [...sorted.slice(0, 15), ...sorted.slice(-(MAX_MESSAGES_PER_THREAD - 15))];
  }

  async indexSingleThread(
    thread: IndexableThread,
    projects?: ReadonlyMap<string, ProjectInfo>,
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.disposed || signal?.aborted) return;
    if (this.shouldSkipThread(thread)) {
      this.db.deleteThread(thread.id);
      return;
    }

    const projectMap =
      projects ??
      (this.projectCache.size > 0
        ? this.projectCache
        : await this.refreshProjects(signal));
    const project = projectMap.get(thread.projectId) ?? {
      id: thread.projectId,
      name: thread.projectId === "proj_personal" ? "Personal" : thread.projectId,
      kind: thread.projectId === "proj_personal" ? ("personal" as const) : ("standard" as const),
    };

    const messages = await this.extractThreadMessages(thread, signal);
    if (this.disposed || signal?.aborted) return;

    const displayTitle = experimental_threadDisplayTitle(thread);
    const { userPrompts, assistantSummary, compactDigest } = buildThreadDigestFields({
      title: displayTitle,
      messages,
    });

    const row: IndexedThreadRow = {
      threadId: thread.id,
      projectId: project.id,
      projectName: project.name,
      projectKind: project.kind,
      title: displayTitle,
      status: thread.status,
      archived: thread.archivedAt !== null,
      providerId: thread.providerId,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      indexedUpdatedAt: thread.updatedAt,
      messageCount: messages.length,
      userPrompts,
      assistantSummary,
      compactDigest,
      indexedAt: Date.now(),
    };

    this.db.upsertThread(row, messages);
  }

  scheduleThreadReindex(threadId: string, delayMs = 800): void {
    if (this.disposed) return;
    const prev = this.pendingTimers.get(threadId);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      this.pendingTimers.delete(threadId);
      if (this.disposed) return;
      void this.reindexThreadById(threadId);
    }, delayMs);
    this.pendingTimers.set(threadId, timer);
  }

  async reindexThreadById(threadId: string): Promise<void> {
    if (this.disposed) return;
    try {
      const thread = await this.bb.sdk.threads.get({ threadId });
      await this.indexSingleThread(thread);
      this.lastIndexedAt = Date.now();
      this.publishIndexUpdated();
    } catch (error) {
      this.bb.log.debug(
        `incremental reindex skipped for ${threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  handleThreadDeleted(threadId: string): void {
    const prev = this.pendingTimers.get(threadId);
    if (prev) {
      clearTimeout(prev);
      this.pendingTimers.delete(threadId);
    }
    if (this.db.deleteThread(threadId)) {
      this.publishIndexUpdated();
    }
  }

  handleThreadArchiveChanged(thread: IndexableThread): void {
    if (this.shouldSkipThread(thread)) return;
    const updated = this.db.updateThreadMetadataOnly({
      threadId: thread.id,
      title: experimental_threadDisplayTitle(thread),
      status: thread.status,
      archived: thread.archivedAt !== null,
      updatedAt: thread.updatedAt,
    });
    if (!updated) {
      this.scheduleThreadReindex(thread.id, 300);
    } else {
      this.publishIndexUpdated();
    }
  }

  async syncAll(options?: {
    force?: boolean;
    signal?: AbortSignal;
  }): Promise<IndexStatus> {
    if (this.syncing) {
      return this.syncing;
    }

    const run = async (): Promise<IndexStatus> => {
      this.publishIndexUpdated();
      try {
        const projects = await this.refreshProjects(options?.signal);
        const threads = await this.fetchAllVisibleThreads(options?.signal);
        if (this.disposed || options?.signal?.aborted) {
          return this.getStatus();
        }

        const validIds = new Set(threads.map((t) => t.id));
        const pruned = this.db.pruneMissingThreads(validIds);
        const indexedMap = this.db.getIndexedUpdatedAtMap();

        const toIndex = threads.filter((thread) => {
          if (options?.force) return true;
          const prevUpdatedAt = indexedMap.get(thread.id);
          return prevUpdatedAt === undefined || thread.updatedAt > prevUpdatedAt;
        });

        // Bounded concurrency pool
        let cursor = 0;
        const workers = Array.from(
          { length: Math.min(INDEX_CONCURRENCY, Math.max(1, toIndex.length)) },
          async () => {
            while (!this.disposed && !options?.signal?.aborted) {
              const index = cursor;
              cursor += 1;
              if (index >= toIndex.length) break;
              const thread = toIndex[index]!;
              try {
                await this.indexSingleThread(thread, projects, options?.signal);
              } catch (error) {
                this.bb.log.warn(
                  `failed indexing thread ${thread.id}: ${error instanceof Error ? error.message : String(error)}`,
                );
              }
            }
          },
        );
        await Promise.all(workers);

        if (!this.disposed && !options?.signal?.aborted) {
          this.lastIndexedAt = Date.now();
          this.lastError = null;
          if (toIndex.length > 0 || pruned > 0) {
            this.bb.log.info(
              `indexed ${toIndex.length} thread(s), pruned ${pruned}, total ${threads.length}`,
            );
          }
        }
      } catch (error) {
        if (!this.disposed && !options?.signal?.aborted) {
          this.lastError = error instanceof Error ? error.message : String(error);
          this.bb.log.warn(`index sync failed: ${this.lastError}`);
        }
      } finally {
        this.syncing = null;
        this.publishIndexUpdated();
      }
      return this.getStatus();
    };

    this.syncing = run();
    return this.syncing;
  }
}
