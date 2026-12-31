import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

/**
 * Dev server của Next hot-reload liên tục, mỗi lần reload mà mở pool mới thì
 * Supabase sẽ hết slot kết nối rất nhanh. Giữ pool trên globalThis để sống sót
 * qua các lần reload.
 */
const globalForDb = globalThis as unknown as {
  __crmSql?: ReturnType<typeof postgres>;
  __crmDb?: Db;
};

function connectionUrl() {
  // `vercel env pull` đôi khi bọc giá trị trong dấu ngoặc kép.
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) {
    throw new Error(
      "Thiếu DATABASE_URL. Lấy connection string ở Neon/Supabase rồi đặt vào .env.local.",
    );
  }
  return raw.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
}

function createClient() {
  const url = connectionUrl();

  return postgres(url, {
    // Pooler chạy ở transaction mode nên không dùng được prepared
    // statement — bật prepare sẽ lỗi ngay từ truy vấn thứ hai.
    prepare: false,
    // Giữ pool gọn + giải phóng kết nối nhàn rỗi sớm để Neon auto-suspend nhanh, tiết kiệm CU-hours.
    max: 5,
    idle_timeout: 10,
    connect_timeout: 15,
  });
}

export type DatabaseErrorKind = "quota_exceeded" | "unavailable";

export function classifyDatabaseError(err: unknown): DatabaseErrorKind | null {
  if (!err || typeof err !== "object") return null;
  const record = err as { code?: unknown; message?: unknown; cause?: unknown };
  const code = typeof record.code === "string" ? record.code : "";
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";

  if (
    code === "53000" ||
    code === "53100" ||
    code === "53200" ||
    code === "53300" ||
    code === "53400" ||
    message.includes("exceeded the quota") ||
    message.includes("compute time quota") ||
    message.includes("data transfer quota")
  ) {
    return "quota_exceeded";
  }

  if (
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "CONNECT_TIMEOUT" ||
    code === "57P01" ||
    code === "57P02" ||
    code === "57P03" ||
    code === "08001" ||
    code === "08006" ||
    message.includes("connect_timeout") ||
    message.includes("connection terminated")
  ) {
    return "unavailable";
  }

  if (record.cause) {
    return classifyDatabaseError(record.cause);
  }

  return null;
}

export function getDb(): Db {
  if (!globalForDb.__crmDb) {
    globalForDb.__crmSql = globalForDb.__crmSql ?? createClient();
    globalForDb.__crmDb = drizzle(globalForDb.__crmSql, { schema });
  }
  return globalForDb.__crmDb;
}

export { schema };
