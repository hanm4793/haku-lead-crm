export const USER_ROLES = ["SUPER_ADMIN", "PARTNER_ADMIN", "STAFF"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: "Super admin",
  PARTNER_ADMIN: "Partner admin",
  STAFF: "Nhân viên",
};

export const ROLE_HINTS: Record<UserRole, string> = {
  SUPER_ADMIN: "Toàn quyền trên mọi fanpage",
  PARTNER_ADMIN: "Lead và báo cáo của các fanpage được gán",
  STAFF: "Xem lead của fanpage được gán, chỉ sửa lead của mình",
};

export function canUseAi(viewer: { role: UserRole; aiEnabled?: boolean }): boolean {
  if (viewer.role === "SUPER_ADMIN") return true;
  return viewer.role === "PARTNER_ADMIN" && Boolean(viewer.aiEnabled);
}

export function canManageUsers(role: UserRole): boolean {
  return role === "SUPER_ADMIN" || role === "PARTNER_ADMIN";
}

export function canViewMarketing(role: UserRole): boolean {
  return role === "SUPER_ADMIN";
}

/** Mở liên kết sang màn Marketing nội bộ hoặc Meta Ads Manager từ chi tiết Lead — chỉ super admin. */
export function canOpenMarketingLinks(role: UserRole): boolean {
  return canViewMarketing(role);
}

/** Xem mã Tài khoản quảng cáo (`act_...`) trên lịch sử điểm chạm Lead và lọc Lead theo TKQC — chỉ super admin. */
export function canFilterByAdAccount(role: UserRole): boolean {
  return canOpenMarketingLinks(role);
}

/** Sinh tệp khách hàng (Audience) theo dự án/fanpage và đẩy ngược lên Facebook / xuất tệp Ads. */
export function canManageAudiences(role: UserRole): boolean {
  return role === "SUPER_ADMIN";
}

export function canViewReports(role: UserRole): boolean {
  return role === "SUPER_ADMIN" || role === "PARTNER_ADMIN";
}

/** Cài đặt app và đồng bộ Facebook. */
export function canManageSettings(role: UserRole): boolean {
  return role === "SUPER_ADMIN";
}

/** Đồng bộ dữ liệu Facebook (thủ công hoặc tự động qua API/Cron) — chỉ super admin. */
export function canSyncFacebook(role: UserRole): boolean {
  return role === "SUPER_ADMIN";
}

/** Quét vét lịch sử hộp thư tin nhắn cũ trên Fanpage theo từng đợt — chỉ super admin. */
export function canBackfillFacebookMessages(role: UserRole): boolean {
  return canSyncFacebook(role);
}

/** Đăng ký Fanpage nhận sự kiện Facebook Messenger Webhook (`subscribed_apps`) — chỉ super admin. */
export function canManageFacebookWebhook(role: UserRole): boolean {
  return canManageSettings(role);
}

/** Thêm / sửa / tắt danh mục trên trang Cài đặt (legacy) — chỉ super admin. */
export function canManageCatalogs(role: UserRole): boolean {
  return canManageSettings(role);
}

/** Định nghĩa field phụ trên Cài đặt (legacy) — chỉ super admin. */
export function canManageAttrFields(role: UserRole): boolean {
  return canManageCatalogs(role);
}

/** Màn Dự án — danh sách và chi tiết project được phép. */
export function canViewProjects(role: UserRole): boolean {
  return role === "SUPER_ADMIN" || role === "PARTNER_ADMIN";
}

export function canManageCatalogsInProject(
  viewer: { role: UserRole; projectIds?: readonly string[] },
  projectId: string,
): boolean {
  if (viewer.role === "SUPER_ADMIN") return true;
  if (viewer.role !== "PARTNER_ADMIN") return false;
  return viewer.projectIds?.includes(projectId) ?? false;
}

export function canManageAttrFieldsInProject(
  viewer: { role: UserRole; projectIds?: readonly string[] },
  projectId: string,
): boolean {
  return canManageCatalogsInProject(viewer, projectId);
}

/** Tự động phân tích & tạo nhanh field phụ từ file dữ liệu mẫu bằng AI. */
export function canSuggestAttrFieldsFromSample(
  viewer: { role: UserRole; projectIds?: readonly string[] },
  projectId?: string,
): boolean {
  if (projectId) return canManageAttrFieldsInProject(viewer, projectId);
  return canManageAttrFields(viewer.role);
}

/** Tạo/sửa project, gán fanpage / partner / tài khoản ads. */
export function canManageProjects(role: UserRole): boolean {
  return role === "SUPER_ADMIN";
}

export type NavGate = "all" | "reports" | "marketing" | "users" | "projects" | "settings";

export function canSeeNav(role: UserRole, gate: NavGate): boolean {
  switch (gate) {
    case "all":
      return true;
    case "reports":
      return canViewReports(role);
    case "marketing":
      return canViewMarketing(role);
    case "users":
      return canManageUsers(role);
    case "projects":
      return canViewProjects(role);
    case "settings":
      return canManageSettings(role);
  }
}

/** Phạm vi fanpage của dữ liệu lead, báo cáo, marketing và AI. */
export type DataScope = "all" | "granted-pages" | "none";

export function dataScope(viewer: { role: UserRole; pageIds: readonly string[] }): DataScope {
  if (viewer.role === "SUPER_ADMIN") return "all";
  if (viewer.pageIds.length === 0) return "none";
  return "granted-pages";
}

/** Super admin thấy mọi fanpage, kể cả dòng chưa gắn page. Các role khác chỉ thấy id đã gán. */
export function isPageVisible(
  viewer: { role: UserRole; pageIds: readonly string[] },
  pageId: string | null | undefined,
): boolean {
  if (dataScope(viewer) === "all") return true;
  return Boolean(pageId && viewer.pageIds.includes(pageId));
}

/**
 * Khi đang xem một project (`projectPageIds` từ fanpage gắn project): chỉ page thuộc list đó.
 * `null` = không lọc thêm theo project.
 */
export function isPageInProjectScope(
  pageId: string | null | undefined,
  projectPageIds: readonly string[] | null,
): boolean {
  if (projectPageIds === null) return true;
  return Boolean(pageId && projectPageIds.includes(pageId));
}

/** Marketing / ads: chỉ super admin và thuộc fanpage của project đang xem. */
export function isMarketingRowVisible(
  viewer: { role: UserRole; pageIds: readonly string[] },
  pageId: string | null | undefined,
  projectPageIds: readonly string[] | null,
): boolean {
  if (!canViewMarketing(viewer.role)) return false;
  return isPageVisible(viewer, pageId) && isPageInProjectScope(pageId, projectPageIds);
}

/** Ai đang giữ grant fanpage. Staff dùng grant của partner. Super admin không cần grant. */
export function pageGrantUserId(row: {
  role: UserRole;
  id: string;
  partnerId: string | null;
}): string | null {
  if (row.role === "SUPER_ADMIN") return null;
  if (row.role === "STAFF") return row.partnerId;
  return row.id;
}

export interface AccountActor {
  role: UserRole;
  appUserId?: string | null;
}

export function assertCanManageAccount(
  actor: AccountActor,
  target: { role: UserRole; partnerId: string | null },
): void {
  if (actor.role === "SUPER_ADMIN") return;
  if (actor.role !== "PARTNER_ADMIN" || !actor.appUserId) {
    throw new Error("Bạn không có quyền quản lý tài khoản.");
  }
  if (target.role !== "STAFF" || target.partnerId !== actor.appUserId) {
    throw new Error("Chỉ quản lý được nhân viên của bạn.");
  }
}

export function canEmailAccount(
  actor: AccountActor,
  target: { role: UserRole; partnerId: string | null },
): boolean {
  if (actor.role === "SUPER_ADMIN") return true;
  return (
    actor.role === "PARTNER_ADMIN" &&
    Boolean(actor.appUserId) &&
    target.role === "STAFF" &&
    target.partnerId === actor.appUserId
  );
}

export interface PreparedAccount {
  role: UserRole;
  partnerId: string | null;
  projectId: string | null;
  aiEnabled: boolean;
  pageIds: string[];
}

/** Quyết định role, partner, project, cờ AI và grant trước khi ghi database. */
export function prepareCreateAccount(
  actor: AccountActor & { projectId?: string | null },
  input: {
    role: UserRole;
    partnerId?: string | null;
    projectId?: string | null;
    projectIds?: string[];
    aiEnabled?: boolean;
    pageIds?: string[];
  },
): PreparedAccount {
  if (!actor.appUserId && actor.role !== "SUPER_ADMIN") {
    throw new Error("Bạn không có quyền quản lý tài khoản.");
  }
  if (actor.role === "PARTNER_ADMIN") {
    if (input.role !== "STAFF") throw new Error("Partner admin chỉ tạo được nhân viên.");
    const primaryProjectId = input.projectId ?? input.projectIds?.[0] ?? actor.projectId ?? null;
    return {
      role: "STAFF",
      partnerId: actor.appUserId ?? null,
      projectId: primaryProjectId,
      aiEnabled: false,
      pageIds: [],
    };
  }
  if (actor.role === "SUPER_ADMIN") {
    if (input.role === "SUPER_ADMIN") throw new Error("Không tạo super admin từ màn này.");
    const primaryProjectId = input.projectId ?? input.projectIds?.[0] ?? null;
    if (input.role === "STAFF") {
      if (!input.partnerId) throw new Error("Nhân viên phải thuộc một partner admin.");
      return {
        role: "STAFF",
        partnerId: input.partnerId,
        projectId: primaryProjectId,
        aiEnabled: false,
        pageIds: [],
      };
    }
    if (!primaryProjectId) throw new Error("Partner admin phải thuộc một project.");
    return {
      role: "PARTNER_ADMIN",
      partnerId: null,
      projectId: primaryProjectId,
      aiEnabled: Boolean(input.aiEnabled),
      pageIds: input.pageIds ?? [],
    };
  }
  throw new Error("Bạn không có quyền quản lý tài khoản.");
}

export function rejectNewSuperAdmin(current: UserRole, next: UserRole): void {
  if (next === "SUPER_ADMIN" && current !== "SUPER_ADMIN") {
    throw new Error("Không tạo super admin từ màn này.");
  }
}

export function guardAccountUpdate(input: {
  isSelf: boolean;
  wasSuperAdmin: boolean;
  wasActive: boolean;
  nextRole: UserRole;
  nextActive: boolean;
  otherActiveSuperAdmins: number;
}): void {
  if (input.isSelf && input.nextActive === false) {
    throw new Error("Không thể tự vô hiệu hóa tài khoản của mình.");
  }
  if (input.isSelf && input.nextRole !== "SUPER_ADMIN" && input.wasSuperAdmin) {
    throw new Error("Không thể tự hạ quyền super admin của mình.");
  }
  const staysActiveAdmin = input.nextRole === "SUPER_ADMIN" && input.nextActive;
  if (input.wasSuperAdmin && input.wasActive && !staysActiveAdmin && input.otherActiveSuperAdmins === 0) {
    throw new Error("Phải còn ít nhất một super admin đang hoạt động.");
  }
}

/** Staff chỉ sửa lead đang được giao cho mình. Super admin và partner-admin sửa mọi lead trong phạm vi xem. */
export function canEditLead(
  viewer: { role: UserRole; appUserId?: string | null },
  lead: { assigneeId?: string | null },
): boolean {
  if (viewer.role === "STAFF") {
    return Boolean(viewer.appUserId && lead.assigneeId && lead.assigneeId === viewer.appUserId);
  }
  return viewer.role === "SUPER_ADMIN" || viewer.role === "PARTNER_ADMIN";
}

/** Chỉ super admin và partner-admin được giao hoặc đổi người phụ trách lead. */
export function canAssignLead(roleOrViewer: UserRole | { role: UserRole }): boolean {
  const role = typeof roleOrViewer === "string" ? roleOrViewer : roleOrViewer.role;
  return role === "SUPER_ADMIN" || role === "PARTNER_ADMIN";
}

/**
 * Quyền bình luận trên lead (thêm comment, trả lời):
 * Super admin và partner-admin bình luận được trên mọi lead trong phạm vi xem.
 * Nhân viên chỉ bình luận trên lead được giao cho mình.
 */
export function canCommentLead(
  viewer: { role: UserRole; appUserId?: string | null },
  lead: { assigneeId?: string | null },
): boolean {
  return canEditLead(viewer, lead);
}

/** Mọi vai trò đã đăng nhập đều được tạo lead thủ công và import lead. */
export function canCreateLead(role: UserRole): boolean {
  return role === "SUPER_ADMIN" || role === "PARTNER_ADMIN" || role === "STAFF";
}

export function canImportLeads(role: UserRole): boolean {
  return canCreateLead(role);
}

/**
 * Khi tạo lead thủ công / import:
 * - Nhân viên (STAFF): luôn lấy phụ trách là chính tài khoản đó (`viewer.appUserId`).
 * - Admin (SUPER_ADMIN / PARTNER_ADMIN): mặc định để chưa giao (`null`), hoặc lấy nhân viên được chọn.
 */
export function resolveManualLeadAssignee(
  viewer: { role: UserRole; appUserId?: string | null },
  requestedAssigneeId?: string | null,
): string | null {
  if (viewer.role === "STAFF") {
    return viewer.appUserId ?? null;
  }
  return requestedAssigneeId ?? null;
}

/**
 * Chỉ lead tạo thủ công / import (`source === "MANUAL"`) mới được sửa tên và số điện thoại.
 * Các loại lead kéo tự động từ nguồn khác (như Facebook Meta) không cho sửa tên và SĐT.
 */
export function canEditLeadProfile(
  viewer: { role: UserRole; appUserId?: string | null },
  lead: { assigneeId?: string | null; source?: string | null },
): boolean {
  if (!canEditLead(viewer, lead)) return false;
  return lead.source === "MANUAL";
}


/** Mọi tài khoản đã đăng nhập có liên kết `app_users` đều được bật/tắt Web Push Notification trên thiết bị của mình. */
export function canUsePushNotifications(viewer: {
  role: UserRole;
  appUserId?: string | null;
  isDemo?: boolean;
}): boolean {
  if (viewer.isDemo) return false;
  return Boolean(
    viewer.appUserId &&
      (viewer.role === "SUPER_ADMIN" || viewer.role === "PARTNER_ADMIN" || viewer.role === "STAFF"),
  );
}

/** Chạy tay hoặc giám sát Cron bắn nhắc lịch hẹn & bản tin hàng ngày — chỉ super admin (hoặc CRON_SECRET). */
export function canTriggerPushCron(role: UserRole): boolean {
  return canSyncFacebook(role);
}

/**
 * Nhận thông báo khi có Lead mới đồng bộ từ Facebook Ads (chưa giao phụ trách):
 * - Super admin: nhận mọi fanpage.
 * - Partner admin: chỉ nhận các fanpage đã gán cho mình (`isPageVisible`).
 * - Nhân viên (STAFF): không nhận tin thô toàn fanpage — chỉ nhận ngay khi được giao phụ trách lead.
 */
export function canReceiveNewFacebookLeadPush(
  recipient: { role: UserRole; pageIds: readonly string[] },
  facebookPageId: string | null | undefined,
): boolean {
  if (recipient.role === "SUPER_ADMIN") return true;
  if (recipient.role === "PARTNER_ADMIN") {
    return isPageVisible(recipient, facebookPageId);
  }
  return false;
}

/**
 * Kiểm tra người nhận có quyền nhận thông báo về một Lead cụ thể (giao việc, @mention, nhắc lịch hẹn gọi lại):
 * - Super admin: mọi lead.
 * - Partner admin: lead thuộc fanpage được gán hoặc lead thủ công thuộc project thành viên.
 * - Nhân viên (STAFF): chỉ nhận cho lead đang giao cho chính mình (`assigneeId === appUserId`) và nằm trong phạm vi xem.
 */
export function canReceiveLeadPush(
  recipient: {
    role: UserRole;
    appUserId: string;
    pageIds: readonly string[];
    projectIds?: readonly string[];
  },
  lead: {
    assigneeId?: string | null;
    facebookPageId?: string | null;
    source?: string | null;
    projectId?: string | null;
  },
): boolean {
  if (!recipient.appUserId) return false;
  if (recipient.role === "SUPER_ADMIN") return true;

  const inPageScope = isPageVisible(recipient, lead.facebookPageId);
  const inManualProjectScope =
    lead.source === "MANUAL" &&
    Boolean(lead.projectId && recipient.projectIds?.includes(lead.projectId));

  if (!inPageScope && !inManualProjectScope) return false;

  if (recipient.role === "PARTNER_ADMIN") return true;
  return Boolean(lead.assigneeId && lead.assigneeId === recipient.appUserId);
}
