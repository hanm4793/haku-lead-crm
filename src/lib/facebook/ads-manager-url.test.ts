import { describe, expect, it } from "vitest";

import { adsManagerUrl, resolveLeadMarketingLinks } from "./ads-manager-url";

describe("adsManagerUrl", () => {
  it("builds direct campaign/edit and ads/edit links and strips the act_ prefix", () => {
    expect(adsManagerUrl("campaign", "111", "act_999")).toBe(
      "https://adsmanager.facebook.com/adsmanager/manage/campaigns/edit?act=999&selected_campaign_ids=111",
    );
    expect(adsManagerUrl("ad", "222", "999")).toBe(
      "https://adsmanager.facebook.com/adsmanager/manage/ads/edit?act=999&selected_ad_ids=222",
    );
    expect(adsManagerUrl("ad", "222", null)).toBeNull();
  });
});

describe("resolveLeadMarketingLinks", () => {
  const sampleLead = {
    campaign: "Chiến dịch KIA T12",
    adContent: "Ưu đãi KIA Carnival tháng 12",
    attrs: {
      _ad_name: "Ad_Carnival_01",
      _ad_preview_url: "https://fb.me/1A2b3C4d5E",
    },
    facebookPageId: "102838068749392",
    facebookAdId: "238500001",
    facebookCampaignId: "238400001",
    facebookAdAccountId: "act_888999",
  };

  it("provides CRM Marketing, direct Ads Manager edit, shareable Ad Preview, and Fanpage links for super admin", () => {
    expect(resolveLeadMarketingLinks(sampleLead, { canOpenMarketingLinks: true })).toEqual({
      campaignCrmUrl: "/marketing?search=Chi%E1%BA%BFn%20d%E1%BB%8Bch%20KIA%20T12",
      campaignAdsManagerUrl:
        "https://adsmanager.facebook.com/adsmanager/manage/campaigns/edit?act=888999&selected_campaign_ids=238400001",
      adPostUrl: "https://fb.me/1A2b3C4d5E",
      adCrmUrl: "/marketing?search=Ad_Carnival_01",
      adAdsManagerUrl:
        "https://adsmanager.facebook.com/adsmanager/manage/ads/edit?act=888999&selected_ad_ids=238500001",
      fanpageUrl: "https://www.facebook.com/102838068749392",
    });
  });

  it("hides CRM Marketing & Ads Manager links for non-marketing roles while keeping public Facebook/Preview links", () => {
    expect(
      resolveLeadMarketingLinks(
        { ...sampleLead, facebookAdAccountId: null },
        { canOpenMarketingLinks: false },
      ),
    ).toEqual({
      campaignCrmUrl: null,
      campaignAdsManagerUrl: null,
      adPostUrl: "https://fb.me/1A2b3C4d5E",
      adCrmUrl: null,
      adAdsManagerUrl: null,
      fanpageUrl: "https://www.facebook.com/102838068749392",
    });
  });
});
