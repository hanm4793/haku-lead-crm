import { relations } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import type {
  ActivityKind,
  ChannelDetail,
  ContactStatus,
  FailReason,
  LeadCategory,
  LeadSource,
} from "@/lib/types";

/**
 * Ép danh sách giá trị của enum Postgres phải khớp đúng union type nghiệp vụ.
 *
 * `Record<T, true>` bắt buộc liệt kê đủ mọi nhánh và từ chối nhánh lạ, nên nếu
 * ai thêm một phân loại lead mới vào `src/lib/types.ts` mà quên khai báo ở đây
 * thì typecheck fail ngay thay vì để lệch âm thầm giữa code và database.
 */
function enumValues<T extends string>(members: Record<T, true>) {
  return Object.keys(members) as [T, ...T[]];
}

export const contactStatusEnum = pgEnum(
  "contact_status",
  enumValues<ContactStatus>({ CHUA_LIEN_HE: true, DA_LIEN_HE: true }),
);

export const leadCategoryEnum = pgEnum(
  "lead_category",
  enumValues<LeadCategory>({
    CHUA_PHAN_LOAI: true,
    KHQT: true,
    GDTD: true,
    KHD: true,
    CHUA_LH_DUOC: true,
    FAIL: true,
  }),
);

export const failReasonEnum = pgEnum(
  "fail_reason",
  enumValues<FailReason>({
    SAI_SO: true,
    KHONG_CO_NHU_CAU: true,
    DA_MUA_NOI_KHAC: true,
    CHI_KHAO_GIA: true,
    NGOAI_KHA_NANG_TAI_CHINH: true,
    KH_TINH_KHAC: true,
    TRUNG_SPAM: true,
    KHAC: true,
  }),
);

export const leadSourceEnum = pgEnum(
  "lead_source",
  enumValues<LeadSource>({
    FACEBOOK: true,
    GOOGLE: true,
    TIKTOK: true,
    ZALO: true,
    WEBSITE: true,
    HOTLINE: true,
    MANUAL: true,
  }),
);

export const channelDetailEnum = pgEnum(
  "channel_detail",
  enumValues<ChannelDetail>({ TIN_NHAN: true, FORM: true, COMMENT: true, CUOC_GOI: true, CHAT_WEB: true }),
);

export const activityKindEnum = pgEnum(
  "activity_kind",
  enumValues<ActivityKind>({
    CALL: true,
    STATUS_CHANGE: true,
    CATEGORY_CHANGE: true,
    ASSIGN_CHANGE: true,
    MISSED_CALL: true,
    NOTE: true,
    CREATE: true,
  }),
);

export const userRoleEnum = pgEnum("user_role", ["SUPER_ADMIN", "PARTNER_ADMIN", "STAFF"]);

export const metaInsightLevelEnum = pgEnum("meta_insight_level", ["campaign", "adset", "ad"]);
export const metaSyncKindEnum = pgEnum("meta_sync_kind", ["leads", "insights"]);
export const metaSyncStatusEnum = pgEnum("meta_sync_status", ["ok", "error"]);
/** Tài khoản ads/leads ngoài Meta Page — lưu kết nối theo project (sync đầy đủ làm sau). */
export const adPlatformEnum = pgEnum("ad_platform", ["google", "tiktok", "zalo"]);
export const attrFieldTypeEnum = pgEnum("attr_field_type", [
  "text",
  "number",
  "select",
  "multiselect",
  "boolean",
  "date",
]);

/** Project cấu hình nhãn 3 catalog dimension. Phase B: một project active. */
export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  brandLabel: text("brand_label").notNull().default("Thương hiệu"),
  productLabel: text("product_label").notNull().default("Loại sản phẩm"),
  locationLabel: text("location_label").notNull().default("Địa chỉ/Chi nhánh"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Partner / staff có thể thuộc nhiều project. */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index("project_members_user_idx").on(table.userId),
  ],
);

/** Field phụ theo project — giá trị nằm ở leads.attrs[key]. */
export const projectAttrFields = pgTable(
  "project_attr_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    fieldType: attrFieldTypeEnum("field_type").notNull().default("text"),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("project_attr_fields_project_key").on(table.projectId, table.key),
    index("project_attr_fields_project_idx").on(table.projectId),
  ],
);

export const brands = pgTable(
  "brands",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [unique("brands_project_code_key").on(table.projectId, table.code)],
);

export const locations = pgTable(
  "locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [unique("locations_project_name_key").on(table.projectId, table.name)],
);

/**
 * Nhân sự tồn tại độc lập với tài khoản đăng nhập: seed được người phụ trách
 * trước khi họ có account, rồi gắn `authUserId` vào lần đăng nhập đầu tiên.
 */
export const appUsers = pgTable(
  "app_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authUserId: uuid("auth_user_id").unique(),
    email: text("email").unique(),
    fullName: text("full_name").notNull(),
    role: userRoleEnum("role").notNull().default("STAFF"),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    /** Partner/Staff thuộc project này. Super admin để null = mọi project. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Staff thuộc partner-admin này và nhìn đúng các fanpage của partner. */
    partnerId: uuid("partner_id").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    /** Super admin bật cho từng partner-admin. Super admin luôn dùng được AI. */
    aiEnabled: boolean("ai_enabled").notNull().default(false),
    active: boolean("active").notNull().default(true),
  },
  (table) => [
    index("app_users_project_idx").on(table.projectId),
    index("app_users_partner_idx").on(table.partnerId),
  ],
);

/** Fanpage mà partner-admin được xem lead và marketing. */
export const userFacebookPages = pgTable(
  "user_facebook_pages",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    facebookPageId: text("facebook_page_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.facebookPageId] })],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (table) => [unique("products_brand_name_key").on(table.brandId, table.name)],
);

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),

    name: text("name"),
    phone: text("phone").notNull(),

    contactStatus: contactStatusEnum("contact_status").notNull().default("CHUA_LIEN_HE"),
    category: leadCategoryEnum("category").notNull().default("CHUA_PHAN_LOAI"),
    failReason: failReasonEnum("fail_reason"),

    source: leadSourceEnum("source").notNull(),
    channelDetail: channelDetailEnum("channel_detail").notNull(),

    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "restrict" }),

    assigneeId: uuid("assignee_id").references(() => appUsers.id, { onDelete: "set null" }),

    /** Field phụ / FB form không map vào 3 dimension. */
    attrs: jsonb("attrs").$type<Record<string, string>>().notNull().default({}),

    careNote: text("care_note"),
    callbackAt: timestamp("callback_at", { withTimezone: true }),
    contactCount: integer("contact_count").notNull().default(0),
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }),

    campaign: text("campaign"),
    adContent: text("ad_content"),
    costPerLead: integer("cost_per_lead"),

    facebookLeadId: text("facebook_lead_id").unique(),
    facebookFormId: text("facebook_form_id"),
    facebookPageId: text("facebook_page_id"),
    facebookAdId: text("facebook_ad_id"),
    facebookAdsetId: text("facebook_adset_id"),
    facebookCampaignId: text("facebook_campaign_id"),
    /** Thời điểm khách để lại SĐT / tương tác quảng cáo gần nhất (giữ nguyên `createdAt` làm ngày tạo lần đầu). */
    lastAdTouchAt: timestamp("last_ad_touch_at", { withTimezone: true }),
  },
  (table) => [
    index("leads_created_at_idx").on(table.createdAt.desc()),
    index("leads_phone_idx").on(table.phone),
    index("leads_category_idx").on(table.category),
    index("leads_source_idx").on(table.source),
    index("leads_location_idx").on(table.locationId),
    index("leads_assignee_idx").on(table.assigneeId),
    // Phục vụ tab "Quá hạn" và widget nhắc gọi lại.
    index("leads_callback_at_idx").on(table.callbackAt),
    index("leads_project_created_idx").on(table.projectId, table.createdAt),
    index("leads_project_updated_idx").on(table.projectId, table.updatedAt.desc()),
    index("leads_last_ad_touch_at_idx").on(table.projectId, table.lastAdTouchAt.desc()),
    index("leads_project_page_idx").on(table.projectId, table.facebookPageId),
    index("leads_brand_id_idx").on(table.brandId),
    index("leads_product_id_idx").on(table.productId),
  ],
);

/**
 * Lịch sử tất cả điểm chạm quảng cáo / chiến dịch / TKQC của một Lead.
 * Giúp giữ chống trùng `1 SĐT / Fanpage = 1 Lead` nhưng vẫn lưu vết & hiển thị lead
 * ở mọi Chiến dịch / Bài QC / Tài khoản quảng cáo mà khách từng để lại SĐT.
 */
export const leadTouchpoints = pgTable(
  "lead_touchpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** Khóa chống ghi trùng cùng 1 sự kiện Meta (vd `form:<leadgen_id>`, `msg:<mid>`, `cmt:<comment_id>`). */
    touchpointKey: text("touchpoint_key").notNull(),
    channelDetail: channelDetailEnum("channel_detail").notNull(),
    facebookPageId: text("facebook_page_id"),
    facebookLeadId: text("facebook_lead_id"),
    facebookFormId: text("facebook_form_id"),
    facebookCampaignId: text("facebook_campaign_id"),
    campaignName: text("campaign_name"),
    facebookAdsetId: text("facebook_adset_id"),
    facebookAdId: text("facebook_ad_id"),
    adContent: text("ad_content"),
    adAccountId: text("ad_account_id"),
    postUrl: text("post_url"),
    rawMessage: text("raw_message"),
    touchedAt: timestamp("touched_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("lead_touchpoints_lead_key_uidx").on(table.leadId, table.touchpointKey),
    index("lead_touchpoints_lead_touched_idx").on(table.leadId, table.touchedAt.desc()),
    index("lead_touchpoints_campaign_id_idx").on(table.facebookCampaignId),
    index("lead_touchpoints_campaign_name_idx").on(table.campaignName),
    index("lead_touchpoints_ad_id_idx").on(table.facebookAdId),
    index("lead_touchpoints_ad_account_idx").on(table.adAccountId),
    index("lead_touchpoints_touched_at_idx").on(table.touchedAt.desc()),
  ],
);

export const metaAdInsights = pgTable(
  "meta_ad_insights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adAccountId: text("ad_account_id"),
    level: metaInsightLevelEnum("level").notNull(),
    objectId: text("object_id").notNull(),
    objectName: text("object_name"),
    campaignId: text("campaign_id"),
    campaignName: text("campaign_name"),
    adsetId: text("adset_id"),
    adsetName: text("adset_name"),
    pageId: text("page_id"),
    dateStart: timestamp("date_start", { withTimezone: true }).notNull(),
    dateStop: timestamp("date_stop", { withTimezone: true }),
    spend: doublePrecision("spend"),
    impressions: integer("impressions"),
    clicks: integer("clicks"),
    reach: integer("reach"),
    leads: integer("leads"),
    cpc: doublePrecision("cpc"),
    cpm: doublePrecision("cpm"),
    ctr: doublePrecision("ctr"),
    costPerLead: doublePrecision("cost_per_lead"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("meta_ad_insights_acct_level_object_date").on(t.adAccountId, t.level, t.objectId, t.dateStart),
    index("meta_ad_insights_page_idx").on(t.pageId),
    index("meta_ad_insights_campaign_idx").on(t.campaignId),
    index("meta_ad_insights_level_date_idx").on(t.level, t.dateStart),
    index("meta_ad_insights_ad_account_idx").on(t.adAccountId),
  ],
);

export const metaSyncRuns = pgTable("meta_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: metaSyncKindEnum("kind").notNull(),
  status: metaSyncStatusEnum("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  imported: integer("imported").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  errors: integer("errors").notNull().default(0),
  message: text("message"),
});

/**
 * Fanpage Meta dùng cho Lead Ads — mỗi page thuộc đúng một project.
 * Sync lead lấy page `active` trong project (hoặc mọi page nếu super admin sync all).
 * Env FACEBOOK_PAGE_IDS chỉ bootstrap lần đầu vào project mặc định.
 */
export const facebookPages = pgTable(
  "facebook_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    facebookPageId: text("facebook_page_id").notNull().unique(),
    name: text("name"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    /** Con trỏ `after` đang quét dở lịch sử hộp thư Messenger (Cron tự quét tiếp từng đợt cho tới khi hết). */
    messengerBackfillCursor: text("messenger_backfill_cursor"),
    /** Thời điểm đã quét vét xong 100% lịch sử hộp thư cũ của Fanpage (`null` = Fanpage mới thêm cần quét vét). */
    messengerBackfilledAt: timestamp("messenger_backfilled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("facebook_pages_project_idx").on(table.projectId)],
);

/**
 * Kết nối tài khoản quảng cáo / lead ngoài Meta Page (Google, TikTok, Zalo).
 * MVP: lưu cấu hình để admin gắn vào project; pipeline sync làm sau.
 */
export const projectAdAccounts = pgTable(
  "project_ad_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    platform: adPlatformEnum("platform").notNull(),
    externalAccountId: text("external_account_id").notNull(),
    name: text("name"),
    /** Token / customer id / notes — không log ra client. */
    config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("project_ad_accounts_project_platform_ext_key").on(
      table.projectId,
      table.platform,
      table.externalAccountId,
    ),
    index("project_ad_accounts_project_idx").on(table.projectId),
  ],
);

export const activityLogs = pgTable(
  "activity_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    kind: activityKindEnum("kind").notNull(),
    message: text("message").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => appUsers.id, { onDelete: "set null" }),
    /** Giữ tên hiển thị vì có những actor không phải người: "Hệ thống", "Trợ lý AI". */
    actorName: text("actor_name").notNull(),
    byAi: boolean("by_ai").notNull().default(false),
  },
  (table) => [index("activity_logs_lead_at_idx").on(table.leadId, table.at.desc())],
);

export const leadComments = pgTable(
  "lead_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => appUsers.id, { onDelete: "set null" }),
    userName: text("user_name").notNull(),
    userRole: userRoleEnum("user_role"),
    content: text("content").notNull(),
    parentId: uuid("parent_id").references((): AnyPgColumn => leadComments.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("lead_comments_lead_idx").on(table.leadId),
    index("lead_comments_parent_idx").on(table.parentId),
    index("lead_comments_created_at_idx").on(table.createdAt.asc()),
  ],
);

export type SeedSourceType =
  | "auto_crm_or_page"
  | "crm_contacts"
  | "page_engagement"
  | "page_messaged";

export type LookalikeTierKey =
  | "0_1"
  | "0_2"
  | "0_3"
  | "1_3"
  | "3_5"
  | "5_7"
  | "7_10";

export interface AudiencePersonaConfig {
  /** Tự động đẻ dàn Tệp Tương Tự (Lookalike) trên Meta */
  enableLookalike?: boolean;
  /** Nguồn hạt giống (Seed) dùng để đẻ Lookalike */
  seedSource?: SeedSourceType;
  /** Số ngày giữ chân tương tác Fanpage (30..365, mặc định 180 ngày) */
  pageRetentionDays?: number;
  /** Các bậc thang tỷ lệ Lookalike tại VN (VD: ["0_1", "1_3", "3_5"]) */
  lookalikeTiers?: LookalikeTierKey[];
  /** Tự động đóng gói thành "Đối tượng đã lưu (Saved Audience)" kèm Chân dung (Tuổi, Giới tính, Tỉnh/Thành) */
  enableSavedAudience?: boolean;
  /** Độ tuổi tối thiểu (18..65) */
  ageMin?: number;
  /** Độ tuổi tối đa (18..65) */
  ageMax?: number;
  /** Giới tính: 0 = Tất cả, 1 = Nam, 2 = Nữ */
  gender?: 0 | 1 | 2;
  /** Danh sách mã Tỉnh/Thành Meta (VD: ["3997"] cho Hà Nam) */
  regionKeys?: string[];
}

export interface CreatedMetaAudienceItem {
  id: string;
  name: string;
  kind: "SEED_CRM" | "SEED_PAGE" | "LOOKALIKE" | "SAVED_AUDIENCE";
  detail?: string;
  createdAt?: string;
}

export interface AudienceFilterConfig {
  /** Danh sách projectId nguồn được chọn (hỗ trợ chọn nhiều dự án cùng lúc). Rỗng = dùng projectId mặc định hoặc tất cả dự án. */
  projectIds?: string[];
  /** Danh sách facebookPageId được chọn. Rỗng = tất cả fanpage/lead trong phạm vi dự án đã chọn. */
  facebookPageIds?: string[];
  /** Danh sách tên Chiến dịch quảng cáo (leads.campaign) được chọn. */
  campaigns?: string[];
  /** Chi tiết kênh (INBOX, LEAD_FORM, COMMENT, HOTLINE, ZALO_OA, LANDING_PAGE, KHAC) */
  channelDetails?: ChannelDetail[];
  /** Phân loại chất lượng lead (VD: ["KHQT", "GDTD", "KHD"]) */
  categories?: LeadCategory[];
  /** Trạng thái liên hệ */
  contactStatuses?: ContactStatus[];
  /** Lý do loại (khi lọc tệp FAIL) */
  failReasons?: FailReason[];
  /** Nguồn lead */
  sources?: LeadSource[];
  /** Thương hiệu (brand id) */
  brandIds?: string[];
  /** Sản phẩm (product id) */
  productIds?: string[];
  /** Khu vực (location id) */
  locationIds?: string[];
  /** Khoảng ngày tạo lead (YYYY-MM-DD) */
  dateFrom?: string | null;
  dateTo?: string | null;
  /** Cấu hình sinh Tệp Lookalike & Chân dung khách hàng (Saved Audience) */
  personaConfig?: AudiencePersonaConfig;
  /** Lịch sử các tệp (Gốc, Lookalike, Saved Audience) đã tạo mới trên Meta */
  createdMetaItems?: CreatedMetaAudienceItem[];
}

/**
 * Tệp khách hàng (Audience Segment) tạo theo Dự án và 1/nhiều Fanpage để
 * đẩy ngược lên Facebook Custom Audience hoặc xuất file chuẩn cho Google/TikTok/Zalo Ads.
 */
export const audienceSegments = pgTable(
  "audience_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    filters: jsonb("filters").$type<AudienceFilterConfig>().notNull().default({}),
    facebookAdAccountId: text("facebook_ad_account_id"),
    facebookAudienceId: text("facebook_audience_id"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncCount: integer("last_sync_count").notNull().default(0),
    lastSyncStatus: metaSyncStatusEnum("last_sync_status"),
    lastSyncMessage: text("last_sync_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audience_segments_project_idx").on(table.projectId),
    index("audience_segments_created_at_idx").on(table.createdAt.desc()),
  ],
);

export const leadsRelations = relations(leads, ({ one, many }) => ({
  project: one(projects, { fields: [leads.projectId], references: [projects.id] }),
  brand: one(brands, { fields: [leads.brandId], references: [brands.id] }),
  product: one(products, { fields: [leads.productId], references: [products.id] }),
  location: one(locations, { fields: [leads.locationId], references: [locations.id] }),
  assignee: one(appUsers, { fields: [leads.assigneeId], references: [appUsers.id] }),
  logs: many(activityLogs),
  comments: many(leadComments),
}));

export const leadCommentsRelations = relations(leadComments, ({ one, many }) => ({
  lead: one(leads, { fields: [leadComments.leadId], references: [leads.id] }),
  user: one(appUsers, { fields: [leadComments.userId], references: [appUsers.id] }),
  parent: one(leadComments, {
    fields: [leadComments.parentId],
    references: [leadComments.id],
    relationName: "lead_comment_replies",
  }),
  replies: many(leadComments, {
    relationName: "lead_comment_replies",
  }),
}));

export const activityLogsRelations = relations(activityLogs, ({ one }) => ({
  lead: one(leads, { fields: [activityLogs.leadId], references: [leads.id] }),
  actor: one(appUsers, { fields: [activityLogs.actorId], references: [appUsers.id] }),
}));

export const appUsersRelations = relations(appUsers, ({ one }) => ({
  location: one(locations, { fields: [appUsers.locationId], references: [locations.id] }),
  project: one(projects, { fields: [appUsers.projectId], references: [projects.id] }),
}));

export const facebookPagesRelations = relations(facebookPages, ({ one }) => ({
  project: one(projects, { fields: [facebookPages.projectId], references: [projects.id] }),
}));

export const projectAdAccountsRelations = relations(projectAdAccounts, ({ one }) => ({
  project: one(projects, { fields: [projectAdAccounts.projectId], references: [projects.id] }),
}));

export const audienceSegmentsRelations = relations(audienceSegments, ({ one }) => ({
  project: one(projects, { fields: [audienceSegments.projectId], references: [projects.id] }),
}));

export const projectAttrFieldsRelations = relations(projectAttrFields, ({ one }) => ({
  project: one(projects, { fields: [projectAttrFields.projectId], references: [projects.id] }),
}));

export const brandsRelations = relations(brands, ({ one, many }) => ({
  project: one(projects, { fields: [brands.projectId], references: [projects.id] }),
  products: many(products),
}));

export const productsRelations = relations(products, ({ one }) => ({
  project: one(projects, { fields: [products.projectId], references: [projects.id] }),
  brand: one(brands, { fields: [products.brandId], references: [brands.id] }),
}));

export const locationsRelations = relations(locations, ({ one }) => ({
  project: one(projects, { fields: [locations.projectId], references: [projects.id] }),
}));


/**
 * Thiết bị đăng ký nhận Web Push Notification (PWA iOS/Android & trình duyệt Desktop) theo từng nhân sự.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    notifyNewLead: boolean("notify_new_lead").notNull().default(true),
    notifyMention: boolean("notify_mention").notNull().default(true),
    notifyCallback: boolean("notify_callback").notNull().default(true),
    notifyDailyDigest: boolean("notify_daily_digest").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("push_subscriptions_user_idx").on(table.userId)],
);

/**
 * Sổ ghi chống bắn trùng thông báo tự động (nhắc lịch hẹn callbackAt & bản tin hàng ngày).
 */
export const pushNotificationLogs = pgTable(
  "push_notification_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("push_notification_logs_user_idx").on(table.userId),
    index("push_notification_logs_sent_at_idx").on(table.sentAt.desc()),
  ],
);

export const pushSubscriptionsRelations = relations(pushSubscriptions, ({ one }) => ({
  user: one(appUsers, { fields: [pushSubscriptions.userId], references: [appUsers.id] }),
}));

/**
 * Lưu vết nguồn quảng cáo Click-to-Messenger theo cặp `(facebook_page_id, psid)`
 * nhận từ Meta Webhook (`messages.referral`, `messaging_referrals`, `messaging_postbacks`).
 * Giúp gắn chính xác Chiến dịch & Tiêu đề bài quảng cáo ngay cả khi khách nhắn SĐT ở tin nhắn sau.
 */
export const facebookMessengerReferrals = pgTable(
  "facebook_messenger_referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    facebookPageId: text("facebook_page_id").notNull(),
    psid: text("psid").notNull(),
    adId: text("ad_id").notNull(),
    adTitle: text("ad_title"),
    postId: text("post_id"),
    refParam: text("ref_param"),
    campaignId: text("campaign_id"),
    campaignName: text("campaign_name"),
    resolvedAdContent: text("resolved_ad_content"),
    postUrl: text("post_url"),
    previewUrl: text("preview_url"),
    customerName: text("customer_name"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("fb_messenger_referrals_page_psid_uidx").on(table.facebookPageId, table.psid),
    index("fb_messenger_referrals_page_idx").on(table.facebookPageId),
    index("fb_messenger_referrals_ad_idx").on(table.adId),
  ],
);
