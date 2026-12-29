import { DraftCenterEntry } from "@/src/components/drafts/DraftCenterEntry";
import { NotificationBell } from "@/src/components/notifications/NotificationBell";
import type { ReactNode } from "react";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";

type AppHeaderProps = {
  title: ReactNode;
  leading?: ReactNode;
  homeHref?: string;
  homeLabel?: string;
  homePosition?: "start" | "end";
  compactOnMobile?: boolean;
  onHomeNavigate?: NonNullable<React.ComponentProps<typeof Link>["onNavigate"]>;
  status?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function AppHeader({
  title,
  leading,
  homeHref,
  homeLabel = "返回首页",
  homePosition = "start",
  compactOnMobile = false,
  onHomeNavigate,
  status,
  actions,
  className = "",
}: AppHeaderProps) {
  const homeLink = homeHref ? (
    <Link
      href={homeHref}
      onNavigate={onHomeNavigate}
      aria-label={homeLabel}
      className={`${homePosition === "start" ? "-ml-2 " : ""}inline-flex min-h-11 min-w-11 sm:min-h-8 sm:min-w-0 shrink-0 items-center gap-1 rounded-[var(--cd-radius-md)] px-2 text-[var(--cd-font-size-sm)] font-medium text-[var(--cd-color-text-secondary)] transition-colors duration-[var(--cd-motion-fast)] motion-reduce:transition-none hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)]`}
    >
      <ChevronLeft aria-hidden="true" className="h-4 w-4" />
      <span className={homePosition === "start" && !compactOnMobile ? "max-w-28 truncate sm:max-w-none" : "hidden sm:inline"}>{homeLabel}</span>
    </Link>
  ) : null;
  return (
    <div
      className={`flex h-[var(--cd-header-height)] min-w-0 items-center gap-3 px-4 sm:px-5 ${compactOnMobile ? 'max-sm:gap-1 max-sm:px-3 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11' : ''} ${className}`}
    >
      {homePosition === "start" ? homeLink : null}
      {leading ? <div className="flex shrink-0 items-center">{leading}</div> : null}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[var(--cd-font-size-lg)] font-semibold text-[var(--cd-color-text-primary)]">
          {title}
        </h1>
      </div>
      {status ? <div className="hidden shrink-0 sm:block">{status}</div> : null}
      {homeHref && <DraftCenterEntry />}
      <NotificationBell />
      {homePosition === "end" ? homeLink : null}
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
