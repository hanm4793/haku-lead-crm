import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, ne, or, sql } from "drizzle-orm";

import { getDb } from "@/lib/db/client";
import {
  getFacebookPageProjectId,
  resolveActiveFacebookPageIds,
} from "@/lib/db/facebook-pages-repo";
import { getDefaultProject } from "@/lib/db/project-repo";
import {
  activityLogs,
  facebookMessengerReferrals,
  leads,
  metaAdInsights,
} from "@/lib/db/schema";
import { normalizePhone, phoneKey } from "@/lib/leads/phone";
import { notifyNewFacebookLeads, notifyReturningLeadReengaged } from "@/lib/push/web-push";

import { lookupAdCreativeById } from "./ad-creative-lookup";
import { resolveLeadAdContent } from "./ad-page";
import { graphGet, graphPost } from "./graph-client";
import { extractPhoneFromText, isMetaLeadFormAutoMessage } from "./map-lead";
import { resolvePageAccessTokens } from "./page-tokens";
import {
  buildReengagementActivityMessage,
  recordLeadTouchpoint,
  resolveTouchpointAdMeta,
  shouldTriggerLeadReengagement,
} from "./touchpoints";

export type MetaWebhookReferral = {
  ref?: string;
  ad_id?: string;
  source?: string;
  type?: string;
  ads_context_data?: {
    ad_title?: string;
    post_id?: string;
    photo_url?: string;
    video_url?: string;
    product_id?: string;
  };
};

export type MetaMessagingEvent = {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    referral?: MetaWebhookReferral;
  };
  referral?: MetaWebhookReferral;
  postback?: {
    title?: string;
    payload?: string;
    referral?: MetaWebhookReferral;
  };
};

export type MetaWebhookPayload = {
  object?: string;
  entry?: Array<{
    id?: string;
    time?: number;
    messaging?: MetaMessagingEvent[];
  }>;
};

export interface WebhookProcessSummary {
  referralsSaved: number;
  leadsImported: number;
  leadsUpdated: number;
  errors: number;
}

export interface SubscribeWebhookPagesResult {
  subscribed: number;
  total: number;
  subscribedPages: Array<{ pageId: string; pageName: string | null }>;
  failed: Array<{ pageId: string; pageName: string | null; error: string }>;
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Kiểm tra yêu cầu xác minh GET từ Meta Developer Dashboard (`hub.mode=subscribe`).
 */
export function verifyFacebookWebhookChallenge(
  searchParams: URLSearchParams,
  expectedVerifyToken: string | null,
): { ok: true; challenge: string } | { ok: false; status: number; error: string } {
  if (!expectedVerifyToken) {
    return {
      ok: false,
      status: 503,
      error: "Chưa cấu hình FACEBOOK_WEBHOOK_VERIFY_TOKEN trên máy chủ.",
    };
  }
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token") ?? "";
  const challenge = searchParams.get("hub.challenge") ?? "";

  if (mode !== "subscribe" || !token || !safeEqualStrings(token, expectedVerifyToken)) {
    return { ok: false, status: 403, error: "Verify token không khớp." };
  }
  return { ok: true, challenge };
}

/**
 * Xác thực chữ ký bảo mật `X-Hub-Signature-256: sha256=<hex>` của Meta trên mọi gói POST.
 */
export function verifyFacebookWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string | null,
): { ok: true } | { ok: false; status: number; error: string } {
  if (!appSecret) {
    return {
      ok: false,
      status: 503,
      error: "Chưa cấu hình FACEBOOK_APP_SECRET trên máy chủ.",
    };
  }
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return { ok: false, status: 401, error: "Thiếu chữ ký X-Hub-Signature-256." };
  }
  const providedHex = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { ok: false, status: 401, error: "Định dạng chữ ký không hợp lệ." };
  }
  const expectedHex = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  if (!safeEqualStrings(providedHex, expectedHex)) {
    return { ok: false, status: 401, error: "Chữ ký X-Hub-Signature-256 không hợp lệ." };
  }
  return { ok: true };
}

function optionalText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function resolvePostUrlFromId(pageId: string, rawPostId: string | null): string | null {
  if (!rawPostId) return null;
  const fullMatch = /^(\d{5,})_(\d{5,})$/.exec(rawPostId);
  if (fullMatch) {
    return `https://www.facebook.com/${fullMatch[1]}/posts/${fullMatch[2]}`;
  }
  if (/^\d{5,}$/.test(rawPostId)) {
    return `https://www.facebook.com/${pageId}/posts/${rawPostId}`;
  }
  return null;
}

async function resolveMessengerCustomerName(
  psid: string,
  pageToken: string | null,
): Promise<string | null> {
  if (!pageToken) return null;
  const fetchPromise = graphGet<{ name?: string; first_name?: string; last_name?: string }>(
    `/${psid}`,
    { fields: "name,first_name,last_name" },
    { accessToken: pageToken },
  )
    .then((profile) => {
      const full = optionalText(profile?.name);
      if (full) return full;
      const combined = [profile?.last_name, profile?.first_name]
        .map((p) => p?.trim())
        .filter(Boolean)
        .join(" ");
      return combined || null;
    })
    .catch(() => null);

  const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000));
  return Promise.race([fetchPromise, timeoutPromise]);
}

async function resolveAdAttributionDetails(
  adId: string,
  pageId: string,
  pageName: string | null,
  pageToken: string | null,
  webhookAdTitle: string | null,
  webhookPostId: string | null,
) {
  const db = getDb();
  let campaignId: string | null = null;
  let campaignName: string | null = null;
  let adNameFromInsights: string | null = null;
  let adAccountId: string | null = null;

  try {
    const [insight] = await db
      .select({
        adAccountId: sql<string | null>`max(${metaAdInsights.adAccountId})`,
        adName: sql<string | null>`max(${metaAdInsights.objectName})`,
        campaignId: sql<string | null>`max(${metaAdInsights.campaignId})`,
        campaignName: sql<string | null>`max(${metaAdInsights.campaignName})`,
      })
      .from(metaAdInsights)
      .where(and(eq(metaAdInsights.level, "ad"), eq(metaAdInsights.objectId, adId)));
    if (insight) {
      adAccountId = insight.adAccountId ?? null;
      campaignId = insight.campaignId ?? null;
      campaignName = insight.campaignName ?? null;
      adNameFromInsights = insight.adName ?? null;
    }
  } catch {
    // Bảng insights có thể chưa đồng bộ bài QC vừa lên.
  }

  const creative = await lookupAdCreativeById(adId, {
    pageId,
    pageAccessToken: pageToken,
    timeoutMs: 2800,
  });

  if (creative?.campaignId && !campaignId) campaignId = creative.campaignId;
  if (creative?.campaignName && !campaignName) campaignName = creative.campaignName;

  if (!adAccountId && campaignId) {
    try {
      const [campInsight] = await db
        .select({
          adAccountId: sql<string | null>`max(${metaAdInsights.adAccountId})`,
        })
        .from(metaAdInsights)
        .where(and(eq(metaAdInsights.level, "campaign"), eq(metaAdInsights.objectId, campaignId)));
      if (campInsight?.adAccountId) {
        adAccountId = campInsight.adAccountId;
      }
    } catch {
      // ignore
    }
  }

  const rawAdName = creative?.adName ?? adNameFromInsights ?? null;
  const resolvedAdContent =
    resolveLeadAdContent({
      adName: rawAdName,
      creativeTitle: creative?.title ?? webhookAdTitle,
      creativeBody: creative?.bodySnippet,
      pageName,
    }) ??
    webhookAdTitle ??
    rawAdName;

  const postUrl = creative?.postUrl ?? resolvePostUrlFromId(pageId, webhookPostId);
  const previewUrl = creative?.previewUrl ?? null;

  return {
    adAccountId,
    campaignId,
    campaignName,
    resolvedAdContent,
    bodySnippet: creative?.bodySnippet ?? null,
    postUrl,
    previewUrl,
  };
}

/**
 * Xử lý gói sự kiện Messenger thời gian thực từ Facebook Webhook (`object === "page"`):
 * 1. Bắt và lưu vết `referral.ad_id` (khi khách bấm từ Quảng cáo Click-to-Messenger) theo `(pageId, psid)`.
 * 2. Nếu khách gửi tin nhắn chứa số điện thoại, tạo/cập nhật ngay Lead `TIN_NHAN` kèm đúng Chiến dịch & Tiêu đề QC.
 */
export async function processFacebookWebhookPayload(
  payload: MetaWebhookPayload,
): Promise<WebhookProcessSummary> {
  const summary: WebhookProcessSummary = {
    referralsSaved: 0,
    leadsImported: 0,
    leadsUpdated: 0,
    errors: 0,
  };

  if (payload.object !== "page" || !Array.isArray(payload.entry) || payload.entry.length === 0) {
    return summary;
  }

  const db = getDb();
  const entryPageIds = [
    ...new Set(payload.entry.map((e) => optionalText(e.id)).filter((id): id is string => Boolean(id))),
  ];
  const pageTokens = await resolvePageAccessTokens(entryPageIds).catch(
    () => new Map<string, { token: string; name: string | null }>(),
  );
  const defaultProjectId = (await getDefaultProject().catch(() => null))?.id ?? null;

  const newlyCreatedLeads: Array<{
    leadId: string;
    name: string | null;
    phone: string;
    pageId: string;
    pageName: string | null;
  }> = [];
  const reengagedLeads: Array<{
    leadId: string;
    name: string | null;
    phone: string;
    assigneeId: string | null;
    projectId: string | null;
    pageId: string;
    pageName: string | null;
    campaignName: string | null;
  }> = [];

  for (const entry of payload.entry) {
    const pageId = optionalText(entry.id);
    if (!pageId || !Array.isArray(entry.messaging)) continue;

    const pageAuth = pageTokens.get(pageId) ?? null;
    const projectId = (await getFacebookPageProjectId(pageId).catch(() => null)) ?? defaultProjectId;

    for (const event of entry.messaging) {
      try {
        // Tuyệt đối bỏ qua tin nhắn do chính Fanpage gửi ra (`is_echo`) để không bóc nhầm Hotline đại lý.
        if (event.message?.is_echo) continue;

        const psid = optionalText(event.sender?.id);
        if (!psid || psid === pageId) continue;

        const referral =
          event.message?.referral ?? event.referral ?? event.postback?.referral ?? null;
        const adId =
          referral && (referral.source === "ADS" || Boolean(referral.ad_id))
            ? optionalText(referral.ad_id)
            : null;

        let activeAttribution: {
          adId: string;
          adAccountId?: string | null;
          campaignId: string | null;
          campaignName: string | null;
          resolvedAdContent: string | null;
          postUrl: string | null;
          previewUrl: string | null;
          customerName: string | null;
        } | null = null;

        // Bước 1: Nếu gói tin mang thông tin referral từ Quảng cáo (`ad_id`), lưu vết ngay vào DB.
        if (adId) {
          const webhookAdTitle = optionalText(referral?.ads_context_data?.ad_title);
          const webhookPostId = optionalText(referral?.ads_context_data?.post_id);
          const refParam = optionalText(referral?.ref);

          const [details, fetchedName] = await Promise.all([
            resolveAdAttributionDetails(
              adId,
              pageId,
              pageAuth?.name ?? null,
              pageAuth?.token ?? null,
              webhookAdTitle,
              webhookPostId,
            ),
            resolveMessengerCustomerName(psid, pageAuth?.token ?? null),
          ]);

          await db
            .insert(facebookMessengerReferrals)
            .values({
              facebookPageId: pageId,
              psid,
              adId,
              adTitle: webhookAdTitle,
              postId: webhookPostId,
              refParam,
              campaignId: details.campaignId,
              campaignName: details.campaignName,
              resolvedAdContent: details.resolvedAdContent,
              postUrl: details.postUrl,
              previewUrl: details.previewUrl,
              customerName: fetchedName,
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [facebookMessengerReferrals.facebookPageId, facebookMessengerReferrals.psid],
              set: {
                adId,
                adTitle: webhookAdTitle,
                postId: webhookPostId,
                refParam,
                campaignId: details.campaignId,
                campaignName: details.campaignName,
                resolvedAdContent: details.resolvedAdContent,
                postUrl: details.postUrl,
                previewUrl: details.previewUrl,
                ...(fetchedName ? { customerName: fetchedName } : {}),
                updatedAt: new Date(),
              },
            });

          summary.referralsSaved += 1;
          activeAttribution = {
            adId,
            adAccountId: details.adAccountId,
            campaignId: details.campaignId,
            campaignName: details.campaignName,
            resolvedAdContent: details.resolvedAdContent,
            postUrl: details.postUrl,
            previewUrl: details.previewUrl,
            customerName: fetchedName,
          };

          // Cập nhật ngay cho Lead đã tồn tại của cùng khách hàng (nếu có) trên Fanpage này
          const extraLeadAttrs: Record<string, string> = { _ad_creative_v1: "1" };
          if (details.postUrl) extraLeadAttrs._ad_post_url = details.postUrl;
          if (details.previewUrl) extraLeadAttrs._ad_preview_url = details.previewUrl;
          if (
            details.bodySnippet &&
            details.resolvedAdContent &&
            details.bodySnippet !== details.resolvedAdContent
          ) {
            extraLeadAttrs._ad_body = details.bodySnippet;
          }

          let updatedByPsid: Array<{ id: string }> = [];
          try {
            const updateWhere = db
              .update(leads)
              .set({
                facebookAdId: adId,
                ...(details.campaignId ? { facebookCampaignId: details.campaignId } : {}),
                ...(details.campaignName ? { campaign: details.campaignName } : {}),
                ...(details.resolvedAdContent ? { adContent: details.resolvedAdContent } : {}),
                attrs: sql`coalesce(${leads.attrs}, '{}'::jsonb) || ${JSON.stringify(extraLeadAttrs)}::jsonb`,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(leads.facebookPageId, pageId),
                  sql`${leads.attrs}->>'psid' = ${psid}`,
                ),
              );
            if (updateWhere && typeof updateWhere.returning === "function") {
              updatedByPsid = await updateWhere.returning({ id: leads.id });
            } else {
              await updateWhere;
            }
          } catch {
            updatedByPsid = [];
          }

          if (Array.isArray(updatedByPsid) && updatedByPsid.length > 0) {
            const refEventDate =
              typeof event.timestamp === "number" && event.timestamp > 0
                ? new Date(event.timestamp)
                : new Date();
            const refDayKey = !Number.isNaN(refEventDate.getTime())
              ? refEventDate.toISOString().slice(0, 10)
              : new Date().toISOString().slice(0, 10);
            for (const row of updatedByPsid) {
              await recordLeadTouchpoint(db, {
                leadId: row.id,
                touchpointKey: `ref:${adId}:${refDayKey}`,
                channelDetail: "TIN_NHAN",
                facebookPageId: pageId,
                facebookCampaignId: details.campaignId,
                campaignName: details.campaignName,
                facebookAdId: adId,
                adContent: details.resolvedAdContent,
                adAccountId: details.adAccountId,
                postUrl: details.postUrl,
                touchedAt: refEventDate,
              });
            }
          }
        }

        // Bước 2: Kiểm tra nội dung tin nhắn khách gửi có chứa SĐT hợp lệ để tạo/cập nhật Lead ngay lập tức.
        const rawText = optionalText(event.message?.text ?? event.postback?.title);
        if (!rawText) continue;

        const extractedPhone = extractPhoneFromText(rawText);
        if (!extractedPhone) continue;

        if (!activeAttribution) {
          const [storedRef] = await db
            .select()
            .from(facebookMessengerReferrals)
            .where(
              and(
                eq(facebookMessengerReferrals.facebookPageId, pageId),
                eq(facebookMessengerReferrals.psid, psid),
              ),
            )
            .limit(1);
          if (storedRef) {
            const resolvedStoredMeta = await resolveTouchpointAdMeta(db, {
              facebookAdId: storedRef.adId,
              facebookCampaignId: storedRef.campaignId,
              campaignName: storedRef.campaignName,
              adContent: storedRef.resolvedAdContent ?? storedRef.adTitle,
            });
            activeAttribution = {
              adId: storedRef.adId,
              adAccountId: resolvedStoredMeta.adAccountId,
              campaignId: resolvedStoredMeta.campaignId,
              campaignName: resolvedStoredMeta.campaignName,
              resolvedAdContent: resolvedStoredMeta.adContent,
              postUrl: storedRef.postUrl,
              previewUrl: storedRef.previewUrl,
              customerName: storedRef.customerName,
            };
          }
        }

        const customerName =
          activeAttribution?.customerName ??
          (await resolveMessengerCustomerName(psid, pageAuth?.token ?? null));

        const pKey = phoneKey(extractedPhone);
        const fbLeadId = `msg_psid_${pageId}_${psid}`;
        const isFormEcho = isMetaLeadFormAutoMessage(rawText);
        const rawEventDate =
          typeof event.timestamp === "number" && event.timestamp > 0
            ? new Date(event.timestamp)
            : new Date();
        const eventTimestamp = Number.isNaN(rawEventDate.getTime()) ? new Date() : rawEventDate;

        const [existing] = await db
          .select({
            id: leads.id,
            facebookLeadId: leads.facebookLeadId,
            channelDetail: leads.channelDetail,
            name: leads.name,
            phone: leads.phone,
            contactStatus: leads.contactStatus,
            category: leads.category,
            assigneeId: leads.assigneeId,
            projectId: leads.projectId,
            createdAt: leads.createdAt,
            lastAdTouchAt: leads.lastAdTouchAt,
            lastContactAt: leads.lastContactAt,
            campaign: leads.campaign,
            adContent: leads.adContent,
            facebookAdId: leads.facebookAdId,
            facebookCampaignId: leads.facebookCampaignId,
            careNote: leads.careNote,
            attrs: leads.attrs,
          })
          .from(leads)
          .where(
            or(
              eq(leads.facebookLeadId, fbLeadId),
              and(
                eq(leads.facebookPageId, pageId),
                sql`${leads.attrs}->>'psid' = ${psid}`,
              ),
              ...(pKey.length >= 9
                ? [
                    and(
                      eq(leads.facebookPageId, pageId),
                      ne(leads.phone, ""),
                      sql`regexp_replace(regexp_replace(regexp_replace(${leads.phone}, '\\D', '', 'g'), '^840(\\d{9,10})$', '0\\1'), '^84(\\d{9}|2\\d{9})$', '0\\1') = ${pKey}`,
                    ),
                  ]
                : []),
            )!,
          )
          .orderBy(asc(leads.createdAt))
          .limit(1);

        const incomingAttrs: Record<string, string> = { psid };
        if (!isFormEcho) {
          const prevText = existing?.attrs?.noi_dung_tin_nhan?.trim();
          const mergedText =
            prevText && !prevText.includes(rawText) ? `${prevText} | ${rawText}` : rawText;
          incomingAttrs.noi_dung_tin_nhan = mergedText.slice(0, 500);
        }
        if (activeAttribution?.postUrl) {
          incomingAttrs._ad_post_url = activeAttribution.postUrl;
        }
        if (activeAttribution?.previewUrl) {
          incomingAttrs._ad_preview_url = activeAttribution.previewUrl;
        }
        if (activeAttribution) {
          incomingAttrs._ad_creative_v1 = "1";
        }

        const msgMid = optionalText(event.message?.mid);
        const touchpointKey = msgMid
          ? `msg:${msgMid}`
          : `msg_wh:${psid}:${activeAttribution?.adId ?? "direct"}:${eventTimestamp.toISOString().slice(0, 16)}`;

        if (existing) {
          const isCrossChannel =
            existing.channelDetail !== undefined && existing.channelDetail !== "TIN_NHAN";
          const nextPhone = existing.phone ? normalizePhone(existing.phone) : extractedPhone;
          const nextName = isCrossChannel
            ? !existing.name && customerName
              ? customerName
              : undefined
            : !existing.name && customerName
              ? customerName
              : undefined;

          const tpResult = await recordLeadTouchpoint(db, {
            leadId: existing.id,
            touchpointKey,
            channelDetail: "TIN_NHAN",
            facebookPageId: pageId,
            facebookLeadId: fbLeadId,
            facebookCampaignId: activeAttribution?.campaignId ?? null,
            campaignName: activeAttribution?.campaignName ?? null,
            facebookAdId: activeAttribution?.adId ?? null,
            adContent: activeAttribution?.resolvedAdContent ?? null,
            adAccountId: activeAttribution?.adAccountId ?? null,
            postUrl: activeAttribution?.postUrl ?? null,
            rawMessage: isFormEcho ? null : rawText,
            touchedAt: eventTimestamp,
          });

          const reengaged = shouldTriggerLeadReengagement({
            isNewTouchpoint: tpResult.inserted,
            isOnlyFormEcho: isFormEcho,
            isRealtimeWebhook: true,
            touchedAt: eventTimestamp,
            existing,
          });

          const shouldUpdateAttribution = reengaged || !existing.campaign;

          await db
            .update(leads)
            .set({
              ...(nextName ? { name: nextName } : {}),
              ...(nextPhone ? { phone: nextPhone } : {}),
              ...(shouldUpdateAttribution && activeAttribution?.campaignName
                ? { campaign: activeAttribution.campaignName }
                : {}),
              ...(shouldUpdateAttribution && activeAttribution?.resolvedAdContent
                ? { adContent: activeAttribution.resolvedAdContent }
                : !existing.adContent && activeAttribution?.resolvedAdContent
                  ? { adContent: activeAttribution.resolvedAdContent }
                  : {}),
              ...(shouldUpdateAttribution && activeAttribution?.adId
                ? { facebookAdId: activeAttribution.adId }
                : !existing.facebookAdId && activeAttribution?.adId
                  ? { facebookAdId: activeAttribution.adId }
                  : {}),
              ...(shouldUpdateAttribution && activeAttribution?.campaignId
                ? { facebookCampaignId: activeAttribution.campaignId }
                : !existing.facebookCampaignId && activeAttribution?.campaignId
                  ? { facebookCampaignId: activeAttribution.campaignId }
                  : {}),
              ...(reengaged
                ? {
                    contactStatus: "CHUA_LIEN_HE" as const,
                    category: "CHUA_PHAN_LOAI" as const,
                    failReason: null,
                    lastAdTouchAt: eventTimestamp,
                  }
                : {}),
              attrs: { ...(existing.attrs ?? {}), ...incomingAttrs },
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
                  campaignName: activeAttribution?.campaignName ?? null,
                  adContent: activeAttribution?.resolvedAdContent ?? null,
                  previousContactStatus: existing.contactStatus ?? null,
                  previousCategory: existing.category ?? null,
                }),
                actorName: "Facebook Webhook",
              })
              .catch(() => {});

            reengagedLeads.push({
              leadId: existing.id,
              name: nextName ?? existing.name ?? customerName,
              phone: nextPhone || extractedPhone,
              assigneeId: existing.assigneeId ?? null,
              projectId: projectId ?? existing.projectId ?? null,
              pageId,
              pageName: pageAuth?.name ?? null,
              campaignName: activeAttribution?.campaignName ?? existing.campaign ?? null,
            });
          }

          summary.leadsUpdated += 1;
          continue;
        }

        const createdAt = eventTimestamp;

        if (!incomingAttrs.noi_dung_tin_nhan) {
          incomingAttrs.noi_dung_tin_nhan = rawText.slice(0, 500);
        }

        const insertedId = await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(leads)
            .values({
              name: customerName,
              phone: extractedPhone,
              source: "FACEBOOK",
              channelDetail: "TIN_NHAN",
              facebookLeadId: fbLeadId,
              facebookPageId: pageId,
              facebookAdId: activeAttribution?.adId ?? null,
              facebookCampaignId: activeAttribution?.campaignId ?? null,
              campaign: activeAttribution?.campaignName ?? null,
              adContent: activeAttribution?.resolvedAdContent ?? null,
              projectId,
              createdAt,
              lastAdTouchAt: createdAt,
              careNote: `[Messenger] ${rawText.slice(0, 300)}`,
              attrs: incomingAttrs,
              costPerLead: null,
            })
            .returning({ id: leads.id });

          if (!inserted) {
            throw new Error(`Could not insert webhook Messenger lead ${fbLeadId}`);
          }

          await recordLeadTouchpoint(tx, {
            leadId: inserted.id,
            touchpointKey,
            channelDetail: "TIN_NHAN",
            facebookPageId: pageId,
            facebookLeadId: fbLeadId,
            facebookCampaignId: activeAttribution?.campaignId ?? null,
            campaignName: activeAttribution?.campaignName ?? null,
            facebookAdId: activeAttribution?.adId ?? null,
            adContent: activeAttribution?.resolvedAdContent ?? null,
            adAccountId: activeAttribution?.adAccountId ?? null,
            postUrl: activeAttribution?.postUrl ?? null,
            rawMessage: isFormEcho ? null : rawText,
            touchedAt: createdAt,
          });

          await tx.insert(activityLogs).values({
            leadId: inserted.id,
            kind: "CREATE",
            message: activeAttribution?.adId
              ? "Lead nhận tức thì từ Quảng cáo Tin nhắn Fanpage (Messenger Ads Webhook)."
              : "Lead nhận tức thì từ Hộp thư Tin nhắn Fanpage (Messenger Webhook).",
            actorName: "Facebook Webhook",
          });

          return inserted.id;
        });

        summary.leadsImported += 1;
        newlyCreatedLeads.push({
          leadId: insertedId,
          name: customerName,
          phone: extractedPhone,
          pageId,
          pageName: pageAuth?.name ?? null,
        });
      } catch {
        summary.errors += 1;
      }
    }
  }

  if (newlyCreatedLeads.length > 0) {
    await notifyNewFacebookLeads(newlyCreatedLeads).catch(() => {});
  }
  if (reengagedLeads.length > 0) {
    await notifyReturningLeadReengaged(reengagedLeads).catch(() => {});
  }

  return summary;
}

/**
 * Đăng ký (`POST /{pageId}/subscribed_apps`) cho tất cả Fanpage đang bật để Meta bắn sự kiện
 * `messages`, `messaging_referrals` và `messaging_postbacks` về Webhook của ứng dụng.
 */
export async function subscribeFacebookPagesWebhook(options?: {
  projectId?: string;
  pageIds?: string[];
}): Promise<SubscribeWebhookPagesResult> {
  const pageIds =
    options?.pageIds && options.pageIds.length > 0
      ? [...new Set(options.pageIds.map((id) => id.trim()).filter(Boolean))]
      : await resolveActiveFacebookPageIds(options?.projectId);
  if (pageIds.length === 0) {
    throw new Error("Chưa có Fanpage nào đang bật để đăng ký nhận Webhook.");
  }

  const pageTokens = await resolvePageAccessTokens(pageIds);
  const subscribedPages: Array<{ pageId: string; pageName: string | null }> = [];
  const failed: Array<{ pageId: string; pageName: string | null; error: string }> = [];

  for (const pageId of pageIds) {
    const pageAuth = pageTokens.get(pageId);
    if (!pageAuth) {
      failed.push({
        pageId,
        pageName: null,
        error: "Không lấy được Page Access Token cho Fanpage này.",
      });
      continue;
    }

    try {
      await graphPost<{ success?: boolean }>(
        `/${pageId}/subscribed_apps`,
        {
          subscribed_fields: ["messages", "messaging_referrals", "messaging_postbacks"],
        },
        { accessToken: pageAuth.token },
      );
      subscribedPages.push({ pageId, pageName: pageAuth.name ?? null });
    } catch (error) {
      failed.push({
        pageId,
        pageName: pageAuth.name ?? null,
        error: error instanceof Error ? error.message : "Lỗi đăng ký Webhook trên Meta.",
      });
    }
  }

  return {
    subscribed: subscribedPages.length,
    total: pageIds.length,
    subscribedPages,
    failed,
  };
}
