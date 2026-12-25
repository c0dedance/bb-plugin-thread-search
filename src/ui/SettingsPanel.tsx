import { useCallback, useEffect, useState } from "react";
import {
  experimental_useCommandShortcut,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { IndexStatus, rpcContract } from "../../server";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { overlayStore } from "./overlay-store";

export function SettingsPanel() {
  const rpc = useRpc<typeof rpcContract>();
  const shortcut = experimental_useCommandShortcut("open-search");
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(() => {
    rpc
      .call("index_status")
      .then((next) => {
        setStatus(next);
        setBusy(next.indexing);
      })
      .catch(() => {
        // Ignore transient errors
      });
  }, [rpc]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useRealtime("index-updated", loadStatus);

  const runSync = async (force: boolean) => {
    setBusy(true);
    try {
      const next = await rpc.call("index_sync", { force });
      setStatus(next);
      toast.success(
        force
          ? `已全量重建 ${next.totalThreads} 个会话索引`
          : `已同步 ${next.totalThreads} 个会话索引`,
      );
    } catch (err) {
      toast.error(
        `同步索引失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="font-medium text-foreground">本地会话索引状态</div>
          <div className="text-xs text-muted-foreground">
            {status
              ? `已索引 ${status.totalThreads} 个会话（活跃 ${status.activeThreads} · 归档 ${status.archivedThreads}），共 ${status.messageCount} 条消息，覆盖 ${status.projects.length} 个项目`
              : "正在读取索引状态…"}
          </div>
          {status?.lastIndexedAt ? (
            <div className="text-xs text-muted-foreground">
              最近同步：{new Date(status.lastIndexedAt).toLocaleString()}
            </div>
          ) : null}
          {status?.lastError ? (
            <div className="text-xs text-destructive">
              最近错误：{status.lastError}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => overlayStore.open()}
          >
            <Icon name="Sparkles" className="size-3.5" />
            打开搜索浮窗
            {shortcut ? (
              <kbd className="ml-1 rounded border border-border bg-muted px-1 text-[10px] font-mono text-muted-foreground">
                {shortcut.label}
              </kbd>
            ) : null}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void runSync(false)}
          >
            <Icon
              name="RefreshCw"
              className={cn("size-3.5", busy && "animate-spin")}
            />
            增量同步
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void runSync(true)}
          >
            全量重建
          </Button>
        </div>
      </div>
    </div>
  );
}
