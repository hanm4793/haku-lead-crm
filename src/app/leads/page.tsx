import { redirect } from "next/navigation";

import { DatabaseErrorNotice } from "@/components/layout/database-error-notice";
import { LeadsPage } from "@/components/leads/leads-page";
import { NowProvider } from "@/components/providers/now-provider";
import { isPageVisible } from "@/lib/auth/roles";
import { getScopedViewer } from "@/lib/auth/viewer";
import { catalogOptionsFromReference, DEFAULT_LEAD_CATALOG } from "@/lib/catalog";
import { classifyDatabaseError, isDatabaseConfigured } from "@/lib/db/client";
import { listFacebookPages } from "@/lib/db/facebook-pages-repo";
import { getReferenceData, queryLeadPage } from "@/lib/db/leads-repo";
import { EMPTY_FILTERS } from "@/lib/filters";
import type { LeadSearchInput } from "@/lib/leads/query";

export const metadata = { title: "Lead — SEMTOP Marketing CRM" };
export const dynamic = "force-dynamic";

/** Trang đầu tiên được render sẵn ở server; các lần lọc sau đi qua /api/leads/search. */
const INITIAL_REQUEST: LeadSearchInput = {
  filters: EMPTY_FILTERS,
  sortBy: "createdAt",
  sortOrder: "desc",
  page: 1,
  pageSize: 50,
};

export default async function Page() {
  if (!isDatabaseConfigured()) {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-8">
        <h1 className="text-xl font-bold">Chưa cấu hình database</h1>
        <p className="text-[13px] text-muted-foreground">
          Điền <code className="rounded bg-secondary px-1">DATABASE_URL</code> và{" "}
          <code className="rounded bg-secondary px-1">DIRECT_URL</code> từ Supabase vào{" "}
          <code className="rounded bg-secondary px-1">.env.local</code>, rồi chạy:
        </p>
        <pre className="rounded-lg border border-border bg-card p-3 text-[12px]">
          {`pnpm db:migrate\npnpm db:seed\npnpm dev`}
        </pre>
        <p className="text-[13px] text-muted-foreground">Chi tiết nằm trong README.md.</p>
      </div>
    );
  }

  let viewer: Awaited<ReturnType<typeof getScopedViewer>> = null;
  try {
    viewer = await getScopedViewer();
  } catch (err) {
    const dbErr = classifyDatabaseError(err);
    if (dbErr) return <DatabaseErrorNotice kind={dbErr} />;
    throw err;
  }
  if (!viewer) redirect("/login");

  const projectId = viewer.activeProjectId ?? undefined;
  const now = new Date();
  let initialData: Awaited<ReturnType<typeof queryLeadPage>>;
  let facebookPages: Awaited<ReturnType<typeof listFacebookPages>>;
  let reference: Awaited<ReturnType<typeof getReferenceData>> | null;
  try {
    [initialData, facebookPages, reference] = await Promise.all([
      queryLeadPage({ ...INITIAL_REQUEST, includeAttrs: true, now }, viewer),
      projectId
        ? listFacebookPages({ projectId })
        : viewer.role === "SUPER_ADMIN"
          ? listFacebookPages()
          : Promise.resolve([]),
      getReferenceData(projectId, viewer).catch(() => null),
    ]);
  } catch (err) {
    const dbErr = classifyDatabaseError(err);
    if (dbErr) return <DatabaseErrorNotice kind={dbErr} />;
    throw err;
  }
  const catalog = reference ? catalogOptionsFromReference(reference) : DEFAULT_LEAD_CATALOG;
  const assignees = reference?.assignees ?? [];
  const attrFields = reference?.attrFields ?? [];
  const campaignOptions = reference?.campaigns ?? [];
  const adAccountOptions = reference?.adAccounts ?? [];
  const effectiveInitialRequest: LeadSearchInput =
    attrFields.length > 0 ? { ...INITIAL_REQUEST, includeAttrs: true } : INITIAL_REQUEST;

  const fanpageOptions = facebookPages
    .filter((page) => page.active && isPageVisible(viewer, page.facebookPageId))
    .map((page) => ({
      value: page.facebookPageId,
      label: page.name?.trim() || page.facebookPageId,
    }));

  return (
    <NowProvider value={now.toISOString()}>
      <LeadsPage
        initialData={initialData}
        initialRequest={effectiveInitialRequest}
        fanpageOptions={fanpageOptions}
        campaignOptions={campaignOptions}
        adAccountOptions={adAccountOptions}
        assignees={assignees}
        catalog={catalog}
        editor={{ role: viewer.role, appUserId: viewer.appUserId, fullName: viewer.fullName }}
        attrFields={attrFields}
      />
    </NowProvider>
  );
}
