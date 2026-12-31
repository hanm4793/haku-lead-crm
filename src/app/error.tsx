"use client";

import * as React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const [retrying, setRetrying] = React.useState(false);

  React.useEffect(() => {
    console.error("[AppError]", error);
  }, [error]);

  const handleRetry = () => {
    setRetrying(true);
    React.startTransition(() => {
      retry();
      setRetrying(false);
    });
  };

  return (
    <div className="flex min-h-[60dvh] items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-foreground">Không thể tải trang này</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          Đã xảy ra lỗi từ phía máy chủ khi xử lý yêu cầu. Vui lòng thử tải lại; nếu sự cố tiếp diễn, hãy kiểm tra trạng thái kết nối cơ sở dữ liệu.
        </p>
        {error.digest && (
          <p className="mt-2 font-mono text-[11px] text-muted-foreground/80">
            Mã tham chiếu: {error.digest}
          </p>
        )}
        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <RefreshCw className={retrying ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            Thử lại
          </button>
        </div>
      </div>
    </div>
  );
}
