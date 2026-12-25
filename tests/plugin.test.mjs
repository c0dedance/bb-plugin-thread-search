import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

// Load the built server bundle (produced by `bb plugin build`), which is the
// exact runtime artifact BB loads.
const { default: plugin } = await import("../dist/server.js");

function makeProjects() {
  return [
    {
      id: "proj_personal",
      kind: "personal",
      name: "Personal",
      gitRemoteUrl: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      sources: [],
    },
    {
      id: "proj_webapp",
      kind: "standard",
      name: "webapp",
      gitRemoteUrl: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      sources: [],
    },
    {
      id: "proj_toolkit",
      kind: "standard",
      name: "toolkit",
      gitRemoteUrl: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      sources: [],
    },
  ];
}

function makeFixtureHost(options = {}) {
  const now = Date.now();
  const activeThreads = options.activeThreads ?? [
    makeThreadResponse({
      id: "thr_webapp_auth",
      projectId: "proj_webapp",
      title: "修复 webapp 登录态过期白屏问题",
      status: "idle",
      archivedAt: null,
      createdAt: now - 2 * 24 * 60 * 60 * 1000,
      updatedAt: now - 1 * 60 * 60 * 1000,
    }),
    makeThreadResponse({
      id: "thr_toolkit_schema",
      projectId: "proj_toolkit",
      title: "Toolkit 模块 Schema 导出与校验脚本",
      status: "idle",
      archivedAt: null,
      createdAt: now - 6 * 24 * 60 * 60 * 1000,
      updatedAt: now - 5 * 24 * 60 * 60 * 1000,
    }),
    makeThreadResponse({
      id: "thr_hidden_worker",
      projectId: "proj_personal",
      title: "Hidden Background Worker",
      visibility: "hidden",
      status: "idle",
      archivedAt: null,
      createdAt: now - 1000,
      updatedAt: now - 1000,
    }),
  ];

  const archivedThreads = options.archivedThreads ?? [
    makeThreadResponse({
      id: "thr_feature_flags_old",
      projectId: "proj_personal",
      title: "灰度功能白名单配置规范梳理",
      status: "idle",
      archivedAt: now - 10 * 24 * 60 * 60 * 1000,
      createdAt: now - 12 * 24 * 60 * 60 * 1000,
      updatedAt: now - 10 * 24 * 60 * 60 * 1000,
    }),
  ];

  const allThreadsById = new Map(
    [...activeThreads, ...archivedThreads].map((t) => [t.id, t]),
  );

  const outlines = {
    thr_webapp_auth: {
      maxSeq: 14,
      items: [
        {
          id: "m1",
          messageSeq: 3,
          role: "user",
          preview: "帮我排查一下 webapp 刷新页面后 token 失效导致白屏的问题",
          attachmentSummary: null,
        },
        {
          id: "m2",
          messageSeq: 12,
          role: "assistant",
          preview: "定位到 AuthGuard 在 401 响应时未清理旧的 refresh promise，已修复并补充单测。",
          attachmentSummary: null,
        },
      ],
    },
    thr_toolkit_schema: {
      maxSeq: 20,
      items: [
        {
          id: "m3",
          messageSeq: 5,
          role: "user",
          preview: "写一个脚本批量导出 toolkit 模块并校验必填字段",
          attachmentSummary: null,
        },
        {
          id: "m4",
          messageSeq: 18,
          role: "assistant",
          preview: "已经实现导出与 JSON Schema 校验脚本，支持按 moduleId 增量检查。",
          attachmentSummary: null,
        },
      ],
    },
    thr_feature_flags_old: {
      maxSeq: 8,
      items: [
        {
          id: "m5",
          messageSeq: 2,
          role: "user",
          preview: "如何配置 featureFlag 开关并只同步非生产环境的配置映射？",
          attachmentSummary: null,
        },
        {
          id: "m6",
          messageSeq: 7,
          role: "assistant",
          preview: "创建默认关闭的布尔开关，遍历非生产环境提交映射并跳过生产审批。",
          attachmentSummary: null,
        },
      ],
    },
  };

  let spawnCounter = 0;

  return createFakePluginHost({
    pluginId: "thread-search",
    sdk: {
      projects: {
        list: async () => makeProjects(),
      },
      providers: {
        list: async () => [
          {
            id: "antigravity-pro",
            displayName: "Antigravity Pro",
            available: true,
            reasoningLevels: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
            ],
          },
        ],
      },
      threads: {
        list: async (args) => {
          if (args.offset && args.offset > 0) return [];
          return args.archived ? archivedThreads : activeThreads;
        },
        get: async ({ threadId }) => {
          const t = allThreadsById.get(threadId);
          if (!t) throw new Error(`Thread not found: ${threadId}`);
          return t;
        },
        conversationOutline: async ({ threadId }) => {
          return outlines[threadId] ?? { maxSeq: 0, items: [] };
        },
        timeline: async () => ({
          rows: [],
          maxSeq: 0,
        }),
        spawn: async (args) => {
          spawnCounter += 1;
          return makeThreadResponse({
            id: `thr_worker_${spawnCounter}`,
            projectId: args.projectId,
            environmentId: "env_worker_1",
            providerId: args.providerId ?? "antigravity-pro",
            visibility: "hidden",
            originPluginId: "thread-search",
            title: args.title ?? "Worker",
          });
        },
        wait: async () => {
          if (options.failWorker) {
            throw new Error("Simulated worker timeout");
          }
          return { status: "idle" };
        },
        output: async () => ({
          output:
            options.workerOutput ??
            '```json\n{"matches":[{"threadId":"thr_webapp_auth","score":96,"reason":"排查了 webapp 登录态过期导致的白屏问题","messageSeq":3},{"threadId":"thr_hallucinated_id","score":88,"reason":"不存在的会话"}]}\n```',
        }),
        stop: async () => ({ ok: true, status: "idle" }),
        archive: async () => ({ ok: true }),
        delete: async () => ({ ok: true }),
      },
    },
  });
}

describe("bb-plugin-thread-search", () => {
  it("uses public SDK imports only", async () => {
    const scan = await experimental_scanPublicSdkOnly(repoRoot, {
      allow: [
        /^react(\/|$)/,
        /^react-dom(\/|$)/,
        /^sonner$/,
        /^clsx$/,
        /^tailwind-merge$/,
        /^class-variance-authority$/,
        /^vaul$/,
        /^@radix-ui\//,
        /^@\//,
      ],
    });
    assert.deepEqual(scan.privateDependencies, []);
    assert.deepEqual(scan.violations, []);
  });

  it("indexes visible active & archived threads, skips hidden threads, and supports local intent search", async () => {
    const { bb, harness } = makeFixtureHost();
    try {
      await plugin(bb);
      const status = await harness.behavior.callRpc("index_sync", {
        force: true,
      });

      assert.equal(status.totalThreads, 3);
      assert.equal(status.activeThreads, 2);
      assert.equal(status.archivedThreads, 1);
      assert.equal(status.messageCount, 6);

      // Local search with Chinese natural language + project + time cues
      const local = await harness.behavior.callRpc("search_local", {
        query: "今天 webapp 白屏 token 失效",
        includeArchived: true,
        limit: 10,
      });

      assert.equal(local.mode, "local");
      assert.equal(local.parsedIntent.timeLabel, "今天");
      assert.equal(local.parsedIntent.projectHintName, "webapp");
      assert.ok(local.results.length >= 1);
      assert.equal(local.results[0].threadId, "thr_webapp_auth");
      assert.equal(local.results[0].messageSeq, 3);
      assert.equal(local.results[0].snippetRole, "user");

      // Filtering out archived excludes thr_feature_flags_old
      const activeOnly = await harness.behavior.callRpc("search_local", {
        query: "白名单 featureFlag",
        includeArchived: false,
        limit: 10,
      });
      assert.equal(activeOnly.results.length, 0);

      const withArchived = await harness.behavior.callRpc("search_local", {
        query: "白名单 featureFlag",
        includeArchived: true,
        limit: 10,
      });
      assert.equal(withArchived.results[0].threadId, "thr_feature_flags_old");
      assert.equal(withArchived.results[0].archived, true);
      assert.equal(withArchived.results[0].messageSeq, 2);
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("runs BB built-in AI semantic search via hidden worker, filters hallucinations, caches, and always cleans up", async () => {
    const { bb, harness } = makeFixtureHost();
    try {
      await plugin(bb);
      await harness.behavior.callRpc("index_sync", { force: true });

      const first = await harness.behavior.callRpc("search_semantic", {
        query: "之前登录失效导致页面空白的那个对话",
        includeArchived: true,
        limit: 10,
      });

      assert.equal(first.mode, "ai");
      assert.equal(first.aiMeta.cached, false);
      assert.equal(first.aiMeta.candidateCount, 3);
      // Hallucinated thread ID must be stripped out!
      assert.equal(first.results.length, 1);
      assert.equal(first.results[0].threadId, "thr_webapp_auth");
      assert.equal(first.results[0].score, 96);
      assert.equal(first.results[0].messageSeq, 3);
      assert.match(first.results[0].reason, /登录态过期/);

      // Verify hidden worker spawned and cleaned up
      const spawnCalls = harness.inspection.sdk.callsTo("threads.spawn");
      assert.equal(spawnCalls.length, 1);
      assert.equal(spawnCalls[0][0].visibility, "hidden");
      assert.equal(spawnCalls[0][0].reasoningLevel, "low");
      assert.equal(harness.inspection.sdk.callsTo("threads.stop").length, 1);
      assert.equal(harness.inspection.sdk.callsTo("threads.archive").length, 1);
      assert.equal(harness.inspection.sdk.callsTo("threads.delete").length, 1);

      // Repeat query hits cache without spawning another worker
      const second = await harness.behavior.callRpc("search_semantic", {
        query: "之前登录失效导致页面空白的那个对话",
        includeArchived: true,
        limit: 10,
      });
      assert.equal(second.mode, "ai");
      assert.equal(second.aiMeta.cached, true);
      assert.equal(harness.inspection.sdk.callsTo("threads.spawn").length, 1);
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("gracefully falls back to local search and still cleans up worker when AI worker fails", async () => {
    const { bb, harness } = makeFixtureHost({ failWorker: true });
    try {
      await plugin(bb);
      await harness.behavior.callRpc("index_sync", { force: true });

      const res = await harness.behavior.callRpc("search_semantic", {
        query: "toolkit 导出脚本",
        includeArchived: true,
        limit: 10,
      });

      assert.equal(res.mode, "local-fallback");
      assert.match(res.aiMeta.fallbackReason, /Simulated worker timeout/);
      assert.equal(res.results[0].threadId, "thr_toolkit_schema");
      // Worker cleanup MUST still run on error path
      assert.equal(harness.inspection.sdk.callsTo("threads.stop").length, 1);
      assert.equal(harness.inspection.sdk.callsTo("threads.archive").length, 1);
      assert.equal(harness.inspection.sdk.callsTo("threads.delete").length, 1);
    } finally {
      await harness.lifecycle.dispose();
    }
  });

  it("syncs thread archive/delete events and serves CLI commands", async () => {
    const { bb, harness } = makeFixtureHost();
    try {
      await plugin(bb);
      await harness.behavior.callRpc("index_sync", { force: true });

      await harness.behavior.emitThreadEvent("thread.deleted", {
        thread: makeThreadResponse({ id: "thr_toolkit_schema" }),
      });

      const cliStatus = await harness.behavior.runCli(["status", "--json"]);
      assert.equal(cliStatus.exitCode, 0);
      const parsedStatus = JSON.parse(cliStatus.stdout);
      assert.equal(parsedStatus.totalThreads, 2);

      const cliSearch = await harness.behavior.runCli([
        "search",
        "webapp 白屏",
        "--local",
        "--json",
      ]);
      assert.equal(cliSearch.exitCode, 0);
      const parsedSearch = JSON.parse(cliSearch.stdout);
      assert.equal(parsedSearch.results[0].threadId, "thr_webapp_auth");
    } finally {
      await harness.lifecycle.dispose();
    }
  });
});
