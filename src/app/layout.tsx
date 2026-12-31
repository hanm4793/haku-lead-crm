import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";

import { AppShell } from "@/components/layout/app-shell";
import { DatabaseErrorNotice } from "@/components/layout/database-error-notice";
import { ToastProvider } from "@/components/providers/toast-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getScopedViewer } from "@/lib/auth/viewer";
import { classifyDatabaseError, isDatabaseConfigured, type DatabaseErrorKind } from "@/lib/db/client";
import { listProjectsForSwitcher, toProjectViewer } from "@/lib/db/project-repo";
import type { ProjectInfo } from "@/lib/types";

import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--font-sans",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#102a6b",
};

export const metadata: Metadata = {
  title: "SEMTOP Marketing CRM",
  applicationName: "SEMTOP CRM",
  description: "SEMTOP Marketing CRM — quản lý lead đa kênh, marketing Insights và trợ lý AI.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: ["/icons/icon-192.png"],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
      { url: "/icons/apple-icon-180.png", sizes: "180x180", type: "image/png" },
      { url: "/icons/apple-icon-167.png", sizes: "167x167", type: "image/png" },
      { url: "/icons/apple-icon-152.png", sizes: "152x152", type: "image/png" },
      { url: "/icons/apple-icon-120.png", sizes: "120x120", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "SEMTOP CRM",
  },
  formatDetection: {
    telephone: false,
  },
  other: {
    // Next.js 16 chỉ sinh `<meta name="mobile-web-app-capable">`; giữ thêm thẻ chuẩn Apple cho iOS 9–16+
    "apple-mobile-web-app-capable": "yes",
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let viewer: Awaited<ReturnType<typeof getScopedViewer>> = null;
  let dbErrorKind: DatabaseErrorKind | null = null;

  try {
    viewer = await getScopedViewer();
  } catch (err) {
    dbErrorKind = classifyDatabaseError(err);
    if (!dbErrorKind) {
      throw err;
    }
  }

  if (dbErrorKind) {
    return (
      <html lang="vi" className={plusJakarta.variable}>
        <body className="min-h-dvh bg-background font-sans antialiased selection:bg-primary/15 selection:text-primary">
          <DatabaseErrorNotice kind={dbErrorKind} />
        </body>
      </html>
    );
  }

  let projects: ProjectInfo[] = [];
  const activeProjectId: string | null = viewer?.activeProjectId ?? null;
  if (viewer && isDatabaseConfigured()) {
    if (viewer.accessibleProjects) {
      projects = viewer.accessibleProjects;
    } else {
      try {
        projects = await listProjectsForSwitcher(toProjectViewer(viewer));
      } catch {
        // Chưa có project — shell vẫn mở, super admin tạo trong Cài đặt.
      }
    }
  }

  return (
    <html lang="vi" className={plusJakarta.variable}>
      <body className="min-h-dvh bg-background font-sans antialiased selection:bg-primary/15 selection:text-primary">
        <TooltipProvider delayDuration={150}>
          <ToastProvider>
            <AppShell
              viewer={
                viewer
                  ? {
                      appUserId: viewer.appUserId,
                      fullName: viewer.fullName,
                      role: viewer.role,
                      email: viewer.email,
                      isDemo: viewer.isDemo,
                      aiEnabled: Boolean(viewer.aiEnabled),
                    }
                  : null
              }
              projects={projects}
              activeProjectId={activeProjectId}
            >
              {children}
            </AppShell>
          </ToastProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
