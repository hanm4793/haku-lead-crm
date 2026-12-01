import type { Lead } from "@/lib/types";

/**
 * Deep link mở trực tiếp cửa sổ chi tiết/chỉnh sửa & xem trước của đúng Chiến dịch hoặc Bài quảng cáo
 * trên Meta Ads Manager (`/campaigns/edit` & `/ads/edit`), tránh rơi vào danh sách hàng nghìn bài QC không lọc.
 */
export function adsManagerUrl(
  level: "campaign" | "ad",
  objectId: string,
  adAccountId: string | null | undefined,
): string | null {
  const act = adAccountId?.trim().replace(/^act_/, "");
  const id = objectId.trim();
  if (!act || !id) return null;

  const url = new URL(
    `https://adsmanager.facebook.com/adsmanager/manage/${
      level === "campaign" ? "campaigns/edit" : "ads/edit"
    }`,
  );
  url.searchParams.set("act", act);
  url.searchParams.set(level === "campaign" ? "selected_campaign_ids" : "selected_ad_ids", id);
  return url.toString();
}

export interface LeadMarketingLinks {
  campaignCrmUrl: string | null;
  campaignAdsManagerUrl: string | null;
  adPostUrl: string | null;
  adCrmUrl: string | null;
  adAdsManagerUrl: string | null;
  fanpageUrl: string | null;
}

function validHttpUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Tạo các liên kết chuẩn cho khu vực "Chiến dịch & Thông số Marketing" trong chi tiết Lead.
 * - Link bài post / xem trước quảng cáo công khai (`adPostUrl`: ưu tiên bài post Facebook hoặc `preview_shareable_link` của Meta)
 *   và link Fanpage (`fanpageUrl`) mở cho mọi vai trò có quyền xem Lead.
 * - Link sang màn `/marketing` nội bộ và `Meta Ads Manager` chỉ cấp khi `canOpenMarketingLinks = true`.
 */
export function resolveLeadMarketingLinks(
  lead: Pick<
    Lead,
    | "campaign"
    | "adContent"
    | "attrs"
    | "facebookPageId"
    | "facebookAdId"
    | "facebookCampaignId"
    | "facebookAdAccountId"
  >,
  options: { canOpenMarketingLinks: boolean },
): LeadMarketingLinks {
  const allowMarketing = options.canOpenMarketingLinks;
  const campaignName = lead.campaign?.trim() || null;
  const adName = lead.attrs?._ad_name?.trim() || null;
  const adContent = lead.adContent?.trim() || null;

  const campaignCrmUrl =
    allowMarketing && campaignName ? `/marketing?search=${encodeURIComponent(campaignName)}` : null;
  const campaignAdsManagerUrl =
    allowMarketing && lead.facebookCampaignId && lead.facebookAdAccountId
      ? adsManagerUrl("campaign", lead.facebookCampaignId, lead.facebookAdAccountId)
      : null;

  const adSearchTerm = adName ?? (lead.facebookAdId ? adContent : null);
  const adCrmUrl =
    allowMarketing && adSearchTerm ? `/marketing?search=${encodeURIComponent(adSearchTerm)}` : null;
  const adAdsManagerUrl =
    allowMarketing && lead.facebookAdId && lead.facebookAdAccountId
      ? adsManagerUrl("ad", lead.facebookAdId, lead.facebookAdAccountId)
      : null;

  let adPostUrl =
    validHttpUrl(lead.attrs?._ad_post_url) ??
    validHttpUrl(lead.attrs?._ad_preview_url) ??
    validHttpUrl(lead.attrs?.link_comment) ??
    null;
  if (!adPostUrl && lead.attrs?.post_id?.trim()) {
    const match = /^(\d{5,})_(\d{5,})$/.exec(lead.attrs.post_id.trim());
    if (match) {
      adPostUrl = `https://www.facebook.com/${match[1]}/posts/${match[2]}`;
    }
  }

  const pageId = lead.facebookPageId?.trim();
  const fanpageUrl = pageId ? `https://www.facebook.com/${encodeURIComponent(pageId)}` : null;

  return {
    campaignCrmUrl,
    campaignAdsManagerUrl,
    adPostUrl,
    adCrmUrl,
    adAdsManagerUrl,
    fanpageUrl,
  };
}
