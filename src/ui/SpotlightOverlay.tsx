import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  experimental_useCommandShortcut,
  useBbContext,
  useBbNavigate,
  useRealtime,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  IndexStatus,
  SearchResponse,
  SearchResultItem,
  rpcContract,
} from "../../server";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { isImeComposing } from "@/lib/ime-keyboard";
import { cn } from "@/lib/utils";
import { overlayStore } from "./overlay-store";

function SparklesGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path d="M20 3v4" />
      <path d="M22 5h-4" />
    </svg>
  );
}

function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "昨天";
  if (diffDays < 7) return `${diffDays} 天前`;
  const date = new Date(timestampMs);
  const now = new Date();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  if (date.getFullYear() === now.getFullYear()) {
    return `${mm}/${dd}`;
  }
  return `${date.getFullYear()}/${mm}/${dd}`;
}

function buildExampleQueries(status: IndexStatus | null): string[] {
  const standardProjects = (status?.projects ?? []).filter(
    (p) => p.kind === "standard",
  );
  const firstProj = standardProjects[0]?.name;
  const secondProj = standardProjects[1]?.name;

  const examples: string[] = [];
  if (firstProj) {
    examples.push(`上周在 ${firstProj} 排查报错的会话`);
  } else {
    examples.push("上周排查报错的那个会话");
  }
  if (secondProj) {
    examples.push(`之前关于 ${secondProj} 改动或优化的对话`);
  } else {
    examples.push("之前写过的脚本或自动化方案");
  }
  examples.push("最近三天讨论过的功能设计");
  return examples;
}

export function SearchSpotlightOverlay() {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const bbContext = useBbContext();
  const { values: settingsValues } = useSettings();
  const openShortcut = experimental_useCommandShortcut("open-search");

  const [open, setOpen] = useState(() => overlayStore.getOpen());
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState<boolean>(true);
  const [includeArchivedInitialized, setIncludeArchivedInitialized] =
    useState(false);

  const [indexStatus, setIndexStatus] = useState<IndexStatus | null>(null);
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Selection state: -1 means the user hasn't manually navigated into results yet,
  // so pressing Enter on a non-AI-searched query triggers AI semantic search first.
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [aiSearchedKey, setAiSearchedKey] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const localReqIdRef = useRef(0);
  const aiReqIdRef = useRef(0);

  // Sync open state with overlayStore
  useEffect(() => overlayStore.subscribe(setOpen), []);

  // Initialize default archived toggle from settings once
  useEffect(() => {
    if (includeArchivedInitialized) return;
    if (typeof settingsValues?.includeArchivedByDefault === "boolean") {
      setIncludeArchived(settingsValues.includeArchivedByDefault);
      setIncludeArchivedInitialized(true);
    }
  }, [includeArchivedInitialized, settingsValues?.includeArchivedByDefault]);

  const currentSearchKey = useMemo(
    () =>
      JSON.stringify({
        q: query.trim(),
        p: projectFilter,
        a: includeArchived,
      }),
    [query, projectFilter, includeArchived],
  );

  const fetchStatus = useCallback(() => {
    rpc
      .call("index_status")
      .then((status) => {
        setIndexStatus(status);
        setSyncing(status.indexing);
      })
      .catch(() => {
        // Non-fatal in status bar
      });
  }, [rpc]);

  useRealtime("index-updated", () => {
    if (open) fetchStatus();
  });

  // Focus input & load status whenever overlay opens
  useEffect(() => {
    if (!open) return;
    fetchStatus();
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => clearTimeout(timer);
  }, [open, fetchStatus]);

  // Instant local search (debounced) whenever query or filters change while open
  useEffect(() => {
    if (!open) return;
    const reqId = ++localReqIdRef.current;
    // Cancel any pending AI state display if user changed query/filters
    if (aiSearchedKey !== null && aiSearchedKey !== currentSearchKey) {
      setAiSearchedKey(null);
      setAiLoading(false);
      aiReqIdRef.current += 1;
    }

    const delay = query.trim() === "" ? 0 : 120;
    const timer = setTimeout(() => {
      setLocalLoading(true);
      rpc
        .call("search_local", {
          query,
          projectId: projectFilter,
          includeArchived,
          limit: 15,
        })
        .then((res) => {
          if (localReqIdRef.current !== reqId) return;
          setResponse(res);
          setError(null);
          setSelectedIndex(res.results.length > 0 && query.trim() === "" ? 0 : -1);
        })
        .catch((err) => {
          if (localReqIdRef.current !== reqId) return;
          setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (localReqIdRef.current === reqId) {
            setLocalLoading(false);
          }
        });
    }, delay);

    return () => clearTimeout(timer);
  }, [open, query, projectFilter, includeArchived, currentSearchKey, aiSearchedKey, rpc]);

  const runAiSearch = useCallback(
    async (explicitQuery?: string) => {
      const targetQuery = (explicitQuery ?? query).trim();
      if (!targetQuery) return;

      const reqId = ++aiReqIdRef.current;
      const key = JSON.stringify({
        q: targetQuery,
        p: projectFilter,
        a: includeArchived,
      });

      setAiLoading(true);
      setError(null);
      try {
        const res = await rpc.call("search_semantic", {
          query: targetQuery,
          projectId: projectFilter,
          includeArchived,
          limit: 12,
        });
        if (aiReqIdRef.current !== reqId) return;
        setResponse(res);
        setAiSearchedKey(key);
        setSelectedIndex(res.results.length > 0 ? 0 : -1);
      } catch (err) {
        if (aiReqIdRef.current !== reqId) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (aiReqIdRef.current === reqId) {
          setAiLoading(false);
        }
      }
    },
    [query, projectFilter, includeArchived, rpc],
  );

  const triggerSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const status = await rpc.call("index_sync", { force: false });
      setIndexStatus(status);
      toast.success(`已同步 ${status.totalThreads} 个会话索引`);
    } catch (err) {
      toast.error(
        `同步索引失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSyncing(false);
    }
  }, [rpc, syncing]);

  const openThreadResult = useCallback(
    (item: SearchResultItem, split: boolean) => {
      overlayStore.close();
      navigate.toThread(item.threadId, {
        ...(split ? { split: true } : {}),
        ...(item.messageSeq !== null ? { messageSeq: item.messageSeq } : {}),
      });
    },
    [navigate],
  );

  const results = response?.results ?? [];
  const hasQuery = query.trim().length > 0;
  const isAiCompletedForQuery =
    hasQuery && aiSearchedKey === currentSearchKey && response?.mode === "ai";
  const enterRunsAi =
    hasQuery && !isAiCompletedForQuery && selectedIndex === -1 && !aiLoading;

  // Keep selected item scrolled into view
  useEffect(() => {
    if (selectedIndex < 0) return;
    const node = itemRefs.current[selectedIndex];
    node?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(event)) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (results.length === 0) return;
      setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0));
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length === 0) return;
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : results.length - 1));
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const split = event.metaKey || event.ctrlKey;

      // Shift+Enter always triggers/re-runs AI semantic search
      if (event.shiftKey && hasQuery) {
        void runAiSearch();
        return;
      }

      if (split && results.length > 0) {
        const idx = selectedIndex >= 0 ? selectedIndex : 0;
        const item = results[idx];
        if (item) openThreadResult(item, true);
        return;
      }

      if (enterRunsAi) {
        void runAiSearch();
        return;
      }

      if (results.length > 0) {
        const idx = selectedIndex >= 0 ? selectedIndex : 0;
        const item = results[idx];
        if (item) openThreadResult(item, false);
        return;
      }

      if (hasQuery && !aiLoading) {
        void runAiSearch();
      }
    }
  };

  const currentProjectSummary = useMemo(() => {
    if (!bbContext.projectId || !indexStatus) return null;
    return (
      indexStatus.projects.find((p) => p.id === bbContext.projectId) ?? null
    );
  }, [bbContext.projectId, indexStatus]);

  const exampleQueries = useMemo(
    () => buildExampleQueries(indexStatus),
    [indexStatus],
  );

  const intent = response?.parsedIntent ?? null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        overlayStore.setOpen(next);
      }}
    >
      <DialogContent
        hideCloseButton
        className="top-[12%] max-w-2xl translate-y-0 gap-0 overflow-hidden border-border bg-popover p-0 text-popover-foreground shadow-xl sm:rounded-xl"
      >
        <DialogTitle className="sr-only">自然语言会话检索</DialogTitle>
        <DialogDescription className="sr-only">
          输入自然语言描述，通过本地索引与 BB 内置 AI 检索历史会话并直接跳转。
        </DialogDescription>

        {/* Top Spotlight Search Input */}
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-2.5">
          {aiLoading ? (
            <Icon
              name="Loading"
              className="size-4 shrink-0 animate-spin text-foreground"
            />
          ) : isAiCompletedForQuery ? (
            <SparklesGlyph className="size-4 shrink-0 text-foreground" />
          ) : (
            <Icon
              name="Search"
              className="size-4 shrink-0 text-muted-foreground"
            />
          )}
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls="thread-search-listbox"
            aria-autocomplete="list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="用自然语言找会话，例如：上周排查登录报错的那个对话…"
            aria-label="自然语言搜索会话"
            style={{
              backgroundColor: "transparent",
              border: "none",
              boxShadow: "none",
              outline: "none",
            }}
            className="h-9 min-w-0 flex-1 appearance-none bg-transparent px-0 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
          {hasQuery ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setAiSearchedKey(null);
                inputRef.current?.focus();
              }}
              aria-label="清空搜索"
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Icon name="X" className="size-3.5" />
            </button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={isAiCompletedForQuery ? "secondary" : "default"}
            disabled={!hasQuery || aiLoading}
            onClick={() => void runAiSearch()}
            className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
          >
            {aiLoading ? (
              <Icon name="Loading" className="size-3.5 animate-spin" />
            ) : (
              <SparklesGlyph className="size-3.5" />
            )}
            {aiLoading
              ? "AI 筛选中…"
              : isAiCompletedForQuery
                ? "重跑 AI"
                : "AI 检索"}
          </Button>
        </div>

        {/* Filter & Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="按项目筛选"
              value={projectFilter ?? ""}
              onChange={(e) =>
                setProjectFilter(e.target.value === "" ? null : e.target.value)
              }
              className="h-6 max-w-[180px] rounded-md border border-border bg-transparent px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">
                全部项目 ({indexStatus?.totalThreads ?? 0})
              </option>
              {(indexStatus?.projects ?? []).map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name} ({proj.threadCount})
                </option>
              ))}
            </select>

            {currentProjectSummary &&
            projectFilter !== currentProjectSummary.id ? (
              <button
                type="button"
                onClick={() => setProjectFilter(currentProjectSummary.id)}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-transparent px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Icon name="Folder" className="size-3" />
                仅看 {currentProjectSummary.name}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setIncludeArchived((v) => !v)}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs transition-colors",
                includeArchived
                  ? "border-border bg-secondary text-foreground"
                  : "border-transparent bg-transparent text-muted-foreground hover:bg-muted",
              )}
            >
              <Icon name="Archive" className="size-3" />
              {includeArchived ? "含已归档" : "仅活跃"}
            </button>

            {intent?.timeLabel ? (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-xs text-secondary-foreground">
                <Icon name="Clock" className="size-3" />
                {intent.timeLabel}
              </span>
            ) : null}

            {intent?.projectHintName && !projectFilter ? (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-xs text-secondary-foreground">
                <Icon name="Folder" className="size-3" />
                识别项目: {intent.projectHintName}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 text-muted-foreground">
            <span>
              {indexStatus
                ? `${indexStatus.totalThreads} 会话 · ${indexStatus.messageCount} 消息`
                : "加载索引…"}
            </span>
            <button
              type="button"
              onClick={() => void triggerSync()}
              disabled={syncing}
              title="同步最新会话索引"
              aria-label="同步最新会话索引"
              className="rounded p-1 transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <Icon
                name="RotateCcw"
                className={cn("size-3.5", syncing && "animate-spin")}
              />
            </button>
          </div>
        </div>

        {/* AI Running / Fallback / Error Banners */}
        {aiLoading ? (
          <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
            <SparklesGlyph className="size-3.5 animate-pulse text-foreground" />
            <span>
              正在通过 BB 内置 AI 理解语义并筛选历史会话（下方本地命中结果可直接点击打开）…
            </span>
          </div>
        ) : null}

        {response?.mode === "local-fallback" && response.aiMeta?.fallbackReason ? (
          <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              AI 语义检索暂不可用（{response.aiMeta.fallbackReason}），已展示本地匹配结果。
            </span>
            <button
              type="button"
              onClick={() => void runAiSearch()}
              className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline"
            >
              重试
            </button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="border-b border-border bg-destructive/10 px-4 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        ) : null}

        {/* Results Scroll Area */}
        <div className="max-h-[60vh] min-h-[240px] overflow-y-auto p-2">
          {/* Example Prompts when query is empty */}
          {!hasQuery ? (
            <div className="mb-2 px-2 pt-1">
              <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                试试自然语言提问
              </div>
              <div className="flex flex-wrap gap-1.5">
                {exampleQueries.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setQuery(example);
                      void runAiSearch(example);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-transparent px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <SparklesGlyph className="size-3 shrink-0" />
                    <span className="truncate">{example}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {!hasQuery && results.length > 0 ? (
            <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
              最近会话
            </div>
          ) : null}

          {hasQuery && results.length > 0 ? (
            <div className="flex items-center justify-between px-2 pb-1 pt-0.5 text-[11px] text-muted-foreground">
              <span>
                {response?.mode === "ai"
                  ? `AI 语义匹配 · ${results.length} 条相关会话`
                  : `本地即时匹配 · ${results.length} 条`}
              </span>
              {response?.mode === "local" && !aiLoading ? (
                <span>按 Enter 启动 BB AI 深度语义筛选</span>
              ) : null}
            </div>
          ) : null}

          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <Icon
                name={localLoading || syncing ? "Loading" : "Search"}
                className={cn(
                  "size-6 text-muted-foreground/70",
                  (localLoading || syncing) && "animate-spin",
                )}
              />
              {localLoading || syncing ? (
                <p className="text-sm text-muted-foreground">
                  {syncing ? "正在建立本地会话索引…" : "正在检索…"}
                </p>
              ) : hasQuery ? (
                <>
                  <p className="text-sm font-medium text-foreground">
                    {isAiCompletedForQuery
                      ? "AI 未在当前筛选范围内找到高度相关的会话"
                      : "本地关键词暂未直接命中"}
                  </p>
                  <p className="max-w-md text-xs text-muted-foreground">
                    {isAiCompletedForQuery
                      ? "可以尝试切换为「全部项目」或开启「含已归档」，或换一种描述。"
                      : "自然语言描述与原词不同时，按 Enter 或点击右上角「AI 检索」让 BB 内置 AI 理解语义帮你找。"}
                  </p>
                  {!isAiCompletedForQuery && !aiLoading ? (
                    <Button
                      type="button"
                      size="sm"
                      className="mt-1 gap-1.5"
                      onClick={() => void runAiSearch()}
                    >
                      <SparklesGlyph className="size-3.5" />
                      立即用 BB AI 语义检索
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  暂无已索引会话，点击右上角刷新图标开始同步。
                </p>
              )}
            </div>
          ) : (
            <div
              id="thread-search-listbox"
              role="listbox"
              aria-label="匹配会话列表"
              className="space-y-1"
            >
              {results.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <div
                    key={item.threadId}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => openThreadResult(item, false)}
                    className={cn(
                      "group relative cursor-pointer rounded-lg border px-3 py-2.5 transition-colors",
                      isSelected
                        ? "border-border bg-accent text-accent-foreground"
                        : "border-transparent bg-transparent hover:bg-muted/60",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {item.title}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {item.projectName}
                          </span>
                          {item.archived ? (
                            <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              已归档
                            </span>
                          ) : null}
                        </div>

                        {item.reason ? (
                          <div className="mt-1 flex items-start gap-1.5 text-xs text-foreground/90">
                            <SparklesGlyph className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                            <span className="line-clamp-2">{item.reason}</span>
                          </div>
                        ) : null}

                        {item.snippet ? (
                          <div className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
                            {item.snippetRole && item.snippetRole !== "title" ? (
                              <span className="mt-0.5 shrink-0 rounded bg-muted px-1 text-[10px] font-medium text-muted-foreground">
                                {item.snippetRole === "user" ? "我" : "AI"}
                              </span>
                            ) : null}
                            <span className="line-clamp-2">{item.snippet}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          {item.matchSource === "ai" && item.score > 0 ? (
                            <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                              {item.score}%
                            </span>
                          ) : null}
                          <span>{formatRelativeTime(item.updatedAt)}</span>
                        </div>

                        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-aria-selected:opacity-100">
                          <button
                            type="button"
                            title="在分屏中打开"
                            aria-label={`分屏打开 ${item.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openThreadResult(item, true);
                            }}
                            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <Icon name="Columns2" className="size-3" />
                            分屏
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Keycap Hints */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                ↵
              </kbd>
              {enterRunsAi ? "AI 语义检索" : "打开会话"}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                ⌘↵
              </kbd>
              分屏打开
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                ↑↓
              </kbd>
              选择
            </span>
            {hasQuery && !enterRunsAi ? (
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                  ⇧↵
                </kbd>
                重跑 AI
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {response ? (
              <span>
                {response.mode === "ai"
                  ? response.aiMeta?.cached
                    ? "AI · 缓存命中"
                    : `AI · ${(response.tookMs / 1000).toFixed(1)}s (${response.aiMeta?.candidateCount ?? 0} 候选)`
                  : response.mode === "local"
                    ? `本地 · ${response.tookMs}ms`
                    : null}
              </span>
            ) : null}
            {openShortcut ? (
              <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                {openShortcut.label}
              </kbd>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
