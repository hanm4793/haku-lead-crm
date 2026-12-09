import type { Lead } from "@/lib/types";

/**
 * Gộp dòng lead rút gọn ngoài bảng (`base`) với chi tiết đầy đủ tải từ `/api/leads/[id]/logs` (`detail`).
 *
 * Truy vấn danh sách (`LEAD_LIST_SELECTION`) chủ động trả `null` cho `attrs`, `campaign`, `adContent`,
 * `costPerLead`, `facebookPageId` khi bảng đang ẩn các cột đó để tối ưu tốc độ.
 * Vì vậy các trường chi tiết Marketing & attrs phải ưu tiên lấy từ `detail`, trong khi các trường
 * thao tác trực tiếp trên bảng (`contactStatus`, `category`, `assignee`, `careNote`...) giữ theo `base`.
 */
export function mergeLeadWithDetail(base: Lead | null, detail: Lead | null | undefined): Lead | null {
  if (!base) {
    return detail ?? null;
  }
  if (!detail || detail.id !== base.id) {
    return base;
  }
  return {
    ...detail,
    ...base,
    attrs: detail.attrs,
    campaign: detail.campaign ?? base.campaign,
    adContent: detail.adContent ?? base.adContent,
    costPerLead: detail.costPerLead ?? base.costPerLead,
    facebookPageId: detail.facebookPageId ?? base.facebookPageId,
    facebookPageName: detail.facebookPageName ?? base.facebookPageName ?? null,
    lastAdTouchAt: detail.lastAdTouchAt ?? base.lastAdTouchAt ?? null,
    facebookAdId: detail.facebookAdId ?? base.facebookAdId ?? null,
    facebookCampaignId: detail.facebookCampaignId ?? base.facebookCampaignId ?? null,
    facebookAdAccountId: detail.facebookAdAccountId ?? base.facebookAdAccountId ?? null,
    facebookFormId: detail.facebookFormId ?? base.facebookFormId ?? null,
    touchpoints: detail.touchpoints ?? base.touchpoints,
  };
}
