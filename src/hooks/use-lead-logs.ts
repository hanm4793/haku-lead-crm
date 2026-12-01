"use client";

import * as React from "react";

import type { ActivityLog, Lead } from "@/lib/types";

interface CachedLeadLogs {
  lead: Lead | null;
  logs: ActivityLog[];
  fetchedAt: number;
}

const CACHE_TTL_MS = 60_000;
const leadLogsCache = new Map<string, CachedLeadLogs>();
const inFlightRequests = new Map<string, Promise<CachedLeadLogs>>();

function getFreshCached(leadId: string): CachedLeadLogs | null {
  const entry = leadLogsCache.get(leadId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    leadLogsCache.delete(leadId);
    return null;
  }
  return entry;
}

function fetchLeadLogsShared(leadId: string, force = false): Promise<CachedLeadLogs> {
  if (!force) {
    const cached = getFreshCached(leadId);
    if (cached) return Promise.resolve(cached);
    const pending = inFlightRequests.get(leadId);
    if (pending) return pending;
  } else {
    leadLogsCache.delete(leadId);
  }

  const request = fetch(`/api/leads/${leadId}/logs`)
    .then((response) => (response.ok ? response.json() : { lead: null, logs: [] }))
    .then((data: { lead?: Lead | null; logs?: ActivityLog[] }) => {
      const entry: CachedLeadLogs = {
        lead: data.lead ?? null,
        logs: data.logs ?? [],
        fetchedAt: Date.now(),
      };
      leadLogsCache.set(leadId, entry);
      return entry;
    })
    .catch(() => ({
      lead: null,
      logs: [],
      fetchedAt: Date.now(),
    }))
    .finally(() => {
      inFlightRequests.delete(leadId);
    });

  inFlightRequests.set(leadId, request);
  return request;
}

/**
 * Chủ động gọi trước API chi tiết đầy đủ (Form & Marketing + Nhật ký) ngay khi người dùng
 * bấm vào dòng Lead hoặc nạp sẵn Lead Trước/Tiếp để chuyển trang không độ trễ.
 */
export function prefetchLeadLogs(leadId: string | null | undefined): void {
  if (!leadId || typeof window === "undefined") return;
  void fetchLeadLogsShared(leadId, false);
}

export function invalidateLeadLogsCache(leadId?: string | null): void {
  if (!leadId) {
    leadLogsCache.clear();
    return;
  }
  leadLogsCache.delete(leadId);
}

/**
 * Tải chi tiết đầy đủ của lead (gồm attrs JSONB, chiến dịch, tiêu đề QC, CPL) và lịch sử hoạt động
 * ngay lập tức khi mở popup chi tiết (không phụ thuộc đang mở tab nào).
 */
export function useLeadLogs(leadId: string | null) {
  const [loaded, setLoaded] = React.useState<{
    leadId: string;
    lead: Lead | null;
    logs: ActivityLog[];
    token: number;
  } | null>(() => {
    if (!leadId) return null;
    const cached = getFreshCached(leadId);
    return cached ? { leadId, lead: cached.lead, logs: cached.logs, token: 0 } : null;
  });
  const [reloadToken, setReloadToken] = React.useState(0);

  React.useEffect(() => {
    if (!leadId) return;

    const force = reloadToken > 0;
    if (!force) {
      const cached = getFreshCached(leadId);
      if (cached) {
        setLoaded({ leadId, lead: cached.lead, logs: cached.logs, token: reloadToken });
        return;
      }
    }

    let cancelled = false;
    const token = reloadToken;

    void fetchLeadLogsShared(leadId, force).then((entry) => {
      if (cancelled) return;
      setLoaded({ leadId, lead: entry.lead, logs: entry.logs, token });
    });

    return () => {
      cancelled = true;
    };
  }, [leadId, reloadToken]);

  const cachedNow = leadId && reloadToken === 0 ? getFreshCached(leadId) : null;
  const readyFromState = Boolean(leadId) && loaded?.leadId === leadId && loaded.token === reloadToken;
  const effective = readyFromState
    ? { lead: loaded!.lead, logs: loaded!.logs }
    : cachedNow
      ? { lead: cachedNow.lead, logs: cachedNow.logs }
      : null;

  return {
    detailLead: effective ? effective.lead : null,
    logs: effective ? effective.logs : [],
    loading: Boolean(leadId) && !effective,
    reload: React.useCallback(() => {
      if (leadId) invalidateLeadLogsCache(leadId);
      setReloadToken((n) => n + 1);
    }, [leadId]),
  };
}
