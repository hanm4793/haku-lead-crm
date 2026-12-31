"use client";

import * as React from "react";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  React.useEffect(() => {
    console.error("[GlobalError]", error);
  }, [error]);

  return (
    <html lang="vi">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "16px",
          backgroundColor: "#f8fafc",
          color: "#0f172a",
          fontFamily:
            "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <title>Sự cố máy chủ — SEMTOP CRM</title>
        <div
          style={{
            width: "100%",
            maxWidth: "440px",
            backgroundColor: "#ffffff",
            border: "1px solid #e2e8f0",
            borderRadius: "12px",
            padding: "24px",
            boxShadow: "0 1px 2px rgba(15, 23, 42, 0.05)",
          }}
        >
          <h1 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>
            Hệ thống tạm thời gián đoạn
          </h1>
          <p
            style={{
              marginTop: "8px",
              marginBottom: 0,
              fontSize: "13px",
              lineHeight: 1.6,
              color: "#475569",
            }}
          >
            Máy chủ gặp lỗi khi tải dữ liệu (có thể do cơ sở dữ liệu chạm hạn mức hoặc mất kết nối tạm thời). Vui lòng thử tải lại trang.
          </p>
          {error.digest && (
            <p
              style={{
                marginTop: "8px",
                marginBottom: 0,
                fontSize: "11px",
                fontFamily: "monospace",
                color: "#64748b",
              }}
            >
              Mã lỗi: {error.digest}
            </p>
          )}
          <div style={{ marginTop: "20px", display: "flex", gap: "10px" }}>
            <button
              type="button"
              onClick={() => retry()}
              style={{
                height: "36px",
                padding: "0 16px",
                borderRadius: "8px",
                border: "none",
                backgroundColor: "#102a6b",
                color: "#ffffff",
                fontSize: "13px",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Tải lại trang
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
