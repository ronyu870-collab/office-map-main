'use client';

import * as React from 'react';
import { useAdminEditProtection } from './AdminEditProtection';
import { useRouter } from 'next/navigation';
import { Activity, BookOpen, Settings, ChevronRight, Database, FileText, Layers, MessageSquareWarning, MonitorCog, Users, X } from 'lucide-react';
import { ADMIN_GROUPS, ADMIN_SECTIONS, ADMIN_SECTION_META, adminHref, type AdminSection } from './adminNavigation';

const ICONS = {
  users: Users,
  settings: Settings,
  database: Database,
  submissions: FileText,
  'buildings-materials': BookOpen,
  logs: Activity,
  'ai-management': MonitorCog,
  pm: Layers,
  operations: MessageSquareWarning,
} satisfies Record<AdminSection, typeof Users>;

export const AdminMobileNavigation = React.createContext({ open: false, close: () => {} });

interface AdminSidebarProps {
  active: AdminSection;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

function SidebarContents({ active, onMobileClose }: AdminSidebarProps) {
  const router = useRouter();
  const advanced = ADMIN_GROUPS[2];
  const [expanded, setExpanded] = React.useState(ADMIN_SECTION_META[active].group === advanced);
  const { requestNavigation } = useAdminEditProtection();

  const select = (section: AdminSection) => {
    if (section === active) {
      onMobileClose?.();
      return;
    }
    void requestNavigation(() => {
      router.push(adminHref(section));
      onMobileClose?.();
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-3 lg:hidden">
        <span className="text-[13px] font-semibold text-[var(--cd-color-text-primary)]">系统管理</span>
        <button type="button" onClick={onMobileClose} className="grid size-11 place-items-center rounded-md text-zinc-600 hover:bg-zinc-100" aria-label="关闭管理导航">
          <X size={16} />
        </button>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-3" aria-label="管理后台导航">
        {ADMIN_GROUPS.map((group) => (
          <section key={group} className="mb-4 last:mb-0">
            {group === advanced ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
              className="flex min-h-11 w-full items-center justify-between px-2 text-sm font-medium text-slate-700">
              {group}<ChevronRight size={15} className={expanded ? 'rotate-90' : ''} />
            </button> : <h2 className="mb-1 px-2 text-sm font-medium text-slate-700">{group}</h2>}
            <div hidden={group === advanced && !expanded} className="space-y-0.5">
              {ADMIN_SECTIONS.filter(section => ADMIN_SECTION_META[section].group === group).map((section) => {
                const selected = active === section;
                const Icon = ICONS[section];
                return (
                  <button
                    type="button"
                    key={section}
                    onClick={() => select(section)}
                    aria-current={selected ? 'page' : undefined}
                    className={`group flex min-h-11 w-full items-center lg:min-h-9 gap-2 rounded-[var(--cd-radius-md)] px-2 py-2 text-left transition-colors ${selected ? 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]' : 'text-slate-700 hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)]'}`}
                  >
                    <span className={selected ? 'text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-muted)] group-hover:text-slate-700'}><Icon size={15} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{ADMIN_SECTION_META[section].title}</span>
                    {selected ? <ChevronRight size={13} className="text-[var(--cd-color-brand)]" /> : null}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </nav>
    </div>
  );
}

export function AdminSidebar(props: AdminSidebarProps) {
  const navigation = React.useContext(AdminMobileNavigation);
  const open = props.mobileOpen ?? navigation.open;
  const close = props.onMobileClose ?? navigation.close;
  const mobilePanel = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    mobilePanel.current?.querySelector<HTMLButtonElement>('[aria-label="关闭管理导航"]')?.focus();
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); };
  }, [open]);
  return (
    <>
      <aside className="hidden w-[224px] shrink-0 border-r border-zinc-200 lg:block">
        <SidebarContents {...props} />
      </aside>
      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" className="absolute inset-0 bg-[var(--cd-color-overlay)]" onClick={close} aria-label="关闭管理导航遮罩" />
          <aside ref={mobilePanel} id="admin-mobile-sidebar" aria-label="管理导航" onKeyDown={event => { if (event.key === 'Escape') close(); }} className="absolute inset-y-0 left-0 w-[260px] max-w-[84vw] border-r border-[var(--cd-color-border)] shadow-[var(--cd-shadow-drawer)]">
            <SidebarContents {...props} onMobileClose={close} />
          </aside>
        </div>
      ) : null}
    </>
  );
}
