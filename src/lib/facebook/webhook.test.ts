import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { activityLogs, facebookMessengerReferrals, leads, leadTouchpoints } from "@/lib/db/schema";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getFacebookPageProjectId: vi.fn(),
  resolveActiveFacebookPageIds: vi.fn(),
  getDefaultProject: vi.fn(),
  lookupAdCreativeById: vi.fn(),
  resolvePageAccessTokens: vi.fn(),
  graphGet: vi.fn(),
  graphPost: vi.fn(),
  notifyNewFacebookLeads: vi.fn(async () => {}),
  notifyReturningLeadReengaged: vi.fn(async () => {}),
}));

vi.mock("@/lib/db/client", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/db/facebook-pages-repo", () => ({
  getFacebookPageProjectId: mocks.getFacebookPageProjectId,
  resolveActiveFacebookPageIds: mocks.resolveActiveFacebookPageIds,
}));
vi.mock("@/lib/db/project-repo", () => ({ getDefaultProject: mocks.getDefaultProject }));
vi.mock("./ad-creative-lookup", () => ({ lookupAdCreativeById: mocks.lookupAdCreativeById }));
vi.mock("./page-tokens", () => ({ resolvePageAccessTokens: mocks.resolvePageAccessTokens }));
vi.mock("./graph-client", () => ({ graphGet: mocks.graphGet, graphPost: mocks.graphPost }));
vi.mock("@/lib/push/web-push", () => ({
  notifyNewFacebookLeads: mocks.notifyNewFacebookLeads,
  notifyReturningLeadReengaged: mocks.notifyReturningLeadReengaged,
}));

import {
  processFacebookWebhookPayload,
  verifyFacebookWebhookChallenge,
  verifyFacebookWebhookSignature,
} from "./webhook";

describe("Facebook Webhook verification & HMAC signature", () => {
  it("verifies GET hub.challenge only when mode=subscribe and token matches", () => {
    const params = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": "secret-verify-123",
      "hub.challenge": "987654321",
    });

    expect(verifyFacebookWebhookChallenge(params, "secret-verify-123")).toEqual({
      ok: true,
      challenge: "987654321",
    });
    expect(verifyFacebookWebhookChallenge(params, "wrong-token")).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(verifyFacebookWebhookChallenge(params, null)).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("verifies X-Hub-Signature-256 HMAC-SHA256 digest", () => {
    const body = JSON.stringify({ object: "page", entry: [] });
    const appSecret = "my-app-secret";
    const validSig = `sha256=${createHmac("sha256", appSecret).update(body, "utf8").digest("hex")}`;

    expect(verifyFacebookWebhookSignature(body, validSig, appSecret)).toEqual({ ok: true });
    expect(verifyFacebookWebhookSignature(`${body} `, validSig, appSecret)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(verifyFacebookWebhookSignature(body, null, appSecret)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(verifyFacebookWebhookSignature(body, validSig, null)).toMatchObject({
      ok: false,
      status: 503,
    });
  });
});

describe("processFacebookWebhookPayload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDefaultProject.mockResolvedValue({ id: "proj-1" });
    mocks.getFacebookPageProjectId.mockResolvedValue("proj-1");
    mocks.resolvePageAccessTokens.mockResolvedValue(
      new Map([["page-thaco", { token: "page-tok-1", name: "Thaco Hòa Bình" }]]),
    );
    mocks.graphGet.mockResolvedValue({ name: "Lương Hạnh" });
    mocks.lookupAdCreativeById.mockResolvedValue({
      adName: "Ad_CX5_01",
      campaignId: "camp-cx5",
      campaignName: "Chiến dịch Mazda CX-5 T12",
      title: "Ưu đãi Mazda CX-5 giảm 50% LPTB",
      bodySnippet: "Đăng ký nhận báo giá lăn bánh ngay hôm nay",
      postUrl: "https://www.facebook.com/page-thaco/posts/999888",
      previewUrl: "https://fb.me/preview123",
    });
  });

  it("links two-step Messenger Ad chat (1: click ad without phone -> 2: send phone) to exact Ad & Campaign, while keeping organic chat unattributed", async () => {
    const referralStore = new Map<string, Record<string, unknown>>();
    const insertedLeads: Array<Record<string, unknown>> = [];

    const db = {
      select: vi.fn(() => ({
        from: vi.fn((table: unknown) => ({
          where: vi.fn(() => {
            if (table === facebookMessengerReferrals) {
              return {
                limit: vi.fn(async () => {
                  const item = referralStore.get("current");
                  return item ? [item] : [];
                }),
              };
            }
            return {
              orderBy: vi.fn(() => ({ limit: vi.fn(async () => []) })),
              limit: vi.fn(async () => []),
            };
          }),
        })),
      })),
      insert: vi.fn((table: unknown) => ({
        values: vi.fn((vals: Record<string, unknown>) => {
          if (table === facebookMessengerReferrals) {
            referralStore.set("current", vals);
            return {
              onConflictDoUpdate: vi.fn(async () => undefined),
            };
          }
          if (table === leads) {
            insertedLeads.push(vals);
            return {
              returning: vi.fn(async () => [{ id: `lead-${insertedLeads.length}` }]),
            };
          }
          return { returning: vi.fn(async () => []) };
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(db)),
    };
    mocks.getDb.mockReturnValue(db);

    // Step 1: Customer clicks Click-to-Messenger Ad ("Báo giá ưu đãi", NO phone yet)
    const step1 = await processFacebookWebhookPayload({
      object: "page",
      entry: [
        {
          id: "page-thaco",
          messaging: [
            {
              sender: { id: "psid_luong_hanh" },
              recipient: { id: "page-thaco" },
              timestamp: 1764650000000,
              message: {
                mid: "m_1",
                text: "Báo giá ưu đãi",
                referral: {
                  source: "ADS",
                  type: "OPEN_THREAD",
                  ad_id: "120253708603270658",
                  ads_context_data: {
                    ad_title: "Ưu đãi Mazda CX-5 giảm 50% LPTB",
                    post_id: "102838068749392_999888",
                  },
                },
              },
            },
            // Fanpage auto-echo with hotline — must be ignored!
            {
              sender: { id: "page-thaco" },
              recipient: { id: "psid_luong_hanh" },
              message: {
                mid: "m_echo",
                is_echo: true,
                text: "Cảm ơn anh/chị, vui lòng gọi Hotline 0901999888",
              },
            },
          ],
        },
      ],
    });

    expect(step1).toEqual({
      referralsSaved: 1,
      leadsImported: 0,
      leadsUpdated: 0,
      errors: 0,
    });
    expect(insertedLeads).toHaveLength(0);

    // Step 2: Customer sends phone number in 2nd message (NO referral block on 2nd message)
    const step2 = await processFacebookWebhookPayload({
      object: "page",
      entry: [
        {
          id: "page-thaco",
          messaging: [
            {
              sender: { id: "psid_luong_hanh" },
              recipient: { id: "page-thaco" },
              timestamp: 1764650030000,
              message: {
                mid: "m_2",
                text: "0965988294",
              },
            },
          ],
        },
      ],
    });

    expect(step2).toEqual({
      referralsSaved: 0,
      leadsImported: 1,
      leadsUpdated: 0,
      errors: 0,
    });
    expect(insertedLeads[0]).toMatchObject({
      name: "Lương Hạnh",
      phone: "0965988294",
      source: "FACEBOOK",
      channelDetail: "TIN_NHAN",
      facebookPageId: "page-thaco",
      facebookAdId: "120253708603270658",
      facebookCampaignId: "camp-cx5",
      campaign: "Chiến dịch Mazda CX-5 T12",
      adContent: "Ưu đãi Mazda CX-5 giảm 50% LPTB",
      attrs: expect.objectContaining({
        psid: "psid_luong_hanh",
        _ad_post_url: "https://www.facebook.com/page-thaco/posts/999888",
        _ad_preview_url: "https://fb.me/preview123",
      }),
    });

    // Step 3: Organic customer (never clicked an Ad) sends phone number -> campaign & adContent stay null
    referralStore.clear();
    const step3 = await processFacebookWebhookPayload({
      object: "page",
      entry: [
        {
          id: "page-thaco",
          messaging: [
            {
              sender: { id: "psid_organic" },
              recipient: { id: "page-thaco" },
              timestamp: 1764650060000,
              message: {
                mid: "m_3",
                text: "Cho mình hỏi địa chỉ showroom nhé 0912345678",
              },
            },
          ],
        },
      ],
    });

    expect(step3.leadsImported).toBe(1);
    expect(insertedLeads[1]).toMatchObject({
      phone: "0912345678",
      channelDetail: "TIN_NHAN",
      facebookAdId: null,
      facebookCampaignId: null,
      campaign: null,
      adContent: null,
    });
  });

  it("records new touchpoint, preserves original createdAt, resets FAIL/contacted lead to new registration, logs activity, and notifies assigned Sale when returning customer sends phone on a new ad", async () => {
    const originalCreatedAt = new Date("2026-06-15T08:00:00.000Z");
    const updatedPatches: Array<Record<string, unknown>> = [];
    const insertedTouchpoints: Array<Record<string, unknown>> = [];
    const insertedLogs: Array<Record<string, unknown>> = [];

    const db = {
      select: vi.fn(() => ({
        from: vi.fn((table: unknown) => ({
          where: vi.fn(() => {
            if (table === leads) {
              return {
                orderBy: vi.fn(() => ({
                  limit: vi.fn(async () => [
                    {
                      id: "existing-lead-1",
                      facebookLeadId: "form_old_1",
                      channelDetail: "FORM",
                      name: "Nguyễn Văn Cũ",
                      phone: "0988777666",
                      contactStatus: "DA_LIEN_HE",
                      category: "FAIL",
                      assigneeId: "sale-user-1",
                      projectId: "proj-1",
                      createdAt: originalCreatedAt,
                      lastAdTouchAt: originalCreatedAt,
                      lastContactAt: new Date("2026-06-16T09:00:00.000Z"),
                      campaign: "Chiến dịch Cũ T6",
                      adContent: "Bài QC Cũ",
                      facebookAdId: "ad-old",
                      facebookCampaignId: "camp-old",
                      careNote: "Khách hẹn cuối năm mua",
                      attrs: {},
                    },
                  ]),
                })),
              };
            }
            return { limit: vi.fn(async () => []) };
          }),
        })),
      })),
      insert: vi.fn((table: unknown) => ({
        values: vi.fn((vals: Record<string, unknown>) => {
          if (table === leadTouchpoints) {
            insertedTouchpoints.push(vals);
            return {
              onConflictDoNothing: vi.fn(() => ({
                returning: vi.fn(async () => [{ id: "tp-new-1" }]),
              })),
            };
          }
          if (table === activityLogs) {
            insertedLogs.push(vals);
            return Promise.resolve([]);
          }
          return {
            onConflictDoUpdate: vi.fn(async () => undefined),
            returning: vi.fn(async () => []),
          };
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn((patch: Record<string, unknown>) => {
          updatedPatches.push(patch);
          return {
            where: vi.fn(async () => []),
          };
        }),
      })),
      transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(db)),
    };
    mocks.getDb.mockReturnValue(db);

    const reengageTs = new Date("2026-12-09T04:00:00.000Z").getTime();
    const res = await processFacebookWebhookPayload({
      object: "page",
      entry: [
        {
          id: "page-thaco",
          messaging: [
            {
              sender: { id: "psid_returning" },
              recipient: { id: "page-thaco" },
              timestamp: reengageTs,
              message: {
                mid: "m_reengage_99",
                text: "Em tư vấn lại giúp anh số 0988777666 nhé",
                referral: {
                  source: "ADS",
                  type: "OPEN_THREAD",
                  ad_id: "120253708603270658",
                },
              },
            },
          ],
        },
      ],
    });

    expect(res).toEqual({
      referralsSaved: 1,
      leadsImported: 0,
      leadsUpdated: 1,
      errors: 0,
    });
    expect(insertedTouchpoints).toHaveLength(1);
    expect(insertedTouchpoints[0]).toMatchObject({
      leadId: "existing-lead-1",
      touchpointKey: "msg:m_reengage_99",
      campaignName: "Chiến dịch Mazda CX-5 T12",
      facebookCampaignId: "camp-cx5",
    });

    const leadUpdatePatch = updatedPatches[updatedPatches.length - 1];
    expect(leadUpdatePatch).toMatchObject({
      contactStatus: "CHUA_LIEN_HE",
      category: "CHUA_PHAN_LOAI",
      failReason: null,
      campaign: "Chiến dịch Mazda CX-5 T12",
      lastAdTouchAt: new Date(reengageTs),
    });
    expect(leadUpdatePatch).not.toHaveProperty("createdAt");

    expect(insertedLogs).toHaveLength(1);
    expect(insertedLogs[0]).toMatchObject({
      leadId: "existing-lead-1",
      kind: "STATUS_CHANGE",
    });
    expect(mocks.notifyReturningLeadReengaged).toHaveBeenCalledWith([
      expect.objectContaining({
        leadId: "existing-lead-1",
        assigneeId: "sale-user-1",
        phone: "0988777666",
        campaignName: "Chiến dịch Mazda CX-5 T12",
      }),
    ]);
  });
});
