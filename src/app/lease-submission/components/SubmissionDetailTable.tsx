'use client';
import { formatLeaseStartMonth } from '../leaseEntryModel';

import { useLeaseTableScroll } from './useLeaseTableScroll';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Archive, Check, ArrowRight, FileText, Maximize2, Minimize2, ChevronDown, Edit2, History, Trash2 } from 'lucide-react';
import type { LeaseTransaction } from '@/src/types/lease-transaction';
import { MaskedCell } from '@/src/components/demo';
import { useIsDemo } from '@/src/components/demo/DemoProvider';
import { Button } from '@/src/components/ui/Button';
import { AdminLeaseExportButton } from './AdminLeaseExportButton';
import { VoidLease, VoidedLeases } from './LeaseAdminActions';
import { LeaseTransactionHistoryDrawer } from './LeaseTransactionHistoryDrawer';
import { LeasePagination } from './LeasePagination';
import { LeaseColumnMenu } from './LeaseColumnMenu';
import { formatLeaseRent } from '@/src/utils/formatLeaseRent';
import { LEASE_TABLE_FIELDS, isLeaseFilterActive, leaseFilterOptions, leaseFilterSummary, queryLeaseTable, type LeaseColumnKey, type LeaseColumnFilter, type LeaseFilterOption, type LeaseTableFilters, type LeaseTableSort } from '../leaseTableQuery';

// ─── Props ────────────────────────────────────────────────────────────────────

interface SubmissionDetailTableProps {
  submissions: LeaseTransaction[];
  title: string;
  avoidFloatingAction?: boolean;
  highlightUserId?: string | null;
  /** 仅管理员传入 true；普通成员始终以只读方式查看团队汇总。 */
  canManageTeamRecords?: boolean;
  onRecordsChanged?: (removedId?:string)=>void;
  onEdit?: (record: LeaseTransaction) => void;
  onViewBuilding?: (record: LeaseTransaction, trigger: HTMLButtonElement) => void;
}

// ─── 工具函数 ─────────────────────────────────────────────────────────────────

function fmt(val: string | null | undefined): string {
  return val?.trim() || '—';
}

function fmtNum(val: number | null | undefined, unit = ''): string {
  if (val === null || val === undefined) return '—';
  return `${val.toLocaleString('zh-CN')}${unit}`;
}

function fmtDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  try {
    return new Date(dateStr).toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

// ─── 列定义 ───────────────────────────────────────────────────────────────────

const TABLE_COLUMNS: { key: LeaseColumnKey; width: number; compact: number; align?: 'right' }[] = [
  // ── 企业信息 ──
  { key: 'company', width: 184, compact: 136 },
  // 这是低覆盖率的辅助字段：保留其位置与可查阅性，但不为大量空值预留主列宽度。
  { key: 'suspectedCompanyFullname', width: 88, compact: 62 },
  { key: 'enterpriseType', width: 80, compact: 62 },
  // ── 行业/需求 ──
  { key: 'industry', width: 112, compact: 88 },
  { key: 'demandType', width: 80, compact: 58 },
  // ── 成交楼宇/位置 ──
  { key: 'building', width: 136, compact: 106 },
  { key: 'subMarket', width: 72, compact: 56 },
  { key: 'district', width: 72, compact: 56 },
  { key: 'grade', width: 68, compact: 58 },
  // ── 租金/面积 ──
  { key: 'area', width: 88, compact: 62, align: 'right' },
  { key: 'faceRent', width: 88, compact: 64, align: 'right' },
  { key: 'effectiveRent', width: 92, compact: 72, align: 'right' },
  // ── 时间/提交人 ──
  { key: 'year', width: 90, compact: 64 },
  { key: 'quarter', width: 80, compact: 56 },
  { key: 'leaseStart', width: 118, compact: 104 },
  { key: 'submitter', width: 104, compact: 58 },
];

// Leave room for all three actions even at the narrowest fitted width.
const actionWeight = { wide: 120, compact: 110 };
const fullWeight = TABLE_COLUMNS.reduce((sum, col) => sum + col.width, 40);
const compactWeight = TABLE_COLUMNS.reduce((sum, col) => sum + col.compact, 36);
const desktopWrap = 'whitespace-normal [overflow-wrap:anywhere]';
const tableRule = 'border-[var(--cd-color-border)]/55';
const columnSpacing = (key: LeaseColumnKey) =>
  key === 'year' ? { paddingLeft: 12 } : key === 'effectiveRent' ? { paddingRight: 12 } : {};
const startsColumnGroup = (key: string) => key === 'area' || key === 'year';
const toolbarActions = 'ml-auto items-start gap-1 [&_button]:min-w-[6.5rem] [&_button]:whitespace-nowrap [&_button]:text-[length:var(--cd-font-size-sm)] [&_button]:text-[var(--cd-color-text-secondary)] [--cd-icon-md:15px] [--cd-icon-stroke:1.75] [&_svg]:shrink-0 max-sm:[&_button]:min-h-11 [@media(pointer:coarse)]:[&_button]:min-h-11';
const pressedAction = 'aria-pressed:bg-[var(--cd-color-brand-soft)] aria-pressed:text-[var(--cd-color-brand)]';
const filterChip = 'inline-flex min-h-8 max-w-full items-center gap-1 rounded-[var(--cd-radius-md)] px-2 text-left text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11';

// ─── 即时 Tooltip（Portal 渲染到 body，不受表格 overflow 裁剪）────────────

function QuickTooltip({ text, children }: { text: string; children: React.ReactNode }) {
  const triggerRef = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState<{ top: number; left: number } | null>(null);

  if (!text || text === '—') return <>{children}</>;

  const show = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.top - 6, left: rect.left + rect.width / 2 });
  };
  const hide = () => setPos(null);

  return (
    <>
      <div
        ref={triggerRef}
        className="inline-block max-w-full"
        onMouseEnter={show}
        onMouseLeave={hide}
      >
        {children}
      </div>
      {pos && createPortal(
        <div
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            transform: 'translate(-50%, -100%)',
            zIndex: 99999,
          }}
          className="whitespace-nowrap rounded bg-zinc-900 px-2.5 py-1 text-[12px] text-white shadow-lg pointer-events-none"
        >
          {text}
        </div>,
        document.body
      )}
    </>
  );
}

// ─── 单元格渲染 ──────────────────────────────────────────────────────────────

const renderCell = (key: string, row: LeaseTransaction): React.ReactNode => {
  switch (key) {
    // ── 企业信息 ──
    case 'company': {
      const val = fmt(row.company);
      return (
        <QuickTooltip text={val}>
          <span className={`font-semibold text-zinc-900 text-[13px] truncate block ${desktopWrap}`}>
            <MaskedCell masked>{val}</MaskedCell>
          </span>
        </QuickTooltip>
      );
    }
    case 'suspectedCompanyFullname': {
      const val = fmt(row.suspected_company_fullname);
      if (val === '—') {
        return <span className="block text-[13px] text-zinc-300" aria-label="未填写疑似全称">—</span>;
      }
      return (
        <QuickTooltip text={val}>
          <span className="text-zinc-600 text-[13px] truncate block">
            <MaskedCell masked>{val}</MaskedCell>
          </span>
        </QuickTooltip>
      );
    }
    case 'enterpriseType': {
      const val = fmt(row.enterprise_type);
      return <QuickTooltip text={val}><span className="text-zinc-600 text-[13px] truncate block">{val}</span></QuickTooltip>;
    }
    // ── 行业/需求 ──
    case 'industry': {
      const val = fmt(row.industry);
      return <QuickTooltip text={val}><span className="text-zinc-600 text-[13px] truncate block">{val}</span></QuickTooltip>;
    }
    case 'demandType':
      return <span className="text-zinc-600 text-[13px]">{fmt(row.demand_type)}</span>;
    // ── 成交楼宇/位置 ──
    case 'building': {
      const val = fmt(row.new_building);
      return (
        <QuickTooltip text={val}>
          <span className="block truncate text-[13px] text-zinc-800"><MaskedCell masked>{val}</MaskedCell></span>
        </QuickTooltip>
      );
    }
    case 'subMarket': {
      const val = fmt(row.sub_market);
      return <QuickTooltip text={val}><span className={`text-zinc-600 text-[13px] truncate block ${desktopWrap}`}>{val}</span></QuickTooltip>;
    }
    case 'district': {
      const val = fmt(row.district);
      return <QuickTooltip text={val}><span className={`text-zinc-600 text-[13px] truncate block ${desktopWrap}`}>{val}</span></QuickTooltip>;
    }
    case 'grade':
      return <span className="text-zinc-600 text-[13px]">{fmt(row.building_grade)}</span>;
    // ── 租金/面积 ──
    case 'area':
      return <span className="tabular-nums text-zinc-800 text-[13px]">{fmtNum(row.area_sqm)}</span>;
    case 'faceRent':
      return <span className="tabular-nums text-zinc-600 text-[13px]">{formatLeaseRent(row.face_rent)}</span>;
    case 'effectiveRent':
      return <span className="tabular-nums font-semibold text-[#003e7e] text-[13px]">{formatLeaseRent(row.effective_rent)}</span>;
    // ── 时间/提交人 ──
    case 'year':
      return <span className="tabular-nums text-zinc-600 text-[13px]">{row.transaction_year > 0 ? row.transaction_year : '—'}</span>;
    case 'leaseStart':
      return <span className="text-zinc-600 text-[13px]">{formatLeaseStartMonth(row.lease_start_month, row.is_lease_start_unknown)}</span>;
    case 'quarter':
      return <span className="text-zinc-600 text-[13px]">{fmt(row.transaction_quarter)}</span>;
    case 'submitter': {
      const val = fmt(row.submitter_name);
      return <QuickTooltip text={val}><span className={`block truncate text-[13px] text-zinc-700 ${desktopWrap}`}>{val}</span></QuickTooltip>;
    }
    default:
      return null;
  }
};

// ─── 详情字段（展开后显示）───────────────────────────────────────────────────

interface DetailField {
  masked?: boolean;
  label: string;
  render: (row: LeaseTransaction) => string | null;
}

const DETAIL_FIELDS: DetailField[] = [
  { label: '疑似全称', render: (r) => r.suspected_company_fullname?.trim() || null, masked: true },
  { label: '细分行业', render: (r) => fmt(r.sub_industry) },
  { label: '楼座/楼层', render: (r) => {
    const floor = r.floor?.trim();
    return [r.floor_info?.trim(), floor && /^\d+$/.test(floor) ? floor + '层' : floor].filter(Boolean).join(' ') || '—';
  }},
  { label: '租期（月）', render: (r) => fmtNum(r.lease_term_months) },
  { label: '装修期（月）', render: (r) => fmtNum(r.fit_out_months) },
  { label: '免租期（月）', render: (r) => fmtNum(r.rent_free_months) },
  { label: '备注', render: (r) => fmt(r.remarks) },
  // 表格列会截断长姓名，详情保留可完整阅读的提交人。
  { label: '提交人', render: (r) => fmt(r.submitter_name) },
  { label: '提交时间', render: (r) => fmtDate(r.created_at) },
];

const RELOCATION_DETAILS: DetailField[] = [
  ...DETAIL_FIELDS,
  { label: '原址楼宇', render: (r) => fmt(r.old_address), masked: true },
  { label: '原址子市场', render: (r) => fmt(r.old_sub_market) },
  { label: '原址区域', render: (r) => fmt(r.old_district) },
  { label: '原址等级', render: (r) => fmt(r.old_building_grade) },
  { label: '搬迁面积变化', render: (r) => fmt(r.relocation_area_change) },
];

// ─── 主组件 ───────────────────────────────────────────────────────────────────

type TableScrollEdge = 'none' | 'more' | 'end';

function TableScrollHint({ scrollRef, tableRef }: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  tableRef: React.RefObject<HTMLTableElement | null>;
}) {
  const [edge, setEdge] = React.useState<TableScrollEdge>('none');

  React.useEffect(() => {
    const scroller = scrollRef.current;
    const table = tableRef.current;
    if (!scroller || !table) return;
    let previous: TableScrollEdge = 'none';
    const update = () => {
      const overflowWidth = scroller.scrollWidth - scroller.clientWidth;
      // CSS pixels from scrollWidth/clientWidth are rounded; scrollLeft can be fractional.
      const next = !scroller.clientWidth || overflowWidth <= 1 ? 'none'
        : overflowWidth - scroller.scrollLeft <= 1 ? 'end' : 'more';
      if (next === previous) return;
      previous = next;
      setEdge(next);
    };
    const frame = window.requestAnimationFrame(update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    observer?.observe(table);
    if (!observer) window.addEventListener('resize', update);
    scroller.addEventListener('scroll', update, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      if (!observer) window.removeEventListener('resize', update);
      scroller.removeEventListener('scroll', update);
    };
  }, [scrollRef, tableRef]);

  if (edge === 'none') return null;
  // Keep the hint's height when reaching the edge so scrolling doesn't move the table.
  return (
    <p aria-hidden={edge === 'end' || undefined} className={`mt-2 flex items-center justify-end gap-1.5 text-xs text-[var(--cd-color-text-secondary)] sm:hidden ${edge === 'end' ? 'invisible' : ''}`}>
      横向滑动查看更多列 <ArrowRight strokeWidth={1.75} size={12} aria-hidden="true" />
    </p>
  );
}

export function SubmissionDetailTable({
  submissions,
  title,
  avoidFloatingAction = false,
  highlightUserId,
  canManageTeamRecords = false,
  onEdit, onRecordsChanged,
  onViewBuilding,
}: SubmissionDetailTableProps) {
  const isDemo = useIsDemo();
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [editMode, setEditMode] = React.useState(false);
  const [voided,setVoided] = React.useState(false);
  const [voidRow,setVoidRow] = React.useState<LeaseTransaction|null>(null);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [historyRecord, setHistoryRecord] = React.useState<LeaseTransaction | null>(null);
  const detailsId = React.useId();
  const [pageSize, setPageSize] = React.useState(20);
  const columnStyle = (width: number, compact: number) => ({
    '--lease-wide': `${100 * width / (fullWeight + (editMode ? actionWeight.wide : 0))}%`,
    '--lease-compact': `${100 * compact / (compactWeight + (editMode ? actionWeight.compact : 0))}%`,
  } as React.CSSProperties);
  const columnClass = 'w-[var(--lease-compact)] min-[1440px]:w-[var(--lease-wide)]';

  // Escape 键退出全屏
  React.useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || historyOpen || voidRow) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      e.preventDefault();
      setIsFullscreen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, historyOpen, voidRow]);

  // 全屏时禁止 body 滚动
  React.useEffect(() => {
    if (isFullscreen) {
      const previous = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = previous; };
    }
  }, [isFullscreen]);

  const [filters, setFilters] = React.useState<LeaseTableFilters>({});
  const [sort, setSort] = React.useState<LeaseTableSort>(null);
  const [activeMenu, setActiveMenu] = React.useState<LeaseColumnKey | null>(null);
  const options = React.useMemo(() => {
    const needed = new Set<LeaseColumnKey>();
    if (activeMenu && LEASE_TABLE_FIELDS[activeMenu].type !== 'number') needed.add(activeMenu);
    for (const [key, filter] of Object.entries(filters) as [LeaseColumnKey, LeaseColumnFilter][]) {
      if (filter.values?.length) needed.add(key);
    }
    const result: Partial<Record<LeaseColumnKey, LeaseFilterOption[]>> = {};
    for (const key of needed) result[key] = leaseFilterOptions(submissions, key);
    return result;
  }, [activeMenu, filters, submissions]);
  const filteredSubmissions = React.useMemo(() => queryLeaseTable(submissions, filters, sort), [submissions, filters, sort]);

  const [pagedRows, setPagedRows] = React.useState(filteredSubmissions);
  if (pagedRows !== filteredSubmissions) {
    setPagedRows(filteredSubmissions);
    setCurrentPage(1);
    setExpandedId(null);
  }

  const updateFilter = (key: LeaseColumnKey, filter: LeaseColumnFilter) => {
    setFilters((previous) => {
      const next = { ...previous };
      if (isLeaseFilterActive(filter)) next[key] = filter;
      else delete next[key];
      return next;
    });
  };
  const totalPages = Math.ceil(filteredSubmissions.length / pageSize);
  const safePage = Math.max(1, Math.min(currentPage, totalPages));
  const pagedData = filteredSubmissions.slice((safePage - 1) * pageSize, safePage * pageSize);
  const { ref: containerRef, requestScroll } = useLeaseTableScroll(safePage, pageSize, { fullscreen: isFullscreen, editing: editMode, visible: !voided });

  const goToPage = (page: number) => {
    const next = Math.max(1, Math.min(page, totalPages));
    if (next !== safePage) requestScroll();
    setCurrentPage(next);
    setExpandedId(null);
  };

  const toggleExpand = (id: string) => setExpandedId(previous => previous === id ? null : id);
  const activeFilters = (Object.entries(filters) as [LeaseColumnKey, LeaseColumnFilter][]).filter(([, filter]) => isLeaseFilterActive(filter));
  const activeFilterCount = activeFilters.length;
  const hasQuery = activeFilterCount > 0 || sort !== null;
  const renderColumnMenu = (key: LeaseColumnKey) => {
    return <LeaseColumnMenu columnKey={key} filter={filters[key]} sort={sort} options={options[key] ?? []} open={activeMenu === key} onOpenChange={(open) => setActiveMenu(open ? key : null)} onFilter={(filter) => updateFilter(key, filter)} onSort={setSort} />;
  };

  // 总列数（用于 colSpan）
  const totalColSpan = TABLE_COLUMNS.length + 1 + (editMode ? 1 : 0);

  // ─── 容器样式 ───

  const editMinWidth = isFullscreen ? 'min-w-[1200px]' : 'min-w-[1168px]';
  const outerClass = isFullscreen
    ? 'fixed inset-x-0 bottom-0 top-[var(--simulation-height,0px)] z-50 bg-zinc-50 flex flex-col min-w-0 overflow-y-auto'
    : 'rounded-lg border border-zinc-200 bg-white flex flex-col min-w-0';

  if (canManageTeamRecords && !isDemo && voided) return <div className="rounded-lg bg-white">
    <div className="flex flex-wrap items-center gap-3 p-4"><strong>{title} · 已作废</strong>
      <Button variant="secondary" onClick={()=>setVoided(false)}>返回当前生效</Button></div>
    <VoidedLeases onChange={()=>onRecordsChanged?.()}/>
  </div>;
  return (
    <>
      {canManageTeamRecords && !isDemo && voidRow?.id && <VoidLease key={voidRow.id} id={voidRow.id} name={voidRow.company} onClose={()=>setVoidRow(null)} onChange={id=>onRecordsChanged?.(id)}/>}
      <div className={outerClass}>
      {/* ── 工具栏 ── */}
      <div className={`shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-3 sm:px-5 ${isFullscreen ? '' : 'rounded-t-lg'}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]">
              <FileText strokeWidth={1.75} aria-hidden="true" size={18} />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[var(--cd-color-text-primary)] [overflow-wrap:anywhere]">{title}</h3>
              <p className="text-xs text-[var(--cd-color-text-secondary)]">
                共 {filteredSubmissions.length} 条
                {activeFilterCount > 0 && <span className="ml-1 text-[var(--cd-color-brand)]">· 已筛选 {activeFilterCount} 项</span>}
              </p>
            </div>
          </div>
          <div
            role="group"
            aria-label="成交表格操作"
            className={`${toolbarActions} ${canManageTeamRecords ? 'grid w-full grid-cols-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end max-sm:[&_button]:justify-start' : 'flex'}`}
          >
            {canManageTeamRecords && !isDemo && (
              <Button size="sm" variant="ghost" className="sm:mr-2 sm:after:relative sm:after:-right-3 sm:after:h-4 sm:after:border-r sm:after:border-zinc-200" onClick={() => { setIsFullscreen(false); setVoided(true); }}>
                <Archive strokeWidth={1.75} aria-hidden="true" />
                已作废
              </Button>
            )}
            {canManageTeamRecords && onEdit && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setEditMode(v => !v)}
                aria-pressed={editMode}
                className={pressedAction}
              >
                {editMode ? <Check strokeWidth={1.75} aria-hidden="true" /> : <Edit2 strokeWidth={1.75} aria-hidden="true" />}
                {editMode ? '退出编辑' : '编辑模式'}
              </Button>
            )}
            {canManageTeamRecords && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setHistoryRecord(null); setHistoryOpen(true); }}
                title="查看成交变更记录"
              >
                <History strokeWidth={1.75} aria-hidden="true" />
                变更记录
              </Button>
            )}
            {canManageTeamRecords && <AdminLeaseExportButton />}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsFullscreen(!isFullscreen)}
              aria-label={isFullscreen ? '退出全屏显示' : '全屏显示团队成交汇总'}
            >
              {isFullscreen ? <Minimize2 strokeWidth={1.75} aria-hidden="true" /> : <Maximize2 strokeWidth={1.75} aria-hidden="true" />}
              {isFullscreen ? '退出全屏' : '全屏'}
            </Button>
          </div>
        </div>
        {hasQuery && <div role="group" aria-label="已应用的筛选和排序" className={`mt-2 flex flex-wrap items-center gap-1.5 border-t pt-2 ${tableRule}`}>
          <div className="flex min-w-0 max-w-full flex-auto flex-wrap items-center gap-1.5">
            {activeFilters.map(([key, filter]) => {
              const summary = `${LEASE_TABLE_FIELDS[key].label}：${leaseFilterSummary(key, filter, options[key] ?? [])}`;
              return (
                <button key={key} type="button" title={summary} aria-label={`清除${summary}`} onClick={() => updateFilter(key, {})} className={`${filterChip} bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]`}>
                  <span className="min-w-0 truncate sm:max-w-64">{summary}</span><span aria-hidden="true">×</span>
                </button>
              );
            })}
            {sort && <button type="button" onClick={() => setSort(null)} className={`${filterChip} bg-[var(--cd-color-surface-alt)] text-[var(--cd-color-text-secondary)]`}>{LEASE_TABLE_FIELDS[sort.key].label} · {sort.direction === 'asc' ? '升序' : '降序'} ×</button>}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setFilters({}); setSort(null); setActiveMenu(null); }}
            className="ml-auto whitespace-nowrap text-[length:var(--cd-font-size-sm)] [color:var(--cd-color-text-secondary)] max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
          >
            重置筛选和排序
          </Button>
        </div>}
        {pagedData.length > 0 && <TableScrollHint scrollRef={containerRef} tableRef={tableRef} />}
      </div>

      {/* ── 表格（填满剩余高度，内部独立滚动）── */}
      <div
        ref={containerRef}
        className={isFullscreen ? 'min-h-36 flex-1 overflow-auto' : `overflow-x-auto overflow-y-visible ${editMode ? 'min-[1200px]:overflow-x-clip' : 'min-[1150px]:overflow-x-clip'}`}
      >
        <table ref={tableRef} className={`w-full border-collapse table-fixed ${editMode ? `${editMinWidth} min-[1200px]:min-w-0` : 'min-w-[1026px]'}`}>
          <colgroup>
            <col className={columnClass} style={columnStyle(40, 36)} />
            {TABLE_COLUMNS.map(column => (
              <col key={column.key} className={columnClass} style={columnStyle(column.width, column.compact)} />
            ))}
            {editMode && <col className={columnClass} style={columnStyle(actionWeight.wide, actionWeight.compact)} />}
          </colgroup>

          <thead className={`sticky z-10 bg-[var(--cd-color-surface-alt)] min-[1440px]:[&_button]:text-[13px] [&_button>span]:whitespace-normal [&_button>span]:text-balance ${isFullscreen ? 'top-0' : 'top-[calc(var(--simulation-height,0px)+var(--cd-header-height)+1px)]'}`}>
            <tr>
              <th className="border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-1 py-2.5 text-center text-xs font-semibold text-[var(--cd-color-text-secondary)]">
                序号
              </th>
              {TABLE_COLUMNS.map((col) => (
                <th
                  key={col.key}
                  className={`border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-1 py-2.5 text-xs min-[1440px]:px-1.5 ${startsColumnGroup(col.key) ? 'border-l' : ''} ${col.align === 'right' ? '[&>button]:flex-row-reverse [&>button]:text-right' : ''}`}
                  style={{ textAlign: col.align || 'left', ...columnSpacing(col.key) }}
                  aria-sort={sort?.key === col.key ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}
                >
                  {renderColumnMenu(col.key)}
                </th>
              ))}
              {editMode && (
                <th className="border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)] px-1 py-2.5 text-center text-xs font-semibold text-[var(--cd-color-text-secondary)]">
                  操作
                </th>
              )}
            </tr>
          </thead>

          {/* 数据行 */}
          <tbody>
            {pagedData.length === 0 ? (
              <tr>
                <td colSpan={totalColSpan} className="px-4 py-8 text-center">
                  <p className="text-[13px] text-zinc-500">{activeFilterCount > 0 ? '没有符合筛选条件的成交记录' : '暂无成交记录'}</p>
                </td>
              </tr>
            ) : (
              pagedData.map((row, idx) => {
                const rowNum = (safePage - 1) * pageSize + idx + 1;
                const isHighlighted = highlightUserId && row.submitter_id === highlightUserId;
                const isExpanded = expandedId === (row.id ?? `${idx}`);
                const buildingName = row.new_building?.trim();
                const buildingAction = buildingName && onViewBuilding && !isDemo ? {
                  type: 'button' as const,
                  'aria-haspopup': 'dialog' as const,
                  'aria-label': `查看${buildingName}的成交记录`,
                  onClick(event: React.MouseEvent<HTMLButtonElement>) {
                    event.stopPropagation();
                    onViewBuilding(row, event.currentTarget);
                  },
                } : null;
                const rowBg = isHighlighted
                  ? 'bg-[var(--cd-color-brand)]/5 hover:bg-[var(--cd-color-brand-soft)]'
                  : 'bg-[var(--cd-color-surface)] hover:bg-[var(--cd-color-surface-alt)]';

                return (
                  <React.Fragment key={row.id ?? `${idx}`}>
                    {/* 主信息行 */}
                    <tr className={`cursor-pointer transition-colors ${rowBg}`} onClick={() => toggleExpand(row.id ?? `${idx}`)}>
                      <td className={`border-b px-1 py-2.5 text-center ${tableRule}`}>
                        <span className="text-xs text-zinc-400 tabular-nums">{rowNum}</span>
                      </td>
                      {TABLE_COLUMNS.map((col) => (
                        <td
                          key={col.key}
                          className={`border-b px-1 py-2.5 min-[1440px]:px-1.5 [overflow-wrap:anywhere] ${col.key === 'company' || col.key === 'building' ? '' : 'max-[1440px]:[&_span]:text-xs'} ${tableRule} ${startsColumnGroup(col.key) ? 'border-l' : ''}`}
                          style={{ textAlign: col.align || 'left', ...columnSpacing(col.key) }}
                        >
                          {col.key === 'company' ? (
                            <div className="flex items-center gap-2 lg:gap-1">
                              <div className="min-w-0 flex-1">{renderCell(col.key, row)}</div>
                              <button
                                type="button"
                                aria-label={`${isExpanded ? '收起' : '展开'}第${rowNum}条成交详情`}
                                aria-expanded={isExpanded}
                                aria-controls={isExpanded ? `${detailsId}-${rowNum}` : undefined}
                                onClick={(event) => { event.stopPropagation(); toggleExpand(row.id ?? `${idx}`); }}
                                className={`flex size-7 shrink-0 items-center justify-center rounded transition-colors hover:bg-zinc-100 hover:text-[#003e7e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#003e7e] [@media(pointer:coarse)]:size-11 ${isExpanded ? 'bg-[#003e7e]/5 text-[#003e7e]' : 'text-zinc-400'}`}
                              >
                                <ChevronDown strokeWidth={1.75} size={14} aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${isExpanded ? 'rotate-180' : ''}`} />
                              </button>
                            </div>
                          ) : col.key === 'building' && buildingAction ? (
                            <button
                              {...buildingAction}
                              title={buildingName}
                              className={`block min-h-7 w-full cursor-pointer truncate rounded-sm text-left text-[13px] text-[var(--cd-color-brand)] underline decoration-current/30 underline-offset-[3px] hover:decoration-current focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] [@media(pointer:coarse)]:min-h-11 ${desktopWrap}`}
                            >
                              {buildingName}
                            </button>
                          ) : renderCell(col.key, row)}
                        </td>
                      ))}
                      {editMode && (
                        <td className={`border-b px-1 py-2.5 text-center ${tableRule}`}>
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              onClick={(e) => { e.stopPropagation(); setHistoryRecord(row); setHistoryOpen(true); }}
                              aria-label={`查看${fmt(row.company)}的变更记录`}
                              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-[#003e7e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003e7e]/30"
                              title="版本与变更记录"
                            >
                              <History strokeWidth={1.75} size={14} />
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); onEdit?.(row); }}
                              aria-label={`编辑${fmt(row.company)}的成交记录`}
                              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-blue-50 hover:text-[#003e7e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003e7e]/30"
                              title="编辑此记录"
                            >
                              <Edit2 strokeWidth={1.75} size={14} />
                            </button>
                            {!isDemo && row.id && (
                              <button
                                onClick={(e) => { e.stopPropagation(); setVoidRow(row); }}
                                aria-label={`作废${fmt(row.company)}的成交记录`}
                                className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/30"
                                title="作废此记录"
                              >
                                <Trash2 strokeWidth={1.75} size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                    {/* 展开详情行 */}
                    {isExpanded && (
                      <tr className="bg-[var(--cd-color-surface-alt)]">
                        <td colSpan={totalColSpan} className={`border-b px-5 py-4 ${tableRule}`}>
                          <div id={`${detailsId}-${rowNum}`} className="ml-12 grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-x-8 gap-y-3.5">
                            {buildingAction && (
                              <div className="min-w-0 max-w-[calc(100vw-6rem)]">
                                <button
                                  {...buildingAction}
                                  className="group inline-flex min-w-11 max-w-full cursor-pointer flex-col items-start rounded-sm text-left focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
                                >
                                  <span className="mb-0.5 text-xs text-zinc-500">成交楼宇</span>
                                  <span className="max-w-full text-[13px] text-[var(--cd-color-brand)] underline decoration-current/30 underline-offset-[3px] [overflow-wrap:anywhere] group-hover:decoration-current">{buildingName}</span>
                                </button>
                              </div>
                            )}
                            {(row.demand_type === '搬迁' ? RELOCATION_DETAILS : DETAIL_FIELDS).map((field) => {
                              const value = field.render(row);
                              if (value === null) return null;
                              return (
                                <div key={field.label}>
                                  <div className="text-[13px] text-zinc-600 mb-0.5">{field.label}</div>
                                  <div className="text-[13px] text-zinc-700 [overflow-wrap:anywhere]">{field.masked ? <MaskedCell masked>{value}</MaskedCell> : value}</div>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ── 分页 ── */}
      {filteredSubmissions.length > 0 && (
        <LeasePagination
          count={filteredSubmissions.length}
          page={safePage}
          total={totalPages}
          size={pageSize}
          fullscreen={isFullscreen}
          avoidFloatingAction={avoidFloatingAction && !isFullscreen}
          onPage={goToPage}
          onSize={(size) => { if (size !== pageSize) requestScroll(); setPageSize(size); goToPage(1); }}
        />
      )}
      </div>
      {canManageTeamRecords && (
        <LeaseTransactionHistoryDrawer
          open={historyOpen}
          record={historyRecord}
          onClose={() => { setHistoryOpen(false); setHistoryRecord(null); }}
        />
      )}
    </>
  );
}

