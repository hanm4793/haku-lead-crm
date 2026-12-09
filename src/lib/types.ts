/** Trạng thái liên hệ — cột TRẠNG THÁI trên bảng lead. */
export type ContactStatus = "CHUA_LIEN_HE" | "DA_LIEN_HE";

/** Phân loại khách — cột PHÂN LOẠI. */
export type LeadCategory =
  | "CHUA_PHAN_LOAI"
  | "KHQT"
  | "GDTD"
  | "KHD"
  | "CHUA_LH_DUOC"
  | "FAIL";

/** Lý do loại — chỉ áp dụng khi phân loại = FAIL. */
export type FailReason =
  | "SAI_SO"
  | "KHONG_CO_NHU_CAU"
  | "DA_MUA_NOI_KHAC"
  | "CHI_KHAO_GIA"
  | "NGOAI_KHA_NANG_TAI_CHINH"
  | "KH_TINH_KHAC"
  | "TRUNG_SPAM"
  | "KHAC";

export type LeadSource = "FACEBOOK" | "GOOGLE" | "TIKTOK" | "ZALO" | "WEBSITE" | "HOTLINE" | "MANUAL";

export type ChannelDetail = "TIN_NHAN" | "FORM" | "COMMENT" | "CUOC_GOI" | "CHAT_WEB";

/** Mã brand trong catalog (vd. KIA). Không còn enum Postgres cố định. */
export type BrandCode = string;

export type ActivityKind =
  | "CALL"
  | "STATUS_CHANGE"
  | "CATEGORY_CHANGE"
  | "ASSIGN_CHANGE"
  | "MISSED_CALL"
  | "NOTE"
  | "CREATE";

export interface ActivityLog {
  id: string;
  leadId: string;
  kind: ActivityKind;
  message: string;
  at: string;
  actor: string;
  /** Ghi nhận hành động do AI thực hiện thay vì người dùng. */
  byAi?: boolean;
}

export interface LeadComment {
  id: string;
  leadId: string;
  userId: string | null;
  userName: string;
  userRole?: string | null;
  content: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  replies?: LeadComment[];
}

export interface CatalogLabels {
  brand: string;
  product: string;
  location: string;
}

export interface ProjectInfo {
  id: string;
  slug: string;
  name: string;
  labels: CatalogLabels;
}

export interface LeadTouchpoint {
  id: string;
  channelDetail: ChannelDetail;
  facebookPageId: string | null;
  facebookCampaignId: string | null;
  campaignName: string | null;
  facebookAdId: string | null;
  adContent: string | null;
  /** Mã TKQC Meta (`act_...`) — chỉ cấp cho role có quyền `canFilterByAdAccount` / `canOpenMarketingLinks`. */
  adAccountId: string | null;
  postUrl: string | null;
  rawMessage: string | null;
  touchedAt: string;
}

export interface Lead {
  id: string;
  createdAt: string;
  /** Thời điểm khách tương tác quảng cáo / để lại SĐT gần nhất (giữ `createdAt` làm ngày tạo lần đầu). */
  lastAdTouchAt?: string | null;
  name: string | null;
  phone: string;
  contactStatus: ContactStatus;
  category: LeadCategory;
  failReason: FailReason | null;
  source: LeadSource;
  channelDetail: ChannelDetail;
  /** Mã brand (code), null nếu chưa gán. */
  brand: BrandCode | null;
  brandId: string | null;
  location: string;
  locationId: string | null;
  assigneeId: string | null;
  assignee: string | null;
  product: string | null;
  productId: string | null;
  /** Field phụ / FB form không map vào 3 dimension. */
  attrs: Record<string, string>;
  careNote: string | null;
  /** Hẹn gọi lại — dùng để tính "quá hạn". */
  callbackAt: string | null;
  contactCount: number;
  lastContactAt: string | null;
  campaign: string | null;
  adContent: string | null;
  costPerLead: number | null;
  /** Meta Page ID khi lead đến từ Facebook Lead Ads. */
  facebookPageId: string | null;
  /** Tên Fanpage Facebook (nạp khi mở chi tiết lead). */
  facebookPageName?: string | null;
  /** Meta Ad ID chuẩn gắn với lead (nếu có). */
  facebookAdId?: string | null;
  /** Meta Campaign ID chuẩn gắn với lead (nếu có). */
  facebookCampaignId?: string | null;
  /** Mã TKQC Meta (`act_...`) tra từ `meta_ad_insights` — chỉ cấp cho role có quyền Marketing. */
  facebookAdAccountId?: string | null;
  /** Meta Lead Form ID chuẩn gắn với lead (nếu có). */
  facebookFormId?: string | null;
  /** Lịch sử toàn bộ Chiến dịch / Bài QC / TKQC mà Lead đã tương tác (nạp khi mở chi tiết lead). */
  touchpoints?: LeadTouchpoint[];
}

export interface LeadFilters {
  search: string;
  tab: "ALL" | "CHUA_LIEN_HE" | "DA_LIEN_HE" | "QUA_HAN";
  dateFrom: string | null;
  dateTo: string | null;
  /** Mặc định `true`: khi lọc khoảng ngày sẽ khớp cả khách cũ tương tác/đăng ký lại trong kỳ (vẫn đếm 1 Lead). */
  includeReengaged?: boolean;
  sources: LeadSource[];
  channelDetails: ChannelDetail[];
  /** Brand codes. */
  brands: BrandCode[];
  locations: string[];
  assignees: string[];
  products: string[];
  categories: LeadCategory[];
  failReasons: FailReason[];
  /** Meta Page IDs — lọc lead theo Fanpage nguồn. */
  facebookPageIds: string[];
  /** Lọc theo Chiến dịch (khớp mọi điểm chạm trong `lead_touchpoints` — cả ID lẫn tên chiến dịch). */
  campaigns?: string[];
  /** Lọc theo Tài khoản quảng cáo TKQC (`act_...` trong `lead_touchpoints` — chỉ Super Admin). */
  adAccountIds?: string[];
}

export interface LeadKpis {
  total: number;
  contacted: number;
  /** total - contacted */
  uncontacted: number;
  contactRate: number;
  khqt: number;
  /** KHQT trở lên / đã liên hệ */
  khqtRate: number;
  gdtd: number;
  khd: number;
  failed: number;
  failRate: number;
  overdue: number;
}
