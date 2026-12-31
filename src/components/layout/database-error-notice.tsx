"use client";

import * as React from "react";
import { AlertTriangle, Database, RefreshCw } from "lucide-react";

import type { DatabaseErrorKind } from "@/lib/db/client";

export function DatabaseErrorNotice({ kind }: { kind: DatabaseErrorKind }) {
  const [reloading, setReloading] = React.useState(false);

  const handleReload = () => {
    setReloading(true);
    window.location.reload();
  };

  const isQuota = kind === "quota_exceeded";

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600">
          {isQuota ? <Database className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
        </div>

        <h1 className="text-base font-semibold text-foreground">
          {isQuota
            ? "Cơ sở dữ liệu đã chạm hạn mức gói hiện tại"
            : "Tạm thời không kết nối được cơ sở dữ liệu"}
        </h1>

        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
          {isQuota
            ? "Hệ thống Postgres (Neon) đang tạm khóa truy vấn do vượt hạn mức sử dụng trong kỳ (mã lỗi 53000 — Quota Exceeded). Quản trị viên vui lòng nâng cấp gói hoặc mở hạn mức trên Vercel Storage / Neon Console rồi tải lại trang."
            : "Kết nối tới máy chủ cơ sở dữ liệu đang bị gián đoạn tạm thời. Vui lòng đợi vài giây rồi thử tải lại trang."}
        </p>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleReload}
            disabled={reloading}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <RefreshCw className={reloading ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {reloading ? "Đang tải lại..." : "Tải lại trang"}
          </button>
        </div>
      </div>
    </div>
  );
}
