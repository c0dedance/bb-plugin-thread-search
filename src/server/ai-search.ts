import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { SearchDatabase } from "./db.js";
import {
  buildLocalSearchResults,
  collapseWhitespace,
  extractBestSnippet,
  rankThreadsLocally,
  tokenizeForSearch,
} from "./local-search.js";
import type {
  IndexedMessageRow,
  IndexedThreadRow,
  SearchResponse,
  SearchResultItem,
  ThreadSearchSettings,
} from "./types.js";

const WORKER_ENV_KV_KEY = "worker-environment-id";
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 32;

const aiMatchSchema = z.object({
  threadId: z.string().min(1),
  score: z.coerce.number().min(0).max(100).optional().default(70),
  reason: z.string().optional().default(""),
  messageSeq: z.coerce.number().int().nonnegative().nullable().optional(),
});

const aiOutputSchema = z.object({
  matches: z.array(aiMatchSchema).default([]),
});

export type ParsedAiMatch = z.infer<typeof aiMatchSchema>;

function formatDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function extractJsonFromAiOutput(raw: string): ParsedAiMatch[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const candidates: string[] = [];

  // 1) Fenced JSON blocks
  for (const match of trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (match[1]) candidates.push(match[1].trim());
  }

  // 2) Full string as-is
  candidates.push(trimmed);

  // 3) Outermost {...} or [...] slice
  const firstObj = trimmed.indexOf("{");
  const lastObj = trimmed.lastIndexOf("}");
  if (firstObj !== -1 && lastObj > firstObj) {
    candidates.push(trimmed.slice(firstObj, lastObj + 1));
  }
  const firstArr = trimmed.indexOf("[");
  const lastArr = trimmed.lastIndexOf("]");
  if (firstArr !== -1 && lastArr > firstArr) {
    candidates.push(trimmed.slice(firstArr, lastArr + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (Array.isArray(parsed)) {
        const res = z.array(aiMatchSchema).safeParse(parsed);
        if (res.success) return res.data;
      } else {
        const res = aiOutputSchema.safeParse(parsed);
        if (res.success) return res.data.matches;
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error("AI response did not contain valid JSON match results");
}

function buildAnchorSummary(messages: readonly IndexedMessageRow[]): string {
  if (messages.length === 0) return "";
  const userMsgs = messages.filter((m) => m.role === "user");
  const assistantMsgs = messages.filter((m) => m.role === "assistant");

  const picked: IndexedMessageRow[] = [];
  if (userMsgs[0]) picked.push(userMsgs[0]);
  if (userMsgs.length > 1) {
    const mid = userMsgs[Math.floor(userMsgs.length / 2)]!;
    if (mid.messageSeq !== userMsgs[0]!.messageSeq) picked.push(mid);
  }
  if (userMsgs.length > 2) {
    const lastU = userMsgs[userMsgs.length - 1]!;
    if (!picked.some((p) => p.messageSeq === lastU.messageSeq)) picked.push(lastU);
  }
  if (assistantMsgs.length > 0) {
    const lastA = assistantMsgs[assistantMsgs.length - 1]!;
    picked.push(lastA);
  }

  return picked
    .map((m) => {
      const tag = m.role === "user" ? "U" : "A";
      const limit = m.role === "user" ? 95 : 75;
      const clean = collapseWhitespace(m.text);
      const text = clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
      return `#${m.messageSeq}(${tag}):${text}`;
    })
    .join(" ; ");
}

export function buildSemanticSearchPrompt(args: {
  query: string;
  nowMs: number;
  limit: number;
  candidates: readonly IndexedThreadRow[];
  messagesByThread: ReadonlyMap<string, readonly IndexedMessageRow[]>;
}): string {
  const catalogLines = args.candidates.map((thread, idx) => {
    const msgs = args.messagesByThread.get(thread.threadId) ?? [];
    const anchors = buildAnchorSummary(msgs) || thread.compactDigest;
    const state = thread.archived ? "archived" : "active";
    return `[${idx + 1}] id=${thread.threadId} | project=${thread.projectName} | date=${formatDate(thread.updatedAt)} | state=${state} | title=${collapseWhitespace(thread.title)} | msgs=${anchors}`;
  });

  return [
    "You are a semantic thread-retrieval engine inside BB.",
    "STRICT RULES:",
    "1. DO NOT call any tools, DO NOT read files, DO NOT run shell commands, DO NOT search the web.",
    "2. Analyze ONLY the thread catalog below and match the user's natural-language query by semantic intent, topic, project, and time cues.",
    `3. Current local date: ${formatDate(args.nowMs)}.`,
    `4. Return ONLY a raw JSON object matching {"matches":[{"threadId":"...","score":0-100,"reason":"简短中文原因(<=35字)","messageSeq":number|null}]}.`,
    `5. Include at most ${args.limit} genuinely relevant threads, ordered by relevance descending. Only use threadId values and #seq numbers that exist in the catalog. If none match, return {"matches":[]}.`,
    "",
    `USER QUERY: ${JSON.stringify(args.query)}`,
    "",
    "THREAD CATALOG:",
    ...catalogLines,
  ].join("\n");
}

export function selectCandidatesForAi(args: {
  allThreads: readonly IndexedThreadRow[];
  localRanked: readonly { thread: IndexedThreadRow; lexicalScore: number }[];
  maxCandidates: number;
}): IndexedThreadRow[] {
  if (args.allThreads.length <= args.maxCandidates) {
    return [...args.allThreads];
  }

  const chosen: IndexedThreadRow[] = [];
  const seen = new Set<string>();

  // 1) Take up to 45% from local lexical/intent matches
  const localQuota = Math.max(10, Math.floor(args.maxCandidates * 0.45));
  for (const item of args.localRanked) {
    if (chosen.length >= localQuota) break;
    if (seen.has(item.thread.threadId)) continue;
    seen.add(item.thread.threadId);
    chosen.push(item.thread);
  }

  // 2) Fill remaining slots with most recently updated threads so zero-keyword-overlap
  //    semantic queries still see recent conversations
  for (const thread of args.allThreads) {
    if (chosen.length >= args.maxCandidates) break;
    if (seen.has(thread.threadId)) continue;
    seen.add(thread.threadId);
    chosen.push(thread);
  }

  return chosen;
}

interface CacheEntry {
  indexVersion: number;
  createdAt: number;
  response: SearchResponse;
}

export class AiSearchEngine {
  private readonly bb: BbPluginApi;
  private readonly db: SearchDatabase;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(bb: BbPluginApi, db: SearchDatabase) {
    this.bb = bb;
    this.db = db;
  }

  clearCache(): void {
    this.cache.clear();
  }

  private getCached(key: string): SearchResponse | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (
      entry.indexVersion !== this.db.getVersion() ||
      Date.now() - entry.createdAt > CACHE_TTL_MS
    ) {
      this.cache.delete(key);
      return null;
    }
    return {
      ...entry.response,
      tookMs: 0,
      aiMeta: entry.response.aiMeta
        ? { ...entry.response.aiMeta, cached: true }
        : null,
    };
  }

  private setCached(key: string, response: SearchResponse): void {
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      indexVersion: this.db.getVersion(),
      createdAt: Date.now(),
      response,
    });
  }

  private async resolveWorkerProjectAndProvider(
    settings: ThreadSearchSettings,
    signal?: AbortSignal,
  ): Promise<{
    projectId: string;
    providerId?: string;
    model?: string;
    reasoningLevel?: string;
  }> {
    const projects = await this.bb.sdk.projects.list({
      includePersonal: true,
      signal,
    });
    const personal = projects.find((p) => p.kind === "personal");
    const targetProject = personal ?? projects[0];
    if (!targetProject) {
      throw new Error("No BB project available to run AI search worker");
    }

    const providers = await this.bb.sdk.providers.list({ signal });
    const configuredProvider = settings.aiProvider.trim();
    const chosenProvider = configuredProvider
      ? providers.find((p) => p.id === configuredProvider)
      : providers.find((p) => p.available);

    const providerId = configuredProvider || chosenProvider?.id;
    const model = settings.aiModel.trim() || undefined;

    let reasoningLevel: string | undefined;
    if (settings.aiReasoningLevel !== "auto") {
      const supported = chosenProvider?.reasoningLevels?.map((r) => r.id) ?? [];
      if (supported.length === 0 || supported.includes(settings.aiReasoningLevel)) {
        reasoningLevel = settings.aiReasoningLevel;
      }
    } else {
      const supported = chosenProvider?.reasoningLevels?.map((r) => r.id) ?? [];
      if (supported.includes("low")) {
        reasoningLevel = "low";
      }
    }

    return {
      projectId: targetProject.id,
      ...(providerId ? { providerId } : {}),
      ...(model ? { model } : {}),
      ...(reasoningLevel ? { reasoningLevel } : {}),
    };
  }

  private async spawnHiddenWorker(args: {
    projectId: string;
    prompt: string;
    providerId?: string;
    model?: string;
    reasoningLevel?: string;
  }): Promise<{ id: string; providerId: string }> {
    const cachedEnvId = await this.bb.storage.kv.get<string>(WORKER_ENV_KV_KEY);
    const baseSpawn = {
      projectId: args.projectId,
      prompt: args.prompt,
      title: "Thread Search AI Worker",
      visibility: "hidden" as const,
      permissionMode: "auto" as const,
      pluginMetadata: { purpose: "semantic-search-worker" },
      ...(args.providerId ? { providerId: args.providerId } : {}),
      ...(args.model ? { model: args.model } : {}),
      ...(args.reasoningLevel ? { reasoningLevel: args.reasoningLevel } : {}),
    };

    if (cachedEnvId) {
      try {
        const worker = await this.bb.sdk.threads.spawn({
          ...baseSpawn,
          environment: { type: "reuse", environmentId: cachedEnvId },
        });
        return { id: worker.id, providerId: worker.providerId };
      } catch {
        // Cached environment may have retired; fall back to project-default.
        await this.bb.storage.kv.delete(WORKER_ENV_KV_KEY).catch(() => undefined);
      }
    }

    const worker = await this.bb.sdk.threads.spawn({
      ...baseSpawn,
      environment: { type: "project-default" },
    });
    if (worker.environmentId) {
      await this.bb.storage.kv
        .set(WORKER_ENV_KV_KEY, worker.environmentId)
        .catch(() => undefined);
    }
    return { id: worker.id, providerId: worker.providerId };
  }

  private async cleanupWorker(threadId: string): Promise<void> {
    try {
      await this.bb.sdk.threads.stop({ threadId });
    } catch {
      // Best-effort cleanup
    }
    try {
      await this.bb.sdk.threads.archive({ threadId });
    } catch {
      // Best-effort cleanup
    }
    try {
      await this.bb.sdk.threads.delete({
        threadId,
        childThreadsConfirmed: true,
      });
    } catch {
      // Best-effort cleanup; archived+hidden still stays out of sight
    }
  }

  async search(args: {
    query: string;
    projectId?: string | null;
    includeArchived: boolean;
    limit: number;
    settings: ThreadSearchSettings;
    signal?: AbortSignal;
  }): Promise<SearchResponse> {
    const startedAt = Date.now();
    const trimmed = args.query.trim();
    const stats = this.db.getStats();

    const filteredThreads = this.db.listThreads({
      projectId: args.projectId ?? null,
      includeArchived: args.includeArchived,
    });

    const { intent, ranked, tokens } = rankThreadsLocally({
      query: trimmed,
      threads: filteredThreads,
      projects: stats.projects,
    });

    if (!trimmed) {
      const topIds = ranked.slice(0, args.limit).map((r) => r.thread.threadId);
      const msgs = this.db.getMessagesForThreads(topIds);
      return {
        mode: "recent",
        query: "",
        results: buildLocalSearchResults({
          query: "",
          ranked,
          messagesByThread: msgs,
          tokens,
          limit: args.limit,
        }),
        parsedIntent: intent,
        totalIndexed: stats.totalThreads,
        tookMs: Date.now() - startedAt,
        aiMeta: null,
      };
    }

    const cacheKey = JSON.stringify({
      q: trimmed.toLowerCase(),
      p: args.projectId ?? null,
      a: args.includeArchived,
      l: args.limit,
      prov: args.settings.aiProvider,
      mod: args.settings.aiModel,
    });
    const cached = this.getCached(cacheKey);
    if (cached) {
      return cached;
    }

    const candidates = selectCandidatesForAi({
      allThreads: filteredThreads,
      localRanked: ranked,
      maxCandidates: args.settings.maxCandidatesForAi,
    });

    if (candidates.length === 0) {
      return {
        mode: "ai",
        query: trimmed,
        results: [],
        parsedIntent: intent,
        totalIndexed: stats.totalThreads,
        tookMs: Date.now() - startedAt,
        aiMeta: {
          providerId: null,
          model: null,
          candidateCount: 0,
          cached: false,
          fallbackReason: null,
        },
      };
    }

    const candidateIds = candidates.map((c) => c.threadId);
    const messagesByThread = this.db.getMessagesForThreads(candidateIds);
    const candidateById = new Map(candidates.map((c) => [c.threadId, c]));

    const prompt = buildSemanticSearchPrompt({
      query: trimmed,
      nowMs: Date.now(),
      limit: args.limit,
      candidates,
      messagesByThread,
    });

    let workerId: string | null = null;
    let usedProviderId: string | null = null;
    let usedModel: string | null = null;

    try {
      const workerConfig = await this.resolveWorkerProjectAndProvider(
        args.settings,
        args.signal,
      );
      usedProviderId = workerConfig.providerId ?? null;
      usedModel = workerConfig.model ?? null;

      const worker = await this.spawnHiddenWorker({
        projectId: workerConfig.projectId,
        prompt,
        providerId: workerConfig.providerId,
        model: workerConfig.model,
        reasoningLevel: workerConfig.reasoningLevel,
      });
      workerId = worker.id;
      usedProviderId = worker.providerId;

      const timeoutMs = Math.max(5_000, args.settings.aiTimeoutSeconds * 1000);
      await this.bb.sdk.threads.wait({
        threadId: worker.id,
        status: "idle",
        timeoutMs,
        signal: args.signal,
      });

      const { output } = await this.bb.sdk.threads.output({
        threadId: worker.id,
        signal: args.signal,
      });

      if (!output) {
        throw new Error("AI search worker returned empty output");
      }

      const rawMatches = extractJsonFromAiOutput(output);
      const seen = new Set<string>();
      const results: SearchResultItem[] = [];
      const fallbackTokens = tokenizeForSearch(trimmed);

      for (const match of rawMatches) {
        if (results.length >= args.limit) break;
        if (seen.has(match.threadId)) continue;
        const thread = candidateById.get(match.threadId);
        if (!thread) continue;
        seen.add(match.threadId);

        const msgs = messagesByThread.get(thread.threadId) ?? [];
        const matchedMsg =
          match.messageSeq !== null && match.messageSeq !== undefined
            ? msgs.find((m) => m.messageSeq === match.messageSeq) ?? null
            : null;

        let snippet: string;
        let snippetRole: "user" | "assistant" | "title" | null;
        let messageSeq: number | null;

        if (matchedMsg) {
          const clean = collapseWhitespace(matchedMsg.text);
          snippet = clean.length > 180 ? `${clean.slice(0, 179)}…` : clean;
          snippetRole = matchedMsg.role;
          messageSeq = matchedMsg.messageSeq;
        } else {
          const fallback = extractBestSnippet(thread, msgs, fallbackTokens);
          snippet = fallback.snippet;
          snippetRole = fallback.snippetRole;
          messageSeq = fallback.messageSeq;
        }

        results.push({
          threadId: thread.threadId,
          projectId: thread.projectId,
          projectName: thread.projectName,
          title: thread.title,
          status: thread.status,
          archived: thread.archived,
          updatedAt: thread.updatedAt,
          createdAt: thread.createdAt,
          score: Math.round(match.score),
          matchSource: "ai",
          reason: collapseWhitespace(match.reason) || null,
          snippet,
          snippetRole,
          messageSeq,
          messageCount: thread.messageCount,
        });
      }

      results.sort((a, b) => b.score - a.score);

      const response: SearchResponse = {
        mode: "ai",
        query: trimmed,
        results,
        parsedIntent: intent,
        totalIndexed: stats.totalThreads,
        tookMs: Date.now() - startedAt,
        aiMeta: {
          providerId: usedProviderId,
          model: usedModel,
          candidateCount: candidates.length,
          cached: false,
          fallbackReason: null,
        },
      };

      this.setCached(cacheKey, response);
      return response;
    } catch (error) {
      if (args.signal?.aborted) {
        throw error;
      }
      const fallbackReason =
        error instanceof Error ? error.message : String(error);
      this.bb.log.warn(`AI semantic search failed, falling back to local: ${fallbackReason}`);

      const topIds = ranked.slice(0, args.limit).map((r) => r.thread.threadId);
      const localMsgs = this.db.getMessagesForThreads(topIds);
      const localResults = buildLocalSearchResults({
        query: trimmed,
        ranked,
        messagesByThread: localMsgs,
        tokens,
        limit: args.limit,
      });

      return {
        mode: "local-fallback",
        query: trimmed,
        results: localResults,
        parsedIntent: intent,
        totalIndexed: stats.totalThreads,
        tookMs: Date.now() - startedAt,
        aiMeta: {
          providerId: usedProviderId,
          model: usedModel,
          candidateCount: candidates.length,
          cached: false,
          fallbackReason,
        },
      };
    } finally {
      if (workerId) {
        await this.cleanupWorker(workerId);
      }
    }
  }
}
