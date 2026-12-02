"use client";

import * as React from "react";
import Link from "next/link";
import { Clock, Copy, Radio, RefreshCw } from "lucide-react";

import { subscribeFacebookWebhookAction } from "@/app/settings/facebook-actions";
import { useToast } from "@/components/providers/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/**
 * Kết nối Facebook cấp hệ thống: báo trạng thái token / ad account / Messenger Webhook và cấu hình tự động đồng bộ.
 */
export function FacebookSyncPanel({
  tokenConfigured,
  insightsConfigured,
  webhookVerifyConfigured = false,
  webhookSecretConfigured = false,
  isAdmin,
}: {
  tokenConfigured: boolean;
  insightsConfigured: boolean;
  webhookVerifyConfigured?: boolean;
  webhookSecretConfigured?: boolean;
  dbConfigured?: boolean;
  isAdmin: boolean;
}) {
  const toast = useToast();
  const [syncing, setSyncing] = React.useState(false);
  const [subscribingWebhook, setSubscribingWebhook] = React.useState(false);
  const [autoSyncMinutes, setAutoSyncMinutes] = React.useState<string>(() => {
    if (typeof window === "undefined") return "30";
    return window.localStorage.getItem("semtop_auto_sync_minutes") ?? "30";
  });

  const callbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/webhooks/facebook`
      : "/api/webhooks/facebook";

  const handleAutoSyncChange = (value: string) => {
    setAutoSyncMinutes(value);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("semtop_auto_sync_minutes", value);
    }
    toast.info(
      value === "0"
        ? "Đã tắt tự động đồng bộ"
        : `Đã bật tự động đồng bộ: ${value === "60" ? "1h" : `${value}p`}`,
    );
  };

  const handleFullSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/cron/facebook-sync?kind=all&force=1", {
        method: "POST",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        leads?: { status: string; result?: { imported: number; updated: number }; error?: string };
        insights?: { status: string; result?: { imported: number; updated: number }; error?: string };
      };
      if (!res.ok || !data.ok) {
        toast.error("Đồng bộ thất bại", data.error ?? "Vui lòng kiểm tra cấu hình token.");
        return;
      }
      const leadMsg =
        data.leads?.status === "synced"
          ? `Lead: +${data.leads.result?.imported ?? 0} mới, ${data.leads.result?.updated ?? 0} cập nhật`
          : "Lead: bỏ qua";
      const insightMsg =
        data.insights?.status === "synced"
          ? `Insights: +${data.insights.result?.imported ?? 0} mới, ${data.insights.result?.updated ?? 0} cập nhật`
          : "Insights: bỏ qua";
      toast.success("Đã đồng bộ dữ liệu Facebook", `${leadMsg} · ${insightMsg}`);
    } catch {
      toast.error("Đồng bộ thất bại", "Không kết nối được máy chủ.");
    } finally {
      setSyncing(false);
    }
  };

  const handleSubscribeWebhook = async () => {
    setSubscribingWebhook(true);
    try {
      const res = await subscribeFacebookWebhookAction();
      if (!res.ok) {
        toast.error("Đăng ký Webhook thất bại", res.error);
        return;
      }
      const { subscribed, total, failed } = res.result;
      if (failed.length === 0) {
        toast.success(
          "Đã bật nhận Webhook Messenger",
          `Đã đăng ký thành công cho ${subscribed}/${total} Fanpage đang hoạt động.`,
        );
      } else {
        toast.info(
          `Đã đăng ký ${subscribed}/${total} Fanpage`,
          `Lỗi ${failed.length} trang: ${failed[0]?.error ?? ""}`,
        );
      }
    } catch {
      toast.error("Đăng ký Webhook thất bại", "Không kết nối được máy chủ.");
    } finally {
      setSubscribingWebhook(false);
    }
  };

  const copyCallbackUrl = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(callbackUrl);
    toast.success("Đã sao chép Callback URL", callbackUrl);
  };

  return (
    <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <span className="font-medium text-slate-800">Facebook (Lead Ads, Messenger Webhook &amp; Insights)</span>
        {isAdmin && (
          <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:gap-2">
            <Select value={autoSyncMinutes} onValueChange={handleAutoSyncChange}>
              <SelectTrigger size="sm" className="min-w-0 flex-1 gap-1.5 bg-card px-2.5 text-xs sm:w-[138px] sm:flex-none">
                <Clock className="size-3.5 shrink-0 text-primary" />
                <SelectValue placeholder="Tự động" />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="0" className="text-xs">
                  Tự động: Tắt
                </SelectItem>
                <SelectItem value="15" className="text-xs">
                  Tự động: 15p
                </SelectItem>
                <SelectItem value="30" className="text-xs">
                  Tự động: 30p
                </SelectItem>
                <SelectItem value="60" className="text-xs">
                  Tự động: 1h
                </SelectItem>
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1.5 bg-card px-2.5 text-xs max-md:h-9 max-md:rounded-lg sm:px-3"
              disabled={syncing || !tokenConfigured}
              onClick={() => void handleFullSync()}
            >
              <RefreshCw className={cn("size-3.5 shrink-0", syncing && "animate-spin")} />
              <span className="max-sm:hidden">{syncing ? "Đang đồng bộ…" : "Đồng bộ toàn bộ ngay"}</span>
              <span className="sm:hidden">{syncing ? "Đang tải…" : "Đồng bộ ngay"}</span>
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-2 text-xs sm:text-[13px]">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="min-w-0 break-all text-muted-foreground">Access token (FACEBOOK_ACCESS_TOKEN)</span>
          <Badge variant={tokenConfigured ? "success" : "warning"}>
            {tokenConfigured ? "Đã cấu hình" : "Thiếu token"}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="min-w-0 break-all text-muted-foreground">Ad account (FACEBOOK_AD_ACCOUNT_ID)</span>
          <Badge variant={insightsConfigured ? "success" : "warning"}>
            {insightsConfigured ? "Đã cấu hình" : "Thiếu"}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="min-w-0 break-all text-muted-foreground">
            Messenger Webhook (VERIFY_TOKEN &amp; APP_SECRET)
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={webhookVerifyConfigured ? "success" : "warning"}>
              {webhookVerifyConfigured ? "Verify Token: OK" : "Thiếu Verify Token"}
            </Badge>
            <Badge variant={webhookSecretConfigured ? "success" : "warning"}>
              {webhookSecretConfigured ? "App Secret: OK" : "Thiếu App Secret"}
            </Badge>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-muted-foreground">Webhook Callback URL</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <code className="max-w-full break-all rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
              {callbackUrl}
            </code>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px]"
              onClick={copyCallbackUrl}
            >
              <Copy className="size-3" />
              <span>Sao chép</span>
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-muted-foreground">Endpoint Cron tự động (Server)</span>
          <code className="max-w-full break-words rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
            Lead: 15 phút/lần · Insights: 30 phút/lần (24/7)
          </code>
        </div>
      </div>

      {isAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <span className="text-xs text-muted-foreground">
            Sau khi xác minh URL Webhook trên Meta App, bấm nút bên phải để kích hoạt nhận sự kiện tin nhắn quảng cáo cho toàn bộ Fanpage.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 gap-1.5 bg-card px-3 text-xs"
            disabled={subscribingWebhook || !tokenConfigured}
            onClick={() => void handleSubscribeWebhook()}
          >
            <Radio className={cn("size-3.5 shrink-0 text-primary", subscribingWebhook && "animate-pulse")} />
            <span>
              {subscribingWebhook
                ? "Đang đăng ký Fanpage…"
                : "Kích hoạt Webhook cho các Fanpage"}
            </span>
          </Button>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Hệ thống hỗ trợ nhận nguồn bài quảng cáo Messenger tức thì qua Webhook và đồng bộ định kỳ qua Cron Server. Cấu hình Fanpage theo từng dự án tại{" "}
        <Link href="/projects" className="font-medium text-primary underline-offset-2 hover:underline">
          Dự án → chi tiết → tab Fanpage
        </Link>
        {" · "}
        <Link href="/privacy" target="_blank" className="font-medium text-primary underline-offset-2 hover:underline">
          Trang Chính sách quyền riêng tư (/privacy)
        </Link>
        .
      </p>

      {!isAdmin && (
        <p className="text-xs text-muted-foreground">Chỉ super admin mới quản lý đồng bộ.</p>
      )}
    </div>
  );
}
