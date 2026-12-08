"use client";

import * as React from "react";
import { History, Loader2, RefreshCw, Square } from "lucide-react";
import { useRouter } from "next/navigation";

import {
  backfillFacebookMessagesBatchAction,
  syncFacebookLeadsAction,
} from "@/app/settings/facebook-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/providers/toast-provider";

export type LastSyncInfo = { at: string; status: string; message: string | null } | null;

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
}

function formatDateOnly(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("vi-VN");
}

function LastSync({ label, sync }: { label: string; sync: LastSyncInfo }) {
  if (!sync) return <span className="text-muted-foreground">{label}: chưa đồng bộ</span>;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1.5 text-muted-foreground"
      title={sync.message ?? undefined}
    >
      {label}:
      <span className="font-medium tabular-nums text-slate-700" suppressHydrationWarning>
        {formatTime(sync.at)}
      </span>
      <Badge variant={sync.status === "ok" ? "success" : "danger"}>
        {sync.status === "ok" ? "Thành công" : "Lỗi"}
      </Badge>
    </span>
  );
}

type BackfillProgress = {
  scanned: number;
  imported: number;
  updated: number;
  oldestIso: string | null;
};

/**
 * Đồng bộ lead của riêng dự án: chỉ quét các fanpage đang bật của dự án.
 * Hỗ trợ thêm nút "Quét lịch sử hộp thư cũ" chạy từng đợt an toàn (không timeout).
 */
export function ProjectFacebookSync({
  projectId,
  tokenConfigured,
  activePageCount,
  lastLeadSync,
}: {
  projectId: string;
  tokenConfigured: boolean;
  activePageCount: number;
  lastLeadSync: LastSyncInfo;
}) {
  const router = useRouter();
  const toast = useToast();
  const [running, setRunning] = React.useState(false);
  const [backfilling, setBackfilling] = React.useState(false);
  const [progress, setProgress] = React.useState<BackfillProgress | null>(null);
  const stopRef = React.useRef(false);

  const run = async () => {
    setRunning(true);
    try {
      const outcome = await syncFacebookLeadsAction({ projectId });
      if (!outcome.ok) {
        toast.error("Đồng bộ lead thất bại", outcome.error);
        return;
      }
      const { imported, updated, skipped, errors, message, warnings } = outcome.result;
      const detail = `${message} (mới: ${imported}, cập nhật: ${updated}, bỏ qua: ${skipped}, lỗi: ${errors})`;
      if (errors > 0 || (warnings && warnings.length > 0)) {
        toast.warning("Đã đồng bộ lead (có lưu ý)", detail);
      } else {
        toast.success("Đã đồng bộ lead (Form + Tin nhắn + Comment)", detail);
      }
      router.refresh();
    } finally {
      setRunning(false);
    }
  };

  const runBackfill = async () => {
    stopRef.current = false;
    setBackfilling(true);
    setProgress({ scanned: 0, imported: 0, updated: 0, oldestIso: null });

    let cursors: Record<string, string | null> | undefined = undefined;
    let runId: string | undefined = undefined;
    let totalScanned = 0;
    let totalImported = 0;
    let totalUpdated = 0;

    try {
      while (!stopRef.current) {
        const outcome = await backfillFacebookMessagesBatchAction({
          projectId,
          cursors,
          pagesPerStep: 1,
          runId,
        });
        if (!outcome.ok) {
          toast.error("Quét lịch sử hộp thư dừng lại", outcome.error);
          break;
        }

        const res = outcome.result;
        runId = res.runId;
        cursors = res.nextCursors;
        totalScanned += res.scannedConversations;
        totalImported += res.imported;
        totalUpdated += res.updated;

        setProgress({
          scanned: totalScanned,
          imported: totalImported,
          updated: totalUpdated,
          oldestIso: res.oldestUpdatedAt,
        });

        if (res.done) {
          toast.success(
            "Đã quét xong toàn bộ lịch sử hộp thư",
            `Đã quét ${totalScanned.toLocaleString("vi-VN")} hội thoại · +${totalImported} lead mới · ${totalUpdated} cập nhật.`,
          );
          break;
        }
      }

      if (stopRef.current) {
        toast.info(
          "Đã tạm dừng quét lịch sử",
          `Đã lưu an toàn +${totalImported} lead mới (${totalScanned.toLocaleString("vi-VN")} hội thoại đã quét).`,
        );
      }
      router.refresh();
    } catch {
      toast.error("Quét lịch sử gián đoạn", "Các lead tìm thấy ở đợt trước đã được lưu an toàn.");
      router.refresh();
    } finally {
      setBackfilling(false);
    }
  };

  const stopBackfill = () => {
    stopRef.current = true;
  };

  const oldestDateLabel = formatDateOnly(progress?.oldestIso ?? null);

  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-[13px] shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-800">
          Đồng bộ lead Facebook (Form · Tin nhắn · Comment)
        </span>
        <Badge variant={tokenConfigured ? "success" : "warning"}>
          {tokenConfigured ? "Token OK" : "Thiếu token"}
        </Badge>

        <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
          {backfilling ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="touch-manipulation gap-1.5"
              onClick={stopBackfill}
            >
              <Square className="size-3 fill-current text-destructive" />
              <span>Dừng quét</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="touch-manipulation gap-1.5"
              disabled={running || !tokenConfigured || activePageCount === 0}
              title={
                activePageCount === 0
                  ? "Dự án chưa có fanpage đang bật"
                  : "Lật trang quét tin nhắn cũ (tối đa 5 năm gần nhất) trong hộp thư Fanpage theo từng đợt"
              }
              onClick={() => void runBackfill()}
            >
              <History className="size-3.5 text-primary" />
              <span>Quét lịch sử hộp thư cũ</span>
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            className="touch-manipulation gap-1.5"
            disabled={running || backfilling || !tokenConfigured || activePageCount === 0}
            title={activePageCount === 0 ? "Dự án chưa có fanpage đang bật" : undefined}
            onClick={() => void run()}
          >
            {running ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            <span>Đồng bộ lead</span>
          </Button>
        </div>
      </div>

      {progress && (backfilling || progress.scanned > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-xs text-slate-700 tabular-nums">
          {backfilling && <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />}
          <span className="font-medium text-slate-800">
            {backfilling ? "Đang quét lịch sử hộp thư:" : "Kết quả quét lịch sử vừa chạy:"}
          </span>
          <span>
            Đã duyệt <strong>{progress.scanned.toLocaleString("vi-VN")}</strong> hội thoại
          </span>
          <span>·</span>
          <span className="font-semibold text-emerald-700">+{progress.imported} lead mới</span>
          <span>·</span>
          <span>{progress.updated} cập nhật</span>
          {oldestDateLabel && (
            <>
              <span>·</span>
              <span className="text-muted-foreground">tới mốc {oldestDateLabel}</span>
            </>
          )}
        </div>
      )}

      <div className="space-y-1 text-[12px]">
        <LastSync label="Lần đồng bộ gần nhất" sync={lastLeadSync} />
        {lastLeadSync?.message && (
          <p className="text-[11px] text-muted-foreground">{lastLeadSync.message}</p>
        )}
      </div>
    </div>
  );
}
