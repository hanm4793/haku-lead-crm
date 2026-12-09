import { and, eq, sql } from "drizzle-orm";

import { CATEGORY_LONG_LABEL, CHANNEL_LABEL, CONTACT_STATUS_LABEL } from "@/lib/constants";
import type { Db } from "@/lib/db/client";
import { leadTouchpoints, metaAdInsights } from "@/lib/db/schema";
import type { ChannelDetail, ContactStatus, LeadCategory } from "@/lib/types";

/** Khoảng cách tối thiểu 5 phút để phân biệt khách gửi tiếp tin nhắn trong cùng 1 phiên mới tạo với khách cũ quay lại. */
export const REENGAGE_MIN_GAP_MS = 5 * 60 * 1000;

/** Chỉ reset trạng thái chăm sóc trên luồng đồng bộ định kỳ nếu sự kiện tương tác mới diễn ra trong vòng 72 giờ gần đây (tránh quét bù lịch sử cũ làm mất trạng thái Sale đã chăm). */
export const SYNC_REENGAGE_RECENCY_WINDOW_MS = 72 * 60 * 60 * 1000;

export interface ResolvedTouchpointAdMeta {
  adAccountId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adContent: string | null;
}

const adMetaCache = new Map<string, { value: ResolvedTouchpointAdMeta; expiresAt: number }>();
const AD_META_CACHE_TTL_MS = 5 * 60 * 1000;

export async function resolveTouchpointAdMeta(
  db: Db,
  input: {
    facebookAdId?: string | null;
    facebookCampaignId?: string | null;
    campaignName?: string | null;
    adContent?: string | null;
  },
): Promise<ResolvedTouchpointAdMeta> {
  const adId = input.facebookAdId?.trim() || null;
  let campaignId = input.facebookCampaignId?.trim() || null;
  let campaignName = input.campaignName?.trim() || null;
  let adContent = input.adContent?.trim() || null;
  let adAccountId: string | null = null;

  if (!adId && !campaignId) {
    return { adAccountId, campaignId, campaignName, adContent };
  }

  const cacheKey = `${adId ?? ""}::${campaignId ?? ""}`;
  const now = Date.now();
  const cached = adMetaCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      adAccountId: cached.value.adAccountId,
      campaignId: campaignId ?? cached.value.campaignId,
      campaignName: campaignName ?? cached.value.campaignName,
      adContent: adContent ?? cached.value.adContent,
    };
  }

  try {
    if (adId) {
      const [adRow] = await db
        .select({
          adAccountId: sql<string | null>`max(${metaAdInsights.adAccountId})`,
          campaignId: sql<string | null>`max(${metaAdInsights.campaignId})`,
          campaignName: sql<string | null>`max(${metaAdInsights.campaignName})`,
          adName: sql<string | null>`max(${metaAdInsights.objectName})`,
        })
        .from(metaAdInsights)
        .where(and(eq(metaAdInsights.level, "ad"), eq(metaAdInsights.objectId, adId)));

      if (adRow) {
        adAccountId = adRow.adAccountId ?? null;
        if (!campaignId && adRow.campaignId) campaignId = adRow.campaignId;
        if (!campaignName && adRow.campaignName) campaignName = adRow.campaignName;
        if (!adContent && adRow.adName) adContent = adRow.adName;
      }
    }

    if ((!adAccountId || !campaignName) && campaignId) {
      const [campRow] = await db
        .select({
          adAccountId: sql<string | null>`max(${metaAdInsights.adAccountId})`,
          campaignName: sql<string | null>`max(${metaAdInsights.objectName})`,
        })
        .from(metaAdInsights)
        .where(
          and(
            eq(metaAdInsights.level, "campaign"),
            eq(metaAdInsights.objectId, campaignId),
          ),
        );

      if (campRow) {
        if (!adAccountId && campRow.adAccountId) adAccountId = campRow.adAccountId;
        if (!campaignName && campRow.campaignName) campaignName = campRow.campaignName;
      }
    }
  } catch {
    // Không chặn luồng lưu lead nếu bảng meta_ad_insights chưa đồng bộ hoặc đang dùng mock trong unit test.
  }

  const resolved: ResolvedTouchpointAdMeta = {
    adAccountId,
    campaignId,
    campaignName,
    adContent,
  };
  adMetaCache.set(cacheKey, { value: resolved, expiresAt: now + AD_META_CACHE_TTL_MS });
  return resolved;
}

export interface RecordTouchpointInput {
  leadId: string;
  touchpointKey: string;
  channelDetail: ChannelDetail;
  facebookPageId?: string | null;
  facebookLeadId?: string | null;
  facebookFormId?: string | null;
  facebookCampaignId?: string | null;
  campaignName?: string | null;
  facebookAdsetId?: string | null;
  facebookAdId?: string | null;
  adContent?: string | null;
  adAccountId?: string | null;
  postUrl?: string | null;
  rawMessage?: string | null;
  touchedAt?: Date | null;
}

/**
 * Ghi nhận 1 điểm chạm quảng cáo / chiến dịch cho Lead.
 * Trả về `inserted: true` nếu đây là sự kiện tương tác mới chưa từng được ghi nhận trước đó.
 */
export async function recordLeadTouchpoint(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dbOrTx: Pick<Db, "insert" | "update"> | any,
  input: RecordTouchpointInput,
): Promise<{ inserted: boolean }> {
  if (!dbOrTx || typeof dbOrTx.insert !== "function") {
    return { inserted: false };
  }

  const touchedAt =
    input.touchedAt && !Number.isNaN(input.touchedAt.getTime()) ? input.touchedAt : new Date();

  try {
    const insertBuilder = dbOrTx.insert(leadTouchpoints).values({
      leadId: input.leadId,
      touchpointKey: input.touchpointKey,
      channelDetail: input.channelDetail,
      facebookPageId: input.facebookPageId ?? null,
      facebookLeadId: input.facebookLeadId ?? null,
      facebookFormId: input.facebookFormId ?? null,
      facebookCampaignId: input.facebookCampaignId ?? null,
      campaignName: input.campaignName ?? null,
      facebookAdsetId: input.facebookAdsetId ?? null,
      facebookAdId: input.facebookAdId ?? null,
      adContent: input.adContent ?? null,
      adAccountId: input.adAccountId ?? null,
      postUrl: input.postUrl ?? null,
      rawMessage: input.rawMessage ? input.rawMessage.slice(0, 500) : null,
      touchedAt,
    });

    if (typeof insertBuilder?.onConflictDoNothing !== "function") {
      return { inserted: false };
    }

    const conflictBuilder = insertBuilder.onConflictDoNothing({
      target: [leadTouchpoints.leadId, leadTouchpoints.touchpointKey],
    });
    const insertedRows =
      typeof conflictBuilder?.returning === "function"
        ? await conflictBuilder.returning({ id: leadTouchpoints.id })
        : [];

    if (Array.isArray(insertedRows) && insertedRows.length > 0) {
      return { inserted: true };
    }

    // Nếu điểm chạm đã tồn tại nhưng đợt đồng bộ này tra thêm được TKQC / tên chiến dịch / tiêu đề QC thì làm giàu thêm
    if (
      (input.adAccountId || input.campaignName || input.adContent || input.facebookCampaignId || input.facebookAdId) &&
      typeof dbOrTx.update === "function"
    ) {
      await dbOrTx
        .update(leadTouchpoints)
        .set({
          ...(input.adAccountId
            ? { adAccountId: sql`coalesce(${leadTouchpoints.adAccountId}, ${input.adAccountId})` }
            : {}),
          ...(input.facebookCampaignId
            ? { facebookCampaignId: sql`coalesce(${leadTouchpoints.facebookCampaignId}, ${input.facebookCampaignId})` }
            : {}),
          ...(input.campaignName
            ? { campaignName: sql`coalesce(${leadTouchpoints.campaignName}, ${input.campaignName})` }
            : {}),
          ...(input.facebookAdId
            ? { facebookAdId: sql`coalesce(${leadTouchpoints.facebookAdId}, ${input.facebookAdId})` }
            : {}),
          ...(input.adContent
            ? { adContent: sql`coalesce(${leadTouchpoints.adContent}, ${input.adContent})` }
            : {}),
        })
        .where(
          and(
            eq(leadTouchpoints.leadId, input.leadId),
            eq(leadTouchpoints.touchpointKey, input.touchpointKey),
          ),
        )
        .catch(() => {});
    }

    return { inserted: false };
  } catch {
    return { inserted: false };
  }
}

export interface ReengagementEvaluationInput {
  isNewTouchpoint: boolean;
  isOnlyFormEcho?: boolean;
  /** Sự kiện real-time từ Webhook luôn là tương tác mới tức thời; từ Sync thì kiểm tra thêm ngưỡng thời gian gần đây. */
  isRealtimeWebhook?: boolean;
  touchedAt: Date | undefined;
  now?: Date;
  existing: {
    createdAt?: Date | null;
    lastAdTouchAt?: Date | null;
    lastContactAt?: Date | null;
  };
}

/**
 * Quyết định xem điểm chạm trên Lead đã tồn tại có phải là một lần "Khách cũ quay lại để lại SĐT mới"
 * để reset trạng thái về Đăng ký mới (`CHUA_LIEN_HE` + `CHUA_PHAN_LOAI`) và báo chuông cho Sale hay không.
 */
export function shouldTriggerLeadReengagement(input: ReengagementEvaluationInput): boolean {
  if (!input.isNewTouchpoint || input.isOnlyFormEcho) return false;
  if (!input.touchedAt || Number.isNaN(input.touchedAt.getTime())) return false;

  const touchedMs = input.touchedAt.getTime();
  const nowMs = (input.now ?? new Date()).getTime();

  if (!input.isRealtimeWebhook && nowMs - touchedMs > SYNC_REENGAGE_RECENCY_WINDOW_MS) {
    return false;
  }

  const baselineMs = Math.max(
    input.existing.createdAt?.getTime() ?? 0,
    input.existing.lastAdTouchAt?.getTime() ?? 0,
    input.existing.lastContactAt?.getTime() ?? 0,
  );

  if (baselineMs <= 0) return false;
  return touchedMs - baselineMs >= REENGAGE_MIN_GAP_MS;
}

export function buildReengagementActivityMessage(params: {
  channelDetail: ChannelDetail;
  campaignName?: string | null;
  adContent?: string | null;
  previousContactStatus?: ContactStatus | null;
  previousCategory?: LeadCategory | null;
}): string {
  const channelLabel = CHANNEL_LABEL[params.channelDetail] ?? params.channelDetail;
  const campaignPart = params.campaignName
    ? ` từ chiến dịch «${params.campaignName}»`
    : params.adContent
      ? ` từ quảng cáo «${params.adContent}»`
      : "";

  const prevParts: string[] = [];
  if (params.previousContactStatus) {
    prevParts.push(CONTACT_STATUS_LABEL[params.previousContactStatus] ?? params.previousContactStatus);
  }
  if (params.previousCategory) {
    prevParts.push(CATEGORY_LONG_LABEL[params.previousCategory] ?? params.previousCategory);
  }
  const prevSummary = prevParts.length > 0 ? ` từ «${prevParts.join(" · ")}»` : "";

  return `Khách cũ để lại SĐT lại qua ${channelLabel}${campaignPart} — tự động chuyển trạng thái${prevSummary} về đăng ký mới (Chưa liên hệ · Chưa phân loại).`;
}
