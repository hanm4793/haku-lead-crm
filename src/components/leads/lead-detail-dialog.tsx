"use client";

import * as React from "react";
import {
  ArrowRightLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  History,
  Lightbulb,
  Loader2,
  MessageSquare,
  Pencil,
  Phone,
  PhoneCall,
  PhoneMissed,
  Plus,
  Save,
  StickyNote,
  UserCog,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MultiSelect } from "@/components/ui/multi-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/providers/toast-provider";
import { LeadCommentsSection } from "@/components/leads/lead-comments-section";
import { useLeadComments } from "@/hooks/use-lead-comments";
import { adsManagerUrl, resolveLeadMarketingLinks } from "@/lib/facebook/ads-manager-url";
import { normalizePhone, phoneKey, validatePhone } from "@/lib/leads/phone";
import { DEFAULT_LEAD_CATALOG, type LeadCatalogOptions } from "@/lib/catalog";
import {
  ASSIGNEES,
  UNASSIGNED_ASSIGNMENT_LABEL,
  CATEGORY_LONG_LABEL,
  CHANNEL_DETAIL_OPTIONS,
  CHANNEL_LABEL,
  FAIL_REASON_OPTIONS,
  SOURCE_OPTIONS,
} from "@/lib/constants";
import type { AttrFieldRow } from "@/lib/db/attr-fields-repo";
import type {
  ActivityKind,
  ActivityLog,
  BrandCode,
  ChannelDetail,
  FailReason,
  Lead,
  LeadCategory,
  LeadSource,
} from "@/lib/types";
import { cn, formatDateTime, toDateInputValue } from "@/lib/utils";

const CATEGORY_VALUES: LeadCategory[] = ["CHUA_PHAN_LOAI", "KHQT", "GDTD", "KHD", "CHUA_LH_DUOC", "FAIL"];

/** Sentinel cho "chưa chọn" — Radix Select không nhận value rỗng. */
const NONE = "__NONE__";

const SYSTEM_ATTR_LABELS: Record<string, string> = {
  noi_dung_tin_nhan: "Nội dung tin nhắn",
  link_inbox: "Hộp thư Messenger",
  inbox_url: "Hộp thư Messenger",
  psid: "Mã khách hàng (PSID)",
  noi_dung_comment: "Nội dung bình luận",
  link_comment: "Bình luận Facebook",
  post_id: "Mã bài viết (Post ID)",
  fb_user_id: "Facebook User ID",
};

/** Chuyển chuỗi ISO sang định dạng YYYY-MM-DDTHH:mm theo giờ Việt Nam (+07:00) cho input datetime-local. */
function toDateTimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const vnMs = d.getTime() + 7 * 60 * 60 * 1000;
  return new Date(vnMs).toISOString().slice(0, 16);
}

/** Chuyển giá trị từ input datetime-local (YYYY-MM-DDTHH:mm) sang ISO UTC theo múi giờ +07:00. */
function fromDateTimeLocalValue(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}:00+07:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T23:59:59+07:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

interface DraftState {
  source: LeadSource;
  channelDetail: ChannelDetail;
  assignee: string | null;
  category: LeadCategory;
  failReason: FailReason | null;
  brand: BrandCode | null;
  product: string | null;
  /** Tên location; null = chưa phân bổ. */
  location: string | null;
  contactCount: number;
  careNote: string;
  callbackAt: string;
}

function locationOf(lead: Lead): string | null {
  const name = lead.location?.trim();
  return name && name !== UNASSIGNED_ASSIGNMENT_LABEL ? name : null;
}

function toDraft(lead: Lead): DraftState {
  return {
    source: lead.source,
    channelDetail: lead.channelDetail,
    assignee: lead.assignee,
    category: lead.category,
    failReason: lead.failReason,
    brand: lead.brand,
    product: lead.product,
    location: locationOf(lead),
    contactCount: lead.contactCount ?? 0,
    careNote: lead.careNote ?? "",
    callbackAt: toDateTimeLocalValue(lead.callbackAt),
  };
}

type DetailTab = "care" | "comments" | "details" | "logs";

const CATEGORY_BADGE: Record<LeadCategory, { label: string; className: string }> = {
  KHQT: { label: "Khách quan tâm", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  GDTD: { label: "Giao dịch theo dõi", className: "border-blue-200 bg-blue-50 text-blue-700" },
  KHD: { label: "Ký hợp đồng", className: "border-violet-200 bg-violet-50 text-violet-700" },
  CHUA_LH_DUOC: { label: "Chưa LH được", className: "border-amber-200 bg-amber-50 text-amber-700" },
  FAIL: { label: "Không thành công", className: "border-rose-200 bg-rose-50 text-rose-700" },
  CHUA_PHAN_LOAI: { label: "Chưa phân loại", className: "border-slate-200 bg-slate-100 text-slate-600" },
};

function CategoryBadge({ category }: { category: LeadCategory }) {
  const { label, className } = CATEGORY_BADGE[category] ?? CATEGORY_BADGE.CHUA_PHAN_LOAI;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        className,
      )}
    >
      {label}
    </span>
  );
}

const TAB_TRIGGER_CLASS =
  "relative flex h-10 sm:h-11 min-w-0 items-center justify-center gap-1 sm:gap-1.5 rounded-none border-b-2 border-transparent px-1.5 sm:px-3 text-[11.5px] sm:text-xs font-semibold text-slate-600 shadow-none transition-colors data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary";

const UNSAVED_CONFIRM = "Bạn có thay đổi chưa lưu. Đóng và bỏ các thay đổi này?";

interface LeadDetailDialogProps {
  lead: Lead | null;
  logs: ActivityLog[];
  logsLoading?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Trả về false khi server từ chối, để dialog giữ nguyên chỗ đang sửa. */
  onSave: (
    patch: Partial<Lead>,
    logs: { kind: ActivityKind; message: string; byAi?: boolean }[],
  ) => boolean | void | Promise<boolean | void>;
  readOnly?: boolean;
  /** Chỉ cho phép sửa tên & SĐT khi lead được tạo thủ công / import (`source === "MANUAL"`). */
  canEditProfile?: boolean;
  canAssign?: boolean;
  /** Quyền mở liên kết sang màn Marketing nội bộ & Meta Ads Manager (`canOpenMarketingLinks`). */
  canOpenMarketingLinks?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onLogCall?: (kind: "CALL" | "MISSED_CALL", message: string) => Promise<boolean>;
  assignees?: readonly string[];
  /** Danh mục brand / sản phẩm / location và nhãn theo project. */
  catalog?: LeadCatalogOptions;
  /** Định nghĩa field phụ (active) của project. */
  attrFields?: AttrFieldRow[];
  /** Tab mở sẵn khi điều hướng từ thông báo đẩy (VD: "comments"). */
  initialTab?: DetailTab;
}

export function LeadDetailDialog({ lead, ...props }: LeadDetailDialogProps) {
  if (!lead) return null;
  // key theo lead.id để form tự khởi tạo lại khi mở sang khách khác.
  return <LeadDetailDialogBody key={lead.id} lead={lead} {...props} />;
}

function LeadDetailDialogBody({
  lead,
  logs,
  logsLoading = false,
  open,
  onOpenChange,
  onSave,
  readOnly = false,
  canEditProfile,
  canAssign = true,
  canOpenMarketingLinks = false,
  onPrev,
  onNext,
  onLogCall,
  assignees = ASSIGNEES,
  catalog = DEFAULT_LEAD_CATALOG,
  attrFields = [],
  initialTab = "care",
}: LeadDetailDialogProps & { lead: Lead }) {
  const profileEditable = !readOnly && (canEditProfile ?? lead.source === "MANUAL");
  const [activeTab, setActiveTab] = React.useState<DetailTab>(initialTab);
  const [prevInitialTab, setPrevInitialTab] = React.useState<DetailTab>(initialTab);
  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab);
    setActiveTab(initialTab);
  }
  const [draft, setDraft] = React.useState<DraftState>(() => toDraft(lead));
  const [attrDraft, setAttrDraft] = React.useState<Record<string, string>>(() => ({ ...(lead.attrs ?? {}) }));
  const [prevAttrs, setPrevAttrs] = React.useState(lead.attrs);
  if (lead.attrs !== prevAttrs) {
    setPrevAttrs(lead.attrs);
    setAttrDraft({ ...(lead.attrs ?? {}) });
  }
  const [justSaved, setJustSaved] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loggingCall, setLoggingCall] = React.useState<"CALL" | "MISSED_CALL" | null>(null);
  const toast = useToast();
  const [editingProfile, setEditingProfile] = React.useState(false);
  const [profile, setProfile] = React.useState(() => ({
    name: lead.name ?? "",
    phone: lead.phone,
    createdAt: toDateTimeLocalValue(lead.createdAt),
  }));
  const [savingProfile, setSavingProfile] = React.useState(false);
  const [aiPolishedNoteUsed] = React.useState(false);
  const { labels } = catalog;

  const {
    comments,
    commentCount,
    canComment,
    loading: loadingComments,
    error: commentsError,
    submitting: submittingComment,
    reload: reloadComments,
    addComment,
  } = useLeadComments(lead.id);

  const defKeys = new Set(attrFields.map((f) => f.key));
  const leftoverAttrs = Object.entries(lead.attrs ?? {}).filter(
    ([key]) => !defKeys.has(key) && !key.startsWith("_"),
  );
  const marketingLinks = React.useMemo(
    () => resolveLeadMarketingLinks(lead, { canOpenMarketingLinks }),
    [lead, canOpenMarketingLinks],
  );
  const secondaryAdBody =
    lead.attrs?._ad_body?.trim() &&
    lead.attrs._ad_body.trim() !== (lead.adContent ?? "").trim()
      ? lead.attrs._ad_body.trim()
      : null;

  const patch = (next: Partial<DraftState>) => {
    setDraft((d) => ({ ...d, ...next }));
    setJustSaved(false);
  };

  const patchAttr = (key: string, value: string) => {
    setAttrDraft((prev) => ({ ...prev, [key]: value }));
    setJustSaved(false);
  };

  const profileDirty =
    profileEditable &&
    (profile.name.trim() !== (lead.name ?? "") ||
      normalizePhone(profile.phone) !== lead.phone ||
      profile.createdAt !== toDateTimeLocalValue(lead.createdAt));

  const formDirty =
    draft.source !== lead.source ||
    draft.channelDetail !== lead.channelDetail ||
    draft.assignee !== lead.assignee ||
    draft.category !== lead.category ||
    draft.failReason !== lead.failReason ||
    draft.brand !== lead.brand ||
    draft.product !== lead.product ||
    draft.location !== locationOf(lead) ||
    draft.contactCount !== lead.contactCount ||
    draft.careNote !== (lead.careNote ?? "") ||
    draft.callbackAt !== toDateTimeLocalValue(lead.callbackAt) ||
    attrsDirty(attrFields, attrDraft, lead.attrs ?? {});

  const dirty = formDirty || profileDirty;

  /** Chặn đóng nhầm (Esc, click nền, nút X, vuốt xuống) khi còn chỗ sửa chưa lưu. */
  const handleOpenChange = (next: boolean) => {
    if (!next && !readOnly && dirty && !window.confirm(UNSAVED_CONFIRM)) return;
    onOpenChange(next);
  };

  const handleNavigate = React.useCallback(
    (cb?: () => void) => {
      if (!cb) return;
      if (!readOnly && dirty && !window.confirm(UNSAVED_CONFIRM)) return;
      cb();
    },
    [readOnly, dirty],
  );

  const handleSave = React.useCallback(async () => {
    if (readOnly || !dirty || saving) return;

    const entries: { kind: ActivityKind; message: string; byAi?: boolean }[] = [];
    const savePatch: Partial<Lead> & { attrs?: Record<string, string> } = {
      source: draft.source,
      channelDetail: draft.channelDetail,
      assignee: draft.assignee,
      category: draft.category,
      failReason: draft.category === "FAIL" ? draft.failReason : null,
      brand: draft.brand,
      product: draft.product,
      location: draft.location ?? UNASSIGNED_ASSIGNMENT_LABEL,
      contactCount: draft.contactCount,
      careNote: draft.careNote || null,
      callbackAt: fromDateTimeLocalValue(draft.callbackAt),
      contactStatus: draft.careNote ? "DA_LIEN_HE" : lead.contactStatus,
    };

    if (profileDirty) {
      const trimmedName = profile.name.trim();
      const normalizedPhone = normalizePhone(profile.phone);
      const phoneProblem = validatePhone(profile.phone);
      if (!trimmedName) {
        toast.error("Không lưu được thông tin khách", "Họ tên không được để trống.");
        return;
      }
      if (trimmedName.length > 120) {
        toast.error("Không lưu được thông tin khách", "Họ tên tối đa 120 ký tự.");
        return;
      }
      if (phoneProblem) {
        toast.error("Không lưu được thông tin khách", phoneProblem);
        return;
      }
      if (trimmedName !== (lead.name ?? "")) {
        savePatch.name = trimmedName;
        entries.push({ kind: "NOTE", message: `Sửa họ tên: ${lead.name ?? "(trống)"} → ${trimmedName}.` });
      }
      if (phoneKey(normalizedPhone) !== phoneKey(lead.phone) || normalizedPhone !== lead.phone) {
        savePatch.phone = normalizedPhone;
        entries.push({ kind: "NOTE", message: `Sửa số điện thoại: ${lead.phone || "(trống)"} → ${normalizedPhone}.` });
      }
      if (profile.createdAt !== toDateTimeLocalValue(lead.createdAt)) {
        const nextCreatedIso = fromDateTimeLocalValue(profile.createdAt);
        if (!nextCreatedIso) {
          toast.error("Không lưu được thông tin khách", "Thời gian tạo không hợp lệ.");
          return;
        }
        savePatch.createdAt = nextCreatedIso;
        entries.push({ kind: "NOTE", message: `Cập nhật thời gian tạo: ${formatDateTime(nextCreatedIso)}.` });
      }
    }

    if (draft.category !== lead.category) {
      entries.push({
        kind: "CATEGORY_CHANGE",
        message: `Cập nhật phân loại: ${CATEGORY_LONG_LABEL[lead.category]} → ${CATEGORY_LONG_LABEL[draft.category]}.`,
      });
    }
    if (draft.assignee !== lead.assignee) {
      entries.push({
        kind: "ASSIGN_CHANGE",
        message: `Đổi người phụ trách: ${lead.assignee ?? "Chưa giao"} → ${draft.assignee ?? "Chưa giao"}.`,
      });
    }
    if (draft.contactCount !== lead.contactCount) {
      entries.push({
        kind: "NOTE",
        message: `Cập nhật số lần liên hệ: ${lead.contactCount} → ${draft.contactCount}.`,
      });
    }
    if (draft.careNote && draft.careNote !== (lead.careNote ?? "")) {
      entries.push({
        kind: "NOTE",
        message: draft.careNote,
        byAi: aiPolishedNoteUsed,
      });
    }

    if (attrFields.length > 0) {
      const attrsPatch: Record<string, string> = {};
      for (const field of attrFields) {
        attrsPatch[field.key] = attrDraft[field.key] ?? "";
      }
      savePatch.attrs = attrsPatch;
    }

    setSaving(true);
    try {
      const result = await onSave(savePatch, entries);
      if (result !== false) {
        setJustSaved(true);
        setEditingProfile(false);
      }
    } finally {
      setSaving(false);
    }
  }, [
    readOnly,
    dirty,
    saving,
    draft,
    lead,
    profileDirty,
    profile,
    toast,
    aiPolishedNoteUsed,
    attrFields,
    attrDraft,
    onSave,
  ]);

  // Phím tắt Ctrl+S / Cmd+S để lưu nhanh & Alt+Up / Alt+Down để chuyển sang lead trước/sau
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!readOnly && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && !saving) {
          void handleSave();
        }
        return;
      }
      if (e.altKey && e.key === "ArrowUp" && onPrev) {
        e.preventDefault();
        handleNavigate(onPrev);
      } else if (e.altKey && e.key === "ArrowDown" && onNext) {
        e.preventDefault();
        handleNavigate(onNext);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, readOnly, dirty, saving, handleSave, handleNavigate, onPrev, onNext]);

  const startEditProfile = () => {
    if (!profileEditable) return;
    setProfile({
      name: lead.name ?? "",
      phone: lead.phone,
      createdAt: toDateTimeLocalValue(lead.createdAt),
    });
    setEditingProfile(true);
  };

  const saveProfile = async () => {
    const name = profile.name.trim();
    const phone = normalizePhone(profile.phone);
    const phoneProblem = validatePhone(profile.phone);
    if (!name) {
      toast.error("Không lưu được thông tin khách", "Họ tên không được để trống.");
      return;
    }
    if (name.length > 120) {
      toast.error("Không lưu được thông tin khách", "Họ tên tối đa 120 ký tự.");
      return;
    }
    if (phoneProblem) {
      toast.error("Không lưu được thông tin khách", phoneProblem);
      return;
    }

    const patchNow: Partial<Lead> = {};
    const entries: { kind: ActivityKind; message: string }[] = [];
    if (name !== (lead.name ?? "")) {
      patchNow.name = name;
      entries.push({ kind: "NOTE", message: `Sửa họ tên: ${lead.name ?? "(trống)"} → ${name}.` });
    }
    if (phoneKey(phone) !== phoneKey(lead.phone) || phone !== lead.phone) {
      patchNow.phone = phone;
      entries.push({ kind: "NOTE", message: `Sửa số điện thoại: ${lead.phone || "(trống)"} → ${phone}.` });
    }
    if (profile.createdAt !== toDateTimeLocalValue(lead.createdAt)) {
      const nextCreatedIso = fromDateTimeLocalValue(profile.createdAt);
      if (!nextCreatedIso) {
        toast.error("Không lưu được thông tin khách", "Thời gian tạo không hợp lệ.");
        return;
      }
      patchNow.createdAt = nextCreatedIso;
      entries.push({ kind: "NOTE", message: `Cập nhật thời gian tạo: ${formatDateTime(nextCreatedIso)}.` });
    }
    if (entries.length === 0) {
      setEditingProfile(false);
      return;
    }

    setSavingProfile(true);
    try {
      const result = await onSave(patchNow, entries);
      if (result === false) return;
      setEditingProfile(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleQuickLogCall = async (kind: "CALL" | "MISSED_CALL") => {
    if (!onLogCall || loggingCall) return;
    setLoggingCall(kind);
    try {
      const msg =
        kind === "CALL"
          ? "Đã gọi điện trao đổi với khách hàng."
          : "Gọi điện nhưng khách không nghe máy (Gọi nhỡ).";
      const ok = await onLogCall(kind, msg);
      if (ok) {
        setDraft((d) => ({ ...d, contactCount: d.contactCount + 1 }));
      }
    } finally {
      setLoggingCall(null);
    }
  };

  const products = (draft.brand ? catalog.productsByBrand[draft.brand] : undefined) ?? [];
  const brandOptions = withCurrent(
    catalog.brands.map((b) => ({ value: b.code, label: b.name })),
    draft.brand,
  );
  const productOptions = withCurrent(
    products.map((p) => ({ value: p, label: p })),
    draft.product,
  );
  const locationOptions = withCurrent(
    catalog.locations.map((l) => ({ value: l, label: l })),
    draft.location,
  );
  const allowedSourceOptions =
    lead.source === "MANUAL"
      ? SOURCE_OPTIONS.filter((o) => o.value === "MANUAL")
      : SOURCE_OPTIONS.filter((o) => o.value !== "MANUAL");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        variant="drawer-right"
        className="flex h-[94dvh] flex-col gap-0 overflow-hidden p-0 md:h-dvh md:w-[min(920px,calc(100vw-4.25rem))]"
      >
        {/* Header thông tin khách hàng — tối ưu chiều cao gọn gàng trên Mobile */}
        <div className="shrink-0 border-b border-border bg-white py-2.5 pr-12 pl-4 sm:py-4 sm:pr-14 sm:pl-6">
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <DialogTitle className="flex items-center gap-1.5 text-base font-bold text-slate-900 sm:text-xl">
                  <span className="truncate">{lead.name ?? "Khách chưa có tên"}</span>
                  {profileEditable && !editingProfile && (
                    <button
                      type="button"
                      title="Sửa tên, số điện thoại và ngày tạo"
                      aria-label="Sửa tên, số điện thoại và ngày tạo"
                      onClick={startEditProfile}
                      className="flex size-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary"
                    >
                      <Pencil className="size-4" />
                    </button>
                  )}
                </DialogTitle>

                {editingProfile ? (
                  <DialogDescription asChild>
                    <form
                      className="mt-2 space-y-2.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveProfile();
                      }}
                    >
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label className="text-[12px] text-muted-foreground">Họ tên</Label>
                          <Input
                            value={profile.name}
                            onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))}
                            placeholder="Khách chưa có tên"
                            maxLength={120}
                            disabled={savingProfile}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[12px] text-muted-foreground">Số điện thoại</Label>
                          <Input
                            value={profile.phone}
                            onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))}
                            inputMode="tel"
                            className="tabular-nums"
                            disabled={savingProfile}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[12px] text-muted-foreground">Thời gian tạo</Label>
                          <Input
                            type="datetime-local"
                            value={profile.createdAt}
                            onChange={(e) => setProfile((p) => ({ ...p, createdAt: e.target.value }))}
                            disabled={savingProfile}
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button type="submit" size="sm" disabled={savingProfile} className="gap-1.5">
                          {savingProfile ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                          Lưu thông tin khách
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={savingProfile}
                          onClick={() => {
                            setProfile({
                              name: lead.name ?? "",
                              phone: lead.phone,
                              createdAt: toDateTimeLocalValue(lead.createdAt),
                            });
                            setEditingProfile(false);
                          }}
                        >
                          Hủy
                        </Button>
                      </div>
                    </form>
                  </DialogDescription>
                ) : (
                  <DialogDescription asChild>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground sm:gap-2">
                      {lead.phone ? (
                        <a
                          href={`tel:${lead.phone}`}
                          className="shrink-0 font-semibold text-slate-800 tabular-nums hover:text-primary hover:underline"
                          title="Gọi trực tiếp"
                        >
                          {lead.phone}
                        </a>
                      ) : (
                        <span className="shrink-0 font-medium text-slate-700">Chưa có số điện thoại</span>
                      )}

                      {lead.phone && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(lead.phone);
                              toast.info("Đã sao chép số điện thoại");
                            }}
                            title="Sao chép số"
                            aria-label="Sao chép số điện thoại"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200"
                          >
                            <Copy className="size-3.5 text-slate-500" />
                            <span className="max-sm:sr-only">Sao chép</span>
                          </button>

                          <a
                            href={`tel:${lead.phone}`}
                            title="Gọi điện"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 active:bg-emerald-200"
                          >
                            <Phone className="size-3.5" />
                            <span>Gọi</span>
                          </a>

                          <a
                            href={`https://zalo.me/${lead.phone}`}
                            target="_blank"
                            rel="noreferrer"
                            title="Nhắn Zalo"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 active:bg-blue-200"
                          >
                            <MessageSquare className="size-3.5" />
                            <span>Zalo</span>
                          </a>

                          {!readOnly && onLogCall && (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={Boolean(loggingCall)}
                                onClick={() => void handleQuickLogCall("CALL")}
                                className="h-7 gap-1 px-2 text-[11.5px] text-emerald-700 hover:bg-emerald-50"
                              >
                                {loggingCall === "CALL" ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <PhoneCall className="size-3" />
                                )}
                                Ghi cuộc gọi
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={Boolean(loggingCall)}
                                onClick={() => void handleQuickLogCall("MISSED_CALL")}
                                className="h-7 gap-1 px-2 text-[11.5px] text-rose-700 hover:bg-rose-50"
                              >
                                {loggingCall === "MISSED_CALL" ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <PhoneMissed className="size-3" />
                                )}
                                Gọi nhỡ
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </DialogDescription>
                )}
              </div>

              {(onPrev || onNext) && (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!onPrev}
                    onClick={() => handleNavigate(onPrev)}
                    title="Lead trước (Alt + ↑)"
                    aria-label="Lead trước"
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <ChevronLeft className="size-3.5" />
                    <span className="max-sm:hidden">Trước</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!onNext}
                    onClick={() => handleNavigate(onNext)}
                    title="Lead tiếp theo (Alt + ↓)"
                    aria-label="Lead tiếp theo"
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <span className="max-sm:hidden">Tiếp</span>
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              )}
            </div>

            {/* Quick status badges — ẩn trên mobile để tiết kiệm chiều cao khi mở bàn phím */}
            <div className="no-scrollbar hidden items-center gap-1.5 overflow-x-auto sm:flex sm:flex-wrap sm:gap-2">
              <CategoryBadge category={draft.category} />
              <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                {[
                  draft.brand || `Chưa chọn ${labels.brand.toLowerCase()}`,
                  draft.product,
                  draft.location || `Chưa phân bổ ${labels.location.toLowerCase()}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs text-slate-600">
                Phụ trách: <strong className="font-medium text-slate-800">{draft.assignee || "Chưa giao"}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Thanh Tab điều hướng theo tính năng */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as DetailTab)}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="shrink-0 border-b border-border bg-slate-50/80 px-2 sm:px-6">
            <TabsList className="grid h-10 w-full grid-cols-4 gap-0 rounded-none bg-transparent p-0 sm:flex sm:h-11 sm:w-auto sm:justify-start sm:gap-4">
              <TabsTrigger value="care" className={TAB_TRIGGER_CLASS}>
                <PhoneCall className="size-3.5 shrink-0 max-[380px]:hidden sm:size-4" />
                <span className="sm:hidden">Chăm sóc</span>
                <span className="hidden sm:inline">Xử lý &amp; Chăm sóc</span>
              </TabsTrigger>
              <TabsTrigger value="comments" className={TAB_TRIGGER_CLASS}>
                <MessageSquare className="size-3.5 shrink-0 max-[380px]:hidden sm:size-4" />
                <span className="truncate">Bình luận</span>
                {commentCount > 0 && (
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-primary sm:px-2 sm:text-[11px]">
                    {commentCount}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="details" className={TAB_TRIGGER_CLASS}>
                <FileText className="size-3.5 shrink-0 max-[380px]:hidden sm:size-4" />
                <span className="sm:hidden">Thông tin</span>
                <span className="hidden sm:inline">Form &amp; Marketing</span>
                {logsLoading && <Loader2 className="size-3 shrink-0 animate-spin text-primary/70" />}
              </TabsTrigger>
              <TabsTrigger value="logs" className={TAB_TRIGGER_CLASS}>
                <History className="size-3.5 shrink-0 max-[380px]:hidden sm:size-4" />
                <span className="truncate">Nhật ký</span>
                {logsLoading && logs.length === 0 ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-slate-500" />
                ) : (
                  <span className="rounded-full bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-600 sm:px-2 sm:text-[11px]">
                    {logs.length}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
            {/* TAB 1: XỬ LÝ & CHĂM SÓC */}
            <TabsContent value="care" className="mt-0 space-y-4">
              <div className="grid gap-4 lg:grid-cols-12 lg:items-stretch">
                {/* Cột trái: Thông tin liên hệ & phân bổ */}
                <fieldset disabled={readOnly} className="flex flex-col gap-4 border-0 p-0 lg:col-span-5">
                  <div className="rounded-xl border border-border bg-slate-50/60 p-4">
                    <div className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Phân bổ & Trách nhiệm
                    </div>
                    <dl className="space-y-3 text-sm">
                      <RowControl label={labels.location}>
                        <Select
                          value={draft.location ?? NONE}
                          onValueChange={(v) => patch({ location: v === NONE ? null : v })}
                        >
                          <SelectTrigger size="sm" className="w-full bg-white sm:w-48">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NONE}>{UNASSIGNED_ASSIGNMENT_LABEL}</SelectItem>
                            {locationOptions.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </RowControl>

                      <RowControl label="Phụ trách">
                        <Select
                          value={draft.assignee ?? NONE}
                          onValueChange={(v) => patch({ assignee: v === NONE ? null : v })}
                          disabled={readOnly || !canAssign}
                        >
                          <SelectTrigger size="sm" className="w-full bg-white sm:w-48">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NONE}>Chưa giao</SelectItem>
                            {assignees.map((name) => (
                              <SelectItem key={name} value={name}>
                                {name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </RowControl>
                    </dl>
                  </div>

                  <div className="flex-1 rounded-xl border border-border bg-slate-50/60 p-4">
                    <div className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Kênh & Nguồn tiếp cận
                    </div>
                    <dl className="space-y-3 text-sm">
                      <RowControl label="Nguồn">
                        <Select
                          value={draft.source}
                          onValueChange={(v) => patch({ source: v as LeadSource })}
                          disabled={readOnly || lead.source === "MANUAL"}
                        >
                          <SelectTrigger size="sm" className="w-full bg-white sm:w-48">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {allowedSourceOptions.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </RowControl>

                      <RowControl label="Chi tiết kênh">
                        <Select
                          value={draft.channelDetail}
                          onValueChange={(v) => patch({ channelDetail: v as ChannelDetail })}
                        >
                          <SelectTrigger size="sm" className="w-full bg-white sm:w-48">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CHANNEL_DETAIL_OPTIONS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </RowControl>

                      <Row label="Tạo lúc" value={formatDateTime(lead.createdAt)} />
                      {lead.lastAdTouchAt &&
                        new Date(lead.lastAdTouchAt).getTime() - new Date(lead.createdAt).getTime() >= 5 * 60 * 1000 && (
                          <Row label="Tương tác QC gần nhất" value={formatDateTime(lead.lastAdTouchAt)} />
                        )}

                      <RowControl label="Số lần liên hệ">
                        <Input
                          type="number"
                          min={0}
                          max={9999}
                          value={draft.contactCount}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            patch({ contactCount: isNaN(val) ? 0 : Math.min(9999, Math.max(0, val)) });
                          }}
                          disabled={readOnly}
                          className="h-8 w-full bg-white text-sm tabular-nums sm:w-48"
                        />
                      </RowControl>
                    </dl>
                  </div>
                </fieldset>

                {/* Cột phải: Cập nhật kết quả tư vấn — lên đầu trên mobile vì là việc chính */}
                <fieldset
                  disabled={readOnly}
                  className="order-first flex flex-col border-0 p-0 lg:order-0 lg:col-span-7"
                >
                  <div className="flex flex-1 flex-col rounded-xl border border-border bg-white p-4 shadow-2xs">
                    <div className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cập nhật kết quả tư vấn
                    </div>

                    <div className="flex flex-1 flex-col gap-3.5">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label className="text-[13px] font-medium">Phân loại khách</Label>
                          <Select value={draft.category} onValueChange={(v) => patch({ category: v as LeadCategory })}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {CATEGORY_VALUES.map((c) => (
                                <SelectItem key={c} value={c}>
                                  {CATEGORY_LONG_LABEL[c]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        {draft.category === "FAIL" && (
                          <div className="space-y-1.5">
                            <Label className="text-[13px] font-medium">Lý do loại</Label>
                            <Select
                              value={draft.failReason ?? NONE}
                              onValueChange={(v) => patch({ failReason: v === NONE ? null : (v as FailReason) })}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="— Chọn lý do —" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NONE}>— Chọn lý do —</SelectItem>
                                {FAIL_REASON_OPTIONS.map((o) => (
                                  <SelectItem key={o.value} value={o.value}>
                                    {o.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <Label className="text-[13px] font-medium">{labels.brand}</Label>
                          <Select
                            value={draft.brand ?? NONE}
                            onValueChange={(v) => {
                              const brand = v === NONE ? null : v;
                              patch({ brand, product: brand === draft.brand ? draft.product : null });
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder={`— Chọn ${labels.brand.toLowerCase()} —`} />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>— Chưa chọn —</SelectItem>
                              {brandOptions.map((o) => (
                                <SelectItem key={o.value} value={o.value}>
                                  {o.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-[13px] font-medium">{labels.product} quan tâm</Label>
                          <Select
                            value={draft.product ?? NONE}
                            onValueChange={(v) => patch({ product: v === NONE ? null : v })}
                            disabled={!draft.brand && productOptions.length === 0}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="— Chưa xác định —" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NONE}>— Chưa xác định —</SelectItem>
                              {productOptions.map((o) => (
                                <SelectItem key={o.value} value={o.value}>
                                  {o.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {!draft.brand && (
                            <p className="text-[11px] text-muted-foreground">
                              Chọn {labels.brand.toLowerCase()} trước để lọc danh sách {labels.product.toLowerCase()}.
                            </p>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-[13px] font-medium">Hẹn gọi lại</Label>
                          <Input
                            type="datetime-local"
                            value={draft.callbackAt}
                            onChange={(e) => patch({ callbackAt: e.target.value })}
                          />
                        </div>
                      </div>

                      {/* Ghi chú chăm sóc & Gợi ý kịch bản mẫu */}
                      <div className="flex flex-1 flex-col space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-[13px] font-medium">Ghi chú nội dung đã liên hệ</Label>
                          {!readOnly && (
                            <div className="flex items-center gap-1">
                              <SaleNoteTemplatePicker
                                productLabel={draft.product || draft.brand || labels.product.toLowerCase()}
                                locationLabel={draft.location || labels.location.toLowerCase()}
                                customerName={lead.name || "anh/chị"}
                                onSelectTemplate={(text) =>
                                  patch({
                                    careNote: draft.careNote.trim()
                                      ? `${draft.careNote.trim()}\n${text}`
                                      : text,
                                  })
                                }
                              />
                            </div>
                          )}
                        </div>

                        <Textarea
                          value={draft.careNote}
                          onChange={(e) => patch({ careNote: e.target.value })}
                          placeholder={`VD: Đã tư vấn thông tin ${labels.product.toLowerCase()}, hẹn khách tuần sau ghé ${labels.location.toLowerCase()}...`}
                          className="min-h-24 flex-1 leading-relaxed"
                        />
                      </div>
                    </div>
                  </div>
                </fieldset>
              </div>

              {/* Field phụ do project cấu hình — trải rộng full-width theo lưới 3 cột để cân đối bố cục */}
              {attrFields.length > 0 && (
                <fieldset disabled={readOnly} className="min-w-0 border-0 p-0">
                  <div className="min-w-0 rounded-xl border border-border bg-slate-50/60 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Thông tin bổ sung
                      </div>
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-700">
                        {attrFields.length} trường
                      </span>
                    </div>
                    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                      {attrFields.map((field) => (
                        <div key={field.id} className="min-w-0 space-y-1">
                          <Label
                            className="block truncate text-[12.5px] text-muted-foreground"
                            title={field.label}
                          >
                            {field.label}
                            {field.required && <span className="text-rose-600"> *</span>}
                          </Label>
                          <AttrFieldInput
                            field={field}
                            value={attrDraft[field.key] ?? ""}
                            onChange={(v) => patchAttr(field.key, v)}
                            disabled={readOnly}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </fieldset>
              )}
            </TabsContent>

            {/* TAB 2: BÌNH LUẬN & TRAO ĐỔI NỘI BỘ */}
            <TabsContent value="comments" className="mt-0">
              <LeadCommentsSection
                comments={comments}
                loading={loadingComments}
                error={commentsError}
                onRetry={reloadComments}
                submitting={submittingComment}
                canComment={canComment}
                readOnly={readOnly}
                mentionUsers={assignees}
                onAddComment={addComment}
              />
            </TabsContent>

            {/* TAB 3: DỮ LIỆU FORM & MARKETING */}
            <TabsContent value="details" className="mt-0">
              <fieldset disabled={readOnly} className="min-w-0 border-0 p-0">
                <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
                  {/* Cột 1: Câu hỏi & dữ liệu từ form khách điền */}
                  <div className="min-w-0 rounded-xl border border-border bg-slate-50/60 p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Dữ liệu từ Form / Tin nhắn / Bình luận
                      </div>
                      {logsLoading && leftoverAttrs.length === 0 ? (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
                      ) : (
                        leftoverAttrs.length > 0 && (
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-slate-700">
                            {leftoverAttrs.length} trường
                          </span>
                        )
                      )}
                    </div>

                    {logsLoading && leftoverAttrs.length === 0 ? (
                      <div className="space-y-3 py-2" aria-busy="true">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin text-primary" />
                          <span>Đang tải dữ liệu Form &amp; Marketing...</span>
                        </div>
                        {[1, 2, 3].map((idx) => (
                          <div key={idx} className="space-y-1.5 border-t border-slate-200/60 pt-2.5 first:border-t-0 first:pt-0">
                            <div className="h-3 w-2/5 animate-pulse rounded bg-slate-200/80" />
                            <div className="h-4 w-4/5 animate-pulse rounded bg-slate-200" />
                          </div>
                        ))}
                      </div>
                    ) : leftoverAttrs.length === 0 ? (
                      <p className="py-6 text-center text-xs text-muted-foreground">
                        Không có câu trả lời nào chưa được cấu hình thành field phụ.
                      </p>
                    ) : (
                      <dl className="divide-y divide-slate-200/60 text-sm">
                        {leftoverAttrs.map(([key, value]) => {
                          const trimmed = (value ?? "").trim();
                          const attrLabel = SYSTEM_ATTR_LABELS[key] ?? key;
                          const isUrl = /^https?:\/\//i.test(trimmed);
                          if (isUrl) {
                            const isFbComment = key === "link_comment";
                            const isFbInbox =
                              !isFbComment &&
                              (key === "inbox_url" ||
                                key === "link_inbox" ||
                                /facebook\.com|fb\.com/i.test(trimmed));
                            return (
                              <div key={key} className="py-2.5 first:pt-0 last:pb-0">
                                <RowControl label={attrLabel}>
                                  <a
                                    href={trimmed}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 hover:text-blue-800"
                                  >
                                    <span>
                                      {isFbComment
                                        ? "Mở bình luận Facebook"
                                        : isFbInbox
                                          ? "Mở Inbox Facebook"
                                          : "Mở liên kết"}
                                    </span>
                                    <ExternalLink className="size-3.5" />
                                  </a>
                                </RowControl>
                              </div>
                            );
                          }
                          return (
                            <div key={key} className="py-2.5 first:pt-0 last:pb-0">
                              <Row label={attrLabel} value={value} />
                            </div>
                          );
                        })}
                      </dl>
                    )}
                  </div>

                  {/* Cột 2: Thông tin chiến dịch & kỹ thuật */}
                  <div className="min-w-0 rounded-xl border border-border bg-slate-50/60 p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Chiến dịch &amp; Thông số Marketing
                      </div>
                      {logsLoading && (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
                      )}
                    </div>

                    <dl className="space-y-3 text-sm">
                      {/* Chiến dịch */}
                      {lead.campaign ? (
                        <Row label="Chiến dịch" value={lead.campaign} />
                      ) : logsLoading ? (
                        <SkeletonRow label="Chiến dịch" widthClass="w-40" />
                      ) : (
                        <Row label="Chiến dịch" value="—" />
                      )}

                      {/* Nội dung / Tiêu đề quảng cáo */}
                      {lead.adContent ? (
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                            <dt className="shrink-0 text-muted-foreground">Nội dung quảng cáo</dt>
                            <dd className="min-w-0 sm:text-right">
                              <div className="wrap-break-word font-medium text-slate-800" title={lead.adContent}>
                                {lead.adContent}
                              </div>
                              {secondaryAdBody && (
                                <div className="mt-0.5 wrap-break-word text-xs text-slate-600">
                                  {secondaryAdBody}
                                </div>
                              )}
                              {marketingLinks.adPostUrl && (
                                <div className="mt-1.5 flex flex-wrap gap-1.5 sm:justify-end">
                                  <a
                                    href={marketingLinks.adPostUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex touch-manipulation items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100 hover:text-blue-800"
                                  >
                                    <span>Xem bài quảng cáo</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                </div>
                              )}
                            </dd>
                          </div>
                        </div>
                      ) : logsLoading ? (
                        <SkeletonRow label="Nội dung quảng cáo" widthClass="w-44" />
                      ) : (
                        <Row label="Nội dung quảng cáo" value="—" />
                      )}

                      {/* Fanpage Facebook */}
                      {lead.facebookPageId && marketingLinks.fanpageUrl ? (
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                          <dt className="shrink-0 text-muted-foreground">Fanpage Facebook</dt>
                          <dd className="min-w-0 sm:text-right">
                            <a
                              href={marketingLinks.fanpageUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex touch-manipulation items-center gap-1 font-medium text-blue-700 underline-offset-2 hover:underline"
                              title="Mở trang Fanpage Facebook"
                            >
                              <span className="wrap-break-word">
                                {lead.facebookPageName || lead.facebookPageId}
                              </span>
                              <ExternalLink className="size-3.5 shrink-0" />
                            </a>
                            {lead.facebookPageName && (
                              <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                                ID: {lead.facebookPageId}
                              </div>
                            )}
                          </dd>
                        </div>
                      ) : logsLoading ? (
                        <SkeletonRow label="Fanpage Facebook" widthClass="w-36" />
                      ) : (
                        <Row label="Fanpage Facebook" value="—" />
                      )}

                      <Row label="Số lần liên hệ" value={String(draft.contactCount)} />
                      <Row
                        label="Lần liên hệ cuối"
                        value={lead.lastContactAt ? formatDateTime(lead.lastContactAt) : "Chưa liên hệ"}
                      />
                    </dl>

                    {/* Lịch sử tất cả Chiến dịch / Quảng cáo / TKQC mà Lead từng tương tác */}
                    {lead.touchpoints && lead.touchpoints.length > 0 && (
                      <div className="mt-4 border-t border-slate-200/80 pt-3.5">
                        <div className="mb-2.5 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Lịch sử Chiến dịch &amp; TKQC đã tương tác
                          </span>
                          <span className="rounded-full bg-blue-100/80 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-blue-800">
                            {lead.touchpoints.length} đợt
                          </span>
                        </div>

                        <ol className="space-y-2">
                          {lead.touchpoints.map((tp, idx) => {
                            const tpCampAdsUrl =
                              canOpenMarketingLinks && tp.facebookCampaignId && tp.adAccountId
                                ? adsManagerUrl("campaign", tp.facebookCampaignId, tp.adAccountId)
                                : null;
                            const tpAdAdsUrl =
                              canOpenMarketingLinks && tp.facebookAdId && tp.adAccountId
                                ? adsManagerUrl("ad", tp.facebookAdId, tp.adAccountId)
                                : null;
                            const tpCrmMarketingUrl =
                              canOpenMarketingLinks && tp.campaignName
                                ? `/marketing?search=${encodeURIComponent(tp.campaignName)}`
                                : null;

                            return (
                              <li
                                key={tp.id}
                                className="space-y-1.5 rounded-lg border border-slate-200/90 bg-white p-3 text-xs shadow-2xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={cn(
                                        "rounded px-1.5 py-0.5 text-[10px] font-bold",
                                        idx === 0
                                          ? "bg-blue-50 text-blue-700"
                                          : "bg-slate-100 text-slate-600",
                                      )}
                                    >
                                      {idx === 0 && lead.touchpoints!.length > 1
                                        ? "Đợt gần nhất"
                                        : idx === lead.touchpoints!.length - 1
                                          ? "Lần đầu"
                                          : `Đợt #${lead.touchpoints!.length - idx}`}
                                    </span>
                                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-700">
                                      {CHANNEL_LABEL[tp.channelDetail] ?? tp.channelDetail}
                                    </span>
                                    {canOpenMarketingLinks && tp.adAccountId && (
                                      <span className="rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-violet-700">
                                        TKQC: {tp.adAccountId}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                                    {formatDateTime(tp.touchedAt)}
                                  </span>
                                </div>

                                <div className="space-y-1 text-[12.5px]">
                                  <div className="wrap-break-word text-slate-700">
                                    <span className="text-muted-foreground">Chiến dịch: </span>
                                    {tpCampAdsUrl ? (
                                      <a
                                        href={tpCampAdsUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-semibold text-blue-700 underline-offset-2 hover:underline"
                                      >
                                        {tp.campaignName || tp.facebookCampaignId}
                                      </a>
                                    ) : tpCrmMarketingUrl ? (
                                      <a
                                        href={tpCrmMarketingUrl}
                                        className="font-semibold text-blue-700 underline-offset-2 hover:underline"
                                      >
                                        {tp.campaignName}
                                      </a>
                                    ) : (
                                      <span className="font-semibold text-slate-900">
                                        {tp.campaignName || tp.facebookCampaignId || "Tự nhiên / Chưa gắn chiến dịch"}
                                      </span>
                                    )}
                                  </div>

                                  {tp.adContent && (
                                    <div className="wrap-break-word text-slate-700">
                                      <span className="text-muted-foreground">Quảng cáo: </span>
                                      {tpAdAdsUrl ? (
                                        <a
                                          href={tpAdAdsUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="font-medium text-slate-800 underline-offset-2 hover:text-blue-700 hover:underline"
                                        >
                                          {tp.adContent}
                                        </a>
                                      ) : (
                                        <span className="font-medium text-slate-800">{tp.adContent}</span>
                                      )}
                                      {tp.postUrl && (
                                        <a
                                          href={tp.postUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="ml-2 inline-flex touch-manipulation items-center gap-0.5 text-[11px] font-semibold text-blue-700 hover:underline"
                                        >
                                          <span>Bài QC</span>
                                          <ExternalLink className="size-2.5" />
                                        </a>
                                      )}
                                    </div>
                                  )}

                                  {tp.rawMessage && (
                                    <p className="line-clamp-2 rounded bg-slate-50 px-2 py-1 text-[11.5px] text-slate-600">
                                      {tp.rawMessage}
                                    </p>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    )}
                  </div>
                </div>
              </fieldset>
            </TabsContent>

            {/* TAB 4: NHẬT KÝ THAO TÁC */}
            <TabsContent value="logs" className="mt-0">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Lịch sử & Nhật ký hoạt động
                    </h3>
                    <p className="text-xs text-muted-foreground">Toàn bộ thao tác trên lead — ai thực hiện, lúc nào.</p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600">
                    {logs.length} thao tác
                  </span>
                </div>

                {logsLoading ? (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border py-10 text-xs text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    Đang tải nhật ký hoạt động...
                  </div>
                ) : logs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                    Chưa có nhật ký ghi nhận.
                  </div>
                ) : (
                  <ol className="divide-y divide-border/60 rounded-xl border border-border bg-white shadow-2xs">
                    {logs.map((log) => (
                      <li
                        key={log.id}
                        className="flex items-start gap-3 p-3.5 text-[13px] transition-colors hover:bg-slate-50/50"
                      >
                        <LogIcon kind={log.kind} />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-800">{log.message}</p>
                          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                            {formatDateTime(log.at)} · <span className="font-medium text-slate-600">{log.actor}</span>
                            {log.byAi && (
                              <span className="ml-1.5 rounded bg-violet-50 px-1 py-0.5 text-[10.5px] font-semibold text-violet-700">
                                AI
                              </span>
                            )}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </TabsContent>
          </div>
        </Tabs>

        {/* Footer lưu thay đổi */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-white px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] sm:px-6 md:py-3.5">
          <div className="text-xs text-muted-foreground">
            {readOnly ? (
              <span className="text-slate-500">Chế độ chỉ xem. Lead này chưa được giao cho bạn.</span>
            ) : dirty ? (
              <span className="font-medium text-amber-600">
                • Có thông tin chưa lưu <span className="max-md:hidden">(Ctrl+S để lưu)</span>
              </span>
            ) : justSaved ? (
              <span className="font-medium text-emerald-600">✓ Đã lưu tất cả thay đổi</span>
            ) : (
              <span>Không có thay đổi</span>
            )}
          </div>

          <div className="flex items-center gap-2 max-sm:w-full">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleOpenChange(false)}
              className="max-sm:h-9 max-sm:flex-1"
            >
              Đóng
            </Button>
            {!readOnly && (
              <Button
                type="button"
                size="sm"
                onClick={() => void handleSave()}
                disabled={!dirty || saving}
                className="gap-1.5 max-sm:h-9 max-sm:flex-[1.5]"
              >
                {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Lưu thay đổi
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface SaleTemplateItem {
  id: string;
  title: string;
  content: string;
  custom?: boolean;
}

const CUSTOM_TEMPLATES_STORAGE_KEY = "haku:sale-note-templates";

const DEFAULT_SALE_TEMPLATES: SaleTemplateItem[] = [
  {
    id: "quote-interested",
    title: "Đã tư vấn & báo giá (Khách quan tâm)",
    content:
      "Đã liên hệ tư vấn thông tin và báo giá {san_pham}. Khách hàng quan tâm, đang cân nhắc thêm và hẹn phản hồi lại.",
  },
  {
    id: "visit-appointment",
    title: "Hẹn khách ghé trực tiếp / Trải nghiệm",
    content:
      "Đã tư vấn chi tiết {san_pham}. Khách hẹn sắp xếp thời gian ghé {dai_ly} để xem và trải nghiệm trực tiếp.",
  },
  {
    id: "zalo-installment",
    title: "Gửi bảng tính trả góp & ưu đãi qua Zalo",
    content:
      "Đã kết bạn Zalo và gửi bảng tính chi phí trả góp kèm chương trình ưu đãi {san_pham}. Đang chờ khách xem và phản hồi.",
  },
  {
    id: "no-answer",
    title: "Gọi chưa nghe máy (Chưa LH được)",
    content:
      "Liên hệ số điện thoại nhưng khách chưa bắt máy. Đã nhắn tin Zalo giới thiệu thông tin {san_pham}, hẹn gọi lại khung giờ khác.",
  },
  {
    id: "busy-callback",
    title: "Khách đang bận — Hẹn gọi lại sau",
    content: "Khách đang bận công việc chưa tiện trao đổi, hẹn liên hệ lại vào khung giờ thuận tiện hơn.",
  },
  {
    id: "researching",
    title: "Khách tham khảo giá — Chưa mua ngay",
    content:
      "Khách mới tìm hiểu thông tin {san_pham} để tham khảo giá, dự kiến thời gian tới mới có kế hoạch mua. Lưu lịch chăm sóc định kỳ.",
  },
  {
    id: "not-interested",
    title: "Không còn nhu cầu / Đã mua nơi khác",
    content: "Đã trao đổi nhưng khách không còn nhu cầu / đã mua sản phẩm nơi khác.",
  },
];

function interpolateTemplate(
  raw: string,
  vars: { productLabel: string; locationLabel: string; customerName: string },
): string {
  return raw
    .replace(/\{san_pham\}/g, vars.productLabel)
    .replace(/\{dai_ly\}/g, vars.locationLabel)
    .replace(/\{ten\}/g, vars.customerName);
}

function SaleNoteTemplatePicker({
  productLabel,
  locationLabel,
  customerName,
  onSelectTemplate,
}: {
  productLabel: string;
  locationLabel: string;
  customerName: string;
  onSelectTemplate: (text: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState("");
  const [newContent, setNewContent] = React.useState("");
  const [customTemplates, setCustomTemplates] = React.useState<SaleTemplateItem[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = window.localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as SaleTemplateItem[]) : [];
    } catch {
      return [];
    }
  });

  const saveCustomTemplates = (next: SaleTemplateItem[]) => {
    setCustomTemplates(next);
    try {
      window.localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const handleAddCustom = () => {
    const title = newTitle.trim();
    const content = newContent.trim();
    if (!title || !content) return;
    const item: SaleTemplateItem = {
      id: `custom-${Date.now()}`,
      title,
      content,
      custom: true,
    };
    saveCustomTemplates([item, ...customTemplates]);
    setNewTitle("");
    setNewContent("");
    setAdding(false);
  };

  const handleDeleteCustom = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    saveCustomTemplates(customTemplates.filter((t) => t.id !== id));
  };

  const allTemplates = [...customTemplates, ...DEFAULT_SALE_TEMPLATES];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-[11.5px] text-blue-600 hover:bg-blue-50 hover:text-blue-700"
        >
          <Lightbulb className="size-3.5" />
          Gợi ý kịch bản
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-88 max-w-[calc(100vw-1.5rem)] p-2.5 sm:w-96">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-800">Chọn mẫu ghi chú / kịch bản sale</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-2 text-[11px] text-primary"
            onClick={() => setAdding((v) => !v)}
          >
            <Plus className="size-3" />
            {adding ? "Đóng" : "Tạo mẫu mới"}
          </Button>
        </div>

        {adding && (
          <div className="mb-2.5 space-y-2 rounded-md border border-border bg-slate-50 p-2.5">
            <Input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Tên kịch bản (VD: Hẹn lái thử cuối tuần)"
              className="h-7 bg-white text-xs"
            />
            <Textarea
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Nội dung mẫu... (hỗ trợ biến {san_pham}, {dai_ly}, {ten})"
              rows={2}
              className="min-h-14 bg-white text-xs"
            />
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => setAdding(false)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-6 px-2.5 text-[11px]"
                disabled={!newTitle.trim() || !newContent.trim()}
                onClick={handleAddCustom}
              >
                Lưu mẫu
              </Button>
            </div>
          </div>
        )}

        <div className="thin-scrollbar max-h-64 space-y-1 overflow-y-auto overscroll-contain">
          {allTemplates.map((tpl) => {
            const preview = interpolateTemplate(tpl.content, {
              productLabel,
              locationLabel,
              customerName,
            });
            return (
              <div
                key={tpl.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  onSelectTemplate(preview);
                  setOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectTemplate(preview);
                    setOpen(false);
                  }
                }}
                className="group flex cursor-pointer items-start justify-between gap-2 rounded-md border border-transparent p-2 text-left transition-colors hover:border-blue-100 hover:bg-blue-50/50 active:bg-blue-50"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-800 group-hover:text-blue-700">
                      {tpl.title}
                    </span>
                    {tpl.custom && (
                      <span className="rounded bg-blue-100 px-1 py-0.2 text-[9px] font-semibold text-blue-700">
                        Tự tạo
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                    {preview}
                  </p>
                </div>
                {tpl.custom && (
                  <button
                    type="button"
                    onClick={(e) => handleDeleteCustom(tpl.id, e)}
                    className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Xóa mẫu này"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function attrsDirty(fields: AttrFieldRow[], draft: Record<string, string>, saved: Record<string, string>) {
  for (const field of fields) {
    const a = (draft[field.key] ?? "").trim();
    const b = (saved[field.key] ?? "").trim();
    if (a !== b) return true;
  }
  return false;
}

function AttrFieldInput({
  field,
  value,
  onChange,
  disabled = false,
}: {
  field: AttrFieldRow;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  if (field.fieldType === "select") {
    const options = withCurrent(
      field.options.map((o) => ({ value: o, label: o })),
      value || null,
    );
    return (
      <Select value={value || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)} disabled={disabled}>
        <SelectTrigger size="sm" className="w-full bg-white text-xs">
          <SelectValue placeholder="— Chọn —" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>— Chưa chọn —</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (field.fieldType === "multiselect") {
    const selected = value
      ? value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const known = new Set(field.options);
    const mergedOptions = [
      ...selected.filter((s) => !known.has(s)),
      ...field.options,
    ].map((o) => ({ value: o, label: o }));

    return (
      <MultiSelect
        options={mergedOptions}
        selected={selected}
        onChange={(next) => onChange(next.join(", "))}
        placeholder="— Chọn nhiều —"
        searchable={mergedOptions.length > 5}
        disabled={disabled}
        displayMode="labels"
        className="h-8 bg-white text-xs max-md:h-9"
      />
    );
  }
  if (field.fieldType === "boolean") {
    const checked = value === "true";
    return (
      <label
        className={cn(
          "flex h-8 cursor-pointer items-center gap-2.5 rounded-md border border-input bg-white px-3 text-xs shadow-xs transition-colors hover:bg-slate-50 max-md:h-9",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <Checkbox
          checked={checked}
          disabled={disabled}
          onCheckedChange={(c) => onChange(c ? "true" : "false")}
        />
        <span className={cn("font-medium", checked ? "text-slate-800" : "text-muted-foreground")}>
          {checked ? "Có" : "Không"}
        </span>
      </label>
    );
  }
  if (field.fieldType === "date") {
    return (
      <Input
        type="date"
        value={value ? toDateInputValue(value) : ""}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 bg-white max-md:h-9"
      />
    );
  }
  return (
    <Input
      type={field.fieldType === "number" ? "number" : "text"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 bg-white max-md:h-9"
    />
  );
}

/** Thêm giá trị hiện tại vào đầu danh sách nếu nó không còn trong danh mục. */
function withCurrent(options: { value: string; label: string }[], current: string | null) {
  if (!current || options.some((o) => o.value === current)) return options;
  return [{ value: current, label: current }, ...options];
}

function SkeletonRow({ label, widthClass = "w-32" }: { label: string; widthClass?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="max-w-[55%] min-w-0 truncate text-muted-foreground" title={label}>
        {label}
      </dt>
      <dd aria-hidden="true">
        <div className={cn("h-4 animate-pulse rounded bg-slate-200/90", widthClass)} />
      </dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const safeValue = value ?? "";
  const shouldStack =
    label.length > 24 ||
    label.length + safeValue.length > 42 ||
    safeValue.includes("\n");

  if (shouldStack) {
    return (
      <div className="min-w-0 space-y-1">
        <dt className="block w-full truncate text-xs text-muted-foreground sm:text-[13px]" title={label}>
          {label}
        </dt>
        <dd className="min-w-0 wrap-break-word font-medium text-slate-800" title={safeValue}>
          {safeValue || "—"}
        </dd>
      </div>
    );
  }

  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="max-w-[55%] min-w-0 truncate text-muted-foreground" title={label}>
        {label}
      </dt>
      <dd className="min-w-0 wrap-break-word text-right font-medium text-slate-800" title={safeValue}>
        {safeValue || "—"}
      </dd>
    </div>
  );
}

function RowControl({ label, children }: { label: string; children: React.ReactNode }) {
  const longLabel = label.length > 24;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1",
        !longLabel && "sm:flex-row sm:items-center sm:justify-between sm:gap-4",
      )}
    >
      <dt
        className={cn(
          "min-w-0 truncate text-xs text-muted-foreground sm:text-sm",
          longLabel ? "block w-full" : "sm:max-w-[50%]",
        )}
        title={label}
      >
        {label}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

const LOG_ICONS: Record<ActivityKind, React.ComponentType<{ className?: string }>> = {
  CALL: Phone,
  MISSED_CALL: PhoneMissed,
  STATUS_CHANGE: ArrowRightLeft,
  CATEGORY_CHANGE: ArrowRightLeft,
  ASSIGN_CHANGE: UserCog,
  NOTE: StickyNote,
  CREATE: StickyNote,
};

function LogIcon({ kind }: { kind: ActivityKind }) {
  const Icon = LOG_ICONS[kind] ?? StickyNote;
  return (
    <span
      className={cn(
        "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full",
        kind === "MISSED_CALL" ? "bg-rose-50 text-rose-600" : "bg-slate-100 text-slate-500",
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}
