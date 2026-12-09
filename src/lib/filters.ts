import { UNASSIGNED_FILTER_VALUE } from "./constants";
import { phoneKey } from "./leads/phone";
import type { Lead, LeadFilters } from "./types";
import { endOfDay, startOfDay } from "./utils";

export const EMPTY_FILTERS: LeadFilters = {
  search: "",
  tab: "ALL",
  dateFrom: null,
  dateTo: null,
  sources: [],
  channelDetails: [],
  brands: [],
  locations: [],
  assignees: [],
  products: [],
  categories: [],
  failReasons: [],
  facebookPageIds: [],
};

/**
 * Lead quá hạn = có hẹn gọi lại, thời điểm hẹn đã trôi qua, và khách vẫn còn
 * trong phễu (chưa ký hợp đồng, chưa bị loại).
 */
export function isOverdue(lead: Lead, now: Date = new Date()) {
  if (!lead.callbackAt) return false;
  if (lead.category === "FAIL" || lead.category === "KHD") return false;
  return new Date(lead.callbackAt).getTime() < now.getTime();
}

/** Số lead cần gọi trong hôm nay (widget nhắc việc). */
export function isDueToday(lead: Lead, now: Date = new Date()) {
  if (!lead.callbackAt) return false;
  if (lead.category === "FAIL" || lead.category === "KHD") return false;
  const t = new Date(lead.callbackAt).getTime();
  return t >= startOfDay(now).getTime() && t <= endOfDay(now).getTime();
}

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export function applyLeadFilters(leads: Lead[], filters: LeadFilters, now: Date = new Date()): Lead[] {
  const search = normalize(filters.search.trim());
  const searchPhone = phoneKey(search);
  const from = filters.dateFrom ? startOfDay(new Date(filters.dateFrom)).getTime() : null;
  const to = filters.dateTo ? endOfDay(new Date(filters.dateTo)).getTime() : null;

  return leads.filter((lead) => {
    if (search) {
      const haystack = normalize(`${lead.name ?? ""} ${lead.phone}`);
      const phoneMatches = searchPhone.length >= 3 && phoneKey(lead.phone).includes(searchPhone);
      if (!haystack.includes(search) && !phoneMatches) return false;
    }

    const created = new Date(lead.createdAt).getTime();
    const lastTouch = lead.lastAdTouchAt ? new Date(lead.lastAdTouchAt).getTime() : created;
    const allowReengaged = filters.includeReengaged !== false;
    if (from !== null || to !== null) {
      const createdInWindow =
        (from === null || created >= from) && (to === null || created <= to);
      const touchInWindow =
        allowReengaged &&
        (from === null || lastTouch >= from) &&
        (to === null || lastTouch <= to);
      if (!createdInWindow && !touchInWindow) return false;
    }

    switch (filters.tab) {
      case "CHUA_LIEN_HE":
        if (lead.contactStatus !== "CHUA_LIEN_HE") return false;
        break;
      case "DA_LIEN_HE":
        if (lead.contactStatus !== "DA_LIEN_HE") return false;
        break;
      case "QUA_HAN":
        if (!isOverdue(lead, now)) return false;
        break;
    }

    if (filters.sources.length && !filters.sources.includes(lead.source)) return false;
    if (filters.channelDetails?.length && !filters.channelDetails.includes(lead.channelDetail)) return false;
    if (filters.brands.length && (!lead.brand || !filters.brands.includes(lead.brand))) return false;
    if (filters.locations.length && !filters.locations.includes(lead.location)) return false;
    if (filters.assignees.length) {
      const matchUnassigned = filters.assignees.includes(UNASSIGNED_FILTER_VALUE) && !lead.assignee;
      const matchNamed = Boolean(lead.assignee && filters.assignees.includes(lead.assignee));
      if (!matchUnassigned && !matchNamed) return false;
    }
    if (filters.products.length && !filters.products.includes(lead.product ?? "")) return false;
    if (filters.categories.length && !filters.categories.includes(lead.category)) return false;
    if (filters.failReasons.length && !filters.failReasons.includes(lead.failReason!)) return false;
    if (
      filters.facebookPageIds.length &&
      (!lead.facebookPageId || !filters.facebookPageIds.includes(lead.facebookPageId))
    ) {
      return false;
    }
    if (filters.campaigns?.length) {
      const targetSet = new Set(filters.campaigns);
      const primaryMatch =
        (lead.campaign && targetSet.has(lead.campaign)) ||
        (lead.facebookCampaignId && targetSet.has(lead.facebookCampaignId));
      const tpMatch = lead.touchpoints?.some(
        (tp) =>
          (tp.campaignName && targetSet.has(tp.campaignName)) ||
          (tp.facebookCampaignId && targetSet.has(tp.facebookCampaignId)),
      );
      if (!primaryMatch && !tpMatch) return false;
    }
    if (filters.adAccountIds?.length) {
      const acctSet = new Set(filters.adAccountIds);
      const primaryAcct = lead.facebookAdAccountId && acctSet.has(lead.facebookAdAccountId);
      const tpAcct = lead.touchpoints?.some((tp) => tp.adAccountId && acctSet.has(tp.adAccountId));
      if (!primaryAcct && !tpAcct) return false;
    }

    return true;
  });
}

/** Đếm điều kiện trong popover Bộ lọc. Khoảng ngày nằm ở nút chọn thời gian riêng, không tính vào badge. */
export function countActiveFilters(filters: LeadFilters) {
  let n = 0;
  n += filters.sources.length ? 1 : 0;
  n += filters.channelDetails?.length ? 1 : 0;
  n += filters.brands.length ? 1 : 0;
  n += filters.locations.length ? 1 : 0;
  n += filters.assignees.length ? 1 : 0;
  n += filters.products.length ? 1 : 0;
  n += filters.categories.length ? 1 : 0;
  n += filters.failReasons.length ? 1 : 0;
  n += filters.facebookPageIds.length ? 1 : 0;
  n += filters.campaigns?.length ? 1 : 0;
  n += filters.adAccountIds?.length ? 1 : 0;
  return n;
}
