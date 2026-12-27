'use client';

import * as React from 'react';
import { useAdminEditProtection } from './AdminEditProtection';
import { useRouter } from 'next/navigation';
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail';
import { useBodyScrollLock } from '@/src/hooks/useBodyScrollLock';
import { trapTab } from '@/src/components/ui/modalFocus';
import { isPlainClick } from '@/src/components/ui/navigationIntent';
import { Activity, BookOpen, Settings, ChevronRight, Database, FileText, Layers, MessageSquareWarning, MonitorCog, Users, X } from 'lucide-react';
import { ADMIN_GROUPS, ADMIN_SECTIONS, ADMIN_SECTION_META, adminDestination, validAdminTab, type AdminSection } from './adminNavigation';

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
  activeTab?: string | null;
  currentHref?: string;
  query?: string;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

type AdminLinkProps = React.ComponentPropsWithRef<'a'> & {
  href: string;
  selected?: boolean;
  afterNavigate?: () => void;
  navigate?: (href: string) => void;
};

/** Keep native copy-link, open-in-new-tab and modifier behaviour. */
export function AdminNavigationLink({ href, selected, afterNavigate, navigate, ...props }: AdminLinkProps) {
  const router = useRouter();
  const { requestNavigation } = useAdminEditProtection();
  return <a {...props} href={href} data-admin-navigation="" onClick={event => {
    props.onClick?.(event);
    if (!isPlainClick(event) || (props.target && props.target !== '_self')) return;
    event.preventDefault();
    if (selected) { afterNavigate?.(); return; }
    void requestNavigation(() => {
      if (navigate) navigate(href);
      else router.push(href, { scroll: false });
      afterNavigate?.();
    });
  }} />;
}

type TabMemory = Partial<Record<AdminSection, string>>;
function readMemory(key: string | null): TabMemory {
  if (!key || typeof window === 'undefined') return {};
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) ?? '{}');
    return Object.fromEntries(ADMIN_SECTIONS.filter(id => validAdminTab(id, parsed?.[id])).map(id => [id, parsed[id]]));
  } catch { return {}; }
}

function SidebarContents({ active, activeTab, currentHref, query, onMobileClose, memory }: AdminSidebarProps & { memory: TabMemory }) {
  const advanced = ADMIN_GROUPS[2];
  const isAdvanced = ADMIN_SECTION_META[active].group === advanced;
  const location = active + '/' + (activeTab ?? '');
  const [groupState, setGroupState] = React.useState({ location, expanded: isAdvanced });
  if (groupState.location !== location) {
    setGroupState({ location, expanded: isAdvanced || groupState.expanded });
  }
  const { expanded } = groupState;
  const source = new URLSearchParams(query);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--cd-color-surface-alt)]">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--cd-color-border)] px-3 lg:hidden">
        <span className="text-[var(--cd-font-size-sm)] font-semibold text-[var(--cd-color-text-primary)]">系统管理</span>
        <button type="button" onClick={onMobileClose} className="grid size-11 place-items-center rounded-md text-zinc-600 hover:bg-zinc-100" aria-label="关闭管理导航">
          <X size={16} />
        </button>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]" aria-label="管理后台导航">
        {ADMIN_GROUPS.map((group) => (
          <section key={group} className="mb-4 last:mb-0">
            {group === advanced ? <button type="button" aria-expanded={expanded} onClick={() => setGroupState({ location, expanded: !expanded })}
              className="flex min-h-11 w-full items-center justify-between px-2 text-sm font-medium text-slate-700">
              {group}<ChevronRight size={15} className={expanded ? 'rotate-90' : ''} />
            </button> : <h2 className="mb-1 px-2 text-sm font-medium text-slate-700">{group}</h2>}
            <div hidden={group === advanced && !expanded} className="space-y-0.5">
              {ADMIN_SECTIONS.filter(section => ADMIN_SECTION_META[section].group === group).map((section) => {
                const selected = active === section;
                const Icon = ICONS[section];
                return (
                  <AdminNavigationLink
                    key={section}
                    href={selected && currentHref ? currentHref : adminDestination(section, memory[section], source)}
                    selected={selected}
                    afterNavigate={onMobileClose}
                    aria-current={selected ? 'page' : undefined}
                    className={`group flex min-h-11 w-full items-center lg:min-h-9 gap-2 rounded-[var(--cd-radius-md)] px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] ${selected ? 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]' : 'text-slate-700 hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)]'}`}
                  >
                    <span className={selected ? 'text-[var(--cd-color-brand)]' : 'text-[var(--cd-color-text-muted)] group-hover:text-slate-700'}><Icon size={15} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1 truncate text-[var(--cd-font-size-sm)] font-medium">{ADMIN_SECTION_META[section].title}</span>
                    {selected ? <ChevronRight size={13} className="text-[var(--cd-color-brand)]" /> : null}
                  </AdminNavigationLink>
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
  const operator = useAdminOperator();
  const storageKey = operator ? `colliers:admin:tabs:${operator.userId}:${operator.sessionId ?? ''}` : null;
  const { active, activeTab } = props;
  const [memory, setMemory] = React.useState<TabMemory>(() => readMemory(storageKey));
  if (validAdminTab(active, activeTab) && memory[active] !== activeTab) {
    setMemory({ ...memory, [active]: activeTab });
  }
  React.useEffect(() => {
    try { if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(memory)); }
    catch { /* In-memory navigation still works in restricted browsing modes. */ }
  }, [storageKey, memory]);
  const open = props.mobileOpen ?? navigation.open;
  const close = props.onMobileClose ?? navigation.close;
  const mobilePanel = React.useRef<HTMLElement>(null);
  useBodyScrollLock(open);
  React.useEffect(() => {
    if (!open || !window.matchMedia) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const check = () => { if (desktop.matches) close(); };
    desktop.addEventListener?.('change', check);
    return () => desktop.removeEventListener?.('change', check);
  }, [open, close]);
  React.useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    mobilePanel.current?.querySelector<HTMLButtonElement>('[aria-label="关闭管理导航"]')?.focus();
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); };
  }, [open]);
  return (
    <>
      <aside className="hidden w-[224px] shrink-0 border-r border-[var(--cd-color-border)] lg:block">
        <SidebarContents memory={memory} {...props} />
      </aside>
      {open ? (
        <div className="fixed inset-0 z-[var(--cd-z-mobile-nav)] lg:hidden">
          <button type="button" tabIndex={-1} className="absolute inset-0 bg-[var(--cd-color-overlay)]" onClick={close} aria-label="关闭管理导航遮罩" />
          <aside ref={mobilePanel} id="admin-mobile-sidebar" role="dialog" aria-modal="true" aria-label="管理导航" tabIndex={-1}
            onKeyDown={event => {
              if (event.defaultPrevented) return;
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
              else trapTab(event);
            }} className="absolute inset-y-0 left-0 w-[260px] max-w-[84vw] border-r border-[var(--cd-color-border)] shadow-[var(--cd-shadow-drawer)]">
            <SidebarContents memory={memory} {...props} onMobileClose={close} />
          </aside>
        </div>
      ) : null}
    </>
  );
}
