import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";

import { getDb } from "@/lib/db/client";
import {
  activityLogs,
  facebookMessengerReferrals,
  facebookPages,
  leads,
  metaSyncRuns,
} from "@/lib/db/schema";
import { normalizePhone, phoneKey } from "@/lib/leads/phone";

import { getFacebookConfig } from "./env";
import {
  getFacebookPageProjectId,
  resolveActiveFacebookPageIds,
} from "@/lib/db/facebook-pages-repo";
import { getDefaultProject } from "@/lib/db/project-repo";
import { notifyNewFacebookLeads, notifyReturningLeadReengaged } from "@/lib/push/web-push";
import { FacebookGraphError, graphGet, graphGetAllData } from "./graph-client";
import {
  buildReengagementActivityMessage,
  recordLeadTouchpoint,
  resolveTouchpointAdMeta,
  shouldTriggerLeadReengagement,
} from "./touchpoints";
import {
  extractAdCreativeDetails,
  resolveLeadAdContent,
  type AdCreative,
} from "./ad-page";
import {
  extractPhoneFromText,
  mapFacebookCommentLead,
  mapFacebookConversationLead,
  mapFacebookLeadFields,
  type FacebookCommentNode,
  type FacebookConversationMessage,
  type FacebookConversationNode,
  type FacebookFieldDatum,
} from "./map-lead";
import { resolvePageAccessTokens } from "./page-tokens";
import { syncScopeTag } from "./sync-scope";

export interface SyncLeadsResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: number;
  message: string;
  runId: string;
  byChannel?: {
    form: number;
    message: number;
    comment: number;
  };
  warnings?: string[];
}

export interface BackfillMessagesBatchInput {
  projectId?: string;
  /** Danh sách `facebookPageId` cụ thể cần quét (tùy chọn; mặc định lấy toàn bộ page đang bật trong phạm vi). */
  pageIds?: string[];
  /** Con trỏ `after` của từng `pageId`. Truyền `{}` ở đợt đầu; `null` = Fanpage đó đã quét xong toàn bộ lịch sử. */
  cursors?: Record<string, string | null>;
  /** Số trang hội thoại (50 inbox/trang) quét mỗi Fanpage trong 1 đợt. Mặc định 1 (50 inbox/trang/đợt). */
  pagesPerStep?: number;
  /** Giới hạn lùi về quá khứ bao nhiêu ngày (`null`/`undefined` = quét toàn bộ lịch sử hộp thư). */
  sinceDays?: number | null;
  /** Gắn cùng `runId` qua các đợt để gom log vào 1 bản ghi `metaSyncRuns` duy nhất. */
  runId?: string;
}

export interface BackfillMessagesBatchResult {
  runId: string;
  imported: number;
  updated: number;
  errors: number;
  scannedConversations: number;
  nextCursors: Record<string, string | null>;
  oldestUpdatedAt: string | null;
  done: boolean;
  warnings: string[];
  errorDetails: string[];
}

type FacebookForm = {
  id: string;
  name?: string;
  status?: string;
  leads_count?: number;
};

type FacebookLead = {
  id: string;
  created_time?: string;
  field_data?: FacebookFieldDatum[];
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
};

type FacebookPostNode = {
  id: string;
  message?: string;
  permalink_url?: string;
  created_time?: string;
  comments?: { data?: FacebookCommentNode[] };
};

type FacebookAdCreativeLookup = {
  id?: string;
  name?: string;
  preview_shareable_link?: string;
  campaign?: { id?: string; name?: string };
  creative?: AdCreative | null;
};

type ResolvedAdMeta = {
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  title: string | null;
  bodySnippet: string | null;
  postUrl: string | null;
  previewUrl: string | null;
};

const DETAILED_LEAD_FIELDS =
  "id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name";
const BASIC_LEAD_FIELDS = "id,created_time,field_data";

function optionalText(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function parseCreatedAt(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown sync error";
}

function isPermissionError(error: unknown): boolean {
  if (!(error instanceof FacebookGraphError)) return false;
  return (
    error.code === 200 ||
    error.code === 10 ||
    error.code === 190 ||
    /requires?\b.*\bpermission/i.test(error.message)
  );
}

function resultMessage(
  counts: { imported: number; updated: number; skipped: number; errors: number },
  byChannel: { form: number; message: number; comment: number },
  warnings: string[],
  errorDetails: string[],
): string {
  const channelSummary = `(Form: ${byChannel.form}, Tin nhắn: ${byChannel.message}, Comment: ${byChannel.comment})`;
  const summary = `Imported ${counts.imported}, updated ${counts.updated}, skipped ${counts.skipped}, errors ${counts.errors} ${channelSummary}.`;
  const parts = [summary];
  if (warnings.length > 0) {
    parts.push(`Lưu ý quyền Token: ${warnings.join("; ")}`);
  }
  if (errorDetails.length > 0) {
    parts.push(`Error details: ${errorDetails.join("; ")}`);
  }
  return parts.join(" ");
}

function isInvalidFieldError(error: unknown): error is FacebookGraphError {
  if (!(error instanceof FacebookGraphError)) return false;
  return (
    /\b(?:invalid|unknown|nonexisting|non-existent)\b.*\bfields?\b/i.test(error.message) ||
    /\bfields?\b.*\b(?:invalid|unknown|nonexisting|non-existent)\b/i.test(error.message)
  );
}

async function fetchFormLeads(
  formId: string,
  pageAccessToken: string,
  cutoffMs: number | null = null,
): Promise<FacebookLead[]> {
  const filterParam: Record<string, string> =
    cutoffMs !== null
      ? {
          filtering: JSON.stringify([
            { field: "time_created", operator: "GREATER_THAN", value: Math.floor(cutoffMs / 1000) },
          ]),
        }
      : {};
  try {
    return await graphGetAllData<FacebookLead>(
      `/${formId}/leads`,
      { fields: DETAILED_LEAD_FIELDS, ...filterParam },
      { accessToken: pageAccessToken },
    );
  } catch (error) {
    if (!isInvalidFieldError(error)) throw error;
    return graphGetAllData<FacebookLead>(
      `/${formId}/leads`,
      { fields: BASIC_LEAD_FIELDS, ...filterParam },
      { accessToken: pageAccessToken },
    );
  }
}

async function refreshFacebookPageName(pageId: string, name: string | null) {
  if (!name) return;
  const db = getDb();
  await db
    .update(facebookPages)
    .set({ name, updatedAt: new Date() })
    .where(eq(facebookPages.facebookPageId, pageId));
}

const INITIAL_CONV_MSG_LIMIT = 25;
const CONVERSATION_FIELDS = `id,updated_time,link,participants,messages.limit(${INITIAL_CONV_MSG_LIMIT}){id,message,from,created_time}`;
const DEEP_MSG_PAGE_LIMIT = 100;
const MAX_DEEP_MSG_PAGES = 3;
const DEEP_ENRICH_CONCURRENCY = 6;
const MAX_RECENT_CONV_PAGES = 12;

/** Giới hạn quét & lưu trữ lead Facebook tối đa 5 năm gần nhất (từ 01/01 của 4 năm trước, vd 2026 -> 01/01/2022). */
export const MAX_FACEBOOK_HISTORY_YEARS = 5;
export const MAX_FACEBOOK_LOOKBACK_DAYS = MAX_FACEBOOK_HISTORY_YEARS * 366;

export function getFacebookHistoryFloorMs(now = new Date()): number {
  return Date.UTC(now.getUTCFullYear() - (MAX_FACEBOOK_HISTORY_YEARS - 1), 0, 1, 0, 0, 0, 0);
}

type PagedConversationsResponse = {
  data?: FacebookConversationNode[];
  paging?: {
    cursors?: { before?: string; after?: string };
    next?: string;
  };
};

type PagedMessagesResponse = {
  data?: FacebookConversationMessage[];
  paging?: {
    cursors?: { before?: string; after?: string };
    next?: string;
  };
};

/**
 * Nếu 25 tin nhắn đầu chưa có SĐT nhưng hội thoại dài hơn 25 tin (vd Page gửi nhiều tin CSKH / chốt ship),
 * lật sâu tiếp `/{convId}/messages` (mỗi đợt 100 tin, tối đa ~325 tin) và dừng ngay khi bắt được SĐT khách.
 */
async function enrichConversationMessagesIfNeeded(
  conv: FacebookConversationNode,
  pageId: string,
  accessToken: string,
): Promise<FacebookConversationNode> {
  const initialMapped = mapFacebookConversationLead(conv, pageId);
  if (initialMapped?.phone) return conv;

  const initialMsgs = conv.messages?.data ?? [];
  let afterCursor = conv.messages?.paging?.cursors?.after?.trim() || null;
  if (!afterCursor && initialMsgs.length < INITIAL_CONV_MSG_LIMIT) {
    return conv;
  }

  const participants = conv.participants?.data ?? [];
  const customerId = participants.find((p) => p.id && p.id !== pageId)?.id;

  const collected = [...initialMsgs];
  const seenIds = new Set(initialMsgs.map((m) => m.id).filter(Boolean));

  for (let pageIdx = 0; pageIdx < MAX_DEEP_MSG_PAGES; pageIdx++) {
    try {
      const msgRes = await graphGet<PagedMessagesResponse>(
        `/${conv.id}/messages`,
        {
          fields: "id,message,from,created_time",
          limit: String(DEEP_MSG_PAGE_LIMIT),
          ...(afterCursor ? { after: afterCursor } : {}),
        },
        { accessToken },
      );

      const batch = msgRes?.data ?? [];
      if (batch.length === 0) break;

      let foundPhoneInBatch = false;
      for (const m of batch) {
        if (m.id && seenIds.has(m.id)) continue;
        if (m.id) seenIds.add(m.id);
        collected.push(m);

        const isCustomerMsg =
          Boolean(m.from?.id && m.from.id !== pageId) &&
          (!customerId || m.from?.id === customerId);
        if (!foundPhoneInBatch && isCustomerMsg && extractPhoneFromText(m.message)) {
          foundPhoneInBatch = true;
        }
      }

      if (foundPhoneInBatch) break;

      const nextAfter = msgRes?.paging?.cursors?.after?.trim() || null;
      if (!nextAfter || nextAfter === afterCursor) break;
      afterCursor = nextAfter;
    } catch {
      break;
    }
  }

  return {
    ...conv,
    messages: {
      ...conv.messages,
      data: collected,
    },
  };
}

async function enrichConversationsBatch(
  conversations: FacebookConversationNode[],
  pageId: string,
  accessToken: string,
): Promise<FacebookConversationNode[]> {
  if (conversations.length === 0) return [];
  const out = new Array<FacebookConversationNode>(conversations.length);
  for (let i = 0; i < conversations.length; i += DEEP_ENRICH_CONCURRENCY) {
    const slice = conversations.slice(i, i + DEEP_ENRICH_CONCURRENCY);
    const enriched = await Promise.all(
      slice.map((conv) => enrichConversationMessagesIfNeeded(conv, pageId, accessToken)),
    );
    for (let j = 0; j < enriched.length; j++) {
      out[i + j] = enriched[j]!;
    }
  }
  return out;
}

function createLeadDedupHelpers(db: ReturnType<typeof getDb>) {
  const phoneLocks = new Map<string, Promise<void>>();

  async function withPhoneLock(
    pageId: string,
    phone: string,
    fn: () => Promise<void>,
  ): Promise<void> {
    const pKey = phone ? phoneKey(phone) : "";
    if (!pKey) {
      await fn();
      return;
    }
    const lockKey = `${pageId}::${pKey}`;
    const prev = phoneLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const current = prev.then(() => gate);
    phoneLocks.set(lockKey, current);
    await prev;
    try {
      await fn();
    } finally {
      release();
      if (phoneLocks.get(lockKey) === current) {
        phoneLocks.delete(lockKey);
      }
    }
  }

  async function findExistingLead(
    fbLeadId: string,
    pageId: string,
    phone?: string,
  ) {
    const pKey = phone ? phoneKey(phone) : "";
    const whereClause =
      pKey.length >= 9
        ? or(
            eq(leads.facebookLeadId, fbLeadId),
            and(
              eq(leads.facebookPageId, pageId),
              ne(leads.phone, ""),
              sql`regexp_replace(regexp_replace(regexp_replace(${leads.phone}, '\\D', '', 'g'), '^840(\\d{9,10})$', '0\\1'), '^84(\\d{9}|2\\d{9})$', '0\\1') = ${pKey}`,
            ),
          )!
        : eq(leads.facebookLeadId, fbLeadId);

    const [row] = await db
      .select({
        id: leads.id,
        facebookLeadId: leads.facebookLeadId,
        channelDetail: leads.channelDetail,
        name: leads.name,
        phone: leads.phone,
        contactStatus: leads.contactStatus,
        category: leads.category,
        contactCount: leads.contactCount,
        assigneeId: leads.assigneeId,
        projectId: leads.projectId,
        createdAt: leads.createdAt,
        lastAdTouchAt: leads.lastAdTouchAt,
        lastContactAt: leads.lastContactAt,
        campaign: leads.campaign,
        adContent: leads.adContent,
        facebookAdId: leads.facebookAdId,
        facebookCampaignId: leads.facebookCampaignId,
        facebookFormId: leads.facebookFormId,
        careNote: leads.careNote,
        attrs: leads.attrs,
      })
      .from(leads)
      .where(whereClause)
      .orderBy(
        sql`case when ${leads.facebookLeadId} = ${fbLeadId} then 0 else 1 end`,
        asc(leads.createdAt),
      )
      .limit(1);
    return row ?? null;
  }

  return { withPhoneLock, findExistingLead };
}

async function upsertMessengerConversationsBatch(params: {
  db: ReturnType<typeof getDb>;
  pageId: string;
  pageName: string | null;
  pageToken: string;
  projectId: string | null;
  conversations: FacebookConversationNode[];
  cutoffMs: number | null;
  withPhoneLock: ReturnType<typeof createLeadDedupHelpers>["withPhoneLock"];
  findExistingLead: ReturnType<typeof createLeadDedupHelpers>["findExistingLead"];
  onImported: (lead: {
    leadId: string;
    name: string | null;
    phone: string;
    pageId: string;
    pageName: string | null;
    createdAt: Date | undefined;
  }) => void;
  onReengaged?: (lead: {
    leadId: string;
    name: string | null;
    phone: string;
    assigneeId: string | null;
    projectId: string | null;
    pageId: string;
    pageName: string | null;
    campaignName: string | null;
    touchedAt: Date | undefined;
  }) => void;
  onUpdated: () => void;
  onError: (error: unknown) => void;
}) {
  const {
    db,
    pageId,
    pageName,
    pageToken,
    projectId,
    conversations,
    cutoffMs,
    withPhoneLock,
    findExistingLead,
    onImported,
    onReengaged,
    onUpdated,
    onError,
  } = params;

  const historyFloorMs = getFacebookHistoryFloorMs();
  const effectiveConvCutoffMs =
    cutoffMs !== null ? Math.max(cutoffMs, historyFloorMs) : historyFloorMs;

  const eligibleConvs = conversations.filter((conv) => {
    const convUpdated = parseCreatedAt(conv.updated_time);
    if (convUpdated && convUpdated.getTime() < effectiveConvCutoffMs) {
      return false;
    }
    return true;
  });
  if (eligibleConvs.length === 0) return;

  const enrichedConvs = await enrichConversationsBatch(eligibleConvs, pageId, pageToken);

  const psidsInBatch = enrichedConvs
    .flatMap((c) => c.participants?.data ?? [])
    .map((p) => p.id?.trim())
    .filter((id): id is string => Boolean(id && id !== pageId));

  const referralsByPsid = new Map<
    string,
    typeof facebookMessengerReferrals.$inferSelect
  >();
  if (psidsInBatch.length > 0) {
    try {
      const refRows = await db
        .select()
        .from(facebookMessengerReferrals)
        .where(
          and(
            eq(facebookMessengerReferrals.facebookPageId, pageId),
            inArray(facebookMessengerReferrals.psid, [...new Set(psidsInBatch)]),
          ),
        );
      if (Array.isArray(refRows)) {
        for (const row of refRows) {
          referralsByPsid.set(row.psid, row);
        }
      }
    } catch {
      // Không chặn luồng đồng bộ nếu chưa có dữ liệu referral.
    }
  }

  for (const conv of enrichedConvs) {
    const mapped = mapFacebookConversationLead(conv, pageId);
    if (!mapped || !mapped.phone) continue;
    if (mapped.createdAt && mapped.createdAt.getTime() < historyFloorMs) continue;

    const msgReferral = mapped.attrs.psid
      ? referralsByPsid.get(mapped.attrs.psid) ?? null
      : null;
    if (msgReferral) {
      if (msgReferral.postUrl) mapped.attrs._ad_post_url = msgReferral.postUrl;
      if (msgReferral.previewUrl) mapped.attrs._ad_preview_url = msgReferral.previewUrl;
      mapped.attrs._ad_creative_v1 = "1";
    }

    const msgAdContent = msgReferral
      ? msgReferral.resolvedAdContent ?? msgReferral.adTitle ?? null
      : null;
    const msgAdMeta = await resolveTouchpointAdMeta(db, {
      facebookAdId: msgReferral?.adId ?? null,
      facebookCampaignId: msgReferral?.campaignId ?? null,
      campaignName: msgReferral?.campaignName ?? null,
      adContent: msgAdContent,
    });
    const touchpointKey = mapped.phoneMessageId
      ? `msg:${mapped.phoneMessageId}`
      : `conv:${mapped.facebookLeadId}`;

    await withPhoneLock(pageId, mapped.phone, async () => {
      try {
        const existing = await findExistingLead(mapped.facebookLeadId, pageId, mapped.phone);
        if (existing) {
          const isCrossChannel =
            Boolean(existing.facebookLeadId && existing.facebookLeadId !== mapped.facebookLeadId) ||
            (existing.channelDetail !== undefined && existing.channelDetail !== "TIN_NHAN");

          const incomingAttrs = { ...mapped.attrs };
          if (isCrossChannel && mapped.isOnlyFormEcho) {
            delete incomingAttrs.noi_dung_tin_nhan;
          }
          const nextAttrs = { ...(existing.attrs ?? {}), ...incomingAttrs };

          const normalizedExistingPhone = existing.phone ? normalizePhone(existing.phone) : "";
          const nextPhone = normalizedExistingPhone || mapped.phone;
          const nextCareNote =
            !existing.careNote && mapped.careNote && !(isCrossChannel && mapped.isOnlyFormEcho)
              ? mapped.careNote
              : existing.careNote;
          const nextName = isCrossChannel
            ? !existing.name && mapped.name
              ? mapped.name
              : undefined
            : mapped.name || undefined;

          const tpResult = await recordLeadTouchpoint(db, {
            leadId: existing.id,
            touchpointKey,
            channelDetail: "TIN_NHAN",
            facebookPageId: pageId,
            facebookLeadId: mapped.facebookLeadId,
            facebookCampaignId: msgAdMeta.campaignId,
            campaignName: msgAdMeta.campaignName,
            facebookAdId: msgReferral?.adId ?? null,
            adContent: msgAdMeta.adContent,
            adAccountId: msgAdMeta.adAccountId,
            postUrl: msgReferral?.postUrl ?? null,
            rawMessage: mapped.isOnlyFormEcho ? null : (mapped.phoneMessageText ?? mapped.attrs.noi_dung_tin_nhan ?? null),
            touchedAt: mapped.createdAt,
          });

          // Nếu lead Messenger này đồng bộ từ trước bản sửa ngày tạo (bị gắn ngày bắt đầu phiên chat thay vì ngày nhắn SĐT)
          // và Sale chưa từng liên hệ, tự động chuẩn hóa lại `createdAt` đúng về thời điểm khách nhắn SĐT.
          const isUnworkedSameThreadDateCorrection =
            existing.facebookLeadId === mapped.facebookLeadId &&
            existing.contactStatus === "CHUA_LIEN_HE" &&
            (existing.contactCount ?? 0) === 0 &&
            !existing.lastContactAt &&
            Boolean(
              mapped.createdAt &&
                existing.createdAt &&
                mapped.createdAt.getTime() > existing.createdAt.getTime(),
            );

          const reengaged =
            !isUnworkedSameThreadDateCorrection &&
            shouldTriggerLeadReengagement({
              isNewTouchpoint: tpResult.inserted,
              isOnlyFormEcho: mapped.isOnlyFormEcho,
              isRealtimeWebhook: false,
              touchedAt: mapped.createdAt,
              existing,
            });

          const shouldOverwriteAttribution = reengaged || !existing.campaign;

          await db
            .update(leads)
            .set({
              ...(nextName ? { name: nextName } : {}),
              ...(nextPhone ? { phone: nextPhone } : {}),
              ...(nextCareNote !== undefined ? { careNote: nextCareNote } : {}),
              ...(shouldOverwriteAttribution && msgAdMeta.campaignName
                ? { campaign: msgAdMeta.campaignName }
                : {}),
              ...(shouldOverwriteAttribution && msgAdMeta.adContent
                ? { adContent: msgAdMeta.adContent }
                : !existing.adContent && msgAdMeta.adContent
                  ? { adContent: msgAdMeta.adContent }
                  : {}),
              ...(msgReferral?.adId && (reengaged || !isCrossChannel || !existing.facebookAdId)
                ? { facebookAdId: msgReferral.adId }
                : {}),
              ...(msgAdMeta.campaignId && (reengaged || !isCrossChannel || !existing.facebookCampaignId)
                ? { facebookCampaignId: msgAdMeta.campaignId }
                : {}),
              ...(isUnworkedSameThreadDateCorrection && mapped.createdAt
                ? {
                    createdAt: mapped.createdAt,
                    lastAdTouchAt: mapped.createdAt,
                  }
                : {}),
              ...(reengaged
                ? {
                    contactStatus: "CHUA_LIEN_HE" as const,
                    category: "CHUA_PHAN_LOAI" as const,
                    failReason: null,
                    ...(mapped.createdAt ? { lastAdTouchAt: mapped.createdAt } : {}),
                  }
                : {}),
              attrs: nextAttrs,
              ...(projectId ? { projectId } : {}),
              facebookPageId: pageId,
              updatedAt: new Date(),
            })
            .where(eq(leads.id, existing.id));

          if (reengaged) {
            await db
              .insert(activityLogs)
              .values({
                leadId: existing.id,
                kind: "STATUS_CHANGE",
                message: buildReengagementActivityMessage({
                  channelDetail: "TIN_NHAN",
                  campaignName: msgAdMeta.campaignName,
                  adContent: msgAdMeta.adContent,
                  previousContactStatus: existing.contactStatus ?? null,
                  previousCategory: existing.category ?? null,
                }),
                actorName: "Facebook sync",
              })
              .catch(() => {});

            onReengaged?.({
              leadId: existing.id,
              name: nextName ?? existing.name ?? mapped.name,
              phone: nextPhone || mapped.phone,
              assigneeId: existing.assigneeId ?? null,
              projectId: projectId ?? existing.projectId ?? null,
              pageId,
              pageName,
              campaignName: msgAdMeta.campaignName ?? existing.campaign ?? null,
              touchedAt: mapped.createdAt,
            });
          }

          onUpdated();
          return;
        }

        const insertedId = await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(leads)
            .values({
              name: mapped.name,
              phone: mapped.phone,
              source: "FACEBOOK",
              channelDetail: "TIN_NHAN",
              facebookLeadId: mapped.facebookLeadId,
              facebookPageId: pageId,
              ...(msgReferral?.adId ? { facebookAdId: msgReferral.adId } : {}),
              ...(msgAdMeta.campaignId
                ? { facebookCampaignId: msgAdMeta.campaignId }
                : {}),
              ...(msgAdMeta.campaignName ? { campaign: msgAdMeta.campaignName } : {}),
              ...(msgAdMeta.adContent ? { adContent: msgAdMeta.adContent } : {}),
              projectId,
              ...(mapped.createdAt
                ? { createdAt: mapped.createdAt, lastAdTouchAt: mapped.createdAt }
                : {}),
              careNote: mapped.careNote ?? "",
              attrs: mapped.attrs,
            })
            .returning({ id: leads.id });

          if (!inserted) {
            throw new Error(`Could not insert Messenger lead ${mapped.facebookLeadId}`);
          }

          await recordLeadTouchpoint(tx, {
            leadId: inserted.id,
            touchpointKey,
            channelDetail: "TIN_NHAN",
            facebookPageId: pageId,
            facebookLeadId: mapped.facebookLeadId,
            facebookCampaignId: msgAdMeta.campaignId,
            campaignName: msgAdMeta.campaignName,
            facebookAdId: msgReferral?.adId ?? null,
            adContent: msgAdMeta.adContent,
            adAccountId: msgAdMeta.adAccountId,
            postUrl: msgReferral?.postUrl ?? null,
            rawMessage: mapped.isOnlyFormEcho ? null : (mapped.phoneMessageText ?? mapped.attrs.noi_dung_tin_nhan ?? null),
            touchedAt: mapped.createdAt,
          });

          await tx.insert(activityLogs).values({
            leadId: inserted.id,
            kind: "CREATE",
            message: "Lead đồng bộ từ Hộp thư Tin nhắn Fanpage (Messenger).",
            actorName: "Facebook sync",
          });

          return inserted.id;
        });

        onImported({
          leadId: insertedId,
          name: mapped.name,
          phone: mapped.phone,
          pageId,
          pageName,
          createdAt: mapped.createdAt,
        });
      } catch (error) {
        onError(error);
      }
    });
  }
}

export async function syncFacebookLeads(options?: { projectId?: string; recentDays?: number }): Promise<SyncLeadsResult> {
  const historyFloorMs = getFacebookHistoryFloorMs();
  const cutoffMs = options?.recentDays
    ? Math.max(Date.now() - options.recentDays * 86_400_000, historyFloorMs)
    : null;
  const minLeadCreatedAtMs = cutoffMs ?? historyFloorMs;
  const recentPushThresholdMs = Date.now() - 48 * 3_600_000;
  const tag = syncScopeTag(options?.projectId);
  const config = getFacebookConfig();
  if (!config) {
    throw new Error("Facebook Graph is not configured (thiếu FACEBOOK_ACCESS_TOKEN).");
  }

  const pageIds = await resolveActiveFacebookPageIds(options?.projectId);
  if (pageIds.length === 0) {
    throw new Error(
      options?.projectId
        ? "Dự án chưa có Fanpage nào đang bật để đồng bộ."
        : "Chưa có Fanpage nào để đồng bộ. Thêm Page ID trong Cài đặt hoặc FACEBOOK_PAGE_IDS.",
    );
  }

  const db = getDb();
  const [run] = await db
    .insert(metaSyncRuns)
    .values({
      kind: "leads",
      status: "error",
      message: `${tag}Facebook lead sync started.`,
    })
    .returning({ id: metaSyncRuns.id });

  if (!run) {
    throw new Error("Could not create Facebook lead sync run");
  }

  const counts = { imported: 0, updated: 0, skipped: 0, errors: 0 };
  const byChannel = { form: 0, message: 0, comment: 0 };
  const errorDetails: string[] = [];
  const warningSet = new Set<string>();
  const newlyImportedLeads: {
    leadId: string;
    name: string | null;
    phone: string;
    pageId: string;
    pageName: string | null;
  }[] = [];
  const reengagedLeads: {
    leadId: string;
    name: string | null;
    phone: string;
    assigneeId: string | null;
    projectId: string | null;
    pageId: string;
    pageName: string | null;
    campaignName: string | null;
  }[] = [];

  function recordError(error: unknown) {
    counts.errors += 1;
    if (errorDetails.length < 5) errorDetails.push(errorMessage(error));
  }

  function recordWarning(msg: string) {
    if (warningSet.size < 5) warningSet.add(msg);
  }

  try {
    const pageTokens = await resolvePageAccessTokens(pageIds);
    const fallbackProjectId = (await getDefaultProject().catch(() => null))?.id ?? null;
    const { withPhoneLock, findExistingLead } = createLeadDedupHelpers(db);

    const adMetaCache = new Map<string, ResolvedAdMeta | null>();

    async function fetchAdMeta(adId: string, pageAccessToken: string): Promise<ResolvedAdMeta | null> {
      if (adMetaCache.has(adId)) {
        return adMetaCache.get(adId) ?? null;
      }
      const fields =
        "id,name,preview_shareable_link,campaign{id,name},creative{title,body,effective_object_story_id,object_story_spec,asset_feed_spec}";
      let node: FacebookAdCreativeLookup | null = null;
      try {
        node = await graphGet<FacebookAdCreativeLookup>(
          `/${adId}`,
          { fields },
          { accessToken: config!.token },
        );
      } catch {
        try {
          node = await graphGet<FacebookAdCreativeLookup>(
            `/${adId}`,
            { fields },
            { accessToken: pageAccessToken },
          );
        } catch {
          node = null;
        }
      }

      if (!node || (!node.creative && !node.name && !node.campaign && !node.preview_shareable_link)) {
        adMetaCache.set(adId, null);
        return null;
      }

      const creative = extractAdCreativeDetails(node.creative);
      const resolved: ResolvedAdMeta = {
        adName: optionalText(node.name),
        campaignId: optionalText(node.campaign?.id),
        campaignName: optionalText(node.campaign?.name),
        title: creative.title,
        bodySnippet: creative.bodySnippet,
        postUrl: creative.postUrl,
        previewUrl: optionalText(node.preview_shareable_link),
      };
      adMetaCache.set(adId, resolved);
      return resolved;
    }

    async function syncSinglePage(pageId: string) {
      const pageAuth = pageTokens.get(pageId);
      if (!pageAuth) {
        counts.skipped += 1;
        return;
      }
      const projectId = (await getFacebookPageProjectId(pageId)) ?? fallbackProjectId;

      await refreshFacebookPageName(pageId, pageAuth.name).catch(() => undefined);

      // =======================================================================
      // KÊNH 1: LEAD FORM (`/{pageId}/leadgen_forms` -> `channelDetail: "FORM"`)
      // =======================================================================
      let forms: FacebookForm[] = [];
      try {
        forms = await graphGetAllData<FacebookForm>(
          `/${pageId}/leadgen_forms`,
          { fields: "id,name,status,leads_count", limit: "100" },
          { accessToken: pageAuth.token },
        );
      } catch (error) {
        recordError(new Error(`Page ${pageId} (Lead Form): ${errorMessage(error)}`));
      }

      // Quét cả Form đã tạm dừng/lưu trữ nếu có lead (vì `fetchFormLeads` đã lọc `time_created > cutoffMs` ở phía Meta),
      // tránh sót lead khi Marketer vừa tắt Form ngay sau khi khách điền.
      const candidateForms = forms.filter(
        (f) => f.leads_count === undefined || f.leads_count > 0,
      );

      const FORM_CONCURRENCY = 8;
      for (let fi = 0; fi < candidateForms.length; fi += FORM_CONCURRENCY) {
        const formBatch = candidateForms.slice(fi, fi + FORM_CONCURRENCY);
        await Promise.all(
          formBatch.map(async (form) => {
            let formLeads: FacebookLead[];
            try {
              formLeads = await fetchFormLeads(form.id, pageAuth.token, cutoffMs);
            } catch (error) {
              recordError(error);
              return;
            }

            for (const facebookLead of formLeads) {
              const leadCreatedAt = parseCreatedAt(facebookLead.created_time);
              if (leadCreatedAt && leadCreatedAt.getTime() < minLeadCreatedAtMs) {
                continue;
              }
              const adId = optionalText(facebookLead.ad_id);
              const adMeta = adId ? await fetchAdMeta(adId, pageAuth.token) : null;
              const rawAdName = optionalText(facebookLead.ad_name) ?? adMeta?.adName ?? null;
              const resolvedAdContent = resolveLeadAdContent({
                adName: rawAdName,
                creativeTitle: adMeta?.title,
                creativeBody: adMeta?.bodySnippet,
                pageName: pageAuth.name,
              });
              const resolvedCampaign =
                optionalText(facebookLead.campaign_name) ?? adMeta?.campaignName ?? null;

              const mapped = mapFacebookLeadFields(facebookLead.field_data ?? [], {
                campaignName: resolvedCampaign,
                adName: resolvedAdContent,
              });
              if (adMeta?.postUrl) {
                mapped.attrs._ad_post_url = adMeta.postUrl;
              }
              if (adMeta?.previewUrl) {
                mapped.attrs._ad_preview_url = adMeta.previewUrl;
              }
              if (
                adMeta?.bodySnippet &&
                mapped.adContent &&
                adMeta.bodySnippet !== mapped.adContent
              ) {
                mapped.attrs._ad_body = adMeta.bodySnippet;
              }
              if (rawAdName && mapped.adContent && rawAdName !== mapped.adContent) {
                mapped.attrs._ad_name = rawAdName;
              }
              if (adMeta) {
                mapped.attrs._ad_creative_v1 = "1";
              }

              const formCreatedAt = parseCreatedAt(facebookLead.created_time);
              const resolvedCampaignId =
                optionalText(facebookLead.campaign_id) ?? adMeta?.campaignId ?? null;
              const formAdMeta = await resolveTouchpointAdMeta(db, {
                facebookAdId: adId,
                facebookCampaignId: resolvedCampaignId,
                campaignName: mapped.campaign,
                adContent: mapped.adContent,
              });
              const formTouchpointKey = `form:${facebookLead.id}`;

              await withPhoneLock(pageId, mapped.phone, async () => {
                try {
                  const existing = await findExistingLead(facebookLead.id, pageId, mapped.phone);
                  const hasAttrs = Object.keys(mapped.attrs).length > 0;
                  const isCrossLead = Boolean(
                    existing?.facebookLeadId && existing.facebookLeadId !== facebookLead.id,
                  );

                  const shouldKeepExistingName =
                    isCrossLead &&
                    Boolean(existing?.name?.trim()) &&
                    existing?.name?.trim() !== "Khách bình luận Facebook";

                  const effectiveCampaignName = formAdMeta.campaignName ?? mapped.campaign;
                  const effectiveAdContent = formAdMeta.adContent ?? mapped.adContent;
                  const effectiveCampaignId = formAdMeta.campaignId ?? resolvedCampaignId;

                  const facebookMetadata = {
                    ...(!shouldKeepExistingName && mapped.name !== null ? { name: mapped.name } : {}),
                    ...(effectiveCampaignName !== null ? { campaign: effectiveCampaignName } : {}),
                    ...(effectiveAdContent !== null ? { adContent: effectiveAdContent } : {}),
                    ...(projectId ? { projectId } : {}),
                    ...(hasAttrs ? { attrs: { ...(existing?.attrs ?? {}), ...mapped.attrs } } : {}),
                    facebookFormId: form.id,
                    facebookPageId: pageId,
                    facebookAdId: adId,
                    facebookAdsetId: optionalText(facebookLead.adset_id),
                    facebookCampaignId: effectiveCampaignId,
                  };

                  if (existing) {
                    const tpResult = await recordLeadTouchpoint(db, {
                      leadId: existing.id,
                      touchpointKey: formTouchpointKey,
                      channelDetail: "FORM",
                      facebookPageId: pageId,
                      facebookLeadId: facebookLead.id,
                      facebookFormId: form.id,
                      facebookCampaignId: effectiveCampaignId,
                      campaignName: effectiveCampaignName,
                      facebookAdsetId: optionalText(facebookLead.adset_id),
                      facebookAdId: adId,
                      adContent: effectiveAdContent,
                      adAccountId: formAdMeta.adAccountId,
                      postUrl: adMeta?.postUrl ?? null,
                      touchedAt: formCreatedAt,
                    });

                    const reengaged =
                      isCrossLead &&
                      shouldTriggerLeadReengagement({
                        isNewTouchpoint: tpResult.inserted,
                        isRealtimeWebhook: false,
                        touchedAt: formCreatedAt,
                        existing,
                      });

                    const needsPhoneUpdate =
                      Boolean(mapped.phone) &&
                      existing.phone !== undefined &&
                      existing.phone !== mapped.phone;
                    if (
                      reengaged ||
                      cutoffMs === null ||
                      isCrossLead ||
                      (!existing.phone && mapped.phone) ||
                      needsPhoneUpdate
                    ) {
                      await db
                        .update(leads)
                        .set({
                          ...facebookMetadata,
                          ...(needsPhoneUpdate ? { phone: mapped.phone } : {}),
                          ...(reengaged
                            ? {
                                contactStatus: "CHUA_LIEN_HE" as const,
                                category: "CHUA_PHAN_LOAI" as const,
                                failReason: null,
                                ...(formCreatedAt ? { lastAdTouchAt: formCreatedAt } : {}),
                              }
                            : {}),
                          updatedAt: new Date(),
                        })
                        .where(eq(leads.id, existing.id));
                    }

                    if (reengaged) {
                      await db
                        .insert(activityLogs)
                        .values({
                          leadId: existing.id,
                          kind: "STATUS_CHANGE",
                          message: buildReengagementActivityMessage({
                            channelDetail: "FORM",
                            campaignName: effectiveCampaignName,
                            adContent: effectiveAdContent,
                            previousContactStatus: existing.contactStatus ?? null,
                            previousCategory: existing.category ?? null,
                          }),
                          actorName: "Facebook sync",
                        })
                        .catch(() => {});

                      if (!formCreatedAt || formCreatedAt.getTime() >= recentPushThresholdMs) {
                        reengagedLeads.push({
                          leadId: existing.id,
                          name: (!shouldKeepExistingName && mapped.name) || existing.name || null,
                          phone: mapped.phone || existing.phone || "Chưa có SĐT",
                          assigneeId: existing.assigneeId ?? null,
                          projectId: projectId ?? existing.projectId ?? null,
                          pageId,
                          pageName: pageAuth.name ?? null,
                          campaignName: effectiveCampaignName ?? existing.campaign ?? null,
                        });
                      }
                    }

                    counts.updated += 1;
                    byChannel.form += 1;
                    return;
                  }

                  const createdAt = formCreatedAt;
                  const insertedId = await db.transaction(async (tx) => {
                    const [inserted] = await tx
                      .insert(leads)
                      .values({
                        ...facebookMetadata,
                        ...(createdAt ? { createdAt, lastAdTouchAt: createdAt } : {}),
                        phone: mapped.phone,
                        source: "FACEBOOK",
                        channelDetail: "FORM",
                        facebookLeadId: facebookLead.id,
                        projectId,
                        brandId: null,
                        productId: null,
                        locationId: null,
                        assigneeId: null,
                        attrs: mapped.attrs,
                        costPerLead: null,
                      })
                      .returning({ id: leads.id });

                    if (!inserted) {
                      throw new Error(`Could not insert Facebook lead ${facebookLead.id}`);
                    }

                    await recordLeadTouchpoint(tx, {
                      leadId: inserted.id,
                      touchpointKey: formTouchpointKey,
                      channelDetail: "FORM",
                      facebookPageId: pageId,
                      facebookLeadId: facebookLead.id,
                      facebookFormId: form.id,
                      facebookCampaignId: effectiveCampaignId,
                      campaignName: effectiveCampaignName,
                      facebookAdsetId: optionalText(facebookLead.adset_id),
                      facebookAdId: adId,
                      adContent: effectiveAdContent,
                      adAccountId: formAdMeta.adAccountId,
                      postUrl: adMeta?.postUrl ?? null,
                      touchedAt: createdAt,
                    });

                    await tx.insert(activityLogs).values({
                      leadId: inserted.id,
                      kind: "CREATE",
                      message: "Lead created from Facebook Lead Ads (Form).",
                      actorName: "Facebook sync",
                    });

                    return inserted.id;
                  });
                  counts.imported += 1;
                  byChannel.form += 1;
                  if (!createdAt || createdAt.getTime() >= recentPushThresholdMs) {
                    newlyImportedLeads.push({
                      leadId: insertedId,
                      name: mapped.name,
                      phone: mapped.phone || "Chưa có SĐT",
                      pageId,
                      pageName: pageAuth.name ?? null,
                    });
                  }
                } catch (error) {
                  recordError(error);
                }
              });
            }
          }),
        );
      }

      try {
        const maxConvPages = cutoffMs !== null ? MAX_RECENT_CONV_PAGES : 1;
        let afterCursor: string | null = null;
        const collectedConvs: FacebookConversationNode[] = [];

        for (let pageIdx = 0; pageIdx < maxConvPages; pageIdx++) {
          const convRes: PagedConversationsResponse = await graphGet<PagedConversationsResponse>(
            `/${pageId}/conversations`,
            {
              fields: CONVERSATION_FIELDS,
              limit: "50",
              ...(afterCursor ? { after: afterCursor } : {}),
            },
            { accessToken: pageAuth.token },
          );
          const batch = convRes?.data ?? [];
          collectedConvs.push(...batch);

          const nextAfter = convRes?.paging?.cursors?.after?.trim() || null;
          if (!nextAfter || nextAfter === afterCursor || batch.length === 0) break;
          if (cutoffMs !== null) {
            const lastUpdated = parseCreatedAt(batch[batch.length - 1]?.updated_time);
            if (lastUpdated && lastUpdated.getTime() < cutoffMs) break;
          }
          afterCursor = nextAfter;
        }

        await upsertMessengerConversationsBatch({
          db,
          pageId,
          pageName: pageAuth.name ?? null,
          pageToken: pageAuth.token,
          projectId,
          conversations: collectedConvs,
          cutoffMs,
          withPhoneLock,
          findExistingLead,
          onImported: (lead) => {
            counts.imported += 1;
            byChannel.message += 1;
            if (!lead.createdAt || lead.createdAt.getTime() >= recentPushThresholdMs) {
              newlyImportedLeads.push({
                leadId: lead.leadId,
                name: lead.name,
                phone: lead.phone,
                pageId: lead.pageId,
                pageName: lead.pageName,
              });
            }
          },
          onReengaged: (lead) => {
            if (!lead.touchedAt || lead.touchedAt.getTime() >= recentPushThresholdMs) {
              reengagedLeads.push({
                leadId: lead.leadId,
                name: lead.name,
                phone: lead.phone,
                assigneeId: lead.assigneeId,
                projectId: lead.projectId,
                pageId: lead.pageId,
                pageName: lead.pageName,
                campaignName: lead.campaignName,
              });
            }
          },
          onUpdated: () => {
            counts.updated += 1;
            byChannel.message += 1;
          },
          onError: recordError,
        });
      } catch (error) {
        if (isPermissionError(error)) {
          recordWarning(
            `Thiếu quyền "pages_messaging" trên Fanpage ${pageAuth.name ?? pageId} để đồng bộ Lead Tin nhắn (Messenger)`,
          );
        } else {
          recordError(new Error(`Page ${pageId} (Messenger): ${errorMessage(error)}`));
        }
      }

      // =======================================================================
      // KÊNH 3: LEAD BÌNH LUẬN (`/{pageId}/published_posts` -> `/{postId}/comments` -> `channelDetail: "COMMENT"`)
      // =======================================================================
      try {
        const postsRes = await graphGet<{ data?: FacebookPostNode[] }>(
          `/${pageId}/published_posts`,
          {
            fields:
              "id,message,permalink_url,created_time,comments.filter(stream).limit(100){id,message,from,created_time,permalink_url}",
            limit: "25",
          },
          { accessToken: pageAuth.token },
        );
        const posts = postsRes?.data ?? [];

        for (const post of posts) {
          let comments: FacebookCommentNode[] = [];
          if (post.comments !== undefined) {
            comments = post.comments.data ?? [];
          } else {
            try {
              const commentsRes = await graphGet<{ data?: FacebookCommentNode[] }>(
                `/${post.id}/comments`,
                {
                  fields: "id,message,from,created_time,permalink_url",
                  filter: "stream",
                  limit: "100",
                },
                { accessToken: pageAuth.token },
              );
              comments = commentsRes?.data ?? [];
            } catch (commentErr) {
              if (isPermissionError(commentErr)) {
                recordWarning(
                  `Thiếu quyền "pages_read_user_content" trên Fanpage ${pageAuth.name ?? pageId} để đồng bộ Lead Bình luận (Comment)`,
                );
                break;
              }
              continue;
            }
          }

          for (const comment of comments) {
            const cmtCreated = parseCreatedAt(comment.created_time);
            if (cmtCreated && cmtCreated.getTime() < minLeadCreatedAtMs) {
              continue;
            }
            const mapped = mapFacebookCommentLead(comment, pageId, {
              postId: post.id,
              postMessage: post.message,
              postPermalinkUrl: post.permalink_url,
            });
            if (!mapped || !mapped.phone) continue;

            const cmtTouchpointKey = `cmt:${mapped.facebookLeadId}`;

            await withPhoneLock(pageId, mapped.phone, async () => {
              try {
                const existing = await findExistingLead(mapped.facebookLeadId, pageId, mapped.phone);
                if (existing) {
                  const isCrossChannel =
                    Boolean(existing.facebookLeadId && existing.facebookLeadId !== mapped.facebookLeadId) ||
                    (existing.channelDetail !== undefined && existing.channelDetail !== "COMMENT");
                  const nextAttrs = { ...(existing.attrs ?? {}), ...mapped.attrs };
                  const normalizedExistingPhone = existing.phone ? normalizePhone(existing.phone) : "";
                  const nextPhone = normalizedExistingPhone || mapped.phone;
                  const nextName = isCrossChannel
                    ? !existing.name && mapped.name
                      ? mapped.name
                      : undefined
                    : mapped.name || undefined;

                  const tpResult = await recordLeadTouchpoint(db, {
                    leadId: existing.id,
                    touchpointKey: cmtTouchpointKey,
                    channelDetail: "COMMENT",
                    facebookPageId: pageId,
                    facebookLeadId: mapped.facebookLeadId,
                    adContent: mapped.adContent ?? null,
                    postUrl: post.permalink_url ?? null,
                    rawMessage: mapped.attrs.noi_dung_comment ?? null,
                    touchedAt: mapped.createdAt,
                  });

                  const reengaged =
                    Boolean(existing.facebookLeadId !== mapped.facebookLeadId) &&
                    shouldTriggerLeadReengagement({
                      isNewTouchpoint: tpResult.inserted,
                      isRealtimeWebhook: false,
                      touchedAt: mapped.createdAt,
                      existing,
                    });

                  await db
                    .update(leads)
                    .set({
                      ...(nextName ? { name: nextName } : {}),
                      ...(nextPhone ? { phone: nextPhone } : {}),
                      ...((reengaged || !existing.adContent) && mapped.adContent
                        ? { adContent: mapped.adContent }
                        : {}),
                      ...(reengaged
                        ? {
                            contactStatus: "CHUA_LIEN_HE" as const,
                            category: "CHUA_PHAN_LOAI" as const,
                            failReason: null,
                            ...(mapped.createdAt ? { lastAdTouchAt: mapped.createdAt } : {}),
                          }
                        : {}),
                      attrs: nextAttrs,
                      ...(projectId ? { projectId } : {}),
                      facebookPageId: pageId,
                      updatedAt: new Date(),
                    })
                    .where(eq(leads.id, existing.id));

                  if (reengaged) {
                    await db
                      .insert(activityLogs)
                      .values({
                        leadId: existing.id,
                        kind: "STATUS_CHANGE",
                        message: buildReengagementActivityMessage({
                          channelDetail: "COMMENT",
                          adContent: mapped.adContent ?? null,
                          previousContactStatus: existing.contactStatus ?? null,
                          previousCategory: existing.category ?? null,
                        }),
                        actorName: "Facebook sync",
                      })
                      .catch(() => {});

                    if (!mapped.createdAt || mapped.createdAt.getTime() >= recentPushThresholdMs) {
                      reengagedLeads.push({
                        leadId: existing.id,
                        name: nextName ?? existing.name ?? mapped.name,
                        phone: nextPhone || mapped.phone,
                        assigneeId: existing.assigneeId ?? null,
                        projectId: projectId ?? existing.projectId ?? null,
                        pageId,
                        pageName: pageAuth.name ?? null,
                        campaignName: existing.campaign ?? null,
                      });
                    }
                  }

                  counts.updated += 1;
                  byChannel.comment += 1;
                  return;
                }

                const insertedId = await db.transaction(async (tx) => {
                  const [inserted] = await tx
                    .insert(leads)
                    .values({
                      name: mapped.name,
                      phone: mapped.phone,
                      source: "FACEBOOK",
                      channelDetail: "COMMENT",
                      facebookLeadId: mapped.facebookLeadId,
                      facebookPageId: pageId,
                      projectId,
                      ...(mapped.createdAt
                        ? { createdAt: mapped.createdAt, lastAdTouchAt: mapped.createdAt }
                        : {}),
                      adContent: mapped.adContent,
                      careNote: mapped.careNote ?? "",
                      attrs: mapped.attrs,
                    })
                    .returning({ id: leads.id });

                  if (!inserted) {
                    throw new Error(`Could not insert Comment lead ${mapped.facebookLeadId}`);
                  }

                  await recordLeadTouchpoint(tx, {
                    leadId: inserted.id,
                    touchpointKey: cmtTouchpointKey,
                    channelDetail: "COMMENT",
                    facebookPageId: pageId,
                    facebookLeadId: mapped.facebookLeadId,
                    adContent: mapped.adContent ?? null,
                    postUrl: post.permalink_url ?? null,
                    rawMessage: mapped.attrs.noi_dung_comment ?? null,
                    touchedAt: mapped.createdAt,
                  });

                  await tx.insert(activityLogs).values({
                    leadId: inserted.id,
                    kind: "CREATE",
                    message: "Lead đồng bộ từ Bình luận Fanpage (Comment).",
                    actorName: "Facebook sync",
                  });

                  return inserted.id;
                });
                counts.imported += 1;
                byChannel.comment += 1;
                if (!mapped.createdAt || mapped.createdAt.getTime() >= recentPushThresholdMs) {
                  newlyImportedLeads.push({
                    leadId: insertedId,
                    name: mapped.name,
                    phone: mapped.phone,
                    pageId,
                    pageName: pageAuth.name ?? null,
                  });
                }
              } catch (error) {
                recordError(error);
              }
            });
          }
        }
      } catch (error) {
        if (isPermissionError(error)) {
          recordWarning(
            `Thiếu quyền "pages_read_user_content" trên Fanpage ${pageAuth.name ?? pageId} để đồng bộ Lead Bình luận (Comment)`,
          );
        } else {
          recordError(new Error(`Page ${pageId} (Comments): ${errorMessage(error)}`));
        }
      }
    }

    const pagesWithTokens = pageIds.filter((id) => pageTokens.has(id));
    if (pagesWithTokens.length === 0 && pageIds.length > 0) {
      recordWarning("Không tìm thấy Page Access Token nào cho các Fanpage đang bật.");
    }

    // Chạy trang đầu tiên trước để kiểm tra nhanh quyền Messaging/Comments (tránh 6 trang cùng gọi lỗi song song)
    if (pagesWithTokens.length > 0) {
      await syncSinglePage(pagesWithTokens[0]!);
    }
    const PAGE_CONCURRENCY = 6;
    for (let i = 1; i < pagesWithTokens.length; i += PAGE_CONCURRENCY) {
      const pageBatch = pagesWithTokens.slice(i, i + PAGE_CONCURRENCY);
      await Promise.all(pageBatch.map((pageId) => syncSinglePage(pageId)));
    }

    const warnings = [...warningSet];
    const message = resultMessage(counts, byChannel, warnings, errorDetails);
    await db
      .update(metaSyncRuns)
      .set({
        status: counts.errors === 0 || counts.imported + counts.updated > 0 ? "ok" : "error",
        finishedAt: new Date(),
        ...counts,
        message: `${tag}${message}`,
      })
      .where(eq(metaSyncRuns.id, run.id));

    if (newlyImportedLeads.length > 0) {
      await notifyNewFacebookLeads(newlyImportedLeads).catch((err) => {
        console.error("[syncFacebookLeads] push notification failed:", err);
      });
    }
    if (reengagedLeads.length > 0) {
      await notifyReturningLeadReengaged(reengagedLeads).catch((err) => {
        console.error("[syncFacebookLeads] returning lead push notification failed:", err);
      });
    }

    return { ...counts, byChannel, warnings, message, runId: run.id };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Facebook lead sync failed.";
    await db
      .update(metaSyncRuns)
      .set({ status: "error", finishedAt: new Date(), ...counts, message: `${tag}${message}` })
      .where(eq(metaSyncRuns.id, run.id));
    throw error;
  }
}

/**
 * Quét vét lịch sử hộp thư Messenger theo từng đợt ngắn (chunked cursor pagination):
 * - Mỗi đợt chỉ quét `pagesPerStep` trang (mặc định 3 trang = 150 hội thoại/Fanpage, ~8-12 giây/đợt)
 *   nên không bao giờ bị timeout trên Serverless và không tốn RAM.
 * - Tự động đọc sâu tin nhắn cũ (`enrichConversationMessagesIfNeeded`) cho các hội thoại > 25 tin.
 * - Tắt bắn Web Push hàng loạt để không spam thông báo cho các đơn hàng lịch sử.
 */
export async function backfillFacebookMessagesBatch(
  input?: BackfillMessagesBatchInput,
): Promise<BackfillMessagesBatchResult> {
  const config = getFacebookConfig();
  if (!config) {
    throw new Error("Facebook Graph is not configured (thiếu FACEBOOK_ACCESS_TOKEN).");
  }

  const pageIds =
    input?.pageIds && input.pageIds.length > 0
      ? [...new Set(input.pageIds.map((id) => id.trim()).filter(Boolean))]
      : await resolveActiveFacebookPageIds(input?.projectId);
  if (pageIds.length === 0) {
    throw new Error(
      input?.projectId
        ? "Dự án chưa có Fanpage nào đang bật để quét lịch sử."
        : "Chưa có Fanpage nào đang bật để quét lịch sử.",
    );
  }

  const pagesPerStep = Math.min(Math.max(input?.pagesPerStep ?? 1, 1), 6);
  const historyFloorMs = getFacebookHistoryFloorMs();
  const requestedCutoffMs =
    input?.sinceDays && input.sinceDays > 0 ? Date.now() - input.sinceDays * 86_400_000 : null;
  const cutoffMs =
    requestedCutoffMs !== null ? Math.max(requestedCutoffMs, historyFloorMs) : historyFloorMs;
  const tag = syncScopeTag(input?.projectId);

  const db = getDb();
  let runId = input?.runId?.trim() || "";
  if (!runId) {
    const [run] = await db
      .insert(metaSyncRuns)
      .values({
        kind: "leads",
        status: "ok",
        message: `${tag}Đang quét lịch sử hộp thư Messenger…`,
      })
      .returning({ id: metaSyncRuns.id });
    if (!run) {
      throw new Error("Could not create Facebook message backfill sync run");
    }
    runId = run.id;
  }

  const counts = { imported: 0, updated: 0, errors: 0 };
  let scannedConversations = 0;
  let oldestMs: number | null = null;
  const warningSet = new Set<string>();
  const errorDetails: string[] = [];
  const nextCursors: Record<string, string | null> = {};

  function recordError(error: unknown) {
    counts.errors += 1;
    if (errorDetails.length < 5) errorDetails.push(errorMessage(error));
  }

  const pageTokens = await resolvePageAccessTokens(pageIds);
  const fallbackProjectId = (await getDefaultProject().catch(() => null))?.id ?? null;
  const { withPhoneLock, findExistingLead } = createLeadDedupHelpers(db);

  async function scanPageBatch(pageId: string) {
    if (input?.cursors && pageId in input.cursors && input.cursors[pageId] === null) {
      nextCursors[pageId] = null;
      return;
    }

    const pageAuth = pageTokens.get(pageId);
    if (!pageAuth) {
      warningSet.add(`Không lấy được Page Access Token cho Fanpage ${pageId}.`);
      nextCursors[pageId] = null;
      return;
    }

    const projectId = (await getFacebookPageProjectId(pageId)) ?? fallbackProjectId;
    let cursor: string | null = input?.cursors?.[pageId] ?? null;
    let abortedByTransientError = false;

    for (let step = 0; step < pagesPerStep; step++) {
      try {
        const convRes = await graphGet<PagedConversationsResponse>(
          `/${pageId}/conversations`,
          {
            fields: CONVERSATION_FIELDS,
            limit: "50",
            ...(cursor ? { after: cursor } : {}),
          },
          { accessToken: pageAuth.token },
        );

        const batch = convRes?.data ?? [];
        scannedConversations += batch.length;

        for (const c of batch) {
          const t = parseCreatedAt(c.updated_time)?.getTime();
          if (t !== undefined && (oldestMs === null || t < oldestMs)) {
            oldestMs = t;
          }
        }

        if (batch.length > 0) {
          await upsertMessengerConversationsBatch({
            db,
            pageId,
            pageName: pageAuth.name ?? null,
            pageToken: pageAuth.token,
            projectId,
            conversations: batch,
            cutoffMs,
            withPhoneLock,
            findExistingLead,
            onImported: () => {
              counts.imported += 1;
            },
            onUpdated: () => {
              counts.updated += 1;
            },
            onError: recordError,
          });
        }

        const nextAfter = convRes?.paging?.cursors?.after?.trim() || null;
        const lastConvTime = parseCreatedAt(batch[batch.length - 1]?.updated_time);
        const reachedCutoff =
          cutoffMs !== null && Boolean(lastConvTime && lastConvTime.getTime() < cutoffMs);

        if (!nextAfter || nextAfter === cursor || batch.length === 0 || reachedCutoff) {
          cursor = null;
          break;
        }
        cursor = nextAfter;
      } catch (error) {
        if (isPermissionError(error)) {
          warningSet.add(
            `Thiếu quyền "pages_messaging" trên Fanpage ${pageAuth.name ?? pageId} để quét hộp thư.`,
          );
          cursor = null;
        } else {
          recordError(new Error(`Page ${pageAuth.name ?? pageId}: ${errorMessage(error)}`));
          abortedByTransientError = true;
        }
        break;
      }
    }

    if (!abortedByTransientError) {
      await db
        .update(facebookPages)
        .set(
          cursor === null
            ? { messengerBackfillCursor: null, messengerBackfilledAt: new Date(), updatedAt: new Date() }
            : { messengerBackfillCursor: cursor, updatedAt: new Date() },
        )
        .where(eq(facebookPages.facebookPageId, pageId))
        .catch(() => undefined);
    } else if (cursor) {
      await db
        .update(facebookPages)
        .set({ messengerBackfillCursor: cursor, updatedAt: new Date() })
        .where(eq(facebookPages.facebookPageId, pageId))
        .catch(() => undefined);
    }

    nextCursors[pageId] = abortedByTransientError ? null : cursor;
  }

  const PAGE_CONCURRENCY = 4;
  for (let i = 0; i < pageIds.length; i += PAGE_CONCURRENCY) {
    const slice = pageIds.slice(i, i + PAGE_CONCURRENCY);
    await Promise.all(slice.map((pid) => scanPageBatch(pid)));
  }

  const done = Object.values(nextCursors).every((c) => c === null);
  const warnings = [...warningSet];
  const statusLabel = done ? "Đã hoàn tất quét lịch sử hộp thư Messenger" : "Đang quét lịch sử hộp thư Messenger";

  await db
    .update(metaSyncRuns)
    .set({
      status: counts.errors > 0 && counts.imported + counts.updated === 0 ? "error" : "ok",
      finishedAt: new Date(),
      imported: sql`${metaSyncRuns.imported} + ${counts.imported}`,
      updated: sql`${metaSyncRuns.updated} + ${counts.updated}`,
      errors: sql`${metaSyncRuns.errors} + ${counts.errors}`,
      message: `${tag}${statusLabel} (+${counts.imported} mới, ${counts.updated} cập nhật trong đợt vừa rồi).`,
    })
    .where(eq(metaSyncRuns.id, runId))
    .catch(() => undefined);

  return {
    runId,
    imported: counts.imported,
    updated: counts.updated,
    errors: counts.errors,
    scannedConversations,
    nextCursors,
    oldestUpdatedAt: oldestMs !== null ? new Date(oldestMs).toISOString() : null,
    done,
    warnings,
    errorDetails,
  };
}

/**
 * Chạy ngầm tự động trong mỗi nhịp Cron 15 phút:
 * - Nếu tất cả Fanpage đang bật (có Page Token) đều đã có `messengerBackfilledAt`: trả về `null` ngay lập tức (0 API call, 0 chi phí).
 * - Nếu có Fanpage mới thêm chưa quét lịch sử (`messengerBackfilledAt IS NULL`), tự động quét tiếp từng đợt nhỏ
 *   từ `messengerBackfillCursor` cho tới khi hết toàn bộ lịch sử rồi đóng dấu `messengerBackfilledAt`.
 */
export async function autoContinuePendingMessengerBackfills(options?: {
  maxPages?: number;
  pagesPerStep?: number;
}): Promise<BackfillMessagesBatchResult | null> {
  const config = getFacebookConfig();
  if (!config) return null;

  const db = getDb();
  const pendingRows = await db
    .select({
      facebookPageId: facebookPages.facebookPageId,
      cursor: facebookPages.messengerBackfillCursor,
    })
    .from(facebookPages)
    .where(and(eq(facebookPages.active, true), isNull(facebookPages.messengerBackfilledAt)))
    .orderBy(asc(facebookPages.updatedAt));

  if (pendingRows.length === 0) return null;

  const pageTokens = await resolvePageAccessTokens(pendingRows.map((r) => r.facebookPageId));
  const actionable = pendingRows.filter((r) => pageTokens.has(r.facebookPageId));
  if (actionable.length === 0) return null;

  const maxPages = Math.min(Math.max(options?.maxPages ?? 2, 1), 6);
  const picked = actionable.slice(0, maxPages);
  const cursors: Record<string, string | null> = {};
  for (const row of picked) {
    if (row.cursor) {
      cursors[row.facebookPageId] = row.cursor;
    }
  }

  return backfillFacebookMessagesBatch({
    pageIds: picked.map((r) => r.facebookPageId),
    cursors,
    pagesPerStep: options?.pagesPerStep ?? 1,
  });
}

/**
 * Xóa leads từ kênh Messenger/Comment mà không có SĐT.
 * Cascade sẽ tự xóa activity_logs và lead_comments liên quan.
 */
export async function purgeLeadsWithoutPhone(): Promise<{ deleted: number }> {
  const db = getDb();
  const deleted = await db
    .delete(leads)
    .where(
      and(
        inArray(leads.channelDetail, ["TIN_NHAN", "COMMENT"]),
        eq(leads.source, "FACEBOOK"),
        or(isNull(leads.phone), eq(leads.phone, "")),
      ),
    )
    .returning({ id: leads.id });
  return { deleted: deleted.length };
}
