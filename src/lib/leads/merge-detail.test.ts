import { describe, expect, it } from "vitest";

import type { Lead } from "@/lib/types";
import { mergeLeadWithDetail } from "./merge-detail";

const baseListLead: Lead = {
  id: "lead-1",
  createdAt: "2026-11-24T02:03:00.000Z",
  name: "Lương Hạnh",
  phone: "0965988294",
  contactStatus: "DA_LIEN_HE",
  category: "KHQT",
  failReason: null,
  source: "FACEBOOK",
  channelDetail: "FORM",
  brand: "KIA",
  brandId: "brand-kia",
  location: "Chưa phân bổ",
  locationId: null,
  assigneeId: "u-1",
  assignee: "Sale A",
  product: "Carnival",
  productId: "prod-1",
  attrs: {},
  careNote: "Khách quan tâm trả góp",
  callbackAt: null,
  contactCount: 1,
  lastContactAt: "2026-11-24T03:00:00.000Z",
  campaign: null,
  adContent: null,
  costPerLead: null,
  facebookPageId: null,
};

describe("mergeLeadWithDetail", () => {
  it("preserves detail marketing fields when table list omits them while keeping live row edits", () => {
    const detailLead: Lead = {
      ...baseListLead,
      contactStatus: "CHUA_LIEN_HE",
      category: "CHUA_PHAN_LOAI",
      attrs: { dong_xe: "Carnival", _ad_name: "Ad_01" },
      campaign: "Chiến dịch KIA Hòa Bình T11",
      adContent: "Ưu đãi KIA Carnival giảm 50% LPTB",
      costPerLead: 125000,
      facebookPageId: "102838068749392",
      facebookPageName: "Thaco Hòa Bình",
      facebookAdId: "ad-999",
      facebookCampaignId: "camp-888",
      facebookAdAccountId: "act_123456",
      facebookFormId: "form-777",
    };

    const merged = mergeLeadWithDetail(baseListLead, detailLead);

    expect(merged).toMatchObject({
      contactStatus: "DA_LIEN_HE",
      category: "KHQT",
      campaign: "Chiến dịch KIA Hòa Bình T11",
      adContent: "Ưu đãi KIA Carnival giảm 50% LPTB",
      costPerLead: 125000,
      facebookPageId: "102838068749392",
      facebookPageName: "Thaco Hòa Bình",
      facebookAdId: "ad-999",
      facebookCampaignId: "camp-888",
      facebookAdAccountId: "act_123456",
      facebookFormId: "form-777",
      attrs: { dong_xe: "Carnival", _ad_name: "Ad_01" },
    });
  });
});
