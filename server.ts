import {
  cliCommand,
  defineCli,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { AiSearchEngine } from "./src/server/ai-search.js";
import { SearchDatabase } from "./src/server/db.js";
import { ThreadIndexer } from "./src/server/indexer.js";
import {
  buildLocalSearchResults,
  rankThreadsLocally,
} from "./src/server/local-search.js";
import {
  rpcContract,
  type SearchResponse,
  type ThreadSearchSettings,
} from "./src/server/types.js";

export { rpcContract };
export type {
  AiSearchMeta,
  IndexStatus,
  ParsedIntent,
  ProjectSummary,
  SearchInput,
  SearchResponse,
  SearchResultItem,
  ThreadSearchSettings,
} from "./src/server/types.js";

const RECONCILE_INTERVAL_MS = 10 * 60 * 1000;
const STARTUP_SYNC_DELAY_MS = 1_500;

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function formatResultLine(
  item: SearchResponse["results"][number],
  index: number,
): string {
  const date = new Date(item.updatedAt).toISOString().slice(0, 10);
  const archivedTag = item.archived ? " [archived]" : "";
  const seqTag = item.messageSeq !== null ? `#msg=${item.messageSeq}` : "";
  const reasonLine = item.reason ? `\n   理由: ${item.reason}` : "";
  const snippetLine = item.snippet ? `\n   片段: ${item.snippet}` : "";
  return `${index + 1}. [${item.projectName}] ${item.title}${archivedTag} (${date}) — ${item.threadId}${seqTag}${reasonLine}${snippetLine}`;
}

export default async function plugin(bb: BbPluginApi) {
  bb.log.info("thread-search plugin loading");

  const settingsHandle = bb.settings.define({
    aiProvider: {
      type: "string",
      label: "AI provider ID (blank = auto)",
      default: "",
    },
    aiModel: {
      type: "string",
      label: "AI model ID (blank = provider default)",
      default: "",
    },
    aiReasoningLevel: {
      type: "select",
      label: "AI reasoning effort",
      options: ["auto", "low", "medium"],
      experimental_optionLabels: {
        auto: "Auto (prefer low for speed)",
        low: "Low (fastest)",
        medium: "Medium (deeper matching)",
      },
      default: "auto",
    },
    includeArchivedByDefault: {
      type: "boolean",
      label: "Include archived threads by default",
      default: true,
    },
    maxCandidatesForAi: {
      type: "number",
      label: "Max candidate threads sent to AI (20–150)",
      experimental_schema: z.number().int().min(20).max(150),
      default: 100,
    },
    aiTimeoutSeconds: {
      type: "number",
      label: "AI search timeout in seconds (10–120)",
      experimental_schema: z.number().int().min(10).max(120),
      default: 40,
    },
  });

  async function readSettings(): Promise<ThreadSearchSettings> {
    const raw = await settingsHandle.get();
    return {
      aiProvider: raw.aiProvider,
      aiModel: raw.aiModel,
      aiReasoningLevel:
        raw.aiReasoningLevel === "low" || raw.aiReasoningLevel === "medium"
          ? raw.aiReasoningLevel
          : "auto",
      includeArchivedByDefault: raw.includeArchivedByDefault,
      maxCandidatesForAi: raw.maxCandidatesForAi,
      aiTimeoutSeconds: raw.aiTimeoutSeconds,
    };
  }

  const db = new SearchDatabase(bb);
  const indexer = new ThreadIndexer(bb, db);
  const aiEngine = new AiSearchEngine(bb, db);

  settingsHandle.onChange(() => {
    aiEngine.clearCache();
  });

  async function runLocalSearch(args: {
    query: string;
    projectId?: string | null;
    includeArchived?: boolean;
    limit?: number;
  }): Promise<SearchResponse> {
    const startedAt = Date.now();
    const settings = await readSettings();
    const includeArchived =
      args.includeArchived ?? settings.includeArchivedByDefault;
    const limit = args.limit ?? 15;
    const stats = db.getStats();

    const threads = db.listThreads({
      projectId: args.projectId ?? null,
      includeArchived,
    });

    const { intent, ranked, tokens } = rankThreadsLocally({
      query: args.query,
      threads,
      projects: stats.projects,
    });

    const topIds = ranked.slice(0, limit).map((r) => r.thread.threadId);
    const messagesByThread = db.getMessagesForThreads(topIds);
    const results = buildLocalSearchResults({
      query: args.query,
      ranked,
      messagesByThread,
      tokens,
      limit,
    });

    return {
      mode: args.query.trim() === "" ? "recent" : "local",
      query: args.query.trim(),
      results,
      parsedIntent: intent,
      totalIndexed: stats.totalThreads,
      tookMs: Date.now() - startedAt,
      aiMeta: null,
    };
  }

  bb.rpc.register(rpcContract, {
    index_status: () => indexer.getStatus(),
    index_sync: (input, ctx) =>
      indexer.syncAll({
        force: input?.force ?? false,
        signal: ctx.experimental_signal,
      }),
    search_local: (input) =>
      runLocalSearch({
        query: input.query,
        projectId: input.projectId ?? null,
        includeArchived: input.includeArchived,
        limit: input.limit,
      }),
    search_semantic: async (input, ctx) => {
      const settings = await readSettings();
      if (db.getStats().totalThreads === 0) {
        await indexer.syncAll({ signal: ctx.experimental_signal });
      }
      return aiEngine.search({
        query: input.query,
        projectId: input.projectId ?? null,
        includeArchived:
          input.includeArchived ?? settings.includeArchivedByDefault,
        limit: input.limit ?? 12,
        settings,
        signal: ctx.experimental_signal,
      });
    },
  });

  // Incremental real-time sync on thread lifecycle events
  bb.events.on("thread.idle", ({ thread }) => {
    if (indexer.shouldSkipThread(thread)) return;
    indexer.scheduleThreadReindex(thread.id, 800);
  });
  bb.events.on("thread.failed", ({ thread }) => {
    if (indexer.shouldSkipThread(thread)) return;
    indexer.scheduleThreadReindex(thread.id, 1200);
  });
  bb.events.on("thread.archived", ({ thread }) => {
    indexer.handleThreadArchiveChanged(thread);
  });
  bb.events.on("thread.unarchived", ({ thread }) => {
    indexer.handleThreadArchiveChanged(thread);
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    indexer.handleThreadDeleted(thread.id);
  });

  // Background incremental indexer service
  bb.background.service("thread-indexer", {
    async start(signal) {
      await abortableSleep(STARTUP_SYNC_DELAY_MS, signal);
      while (!signal.aborted) {
        await indexer.syncAll({ signal });
        await abortableSleep(RECONCILE_INTERVAL_MS, signal);
      }
    },
  });

  // CLI commands for quick terminal checks & debugging
  bb.cli.register(
    defineCli({
      name: "thread-search",
      summary: "Natural language semantic search across BB threads",
      commands: {
        status: cliCommand({
          summary: "Show thread search index statistics",
          options: {
            json: { type: "boolean", description: "Emit JSON output" },
          },
          async run(input) {
            const status = indexer.getStatus();
            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(status) };
            }
            const lastSync = status.lastIndexedAt
              ? new Date(status.lastIndexedAt).toLocaleString()
              : "never";
            return {
              exitCode: 0,
              stdout: [
                `Indexed threads: ${status.totalThreads} (${status.activeThreads} active, ${status.archivedThreads} archived)`,
                `Indexed messages: ${status.messageCount}`,
                `Projects: ${status.projects.length}`,
                `Indexing now: ${status.indexing ? "yes" : "no"}`,
                `Last synced: ${lastSync}`,
                ...(status.lastError ? [`Last error: ${status.lastError}`] : []),
              ].join("\n"),
            };
          },
        }),
        reindex: cliCommand({
          summary: "Sync or rebuild the local thread index",
          options: {
            force: {
              type: "boolean",
              description: "Re-index every thread even if unchanged",
            },
            json: { type: "boolean", description: "Emit JSON output" },
          },
          async run(input, ctx) {
            const status = await indexer.syncAll({
              force: input.options.force,
              signal: ctx.signal,
            });
            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(status) };
            }
            return {
              exitCode: 0,
              stdout: `Synced ${status.totalThreads} threads (${status.messageCount} messages).`,
            };
          },
        }),
        search: cliCommand({
          summary: "Search threads using natural language",
          positionals: [
            {
              name: "query",
              description: "Natural language search query",
              required: true,
            },
          ],
          options: {
            local: {
              type: "boolean",
              description: "Run instant local search only without invoking BB AI",
            },
            project: {
              type: "string",
              description: "Filter by project ID",
            },
            activeOnly: {
              type: "boolean",
              aliases: ["no-archived"],
              description: "Search active (non-archived) threads only",
            },
            limit: {
              type: "integer",
              min: 1,
              max: 50,
              default: 10,
              description: "Max results (1-50)",
            },
            json: { type: "boolean", description: "Emit JSON output" },
          },
          async run(input, ctx) {
            const limit = Math.max(1, Math.min(50, input.options.limit));
            const settings = await readSettings();
            const includeArchived = input.options.activeOnly
              ? false
              : settings.includeArchivedByDefault;
            if (db.getStats().totalThreads === 0) {
              await indexer.syncAll({ signal: ctx.signal });
            }
            const response = input.options.local
              ? await runLocalSearch({
                  query: input.positionals.query,
                  projectId: input.options.project ?? null,
                  includeArchived,
                  limit,
                })
              : await aiEngine.search({
                  query: input.positionals.query,
                  projectId: input.options.project ?? null,
                  includeArchived,
                  limit,
                  settings,
                  signal: ctx.signal,
                });

            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(response) };
            }
            if (response.results.length === 0) {
              return {
                exitCode: 0,
                stdout: `No matching threads found (mode=${response.mode}, indexed=${response.totalIndexed}).`,
              };
            }
            const header = `Mode: ${response.mode} | Matches: ${response.results.length} | Indexed: ${response.totalIndexed} | ${response.tookMs}ms`;
            const body = response.results
              .map((item, idx) => formatResultLine(item, idx))
              .join("\n\n");
            return { exitCode: 0, stdout: `${header}\n\n${body}` };
          },
        }),
      },
    }),
  );

  bb.onDispose(() => {
    indexer.dispose();
    aiEngine.clearCache();
    bb.log.info("thread-search plugin disposed");
  });
}
