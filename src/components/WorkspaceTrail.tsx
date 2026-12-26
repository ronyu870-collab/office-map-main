'use client';

import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { markHistoryEntry, navigationAnchor } from './ui/navigationIntent';
import { useAppSession } from './SessionProvider';
import { cleanResearchFilters } from '@/src/lib/quarterly-research/readingView';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';

const destinations = new Map(Object.entries({
  '/admin': '系统管理', '/': '首页', '/map': '地图', '/oss': '资料库', '/search': '搜索', '/research': '研究报告中心',
  '/compare': '楼宇对比', '/intelligence/pitch': '客户提案',
  '/lease-submission/history': '成交记录', '/quarterly-research': '季度研报', '/quarterly-research/v2': '季度研报',
  '/quarterly-research/compare': '新老季报对照',
  '/occupier-insights': '企业选址洞察', '/occupier-insights/v2': '企业选址洞察', '/research/submarkets': '商圈研究',
}));
const workspaceKeys = new Set([
  'q', 'tab', 'section', 'edition', 'scene', 'period', 'year', 'quarter', 'market', 'submarket', 'metric',
  'building', 'future', 'buildingId', 'buildingName', 'competitors', 'name', 'source', 'v', 'cap', 'district',
  'projectType', 'rentMinMonthly', 'rentMaxMonthly', 'project', 'caseProject', 'caseSubset', 'selected', 'ids', 'candidate', 'resume',
  'industry', 'strategy', 'check', 'exactCompany', 'view',
]);
const adminKeys = new Set([
  'filter', 'userId', 'building_id', 'table', 'repair', 'requestId', 'mode', 'area', 'action', 'page', 'range', 'type',
  'history', 'excludeAdmins', 'includeCodex', 'risk', 'module', 'minutes', 'tier', 'outcome', 'deviceType', 'object',
  'targetTable', 'targetId', 'operationId', 'from', 'to', 'kind', 'grade', 'log', 'sort',
]);
const eventName = 'workspace-trail-change';
const fallback = { href: '/', label: '返回首页', mapHref: '/map' };
const WorkspaceOrigin = createContext(fallback);

function workspaceLabel(path: string) {
  if (/^\/research\/ai\/[\w-]+$/.test(path)) return '研究报告';
  return destinations.get(path) ?? (/^\/research\/buildings\/[\w-]+$/.test(path) ? '楼宇资料' : undefined);
}

function sourceLocation() {
  const url = new URL(window.location.href);
  if (!workspaceLabel(url.pathname)) return null;
  // Keep only workspace parameters; authentication callbacks and nested return links never travel with a reader.
  const quarterly = url.pathname.startsWith('/quarterly-research');
  const reportFilters = quarterly ? cleanResearchFilters(url.searchParams) : {};
  for (const key of Array.from(url.searchParams.keys())) {
    if (!workspaceKeys.has(key) && !(url.pathname === '/admin' && adminKeys.has(key)) && !Object.hasOwn(reportFilters, key)) url.searchParams.delete(key);
  }
  if (quarterly && url.searchParams.has('view')) {
    const nestedFilters = cleanResearchFilters(new URLSearchParams(url.searchParams.get('view') ?? ''));
    const view = new URLSearchParams(nestedFilters).toString();
    if (view) url.searchParams.set('view', view);
    else url.searchParams.delete('view');
  }
  if (!/^#[\w-]+$/.test(url.hash)) url.hash = '';
  // The report may have been scrolled manually, without clicking its table of contents.
  if (url.pathname.startsWith('/occupier-insights') || url.pathname.startsWith('/research')) {
    const section = Array.from(document.querySelectorAll<HTMLElement>('main section[id]')).reverse().find(node => {
      const rect = node.getBoundingClientRect();
      return rect.height > 0 && rect.top < window.innerHeight * 0.4;
    });
    if (section) url.hash = section.id;
  }
  const href = url.pathname + url.search + url.hash;
  return href.length <= 5000 ? href : url.pathname;
}

function getSnapshot() {
  return window.history.state?.colliersTrail ?? '';
}
function subscribe(listener: () => void) {
  window.addEventListener(eventName, listener);
  window.addEventListener('popstate', listener);
  return () => {
    window.removeEventListener(eventName, listener);
    window.removeEventListener('popstate', listener);
  };
}
function readStack(raw: string, scope: string, path: string): string[] {
  if (!raw || !scope) return [];
  try {
    const data = JSON.parse(raw);
    if (data.scope === scope && data.path === path && Array.isArray(data.stack)) {
      return data.stack.filter((href: unknown): href is string => typeof href === 'string' && href.length <= 5000 && !/[\\\s]/.test(href)
        && href.startsWith('/') && !!workspaceLabel(href.split(/[?#]/, 1)[0]));
    }
  } catch { /* A history entry from another version has no usable trail. */ }
  return [];
}

export function WorkspaceTrail({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { session } = useAppSession();
  const { targetUserId } = useImpersonation();
  const scope = session?.user.id ? JSON.stringify([session.user.id, session.role, targetUserId]) : '';
  const previous = useSyncExternalStore(subscribe, getSnapshot, () => '');
  const stack = readStack(previous, scope, pathname);
  const pending = useRef<{ path: string; scope: string; stack: string[] } | null>(null);
  useEffect(() => {
    // On browsers without navigation.currentEntry, a cancelled Forward may
    // point at a reader route outside the admin layout.
    markHistoryEntry();
    const next = pending.current;
    pending.current = null;
    if (next && next.path === pathname && next.scope === scope) {
      history.replaceState({ ...history.state, colliersTrail: JSON.stringify(next) }, '', window.location.href);
      window.dispatchEvent(new Event(eventName));
    }
    function capture(event: MouseEvent) {
      const target = navigationAnchor(event)?.url;
      if (!scope || !target) return;
      pending.current = null;
      if (!workspaceLabel(target.pathname) || target.pathname === pathname) return;
      const source = sourceLocation();
      if (!source) return;
      const ancestors = readStack(getSnapshot(), scope, pathname);
      const ancestor = ancestors.findIndex(href => href.split(/[?#]/, 1)[0] === target.pathname);
      pending.current = { scope, path: target.pathname, stack: ancestor >= 0 ? ancestors.slice(ancestor + 1) : [source, ...ancestors].slice(0, 8) };
    }
    const cancel = () => { pending.current = null; };
    const observeGuard = (event: Event) => {
      const attempt = pending.current;
      const clear = () => { if (attempt === pending.current) cancel(); };
      void (event as CustomEvent<Promise<boolean>>).detail.then(left => { if (!left) clear(); }, clear);
    };
    window.addEventListener('click', capture, true);
    window.addEventListener('navigation-progress-guard', observeGuard);
    window.addEventListener('popstate', cancel);
    return () => {
      window.removeEventListener('click', capture, true);
      window.removeEventListener('navigation-progress-guard', observeGuard);
      window.removeEventListener('popstate', cancel);
    };
  }, [pathname, scope]);
  const href = stack[0] ?? '/';
  const label = '返回' + (workspaceLabel(href.split(/[?#]/, 1)[0]) ?? '首页');
  const mapHref = stack.find(item => item.split(/[?#]/, 1)[0] === '/map') ?? '/map';
  return <WorkspaceOrigin.Provider value={{ href, label, mapHref }}>{children}</WorkspaceOrigin.Provider>;
}
export const useWorkspaceOrigin = () => useContext(WorkspaceOrigin);
