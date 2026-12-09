import { describe, expect, it, vi } from "vitest";

import {
  buildReengagementActivityMessage,
  recordLeadTouchpoint,
  shouldTriggerLeadReengagement,
} from "./touchpoints";

describe("lead touchpoints & returning customer re-engagement", () => {
  const now = new Date("2026-12-09T11:30:00.000Z");

  it("triggers re-engagement when a returning customer submits phone on a new ad after initial lead creation & care", () => {
    const result = shouldTriggerLeadReengagement({
      isNewTouchpoint: true,
      isRealtimeWebhook: true,
      touchedAt: new Date("2026-12-09T11:29:00.000Z"),
      now,
      existing: {
        createdAt: new Date("2026-10-01T08:00:00.000Z"),
        lastAdTouchAt: new Date("2026-10-01T08:00:00.000Z"),
        lastContactAt: new Date("2026-10-02T09:00:00.000Z"),
      },
    });
    expect(result).toBe(true);
  });

  it("does NOT trigger re-engagement when re-syncing an already-recorded touchpoint (prevents Cron status overwrite)", () => {
    expect(
      shouldTriggerLeadReengagement({
        isNewTouchpoint: false,
        isRealtimeWebhook: false,
        touchedAt: new Date("2026-12-09T11:20:00.000Z"),
        now,
        existing: {
          createdAt: new Date("2026-10-01T08:00:00.000Z"),
        },
      }),
    ).toBe(false);
  });

  it("does NOT trigger re-engagement for Meta Lead Form auto-echo messages or within 5 minutes of lead creation", () => {
    expect(
      shouldTriggerLeadReengagement({
        isNewTouchpoint: true,
        isOnlyFormEcho: true,
        isRealtimeWebhook: true,
        touchedAt: new Date("2026-12-09T11:29:00.000Z"),
        now,
        existing: {
          createdAt: new Date("2026-10-01T08:00:00.000Z"),
        },
      }),
    ).toBe(false);

    expect(
      shouldTriggerLeadReengagement({
        isNewTouchpoint: true,
        isRealtimeWebhook: true,
        touchedAt: new Date("2026-12-09T11:02:00.000Z"),
        now,
        existing: {
          createdAt: new Date("2026-12-09T11:00:00.000Z"),
        },
      }),
    ).toBe(false);
  });

  it("does NOT reset status during historical backfill of old (>72h) conversations", () => {
    expect(
      shouldTriggerLeadReengagement({
        isNewTouchpoint: true,
        isRealtimeWebhook: false,
        touchedAt: new Date("2026-11-15T10:00:00.000Z"),
        now,
        existing: {
          createdAt: new Date("2026-06-01T10:00:00.000Z"),
        },
      }),
    ).toBe(false);
  });

  it("builds a descriptive Vietnamese activity log message when resetting status to new registration", () => {
    const msg = buildReengagementActivityMessage({
      channelDetail: "TIN_NHAN",
      campaignName: "T12.2026 - Khuyến mãi Tết",
      previousContactStatus: "DA_LIEN_HE",
      previousCategory: "FAIL",
    });

    expect(msg).toContain("Tin nhắn");
    expect(msg).toContain("T12.2026 - Khuyến mãi Tết");
    expect(msg).toContain("Đã liên hệ");
    expect(msg).toContain("đăng ký mới (Chưa liên hệ · Chưa phân loại)");
  });

  it("deduplicates touchpoint inserts via onConflictDoNothing and returns inserted flag accurately", async () => {
    const returningFirst = vi.fn(async () => [{ id: "tp-1" }]);
    const onConflictFirst = vi.fn(() => ({ returning: returningFirst }));
    const valuesFirst = vi.fn(() => ({ onConflictDoNothing: onConflictFirst }));
    const insertFirst = vi.fn(() => ({ values: valuesFirst }));

    const first = await recordLeadTouchpoint(
      { insert: insertFirst },
      {
        leadId: "lead-1",
        touchpointKey: "msg:m_123",
        channelDetail: "TIN_NHAN",
        campaignName: "Camp B",
        adAccountId: "act_999",
        touchedAt: now,
      },
    );
    expect(first.inserted).toBe(true);

    const returningDup = vi.fn(async () => []);
    const onConflictDup = vi.fn(() => ({ returning: returningDup }));
    const valuesDup = vi.fn(() => ({ onConflictDoNothing: onConflictDup }));
    const insertDup = vi.fn(() => ({ values: valuesDup }));
    const whereUpdate = vi.fn(async () => []);
    const setUpdate = vi.fn(() => ({ where: whereUpdate }));
    const updateDup = vi.fn(() => ({ set: setUpdate }));

    const second = await recordLeadTouchpoint(
      { insert: insertDup, update: updateDup },
      {
        leadId: "lead-1",
        touchpointKey: "msg:m_123",
        channelDetail: "TIN_NHAN",
        campaignName: "Camp B",
        adAccountId: "act_999",
        touchedAt: now,
      },
    );
    expect(second.inserted).toBe(false);
    expect(updateDup).toHaveBeenCalledOnce();
  });
});
