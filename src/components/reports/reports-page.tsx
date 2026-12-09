"use client";

import * as React from "react";
import { BarChart3, Loader2, RefreshCw, RotateCcw, Table2 } from "lucide-react";

import { updateLeadAction } from "@/app/leads/actions";
import { DateRangePicker, resolvePreset, type DateRange, type PresetId } from "@/components/common/date-range-picker";
import { ProjectSwitcher } from "@/components/layout/project-switcher";
import { LeadDetailDialog } from "@/components/leads/lead-detail-dialog";
import { LeadFilterPopover, type FanpageFilterOption } from "@/components/leads/filter-popover";
import { useNow } from "@/components/providers/now-provider";
import { useToast } from "@/components/providers/toast-provider";
import { OverviewTab } from "@/components/reports/overview-tab";
import { PivotTab } from "@/components/reports/pivot-tab";
import { ReportKpiCards } from "@/components/reports/report-kpi-cards";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLeadLogs } from "@/hooks/use-lead-logs";
import {
  canAssignLead,
  canEditLead,
  canEditLeadProfile,
  canFilterByAdAccount,
  canOpenMarketingLinks,
  type UserRole,
} from "@/lib/auth/roles";
import { mergeLeadWithDetail } from "@/lib/leads/merge-detail";
import { DEFAULT_LEAD_CATALOG, type LeadCatalogOptions } from "@/lib/catalog";
import type { AttrFieldRow } from "@/lib/db/attr-fields-repo";
import { countActiveFilters, EMPTY_FILTERS } from "@/lib/filters";
import type { PivotDimension } from "@/lib/metrics";
import type { ReportSummary } from "@/lib/reports/summary";
import type { ActivityKind, Lead, LeadFilters } from "@/lib/types";
import { cn, formatDateTime, formatShortTime } from "@/lib/utils";

interface LogEntry {
  kind: ActivityKind;
  message: string;
}

export function ReportsPage({
  initialSummary,
  fanpageOptions = [],
  campaignOptions = [],
  adAccountOptions = [],
  assignees = [],
  catalog = DEFAULT_LEAD_CATALOG,
  attrFields = [],
  editor,
}: {
  initialSummary: ReportSummary;
  fanpageOptions?: FanpageFilterOption[];
  campaignOptions?: FanpageFilterOption[];
  adAccountOptions?: FanpageFilterOption[];
  assignees?: string[];
  catalog?: LeadCatalogOptions;
  attrFields?: AttrFieldRow[];
  editor?: { role: UserRole; appUserId?: string | null };
}) {
  const now = useNow();
  const toast = useToast();

  const [preset, setPreset] = React.useState<PresetId>("THIS_MONTH");
  const [range, setRange] = React.useState<DateRange>(() => resolvePreset("THIS_MONTH", now));
  const [filters, setFilters] = React.useState<LeadFilters>(() => ({
    ...EMPTY_FILTERS,
    dateFrom: resolvePreset("THIS_MONTH", now).from,
    dateTo: resolvePreset("THIS_MONTH", now).to,
  }));
  const [groupBy, setGroupBy] = React.useState<PivotDimension>("source");
  const [splitBy, setSplitBy] = React.useState<PivotDimension | "NONE">("NONE");
  const [summary, setSummary] = React.useState(initialSummary);
  const [callList, setCallList] = React.useState(initialSummary.overview.callList);
  const [prevInitialSummary, setPrevInitialSummary] = React.useState(initialSummary);
  const [hydratedVersion, setHydratedVersion] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [selectedLead, setSelectedLead] = React.useState<Lead | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);

  const selectedId = selectedLead?.id ?? null;
  const { detailLead, logs: selectedLogs, loading: logsLoading, reload: reloadLogs } = useLeadLogs(selectedId);

  const liveSelected = selectedLead
    ? (() => {
        const base = callList.find((lead) => lead.id === selectedLead.id) ?? selectedLead;
        return mergeLeadWithDetail(base, detailLead);
      })()
    : null;
  const leadEditable = (lead: Lead) => (editor ? canEditLead(editor, { assigneeId: lead.assigneeId }) : true);
  const leadProfileEditable = (lead: Lead) =>
    editor ? canEditLeadProfile(editor, lead) : lead.source === "MANUAL";
  const allowAssign = editor ? canAssignLead(editor.role) : true;
  const allowMarketingLinks = editor ? canOpenMarketingLinks(editor.role) : true;
  const allowAdAccountFilter = editor ? canFilterByAdAccount(editor.role) : true;

  const filterCount = countActiveFilters(filters);

  const requestKey = JSON.stringify({
    filters,
    groupBy,
    splitBy: splitBy === "NONE" ? null : splitBy,
  });
  const fetchSignature = `${requestKey}|${refreshTick}`;
  const lastFetchedSignature = React.useRef(fetchSignature);
  const lastHydratedVersion = React.useRef(0);

  if (prevInitialSummary !== initialSummary) {
    setPrevInitialSummary(initialSummary);
    setSummary(initialSummary);
    setCallList(initialSummary.overview.callList);
    setHydratedVersion((v) => v + 1);
  }

  React.useEffect(() => {
    if (lastHydratedVersion.current !== hydratedVersion) {
      lastHydratedVersion.current = hydratedVersion;
      lastFetchedSignature.current = fetchSignature;
      return;
    }
    // Server đã hydrate sẵn bản đầu — bỏ qua nếu chữ ký truy vấn chưa đổi.
    if (lastFetchedSignature.current === fetchSignature) return;

    const controller = new AbortController();
    setLoading(true);

    fetch("/api/reports/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: requestKey,
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Không tải được báo cáo");
        return response.json() as Promise<ReportSummary>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        lastFetchedSignature.current = fetchSignature;
        setSummary(data);
        setCallList(data.overview.callList);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        toast.error("Không tải được báo cáo", err instanceof Error ? err.message : "Lỗi không xác định");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [requestKey, fetchSignature, hydratedVersion, toast]);

  const save = async (lead: Lead, patch: Partial<Lead>, logs: LogEntry[]): Promise<boolean> => {
    const previous = callList;
    setCallList((rows) => rows.map((row) => (row.id === lead.id ? { ...row, ...patch } : row)));
    setSelectedLead((current) => (current?.id === lead.id ? { ...current, ...patch } : current));

    const result = await updateLeadAction({ id: lead.id, patch, logs });
    if (!result.ok) {
      setCallList(previous);
      setSelectedLead(lead);
      toast.error("Không lưu được thay đổi", result.error);
      return false;
    }

    setCallList((rows) => rows.map((row) => (row.id === lead.id ? result.lead : row)));
    setSelectedLead(result.lead);
    reloadLogs();
    setRefreshTick((t) => t + 1);
    toast.success("Đã lưu thay đổi");
    return true;
  };

  const resetAllFilters = () => {
    setFilters({
      ...EMPTY_FILTERS,
      dateFrom: range.from,
      dateTo: range.to,
    });
  };

  return (
    <div className="space-y-3.5 p-3 sm:space-y-4 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
        <div className="max-md:hidden">
          <h1 className="text-xl font-bold">Báo cáo</h1>
          <p className="text-[13px] text-muted-foreground">
            Phân tích hiệu quả lead theo kênh, lý do loại, hiệu suất đội ngũ Sale &amp; tỷ lệ ký HĐ
          </p>
        </div>
        <div className="flex w-full flex-nowrap items-center gap-1.5 md:w-auto md:flex-wrap md:gap-2">
          <div className="max-md:hidden">
            <ProjectSwitcher />
          </div>

          <LeadFilterPopover
            filters={filters}
            fanpageOptions={fanpageOptions}
            campaignOptions={campaignOptions}
            adAccountOptions={adAccountOptions}
            canFilterAdAccounts={allowAdAccountFilter}
            assigneeOptions={assignees}
            catalog={catalog}
            onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
            onReset={resetAllFilters}
          />

          <div className="min-w-0 flex-1 sm:flex-none">
            <DateRangePicker
              preset={preset}
              range={range}
              className="w-full justify-start max-md:px-2.5 max-md:text-xs"
              onChange={(nextPreset, nextRange) => {
                setPreset(nextPreset);
                const resolved = nextPreset === "CUSTOM" ? nextRange : resolvePreset(nextPreset, now);
                setRange(resolved);
                setFilters((f) => ({ ...f, dateFrom: resolved.from, dateTo: resolved.to }));
              }}
            />
          </div>

          {filterCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              aria-label="Xóa lọc"
              title={`Xóa lọc (${filterCount})`}
              className="h-8 shrink-0 gap-1 border border-rose-200 bg-rose-50 px-2 text-xs font-semibold text-rose-600 hover:bg-rose-100 hover:text-rose-700 max-md:h-9 max-md:rounded-lg sm:border-transparent sm:bg-transparent sm:px-2.5 sm:font-medium sm:text-muted-foreground"
              onClick={resetAllFilters}
            >
              <RotateCcw className="size-3.5" />
              <span className="max-sm:hidden">Xóa lọc ({filterCount})</span>
            </Button>
          )}

          {summary.lastUpdatedAt && (
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              title={`Cập nhật lúc ${formatDateTime(summary.lastUpdatedAt)} — Nhấn để làm mới`}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/8 px-2 text-[11.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/15 max-md:h-9 max-md:rounded-lg sm:px-2.5 sm:text-[11px]"
            >
              <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
              <span className="max-sm:hidden">Cập nhật:</span>
              <span className="tabular-nums sm:hidden">{formatShortTime(summary.lastUpdatedAt)}</span>
              <span className="hidden tabular-nums sm:inline">{formatDateTime(summary.lastUpdatedAt)}</span>
              <RefreshCw className={cn("size-3.5 opacity-75 sm:size-3", loading && "animate-spin")} />
            </button>
          )}
          {!summary.lastUpdatedAt && loading && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />}
        </div>
      </div>

      <div className="relative">
        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none sticky top-14 z-30 mb-2 flex justify-center md:top-2"
          >
            <div className="flex items-center gap-2 rounded-full border border-border bg-card/95 px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md backdrop-blur-xs">
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
              <span>Đang cập nhật số liệu...</span>
            </div>
          </div>
        )}
        <div className={cn("space-y-4 transition-opacity duration-150", loading && "opacity-70")}>
          <ReportKpiCards current={summary.kpis} previous={summary.previousKpis} />

          <Tabs defaultValue="overview">
            <TabsList className="grid w-full grid-cols-2 border-b border-border sm:inline-flex sm:w-auto sm:justify-start">
              <TabsTrigger value="overview" className="gap-1.5">
                <BarChart3 className="size-3.5" />
                Tổng quan
              </TabsTrigger>
              <TabsTrigger value="pivot" className="gap-1.5">
                <Table2 className="size-3.5" />
                Bảng chi tiết
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="pt-3.5 sm:pt-4">
              <OverviewTab
                data={{ ...summary.overview, callList }}
                totalLeads={summary.totalLeads}
                onSelectLead={setSelectedLead}
                labels={catalog.labels}
              />
            </TabsContent>
            <TabsContent value="pivot" className="pt-3.5 sm:pt-4">
              <PivotTab
                pivot={summary.pivot.current}
                pivotByDimension={summary.pivot.byDimension}
                groupBy={groupBy}
                splitBy={splitBy}
                onGroupByChange={setGroupBy}
                onSplitByChange={setSplitBy}
                labels={catalog.labels}
              />
            </TabsContent>
          </Tabs>
        </div>
      </div>

      <LeadDetailDialog
        lead={liveSelected}
        logs={selectedLogs}
        logsLoading={logsLoading}
        open={Boolean(liveSelected)}
        onOpenChange={(open) => !open && setSelectedLead(null)}
        assignees={assignees}
        catalog={catalog}
        attrFields={attrFields}
        canAssign={allowAssign}
        canOpenMarketingLinks={allowMarketingLinks}
        readOnly={liveSelected ? !leadEditable(liveSelected) : false}
        canEditProfile={liveSelected ? leadProfileEditable(liveSelected) : false}
        onSave={(patch, entries) =>
          liveSelected && leadEditable(liveSelected) ? save(liveSelected, patch, entries) : false
        }
      />
    </div>
  );
}
