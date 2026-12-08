import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  backfillFacebookMessagesBatch: vi.fn(),
  getScopedViewer: vi.fn(),
  purgeSampleLeads: vi.fn(),
  revalidatePath: vi.fn(),
  subscribeFacebookPagesWebhook: vi.fn(),
  syncFacebookInsights: vi.fn(),
  syncFacebookLeads: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/viewer", () => ({ getScopedViewer: mocks.getScopedViewer }));
vi.mock("@/lib/facebook/purge-sample-leads", () => ({
  purgeSampleLeads: mocks.purgeSampleLeads,
}));
vi.mock("@/lib/facebook/sync-insights", () => ({
  syncFacebookInsights: mocks.syncFacebookInsights,
}));
vi.mock("@/lib/facebook/sync-leads", () => ({
  backfillFacebookMessagesBatch: mocks.backfillFacebookMessagesBatch,
  MAX_FACEBOOK_LOOKBACK_DAYS: 5 * 366,
  syncFacebookLeads: mocks.syncFacebookLeads,
}));
vi.mock("@/lib/facebook/webhook", () => ({
  subscribeFacebookPagesWebhook: mocks.subscribeFacebookPagesWebhook,
}));

import {
  backfillFacebookMessagesBatchAction,
  purgeSampleLeadsAction,
  subscribeFacebookWebhookAction,
  syncFacebookInsightsAction,
  syncFacebookLeadsAction,
} from "./facebook-actions";

describe("Facebook settings actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects partner admins without starting a sync", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "PARTNER_ADMIN" });

    await expect(syncFacebookLeadsAction()).resolves.toEqual({
      ok: false,
      error: "Chỉ super admin mới đồng bộ dữ liệu Facebook.",
    });
    expect(mocks.syncFacebookLeads).not.toHaveBeenCalled();
  });

  it("rejects non-admin viewers without starting a sync", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "STAFF" });

    await expect(syncFacebookLeadsAction()).resolves.toEqual({
      ok: false,
      error: "Chỉ super admin mới đồng bộ dữ liệu Facebook.",
    });
    expect(mocks.syncFacebookLeads).not.toHaveBeenCalled();
  });

  it("runs sync for admins and revalidates affected pages", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "SUPER_ADMIN" });
    const result = {
      imported: 2,
      updated: 1,
      skipped: 1,
      errors: 0,
      message: "Done.",
      runId: "run-1",
    };
    mocks.syncFacebookLeads.mockResolvedValue(result);

    await expect(syncFacebookLeadsAction()).resolves.toEqual({ ok: true, result });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/leads");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/settings");
  });

  it("blocks purging sample leads even for admins to protect manual and imported leads", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "SUPER_ADMIN" });

    await expect(purgeSampleLeadsAction()).resolves.toEqual({
      ok: false,
      error: "Tính năng xóa lead mẫu đã bị vô hiệu hóa để bảo vệ dữ liệu.",
    });
    expect(mocks.purgeSampleLeads).not.toHaveBeenCalled();
  });

  it("rejects Insights sync for non-admin viewers", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "STAFF" });

    await expect(syncFacebookInsightsAction()).resolves.toEqual({
      ok: false,
      error: "Chỉ super admin mới đồng bộ dữ liệu Facebook.",
    });
    expect(mocks.syncFacebookInsights).not.toHaveBeenCalled();
  });

  it("runs Insights sync for admins and revalidates Marketing", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "SUPER_ADMIN" });
    const result = {
      imported: 1,
      updated: 2,
      skipped: 0,
      errors: 0,
      message: "Done.",
      runId: "run-2",
      since: "2026-08-25",
      until: "2026-09-23",
    };
    mocks.syncFacebookInsights.mockResolvedValue(result);

    await expect(syncFacebookInsightsAction()).resolves.toEqual({ ok: true, result });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/marketing");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/settings");
  });

  it("enforces super-admin permission on subscribeFacebookWebhookAction", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "PARTNER_ADMIN" });
    await expect(subscribeFacebookWebhookAction()).resolves.toEqual({
      ok: false,
      error: "Chỉ super admin mới quản lý kết nối Webhook Facebook.",
    });
    expect(mocks.subscribeFacebookPagesWebhook).not.toHaveBeenCalled();

    mocks.getScopedViewer.mockResolvedValue({ role: "SUPER_ADMIN" });
    const subResult = {
      subscribed: 2,
      total: 2,
      subscribedPages: [
        { pageId: "p1", pageName: "Thaco Hòa Bình" },
        { pageId: "p2", pageName: "Mercedes An Du" },
      ],
      failed: [],
    };
    mocks.subscribeFacebookPagesWebhook.mockResolvedValue(subResult);
    await expect(subscribeFacebookWebhookAction()).resolves.toEqual({
      ok: true,
      result: subResult,
    });
  });

  it("enforces super-admin permission on backfillFacebookMessagesBatchAction", async () => {
    mocks.getScopedViewer.mockResolvedValue({ role: "PARTNER_ADMIN" });
    await expect(backfillFacebookMessagesBatchAction()).resolves.toEqual({
      ok: false,
      error: "Chỉ super admin mới quét được lịch sử hộp thư Facebook.",
    });
    expect(mocks.backfillFacebookMessagesBatch).not.toHaveBeenCalled();

    mocks.getScopedViewer.mockResolvedValue({ role: "SUPER_ADMIN" });
    const batchResult = {
      runId: "run-bf-1",
      imported: 4,
      updated: 2,
      errors: 0,
      scannedConversations: 150,
      nextCursors: { p1: null },
      oldestUpdatedAt: "2026-02-09T03:16:41.000Z",
      done: true,
      warnings: [],
      errorDetails: [],
    };
    mocks.backfillFacebookMessagesBatch.mockResolvedValue(batchResult);
    await expect(backfillFacebookMessagesBatchAction({ pagesPerStep: 3 })).resolves.toEqual({
      ok: true,
      result: batchResult,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/leads");
  });
});
