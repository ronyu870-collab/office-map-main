"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronLeft, ChevronRight, Download, Maximize2, Minimize2 } from "lucide-react";

import { useAdminOperator } from "@/src/app/admin/adminOperatorEmail";
import { useAdminEditProtection } from "./AdminEditProtection";
import { useWorkspaceSearch, writeWorkspaceLocation } from "@/src/components/ui/useWorkspaceSearch";
import { IconButton } from "@/src/components/ui";
import { supabase } from "@/src/services/supabaseClient";
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { businessKeyPart } from '@/src/lib/drafts/registry';
import { GridPanel } from "./grid/GridPanel";
import { CORE_TABLE_CONFIGS, ALL_CORE_TABLE_NAMES } from "./tableConfigs";
import { discoverAutoTables } from "./schemaDiscovery";
import { BackupModal } from "./BackupModal";
import { BUSINESS_TABLE_SNAPSHOT_LABEL } from "@/src/lib/adminBackup";
import type { TableConfig, DictBundle } from "./types";

// ─── 字典缓存 ─────────────────────────────────────────────────────────────────
const DICT_CACHE_KEY = "__db_manager_dicts";
const DICT_CACHE_TTL = 30 * 60 * 1000; // 30分钟缓存（建筑名/用户名变化频率低）

function getCachedDicts(scope: string | null): DictBundle | null {
  if (!scope) return null;
  try {
    const cached = sessionStorage.getItem(DICT_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed?.scope === scope && parsed.dicts?.buildings && parsed.dicts?.user_roles &&
          Date.now() - parsed.timestamp < DICT_CACHE_TTL) return parsed.dicts;
    }
  } catch {}
  return null;
}

function setCachedDicts(dicts: DictBundle, scope: string | null) {
  if (!scope) return;
  try {
    sessionStorage.setItem(DICT_CACHE_KEY, JSON.stringify({
      dicts, scope,
      timestamp: Date.now(),
    }));
  } catch {}
}

// ─── 骨架屏组件 ──────────────────────────────────────────────────────────────
function TableSkeleton() {
  return (
    <div className="flex flex-col h-full animate-pulse">
      {/* Tab栏骨架 */}
      <div className="hidden shrink-0 border-b border-zinc-200 bg-white px-4 py-2 sm:flex sm:items-center sm:gap-2">
        {[1, 2, 3, 4, 5].map(i => (
          <div key={i} className="h-7 w-20 bg-zinc-200 rounded-lg" />
        ))}
      </div>
      {/* 工具栏骨架 */}
      <div className="shrink-0 px-4 py-3 flex items-center gap-3">
        <div className="h-9 w-56 bg-zinc-200 rounded-lg" />
        <div className="h-7 w-24 bg-zinc-200 rounded-lg" />
        <div className="ml-auto flex gap-2">
          <div className="h-8 w-16 bg-zinc-200 rounded-lg" />
          <div className="h-8 w-16 bg-zinc-200 rounded-lg" />
          <div className="h-8 w-20 bg-zinc-200 rounded-lg" />
        </div>
      </div>
      {/* 表格骨架 */}
      <div className="flex-1 px-4 pb-4">
        <div className="h-full overflow-hidden rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)]">
          {/* 表头 */}
          <div className="h-11 bg-zinc-50 border-b border-zinc-200 flex items-center px-4 gap-4">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="h-4 bg-zinc-200 rounded" style={{ width: `${80 + (i * 17) % 60}px` }} />
            ))}
          </div>
          {/* 行 */}
          {[1, 2, 3, 4, 5, 6, 7, 8].map(row => (
            <div key={row} className="h-9 border-b border-zinc-100 flex items-center px-4 gap-4">
              {[1, 2, 3, 4, 5, 6].map(col => (
                <div key={col} className="h-3.5 bg-zinc-100 rounded" style={{ width: `${60 + 10 * ((row + col) % 8)}px` }} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── 主组件 ──────────────────────────────────────────────────────────────────

function viewId(config: TableConfig) {
  return config.filterValue ? `${config.table}.${config.filterValue}` : config.table;
}

export function DatabaseManager() {
  const { requestNavigation } = useAdminEditProtection();
  const query = useWorkspaceSearch();
  const params = new URLSearchParams(query);
  const requested = params.get("table") || params.get("repair");
  const coreIndex = CORE_TABLE_CONFIGS.findIndex(item => viewId(item) === requested || item.table === requested);
  const activeTab = Math.max(0, coreIndex);
  const operator = useAdminOperator();
  const scope = operator?.sessionId ? JSON.stringify([operator.userId, operator.sessionId]) : null;
  const [dicts, setDicts] = React.useState<DictBundle>(() => getCachedDicts(scope) ?? {});
  const [autoTables, setAutoTables] = React.useState<TableConfig[]>([]);
  const [autoTableOpen, setAutoTableOpen] = React.useState(false);
  const autoTableBtnRef = React.useRef<HTMLButtonElement>(null);
  const autoTableDropdownRef = React.useRef<HTMLDivElement>(null);
  const [autoTablePos, setAutoTablePos] = React.useState<React.CSSProperties>({});
  const activeTabRef = React.useRef<HTMLAnchorElement>(null);
  const linksBar = React.useRef<HTMLDivElement>(null);
  const links = React.useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = React.useState(false);
  const selectedAutoTable = autoTables.find(item => item.table === requested)?.table ?? null;
  const dictsReady = Boolean(dicts.buildings && dicts.user_roles);
  const [dictsFailed, setDictsFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  const refreshDicts = React.useCallback(async () => {
    const updated = { ...dicts, ...await fetchBuildingDicts() };
    setDicts(updated);
    setCachedDicts(updated, scope);
  }, [dicts, scope]);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [backupOpen, setBackupOpen] = React.useState(false);

  // 已访问过的 tab 缓存
  const [visitedAutoTables, setVisitedAutoTables] = React.useState<Set<string>>(new Set());
  const [draftTabs, setDraftTabs] = React.useState<Record<string, boolean>>({});
  const setDraft = React.useCallback((key: string, dirty: boolean) => setDraftTabs(previous => previous[key] === dirty ? previous : { ...previous, [key]: dirty }), []);
  const [visitedTabs, setVisitedTabs] = React.useState<Set<number>>(new Set([activeTab]));

  const [discovered, setDiscovered] = React.useState(false);
  const [draftDiscovery, setDraftDiscovery] = React.useState(false);
  const needsDiscovery = draftDiscovery || autoTableOpen || Boolean(requested && coreIndex < 0);
  React.useEffect(() => {
    if (!needsDiscovery || discovered) return;
    let active = true;
    void discoverAutoTables(ALL_CORE_TABLE_NAMES).then(auto => {
      if (active) setAutoTables(auto);
    }).catch(error => console.error('[DatabaseManager] table discovery failed:', error))
      .finally(() => { if (active) setDiscovered(true); });

    return () => { active = false; };
  }, [needsDiscovery, discovered]);

  React.useEffect(() => {
    let active = true;
    if (dictsReady) return;
    void Promise.all([fetchBuildingDicts(), fetchUserDict()]).then(([buildingDicts, userDict]) => {
      if (!active) return;
      const newDicts = { ...buildingDicts, user_roles: userDict };
      setDicts(newDicts);
      setCachedDicts(newDicts, scope);
    }).catch(() => { if (active) setDictsFailed(true); });
    return () => { active = false; };
  }, [attempt, dictsReady, scope]);

  React.useEffect(() => {
    const sync = () => setAutoTableOpen(false);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  // Keep table state mounted on both link clicks and history traversal.
  if (selectedAutoTable && !visitedAutoTables.has(selectedAutoTable)) {
    setVisitedAutoTables(new Set([...visitedAutoTables, selectedAutoTable]));
  } else if (!selectedAutoTable && !visitedTabs.has(activeTab)) {
    setVisitedTabs(new Set([...visitedTabs, activeTab]));
  }

  React.useLayoutEffect(() => {
    const bar = linksBar.current;
    const list = links.current;
    if (!bar || !list || !dictsReady) return;
    const measure = () => {
      setOverflowing(list.scrollWidth > bar.clientWidth + 1);
      activeTabRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(list);
    return () => observer.disconnect();
  }, [dictsReady, activeTab, selectedAutoTable, draftTabs]);

  React.useLayoutEffect(() => {
    if (!autoTableOpen) return;
    const position = () => {
      const rect = autoTableBtnRef.current?.getBoundingClientRect();
      if (!rect || !rect.width) { setAutoTableOpen(false); return; }
      const width = Math.min(288, window.innerWidth - 24);
      const above = rect.top - 16;
      const below = window.innerHeight - rect.bottom - 16;
      const up = below < 288 && above > below;
      setAutoTablePos({
        width, left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
        maxHeight: Math.max(0, Math.min(324, up ? above : below)),
        ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      });
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!autoTableBtnRef.current?.contains(target) && !autoTableDropdownRef.current?.contains(target)) setAutoTableOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAutoTableOpen(false);
      autoTableBtnRef.current?.focus();
    };
    position();
    const popup = autoTableDropdownRef.current;
    (popup?.querySelector<HTMLAnchorElement>('[aria-current="page"]') ?? popup?.querySelector("a"))?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [autoTableOpen, autoTables]);

  function tableHref(id: string) {
    const next = new URLSearchParams(query);
    next.set("table", id);
    next.delete("repair");
    next.delete("name");
    return "?" + next;
  }
  function choose(id: string, event?: React.MouseEvent<HTMLAnchorElement>, resumeDraft = false) {
    if (event && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault();
    if (autoTableOpen) { setAutoTableOpen(false); autoTableBtnRef.current?.focus(); }
    if (id === (selectedAutoTable || viewId(CORE_TABLE_CONFIGS[activeTab]))) return;
    void requestNavigation(() => {
      const href = tableHref(id);
      // The target grid mounts only after this navigation. It must still be
      // able to consume the account-scoped handoff, without carrying any data.
      writeWorkspaceLocation(href + (resumeDraft ? '#my-draft' : ''), resumeDraft);
    });
  }

  useDraftEntry(['quarterLock', 'rowUnlock', 'gridNew', 'gridImport', 'gridEdit', 'gridVoid'], target => {
    if (!target.form) return false;
    const lock = ['rowUnlock', 'quarterLock'].includes(target.form);
    const match = (cfg: TableConfig) => {
      if (lock) return cfg.table === 'building_metrics';
      if (businessKeyPart(cfg.table) !== target.parts[0]) return false;
      if (target.form !== 'gridNew' && target.form !== 'gridImport') return true;
      return cfg.filterField ? target.parts[1] === businessKeyPart(cfg.filterField + '=' + cfg.filterValue)
        : target.parts.length === 2;
    };
    const cfg = CORE_TABLE_CONFIGS.find(match) ?? autoTables.find(match);
    if (!cfg) {
      // Secondary tables are discovered lazily. Only a matching draft should
      // cause the schema read, never an ordinary visit to a core table.
      if (!discovered) setDraftDiscovery(true);
      return false;
    }
    choose(viewId(cfg), undefined, true);
    return true;
  });

  if (dictsFailed) return <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
    暂时无法读取楼宇或人员名称。请重新加载后再编辑。
    <button type="button" className="grid-action-btn min-h-11" onClick={() => { setDictsFailed(false); setAttempt(n => n + 1); }}>重新加载</button>
  </div>;
  // 初始加载：显示骨架屏
  if (!dictsReady) {
    return <TableSkeleton />;
  }

  return (
    <div
      className={`flex flex-col h-full min-h-0 overflow-hidden w-full ${
        isFullscreen ? "fixed inset-0 z-[var(--cd-z-sticky)] bg-[var(--cd-color-surface)]" : ""
      }`}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--cd-color-border)] bg-white p-3 sm:hidden">
        <label className="min-w-0 flex-1 text-sm"><span className="sr-only">数据表</span>
          <select aria-label="选择数据表" className="grid-record-input" value={selectedAutoTable ?? viewId(CORE_TABLE_CONFIGS[activeTab])}
            onChange={event => choose(event.target.value)}>
            {CORE_TABLE_CONFIGS.map((config, index) => <option key={viewId(config)} value={viewId(config)}>{config.label}{draftTabs[`core:${index}`] ? ' · 未保存' : ''}</option>)}
            {autoTables.map(config => <option key={config.table} value={config.table}>{config.label}{draftTabs[`auto:${config.table}`] ? ' · 未保存' : ''}</option>)}
          </select>
        </label>
        <IconButton label={BUSINESS_TABLE_SNAPSHOT_LABEL} variant="ghost" onClick={() => setBackupOpen(true)} className="min-h-11 min-w-11"><Download size={16} /></IconButton>
      </div>
      <nav aria-label="数据库表" className="hidden min-w-0 shrink-0 items-center gap-2 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-1 sm:flex">
        <div ref={linksBar} className="flex min-w-0 flex-1 items-center">
          {overflowing && <IconButton label="向左浏览数据表" variant="ghost" size="sm" onClick={() => links.current?.scrollBy({ left: -280 })}>
            <ChevronLeft size={16} />
          </IconButton>}
          <div ref={links} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain py-1">
          {CORE_TABLE_CONFIGS.map((config, index) => {
            const id = viewId(config);
            const selected = activeTab === index && !selectedAutoTable;
            return <React.Fragment key={id}>
              {index > 0 && CORE_TABLE_CONFIGS[index - 1].group !== config.group && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-[var(--cd-color-border)]" />}
              <a data-admin-navigation ref={selected ? activeTabRef : undefined} href={tableHref(id)}
                aria-current={selected ? "page" : undefined} onClick={event => choose(id, event)}
                className={`inline-flex min-h-9 shrink-0 items-center rounded-[var(--cd-radius-md)] px-2 text-[length:var(--cd-font-size-sm)] font-medium pointer-coarse:min-h-11 ${selected
                  ? "bg-[var(--cd-color-brand)] text-white" : "text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]"}`}>
                {config.label}{draftTabs[`core:${index}`] && ' · 未保存'}
              </a>
            </React.Fragment>;
          })}
          </div>
          {overflowing && <IconButton label="向右浏览数据表" variant="ghost" size="sm" onClick={() => links.current?.scrollBy({ left: 280 })}>
            <ChevronRight size={16} />
          </IconButton>}
        </div>
        <div className="flex shrink-0 items-center gap-1 border-l border-[var(--cd-color-border)] pl-2">
          {(!discovered || autoTables.length > 0 || autoTableOpen) && <>
            <button type="button" ref={autoTableBtnRef} aria-expanded={autoTableOpen} aria-controls={autoTableOpen ? "db-other-tables" : undefined}
              onClick={() => setAutoTableOpen(open => !open)}
              className={`inline-flex min-h-9 max-w-40 items-center gap-1 rounded-[var(--cd-radius-md)] border px-3 text-sm pointer-coarse:min-h-11 ${selectedAutoTable
                ? "border-[var(--cd-color-brand)] text-[var(--cd-color-brand)]" : "border-[var(--cd-color-border)] hover:bg-[var(--cd-color-surface-alt)]"}`}>
              <span className="truncate">{autoTables.find(t => t.table === selectedAutoTable)?.label ?? (discovered ? `更多表 (${autoTables.length})` : "更多表")}</span>
              <ChevronDown size={14} className="shrink-0" />
            </button>
            {autoTableOpen && createPortal(
              <nav id="db-other-tables" aria-label="更多数据表" ref={autoTableDropdownRef} style={autoTablePos}
                className="fixed z-[var(--cd-z-popover)] overflow-y-auto overscroll-contain rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] py-1 shadow-[var(--cd-shadow-popover)]">
                {!autoTables.length && <p role="status" className="px-3 py-2 text-sm">{discovered ? '暂无可用数据表' : '正在读取数据表…'}</p>}
                {autoTables.map(table => (
                  <a key={table.table} data-admin-navigation href={tableHref(table.table)} onClick={event => choose(table.table, event)}
                    aria-current={selectedAutoTable === table.table ? "page" : undefined}
                    className="block min-h-11 break-all px-3 py-2 text-sm hover:bg-[var(--cd-color-surface-alt)] aria-[current=page]:bg-[var(--cd-color-brand-soft)]">
                    {table.label}{draftTabs[`auto:${table.table}`] && ' · 未保存'}
                    <span className="block font-mono text-xs text-[var(--cd-color-text-secondary)]">{table.table}</span>
                  </a>
                ))}
              </nav>, document.body)}
          </>}
          {/* 全屏切换 */}
          <IconButton
            onClick={() => setIsFullscreen((v) => !v)}
            className="ml-1"
            variant="ghost"
            size="sm"
            label={isFullscreen ? "退出全屏" : "全屏"}
          >
            {isFullscreen ? (
              <Minimize2 size={14} />
            ) : (
              <Maximize2 size={14} />
            )}
          </IconButton>

          <IconButton
            onClick={() => setBackupOpen(true)}
            variant="ghost"
            size="sm"
            label={BUSINESS_TABLE_SNAPSHOT_LABEL}
          >
            <Download size={14} />
          </IconButton>
        </div>
      </nav>

      {/* 表格内容 - 已访问的 tab 保持挂载（避免切标签重复加载数据） */}
      <div className="flex-1 min-h-0 p-3 sm:p-4 overflow-hidden w-full">
        {CORE_TABLE_CONFIGS.map((cfg, idx) => {
          const tabKey = viewId(cfg);
          if (!visitedTabs.has(idx) && activeTab !== idx) return null;
          return (
            <div key={tabKey} style={{ display: activeTab === idx && !selectedAutoTable ? undefined : 'none', height: '100%' }}>
              <GridPanel config={cfg} dicts={dicts} onRefreshDicts={refreshDicts} active={activeTab === idx && !selectedAutoTable} onDraftChange={dirty => setDraft(`core:${idx}`, dirty)} />
            </div>
          );
        })}
        {autoTables.filter(t => visitedAutoTables.has(t.table) || selectedAutoTable === t.table).map(t => (
          <div key={t.table} style={{ display: selectedAutoTable === t.table ? undefined : 'none', height: '100%' }}>
            <GridPanel config={t} dicts={dicts} active={selectedAutoTable === t.table} onDraftChange={dirty => setDraft(`auto:${t.table}`, dirty)} />
          </div>
        ))}
      </div>

      {backupOpen && <BackupModal onClose={() => setBackupOpen(false)} />}
    </div>
  );
}

// ─── 字典获取 ─────────────────────────────────────────────────────────────────

async function fetchBuildingDicts(): Promise<{
  buildings: Record<string, string>;
  building_submarkets: Record<string, string>;
  building_grades: Record<string, string>;
  active_building_ids: Record<string, string>;
  building_former_names: Record<string, string>;
}> {
  const { data, error } = await supabase
    .from("buildings")
    .select("id, name, submarket, grade, is_active, former_names")
    .eq("tracking_scope", "tracked")
    .limit(2000);
  if (error || !Array.isArray(data)) throw error ?? new Error("名称字典返回格式异常");
  const GRADE_LABELS: Record<string, string> = {
    A: "甲级",
    P: "甲级",
    B: "乙级",
    BP: "产业园",
  };
  const buildings: Record<string, string> = {};
  const building_submarkets: Record<string, string> = {};
  const building_grades: Record<string, string> = {};
  const active_building_ids: Record<string, string> = {};
  const building_former_names: Record<string, string> = {};
  if (data)
    for (const r of data) {
      buildings[r.id] = r.name;
      if (r.submarket) building_submarkets[r.id] = r.submarket;
      if (r.grade) building_grades[r.id] = GRADE_LABELS[r.grade] ?? r.grade;
      if (r.is_active) active_building_ids[r.id] = "1";
      // 构建曾用名 → building_id 的反向映射
      if (Array.isArray(r.former_names)) {
        for (const fn of r.former_names) {
          if (fn && !building_former_names[fn]) {
            building_former_names[fn] = r.id;
          }
        }
      }
    }
  return { buildings, building_submarkets, building_grades, active_building_ids, building_former_names };
}

async function fetchUserDict(): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from("user_roles")
    .select("user_id, chinese_name, full_name")
    .limit(2000);
  if (error || !Array.isArray(data)) throw error ?? new Error("名称字典返回格式异常");
  const dict: Record<string, string> = {};
  if (data)
    for (const r of data)
      dict[r.user_id] = r.chinese_name || r.full_name || r.user_id;
  return dict;
}
