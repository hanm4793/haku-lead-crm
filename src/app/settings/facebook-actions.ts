"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  canBackfillFacebookMessages,
  canManageFacebookWebhook,
  canManageSettings,
} from "@/lib/auth/roles";
import { getScopedViewer } from "@/lib/auth/viewer";
import {
  syncFacebookInsights,
  type SyncInsightsResult,
} from "@/lib/facebook/sync-insights";
import {
  backfillFacebookMessagesBatch,
  MAX_FACEBOOK_LOOKBACK_DAYS,
  syncFacebookLeads,
  type BackfillMessagesBatchResult,
  type SyncLeadsResult,
} from "@/lib/facebook/sync-leads";
import {
  subscribeFacebookPagesWebhook,
  type SubscribeWebhookPagesResult,
} from "@/lib/facebook/webhook";

export type SyncFacebookLeadsActionResult =
  | { ok: true; result: SyncLeadsResult }
  | { ok: false; error: string };

export type SyncFacebookInsightsActionResult =
  | { ok: true; result: SyncInsightsResult }
  | { ok: false; error: string };

export type PurgeSampleLeadsActionResult =
  | { ok: true; deleted: number }
  | { ok: false; error: string };

export type SubscribeFacebookWebhookActionResult =
  | { ok: true; result: SubscribeWebhookPagesResult }
  | { ok: false; error: string };

async function requireAdmin(): Promise<{ error: string } | { viewer: NonNullable<Awaited<ReturnType<typeof getScopedViewer>>> }> {
  const viewer = await getScopedViewer();
  if (!viewer) return { error: "Phiên đăng nhập đã hết hạn." };
  if (!canManageSettings(viewer.role)) return { error: "Chỉ super admin mới đồng bộ dữ liệu Facebook." };
  return { viewer };
}

const scopeSchema = z.object({ projectId: z.string().uuid().optional() }).optional();

function parseScope(input: unknown): string | undefined | null {
  const parsed = scopeSchema.safeParse(input);
  return parsed.success ? parsed.data?.projectId : null;
}

function revalidateFacebookPages(projectId?: string) {
  revalidatePath("/leads");
  revalidatePath("/settings");
  revalidatePath("/projects");
  if (projectId) revalidatePath(`/projects/${projectId}`);
}

/** Truyền `projectId` để chỉ đồng bộ các fanpage đang bật của dự án đó. */
export async function syncFacebookLeadsAction(input?: {
  projectId?: string;
}): Promise<SyncFacebookLeadsActionResult> {
  const gate = await requireAdmin();
  if ("error" in gate) return { ok: false, error: gate.error };
  const projectId = parseScope(input);
  if (projectId === null) return { ok: false, error: "Project không hợp lệ." };

  try {
    const result = await syncFacebookLeads({ projectId });
    revalidateFacebookPages(projectId);
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Đồng bộ Facebook thất bại.",
    };
  }
}

/** Đồng bộ cả ad account (Meta không cho lọc insights theo fanpage). */
export async function syncFacebookInsightsAction(): Promise<SyncFacebookInsightsActionResult> {
  const gate = await requireAdmin();
  if ("error" in gate) return { ok: false, error: gate.error };

  try {
    const result = await syncFacebookInsights();
    revalidatePath("/marketing");
    revalidatePath("/settings");
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Đồng bộ Insights thất bại.",
    };
  }
}

export async function purgeSampleLeadsAction(): Promise<PurgeSampleLeadsActionResult> {
  const gate = await requireAdmin();
  if ("error" in gate) return { ok: false, error: gate.error };

  return {
    ok: false,
    error: "Tính năng xóa lead mẫu đã bị vô hiệu hóa để bảo vệ dữ liệu.",
  };
}

/** Đăng ký nhận sự kiện Messenger Webhook (`messages`, `messaging_referrals`) cho tất cả Fanpage đang bật. */
export async function subscribeFacebookWebhookAction(input?: {
  projectId?: string;
}): Promise<SubscribeFacebookWebhookActionResult> {
  const viewer = await getScopedViewer();
  if (!viewer) return { ok: false, error: "Phiên đăng nhập đã hết hạn." };
  if (!canManageFacebookWebhook(viewer.role)) {
    return { ok: false, error: "Chỉ super admin mới quản lý kết nối Webhook Facebook." };
  }
  const projectId = parseScope(input);
  if (projectId === null) return { ok: false, error: "Project không hợp lệ." };

  try {
    const result = await subscribeFacebookPagesWebhook({ projectId });
    revalidateFacebookPages(projectId);
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Đăng ký Webhook cho Fanpage thất bại.",
    };
  }
}

export type BackfillFacebookMessagesActionResult =
  | { ok: true; result: BackfillMessagesBatchResult }
  | { ok: false; error: string };

const backfillInputSchema = z
  .object({
    projectId: z.string().uuid().optional(),
    cursors: z.record(z.string(), z.string().nullable()).optional(),
    pagesPerStep: z.number().int().min(1).max(6).optional(),
    sinceDays: z.number().int().min(1).max(MAX_FACEBOOK_LOOKBACK_DAYS).nullable().optional(),
    runId: z.string().uuid().optional(),
  })
  .optional();

/** Quét vét lịch sử hộp thư tin nhắn cũ trên Fanpage theo từng đợt an toàn (không timeout). */
export async function backfillFacebookMessagesBatchAction(input?: {
  projectId?: string;
  cursors?: Record<string, string | null>;
  pagesPerStep?: number;
  sinceDays?: number | null;
  runId?: string;
}): Promise<BackfillFacebookMessagesActionResult> {
  const viewer = await getScopedViewer();
  if (!viewer) return { ok: false, error: "Phiên đăng nhập đã hết hạn." };
  if (!canBackfillFacebookMessages(viewer.role)) {
    return { ok: false, error: "Chỉ super admin mới quét được lịch sử hộp thư Facebook." };
  }

  const parsed = backfillInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Tham số quét lịch sử không hợp lệ." };
  }

  try {
    const result = await backfillFacebookMessagesBatch(parsed.data);
    if (result.done || result.imported > 0) {
      revalidateFacebookPages(parsed.data?.projectId);
    }
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Quét lịch sử hộp thư thất bại.",
    };
  }
}

