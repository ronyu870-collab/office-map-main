import { SystemConfigProvider } from "@/src/lib/system-config/client";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { SessionProvider } from "@/src/components/SessionProvider";
import { SWRConfig } from "swr";
import { WorkspaceTrail } from "@/src/components/WorkspaceTrail";
import { NavigationProgress } from "@/src/components/NavigationProgress";
import { RootErrorBoundary } from "@/src/components/ErrorBoundary/RootErrorBoundary";
import { DemoProvider, DemoBanner } from "@/src/components/demo";
import { ImpersonationProvider } from "@/src/contexts/ImpersonationContext";
import { ImpersonationBanner } from "@/src/components/ImpersonationBanner";
import { PageViewTracker } from "@/src/components/PageViewTracker";
import { PerformanceReporter } from "@/src/components/PerformanceReporter";
import { HtmlLanguage } from "@/src/i18n/useLanguage";

import { BRAND_TITLE } from "@/src/lib/pageTitle";

export const metadata: Metadata = {
  title: {
    default: BRAND_TITLE,
    template: `%s | ${BRAND_TITLE}`,
  },
  description: "Colliers Beijing 办公楼市场数据与研究平台",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="h-full flex flex-col">
        <RootErrorBoundary>
          <HtmlLanguage />
          <NavigationProgress />
          <PerformanceReporter />
          <SWRConfig
            value={{
              revalidateOnFocus: false,
              dedupingInterval: 10000, // Increased from 5s to 10s to reduce unnecessary requests
              revalidateOnReconnect: true,
              errorRetryCount: 3,
              errorRetryInterval: 2000,
              shouldRetryOnError: true,
            }}
          >
            <SessionProvider>
              <ImpersonationProvider>
                <SystemConfigProvider><DemoProvider>
                  <PageViewTracker />
                  <ImpersonationBanner />
                  <DemoBanner />
                  <WorkspaceTrail>{children}</WorkspaceTrail>
                </DemoProvider></SystemConfigProvider>
              </ImpersonationProvider>
            </SessionProvider>
          </SWRConfig>
        </RootErrorBoundary>
      </body>
    </html>
  );
}
