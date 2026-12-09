import { redirect } from "next/navigation";

import { MarketingPage } from "@/components/marketing/marketing-page";
import {
  canManageAudiences,
  canManageProjects,
  canManageSettings,
  canViewMarketing,
  dataScope,
  isMarketingRowVisible,
  isPageVisible,
} from "@/lib/auth/roles";
import { getScopedViewer } from "@/lib/auth/viewer";
import {
  listAudienceCampaignOptions,
  listAudienceSegments,
} from "@/lib/db/audiences-repo";
import { isDatabaseConfigured } from "@/lib/db/client";
import {
  hasSyncedInsights,
  latestInsightSync,
  listAdInsights,
  listCampaignInsights,
  queryCrmAttributionByPage,
} from "@/lib/db/insights-repo";
import { listFacebookPages } from "@/lib/db/facebook-pages-repo";
import { getReferenceData } from "@/lib/db/leads-repo";
import {
  listProjects,
  listProjectsForSwitcher,
  toProjectViewer,
} from "@/lib/db/project-repo";
import { getFacebookConfig } from "@/lib/facebook/env";
import { getLatestDataTimestamp } from "@/lib/facebook/last-sync";
import { toDateInputValue } from "@/lib/utils";

export const metadata = { title: "Marketing — SEMTOP Marketing CRM" };
export const dynamic = "force-dynamic";

function getInitialMarketingWindow() {
  const now = new Date();
  const from = new Date(now.getTime() - 90 * 86_400_000).toISOString().slice(0, 10);
  const to = now.toISOString().slice(0, 10);
  return {
    range: { from, to },
    today: toDateInputValue(now.toISOString()),
  };
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [viewer, resolvedSearchParams] = await Promise.all([getScopedViewer(), searchParams]);
  if (!viewer) redirect("/login?next=%2Fmarketing");
  if (!canViewMarketing(viewer.role)) redirect("/leads");
  const projectId = viewer.activeProjectId ?? undefined;
  const loadAudiencesOnServer =
    canManageAudiences(viewer.role) && resolvedSearchParams?.tab === "audiences";

  if (!isDatabaseConfigured()) {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-8">
        <h1 className="text-xl font-bold">Chưa cấu hình database</h1>
        <p className="text-[13px] text-muted-foreground">
          Cần <code className="rounded bg-secondary px-1">DATABASE_URL</code> để xem Insights.
        </p>
      </div>
    );
  }

  const viewerScopedPageIds =
    dataScope(viewer) !== "all" ? [...viewer.pageIds] : null;
  const { range, today } = getInitialMarketingWindow();

  const [
    campaignRows,
    adInsightRows,
    allPages,
    accessibleProjects,
    savedAudiences,
    audienceCampaigns,
    latestSync,
    latestDataAt,
    crmRows,
    reference,
  ] = await Promise.all([
    listCampaignInsights(range, viewerScopedPageIds),
    listAdInsights(range, viewerScopedPageIds),
    listFacebookPages().catch(() => []),
    viewer.accessibleProjects
      ? Promise.resolve(viewer.accessibleProjects)
      : canManageProjects(viewer.role)
        ? listProjects({ activeOnly: true }).catch(() => [])
        : listProjectsForSwitcher(toProjectViewer(viewer)).catch(() => []),
    loadAudiencesOnServer ? listAudienceSegments().catch(() => []) : Promise.resolve([]),
    loadAudiencesOnServer ? listAudienceCampaignOptions().catch(() => []) : Promise.resolve([]),
    latestInsightSync(),
    getLatestDataTimestamp(projectId),
    queryCrmAttributionByPage({
      from: range.from,
      to: range.to,
      pageIds: viewerScopedPageIds,
    }).catch(() => []),
    getReferenceData(projectId).catch(() => null),
  ]);

  const hasSynced =
    campaignRows.length > 0 || adInsightRows.length > 0 ? true : await hasSyncedInsights();

  const adRows = adInsightRows.filter((row) => isMarketingRowVisible(viewer, row.pageId, viewerScopedPageIds));
  const campaignIds =
    viewerScopedPageIds !== null
      ? new Set(adRows.map((row) => row.campaignId).filter(Boolean))
      : null;
  const rows = campaignIds ? campaignRows.filter((row) => campaignIds.has(row.objectId)) : campaignRows;
  const visiblePages = allPages
    .filter((page) => isPageVisible(viewer, page.facebookPageId))
    .map((page) => ({ id: page.facebookPageId, name: page.name }));
  const audiencePages = allPages
    .filter((page) => page.active && isPageVisible(viewer, page.facebookPageId))
    .map((page) => ({
      id: page.facebookPageId,
      name: page.name,
      projectId: page.projectId,
    }));
  const projectOptions = accessibleProjects.map((p) => ({ id: p.id, name: p.name }));
  const brandOptions = reference?.brands.map((b) => ({ code: b.code, name: b.name })) ?? [];
  const config = getFacebookConfig();
  const syncedAt = latestSync?.finishedAt ?? latestDataAt ?? null;

  return (
    <MarketingPage
      rows={rows}
      adRows={adRows}
      crmRows={crmRows}
      brandOptions={brandOptions}
      pages={visiblePages}
      activeProjectId={viewer.activeProjectId ?? null}
      projects={projectOptions}
      allPages={audiencePages}
      savedAudiences={savedAudiences}
      audienceCampaigns={audienceCampaigns}
      audiencesInitiallyLoaded={loadAudiencesOnServer}
      canManageAudiences={canManageAudiences(viewer.role)}
      tokenConfigured={Boolean(config?.token)}
      hasSynced={hasSynced}
      configured={Boolean(config?.adAccountId) || Boolean(config?.token)}
      adAccountId={config?.adAccountId ?? null}
      syncedAt={syncedAt}
      today={today}
      canSync={canManageSettings(viewer.role)}
    />
  );
}
