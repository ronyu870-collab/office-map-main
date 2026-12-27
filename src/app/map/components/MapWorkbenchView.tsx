'use client';

import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { BrokerSearchLink } from '@/src/components/BrokerSearchLink';
import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';

import { SearchBar } from '@/src/components/SearchBar';
import { Button } from '@/src/components/ui';
import { Tooltip } from '@/src/components/ui/Tooltip';
import { MaskedText } from '@/src/components/demo';
import { futureSupplyDate, isPendingFutureSupply } from '@/src/lib/future-supply-status';
import { getImpersonationTargetUserId, isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import type { WorkspaceView } from '../workspace/workspaceState';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { truncateTitleSegment } from '@/src/lib/pageTitle';
import { MapWorkspaceLayout } from './MapWorkspaceLayout';
import { WorkspacePanelHeader } from './WorkspacePanelHeader';
import { MapDisclosure } from './MapDisclosure';
import { MapFilterSummary } from './MapFilterSummary';
import { MapMarketDataDetails } from './MarketDataDetails';
import { submarketScale, SUBMARKET_LEED_COLORS, SUBMARKET_NEUTRAL, SUBMARKET_PARK_COLOR, SUBMARKET_PROJECT_COLOR } from '../runtime/mapSubmarketPresentation';
import { compactMarketArea } from '../model/mapMetricPresentation';
import { futureSupplyImage, leedMarkerVisual } from '../runtime/mapSelectionMarker';
import { animateWorkspace, WORKSPACE_MOTION } from '../runtime/workspaceMotion';
import { MapReadingContext, useMapReadingState, useMapReadingScroll } from '../workspace/continuity';
import { hasMapEscapeDialog } from '../workspace/escape';
import { contentPanelWidth, type PanelWidths, type WorkspaceKind } from '../workspace/workspaceState';
import { PanelRightClose, PanelRightOpen, ChevronDown, ChevronLeft, Info, MoreHorizontal, Home, List, ListFilter, ArrowRight, CalendarDays, Plus, Minus, RotateCcw } from 'lucide-react';
import { FullBuildingList } from './FullBuildingList';
import { type FullListBuilding } from '../model/fullBuildingList';
import { describeMapSearchMatch, rankMapSearchCandidates } from '../model/mapSearchCandidates';
import {
  SidebarFilter,
  type CompareGroup,
  type SidebarFilterCommand,
  type SidebarFilterState,
} from '@/src/components/SidebarFilter';
import {
  categorizeSupply,
  MAP_DISTRICTS,
  MAP_LEEDS,
  MAP_SUBMARKETS,
  MAP_SUBMARKETS_SECONDARY,
  MAP_SUBWAYS,
  SUPPLY_CALENDAR_CATEGORIES,
  SUPPLY_CALENDAR_LABELS,
  isCommercialFutureSupply,
  type ActiveFilterChip,
  type MapStatsState,
  type RenderMode,
  type SupplyCalendarBucket,
  type SupplyCalendarCategory,
} from '../model/mapDomain';
import type { AmbientSubwayStation } from '../model/subwayOverlay';


const FloatingBuildingList = dynamic(() => import('./FloatingBuildingList'), {
  ssr: false,
  loading: () => (
    <div className="absolute bottom-5 right-5 z-[360] flex h-9 w-9 items-center justify-center rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-[var(--cd-shadow-sm)]">
      <div className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--cd-color-brand)] border-t-transparent" />
    </div>
  ),
});

type DisplayOverride = {
  display_label: string;
  display_value: string;
};

type MapWorkbenchViewProps = {
  dataNotice?: string | null; onRetryNotice?: () => void | Promise<void>;
  queryPanel?: React.ReactNode;
  submarketDetailPanel?: React.ReactNode;
  buildingDetailPanel?: React.ReactNode;
  rightView?: WorkspaceView | null;
  rightKind?: string | null;
  rightWidth?: number;
  rightWidths?: PanelWidths;
  focusMode?: boolean;
  backLabel?: string | null;
  onWorkspaceBack?: () => void;
  onWorkspaceClose?: () => void;
  onWorkspaceWidth?: (width: number, kind?: WorkspaceKind) => void;
  onFocusModeChange?: () => void;
  stats: MapStatsState;
  restoredComparisonBuildings?: FullListBuilding[];
  comparisonIdentityKey?: string;
  futureSupplyCalendar: Record<SupplyCalendarCategory, SupplyCalendarBucket>;
  futureSuppliesCount: number;
  futureSupplyLoading?: 'initial' | 'updating' | null;
  futureSupplies: FullListBuilding[];
  activeFilterChips: ActiveFilterChip[];
  keyword: string;
  filterState: SidebarFilterState | null;
  renderMode: RenderMode;
  baseMapPointsVisible?: boolean;
  ambientSubwayVisible?: boolean;
  futureMarkersEnabled?: boolean;
  onBaseMapPointsChange?: (visible: boolean) => void;
  onAmbientSubwayChange?: (visible: boolean) => void;
  selectedAmbientStation?: AmbientSubwayStation | null;
  onCloseAmbientStation?: () => void;
  onApplyAmbientStationRadius?: (station: AmbientSubwayStation, distance: number) => void;
  onClearAmbientStationRadius?: () => void;
  compareGroups: CompareGroup[];
  filterCompareGroups?: CompareGroup[];
  isFilterPanelOpen: boolean;
  isSupplyOpen: boolean;
  isListVisible: boolean;
  canOpenList: boolean;
  currentSubwayStations: any[];
  filterCommand: SidebarFilterCommand | null;
  mapReady: boolean;
  mapStage?: 'sdk' | 'tiles' | 'ready' | 'error';
  mapError: string | null;
  baseTileWarning?: string | null;
  listError?: string | null;
  mapDataLoading: boolean;
  hasBuildings: boolean;
  isExporting: boolean;
  combinedBuildingList: any[];
  displayOverrides: Map<string, Map<string, DisplayOverride>>;
  targetBuildingId: string | null;
  targetBuildingType?: 'existing' | 'future';
  brokerContext?: { back?: string; unavailable: boolean; filtered?: boolean } | null;
  intelligenceContext?: {
    selectedCount?: number;
    caseProject?: string;
    candidateCount: number | null;
    appliedCapabilities: string[];
  } | null;
  onFilterPanelOpenChange: (open: boolean) => void;
  onSupplyOpenChange: (open: boolean) => void;
  onFilterChange: (state: SidebarFilterState) => void;
  onCompareGroupsChange: (groups: CompareGroup[]) => void;
  onKeywordChange: (value: string) => void;
  onSearch: (value: string) => void | Promise<void>;
  onSearchSubmit?: (value: string) => void;
  onRemoveFilterChip: (patch: Partial<SidebarFilterState>) => void;
  onResetFilters: () => void;
  onRenderModeChange: (mode: RenderMode) => void;
  onZoom?: (step: -1 | 1) => void;
  onResetCamera?: () => void;
  onOpenList: () => void;
  onCloseList: () => void;
  onRetryMap: () => void;
  onExportMapData: () => void | Promise<void>;
  onBuildingClick: (building: any) => void;
  onSearchBuildingClick?: (building: FullListBuilding) => void;
  onBuildingHover: (buildingId: string | null, type?: 'existing' | 'future') => void;
  searchContextKey?: string;
  isFullListVisible?: boolean;
  hasVisitedFullList?: boolean;
  fullBuildingList?: FullListBuilding[];
  fullListQueryKey?: string;
  fullListBusy?: boolean;
  fullListWarning?: string | null;
  competitorContext?: boolean;
  onFullListSearch?: (value: string) => void | Promise<void>;
  onOpenFullList?: () => void;
  onCloseFullList?: () => void;
  onFullListBuildingClick?: (building: FullListBuilding) => void;
};

const MODE_OPTIONS: Array<{ mode: RenderMode; label: string }> = [
  { mode: 'default', label: '项目' },
  { mode: 'rent', label: '租金' },
  { mode: 'vacancy', label: '空置' },
  { mode: 'leed', label: 'LEED' },
];

function IconButton({
  label,
  text,
  active = false,
  filterCount = 0,
  onClick,
  children,
}: {
  label: string;
  text?: string;
  active?: boolean;
  filterCount?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const title = filterCount > 0 ? `筛选（已选 ${filterCount} 项条件）` : undefined;
  return (
    <Tooltip content={title ?? label}><button
      type="button"
      aria-label={label}
      aria-pressed={active}
      data-has-filters={filterCount > 0 || undefined}
      title={title}
      onClick={onClick}
      className={`map-tool-button ${text ? 'map-tool-button--text' : ''}`}
    >
      {children}
      {text ? <span aria-hidden="true">{text}</span> : null}
      {filterCount > 0 && <span className="map-filter-count" aria-hidden="true">{filterCount}</span>}
    </button></Tooltip>
  );
}

type LegendItem = {
  label: string;
  className?: string;
  style?: React.CSSProperties;
};

function MapLegend({ mode, compareGroups, active, futureVisible, pointsVisible, onPointsChange, subwayVisible, onSubwayChange, mapReady }: { mode: RenderMode; compareGroups: CompareGroup[]; active: boolean; futureVisible: boolean; pointsVisible: boolean; onPointsChange?: (visible: boolean) => void; subwayVisible: boolean; onSubwayChange?: (visible: boolean) => void; mapReady: boolean }) {
  const [tier, setTier] = React.useState<string>();
  const aggregate = tier === 'submarket';
  const submarketMetrics = aggregate && (mode === 'rent' || mode === 'vacancy');
  const showsSupplyMarkers = tier === 'building';
  React.useEffect(() => {
    if (!active) return;
    const container = document.getElementById('map-container');
    if (!container) return;
    const update = () => setTier(container.dataset.markerTier);
    update();
    const observer = new MutationObserver(update);
    observer.observe(container, { attributes: true, attributeFilter: ['data-marker-tier'] });
    return () => observer.disconnect();
  }, [active]);
  const metricConfig: Record<RenderMode, { title: string; items: LegendItem[] }> = {
    default: {
      title: '项目类型',
      items: [
        { label: '甲级写字楼', className: 'bg-[#245b78]' },
        { label: '乙级写字楼', className: 'bg-[#4f7968]' },
        { label: '产业园', className: 'bg-[#9b6948]' },
        { label: '其他 / 未提供', className: 'bg-[#8794a4]' },
      ],
    },
    rent: {
      title: '净有效租金（元/㎡/月）',
      items: [
        { label: '<100', className: 'bg-[#4f7968]' },
        { label: '100–<200', className: 'bg-[#967a43]' },
        { label: '200–<300', className: 'bg-[#a56142]' },
        { label: '≥300', className: 'bg-[#97515a]' },
        { label: '未提供', className: 'bg-[#8794a4]' },
      ],
    },
    vacancy: {
      title: '空置率',
      items: [
        { label: '<10%', className: 'bg-[#4f7968]' },
        { label: '10–<20%', className: 'bg-[#967a43]' },
        { label: '20–<30%', className: 'bg-[#a56142]' },
        { label: '≥30%', className: 'bg-[#97515a]' },
        { label: '未提供', className: 'bg-[#8794a4]' },
      ],
    },
    leed: {
      title: 'LEED 认证',
      items: [
        ['未认证', 'N'], ['未提供', null], ['已认证', 'Certified'],
        ['白银', 'Silver'], ['黄金', 'Gold'], ['铂金', 'Platinum'],
      ].map(([label, level]) => {
        const { background, border, text } = leedMarkerVisual(level);
        return { label: `${label}（${text}）`, style: { backgroundColor: background, border: `1px solid ${border}` } };
      }),
    },
  };

  const neutralSwatch = { className: 'map-legend-swatch--neutral', style: { backgroundColor: SUBMARKET_NEUTRAL } };
  const config: { title: string; items: LegendItem[] } = submarketMetrics ? {
    title: mode === 'rent' ? '子市场净有效租金（元/㎡/月）' : '子市场空置率',
    items: metricConfig[mode].items.map(({ label }, index) => {
      const color = submarketScale(mode)[index];
      return { label, ...(color ? { style: { backgroundColor: color } } : neutralSwatch) };
    }),
  } : aggregate && mode === 'leed' ? {
    title: '子市场 LEED 认证情况', items: [
      { label: '<20%', style: { backgroundColor: SUBMARKET_LEED_COLORS[0] } },
      { label: '20–<40%', style: { backgroundColor: SUBMARKET_LEED_COLORS[1] } },
      { label: '40–<60%', style: { backgroundColor: SUBMARKET_LEED_COLORS[2] } },
      { label: '≥60%', style: { backgroundColor: SUBMARKET_LEED_COLORS[3] } },
      { label: '记录不全 / 区域资料', ...neutralSwatch },
    ],
  } : aggregate && mode === 'default' ? {
    title: '子市场', items: [
      { label: '写字楼行情', style: { backgroundColor: SUBMARKET_PROJECT_COLOR } },
      { label: '产业园行情', style: { backgroundColor: SUBMARKET_PARK_COLOR } },
      { label: '项目数 / 区域资料', ...neutralSwatch },
    ],
  } : mode === 'default' && compareGroups.length > 0
    ? {
        title: '项目对比组',
        items: compareGroups.map(group => ({
          label: group.name,
          style: { backgroundColor: group.color },
        })),
      }
    : metricConfig[mode];

  const previewSwatches = mode === 'leed' && !aggregate ? config.items.slice(-3) : config.items.slice(0, 4);
  return (
    <MapDisclosure width={320} fade={false} active={active} className="map-workspace-legend" label={<>
      <Info className="map-legend-info" size={16} aria-hidden="true" />
      <span className="map-legend-preview" aria-hidden="true">
        {previewSwatches.map(item => <i key={item.label} className={item.className} style={item.style} />)}
        {previewSwatches.length < 3 ? <i className="map-legend-selected" /> : null}
      </span>
      <span className="map-legend-label">图例</span>
    </>}>
      <h2>{config.title}</h2>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        {config.items.map(item => (
          <div key={item.label} className="flex min-w-0 items-center gap-1.5 text-sm text-[var(--cd-color-text-secondary)]">
            <span className={`map-legend-swatch rounded-full ${item.className ?? ''}`} style={item.style} aria-hidden="true" />
            {item.label}
          </div>
        ))}
      </div>
      {submarketMetrics ? <p className="map-legend-note">租金与空置率统计甲乙级写字楼，纯园区子市场展示园区行情。</p> : null}
      {aggregate && mode === 'leed' ? <p className="map-legend-note">记录不全时显示已确认认证的数量。</p> : null}
      <div className="map-legend-symbols">
        <h2>点位标记</h2>
        <div className="map-legend-states">
          <span><i className="map-legend-selected" aria-hidden="true" />当前项目</span>
          {futureVisible && showsSupplyMarkers ? <>
            <span><img data-legend-supply="future" src={futureSupplyImage({ leed_certification: 'Gold' }, mode)} width="24" height="24" alt="" />未来供应</span>
            <span><img data-legend-supply="pending" src={futureSupplyImage({ status: 'pending', leed_certification: 'Gold' }, mode)} width="24" height="24" alt="" />待核实项目</span>
          </> : null}
        </div>
        {futureVisible && !showsSupplyMarkers ? <p className="map-legend-note">未来供应点位仅在楼宇层级显示。</p> : null}
      </div>
      <div className="map-legend-toggles">
        <label className="map-legend-places">
          <input type="checkbox" checked={subwayVisible} disabled={!mapReady || !onSubwayChange} onChange={event => onSubwayChange?.(event.target.checked)} />
          地铁路网与站点
        </label>
        <label className="map-legend-places">
          <input type="checkbox" checked={pointsVisible} disabled={!mapReady || !onPointsChange} onChange={event => onPointsChange?.(event.target.checked)} />
          底图地点标注
        </label>
      </div>
    </MapDisclosure>
  );
}

function MetricStrip({ stats, busy, hidden }: { stats: MapStatsState; busy: boolean; hidden: boolean }) {
  const area = compactMarketArea(stats);
  const metrics = [
    { label: '净有效租金', value: stats.avgRent, unit: '元/㎡/月', singleSample: stats.rentSample?.count === 1 },
    { label: '空置率', value: stats.overallVacancyPct, unit: '%', singleSample: stats.vacancySample?.count === 1 },
    { label: '地图项目', value: stats.visibleProjectCount, unit: '个' },
    { label: '存量面积', value: area.value, unit: area.unit, showsUpdating: true },
  ];

  const [announcement, setAnnouncement] = React.useState('');
  const description = metrics.map(metric => `${metric.label} ${metric.value} ${metric.unit}${metric.singleSample ? '，单项目样本' : ''}`).join('，');
  React.useEffect(() => { if (busy) return; const timer = window.setTimeout(() => setAnnouncement(description), 400); return () => window.clearTimeout(timer); }, [busy, description]);
  return (
    <section id="map-market-metrics" hidden={hidden} className="map-live-stats" aria-label="市场实时指标" aria-busy={busy} aria-describedby="map-market-context">
      <dl className="map-workspace-kpis" aria-live="off">{metrics.map(metric => <MetricValue key={metric.label} metric={metric} updating={busy && Boolean(metric.showsUpdating)} />)}</dl><span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    </section>
  );
}
function MetricValue({ metric, updating = false }: { updating?: boolean; metric: { label: string; value: string; unit: string; singleSample?: boolean } }) {
  const number = React.useRef<HTMLElement>(null);
  const previous = React.useRef(metric.value);
  React.useEffect(() => {
    if (previous.current === metric.value) return;
    previous.current = metric.value;
    const animation = animateWorkspace(number.current, [{ opacity: .7 }, { opacity: 1 }], WORKSPACE_MOTION.feedback);
    return () => animation?.cancel();
  }, [metric.value]);
  return <div>
    <dt><span>{metric.label}</span>{updating && <span className="map-stats-updating">更新中</span>}</dt>
    <dd><b ref={number} className="map-metric-number">{metric.value}</b><span>{metric.unit}</span></dd>
    {metric.singleSample && <dd className="map-metric-caution">单项目样本</dd>}
  </div>;
}

function SupplyProjectList({ projects, onSelect }: { projects: FullListBuilding[]; onSelect: (project: FullListBuilding) => void }) {
  return (
    <ul className="mt-1 divide-y divide-[var(--cd-color-border)]">
      {projects.map(project => (
        <li key={project.id} className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
          <button type="button" onClick={() => onSelect(project)} className="min-h-11 rounded-sm text-left font-normal text-[var(--cd-color-brand)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]">
            <MaskedText>{project.name || '未命名项目'}</MaskedText>
          </button>
          <span className="text-[var(--cd-color-text-secondary)]">{futureSupplyDate(project)}</span>
        </li>
      ))}
    </ul>
  );
}

function SupplyPanel({
  calendar,
  total,
  commercialProjects,
  officeProjects,
  pendingProjects,
  onSelect,
  onClose,
  active, warning, loading,
}: {
  active: boolean; warning?: string | null; loading?: 'initial' | 'updating' | null;
  calendar: Record<SupplyCalendarCategory, SupplyCalendarBucket>;
  total: number;
  commercialProjects: FullListBuilding[];
  officeProjects: FullListBuilding[];
  pendingProjects: FullListBuilding[];
  onSelect: (project: FullListBuilding) => void;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useMapReadingState<Record<string, boolean>>('supplyExpanded', {});
  const scroll = React.useRef<HTMLDivElement>(null);
  useMapReadingScroll(scroll, 'supplyScroll', active);
  const disclosure = (key: string, initial = false) => ({ open: expanded[key] ?? initial, onToggle: (event: React.SyntheticEvent<HTMLDetailsElement>) => { const open = event.currentTarget.open; if (open !== (expanded[key] ?? initial)) setExpanded(old => ({ ...old, [key]: open })); } });
  const projects = [...officeProjects, ...commercialProjects];
  const first = SUPPLY_CALENDAR_CATEGORIES.find(category => calendar[category].total > 0);
  const empty = SUPPLY_CALENDAR_CATEGORIES.filter(category => !calendar[category].total);
  return <section className="map-workspace-supply" aria-label="未来供应" aria-busy={Boolean(loading)}>
    <WorkspacePanelHeader title="未来供应" subtitle={loading && !total ? (loading === 'initial' ? '正在读取项目' : '正在更新项目') : `${total} 个项目`} onClose={onClose} closeLabel="关闭未来供应" />
    <div ref={scroll} className="workspace-scroll workspace-supply-scroll">
      {loading ? <p role="status" className="workspace-note">{loading === 'initial' ? '正在读取未来供应…' : '正在更新未来供应…'}</p> : null}
      {warning ? <p role="alert" className="workspace-note">{warning}</p> : null}
      {SUPPLY_CALENDAR_CATEGORIES.filter(category => calendar[category].total > 0).map(category => {
        const data = calendar[category];
        const rows = projects.filter(project => categorizeSupply(project) === category);
        const office = rows.filter(project => !isCommercialFutureSupply(project));
        const commercial = rows.filter(isCommercialFutureSupply);
        return <details key={category} {...disclosure(category, category === first)} className="workspace-supply-year">
          <summary><span>{SUPPLY_CALENDAR_LABELS[category]}</span><span>{data.total} 个项目</span></summary>
          <p className="workspace-note">办公 {data.office} · 园区 {data.park} · 商业 {data.commercial}</p>
          {office.length ? <details {...disclosure(`${category}:office`, true)} className="workspace-supply-type"><summary>办公与园区 · {office.length}</summary><SupplyProjectList projects={office} onSelect={onSelect} /></details> : null}
          {commercial.length ? <details {...disclosure(`${category}:commercial`, !office.length)} className="workspace-supply-type"><summary>商业项目 · {commercial.length}</summary><SupplyProjectList projects={commercial} onSelect={onSelect} /></details> : null}
        </details>;
      })}
      {!loading && !warning && !projects.length ? <p role="status" className="workspace-empty">当前筛选范围内暂无已确认供应，可调整筛选条件。</p> : null}
      {pendingProjects.length ? <details {...disclosure('pending')} className="workspace-supply-year"><summary>待核实项目（{pendingProjects.length}）</summary><SupplyProjectList projects={pendingProjects} onSelect={onSelect} /></details> : null}
      {!loading && empty.length ? <details {...disclosure('empty')} className="workspace-supply-year"><summary>查看无项目年份（{empty.length}）</summary>{empty.map(category => <p key={category} className="workspace-note">{SUPPLY_CALENDAR_LABELS[category]} · 暂无项目</p>)}</details> : null}
    </div>
  </section>;
}

export function MapWorkbenchView({
  dataNotice, onRetryNotice,
  queryPanel,
  submarketDetailPanel,
  buildingDetailPanel,
  rightView,
  rightKind,
  rightWidth = 320,
  rightWidths,
  focusMode = false,
  backLabel,
  onWorkspaceBack,
  onWorkspaceClose,
  onWorkspaceWidth,
  onFocusModeChange,
  stats,
  futureSupplyCalendar,
  futureSuppliesCount,
  futureSupplyLoading = null,
  futureSupplies,
  activeFilterChips,
  keyword,
  filterState,
  renderMode,
  baseMapPointsVisible = false, onBaseMapPointsChange,
  ambientSubwayVisible = true, onAmbientSubwayChange,
  selectedAmbientStation = null, onCloseAmbientStation, onApplyAmbientStationRadius, onClearAmbientStationRadius,
  futureMarkersEnabled,
  compareGroups,
  filterCompareGroups,
  isFilterPanelOpen,
  isSupplyOpen,
  isListVisible,
  currentSubwayStations,
  filterCommand,
  mapReady, mapStage, canOpenList,
  mapError, baseTileWarning, listError,
  mapDataLoading,
  hasBuildings,
  isExporting,
  combinedBuildingList,
  displayOverrides,
  targetBuildingId,
  targetBuildingType,
  brokerContext,
  intelligenceContext = null,
  onFilterPanelOpenChange,
  onSupplyOpenChange,
  onFilterChange,
  onCompareGroupsChange,
  onKeywordChange,
  onSearch,
  onSearchSubmit,
  onRemoveFilterChip,
  onResetFilters,
  onRenderModeChange,
  onZoom,
  onResetCamera,
  onOpenList,
  onCloseList,
  onRetryMap,
  onExportMapData,
  onBuildingClick,
  onSearchBuildingClick,
  onBuildingHover,
  searchContextKey,
  isFullListVisible = false,
  hasVisitedFullList = false,
  fullBuildingList = [],
  fullListQueryKey = '',
  fullListBusy = false,
  fullListWarning = null,
  competitorContext = false,
  onFullListSearch,
  onOpenFullList,
  onCloseFullList,
  onFullListBuildingClick,
  restoredComparisonBuildings = [],
  comparisonIdentityKey,
}: MapWorkbenchViewProps) {
  const origin = useWorkspaceOrigin();

  const reading = React.useContext(MapReadingContext);
  const [filterSections, setFilterSections] = useMapReadingState<Record<string, boolean>>('filterSections', {});
  const filterScroll = React.useRef<HTMLDivElement>(null);
  useMapReadingScroll(filterScroll, 'filterScroll', !isFullListVisible && isFilterPanelOpen);
  const [listMoreContext, setListMoreContext] = React.useState<{ key: string | undefined } | null>(null);
  const [searchChoicesOpen, setSearchChoicesOpen] = React.useState(false);
  // Explicit business navigation wins over an earlier search result view.
  React.useEffect(() => setSearchChoicesOpen(false), [rightView]);
  // Keep selections through filtering and sidebar closure, not across account or impersonation changes.
  const comparisonScope = JSON.stringify([comparisonIdentityKey ?? searchContextKey, getImpersonationTargetUserId()]);
  const [comparisonSelection, setComparisonSelection] = React.useState<{
    scope: string; items: Map<string, FullListBuilding>;
  }>({ scope: comparisonScope, items: new Map() });
  const restoredComparisonScopes = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!restoredComparisonBuildings.length || restoredComparisonScopes.current.has(comparisonScope)) return;
    restoredComparisonScopes.current.add(comparisonScope);
    setComparisonSelection({ scope: comparisonScope, items: new Map(restoredComparisonBuildings.map(building => [
      `${building._dataType === 'future' ? 'future' : 'existing'}:${building.id}`, building,
    ])) });
  }, [comparisonScope, restoredComparisonBuildings]);
  const selectedComparisonBuildings = comparisonSelection.scope === comparisonScope
    ? Array.from(comparisonSelection.items.values()) : [];
  const handleComparisonSelectionChange = React.useCallback((rows: FullListBuilding[], selected: boolean) => {
    setComparisonSelection(previous => {
      const next = new Map<string, FullListBuilding>(previous.scope === comparisonScope ? previous.items : []);
      for (const building of rows) {
        if (!building?.id) continue;
        const key = (building._dataType === 'future' ? 'future:' : 'existing:') + building.id;
        if (selected) next.set(key, building);
        else next.delete(key);
      }
      if (reading) reading.comparisonIds = Array.from(next.keys());
      return { scope: comparisonScope, items: next };
    });
  }, [comparisonScope, reading]);
  const searchInputWrapRef = React.useRef<HTMLDivElement>(null);
  const searchChoicesRef = React.useRef<HTMLDivElement>(null);
  const moreFiltersTriggerId = React.useId();
  const filtersPanelId = React.useId();
  const filterCloseRef = React.useRef<HTMLButtonElement>(null);
  const listMoreOpen = isFullListVisible && listMoreContext !== null && listMoreContext.key === searchContextKey;
  const filterPanelOpen = isFullListVisible ? listMoreOpen : isFilterPanelOpen;
  const closeListMore = React.useCallback(() => {
    setListMoreContext(null);
    document.getElementById(moreFiltersTriggerId)?.focus({ preventScroll: true });
  }, [moreFiltersTriggerId]);
  React.useEffect(() => {
    if (listMoreOpen) filterCloseRef.current?.focus({ preventScroll: true });
  }, [listMoreOpen]);

  const previouslyFullList = React.useRef(false);
  const mapWorkspaceRef = React.useRef<HTMLDivElement>(null);
  const removedFilterFocus = React.useRef<HTMLElement | null>(null);
  const focusFilterButton = React.useCallback(() => {
    mapWorkspaceRef.current?.querySelector<HTMLButtonElement>('button[aria-label="筛选"]')?.focus({ preventScroll: true });
  }, []);
  const removeFilterChip = (patch: Partial<SidebarFilterState>) => {
    removedFilterFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onRemoveFilterChip(patch);
  };
  const clearSearchChip = () => {
    removedFilterFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void onSearch('');
  };
  const resetFilters = () => {
    focusFilterButton();
    onResetFilters();
  };
  React.useLayoutEffect(() => {
    const previous = removedFilterFocus.current;
    removedFilterFocus.current = null;
    if (previous && !previous.isConnected && document.activeElement === document.body) {
      focusFilterButton();
    }
  }, [activeFilterChips, keyword, compareGroups, focusFilterButton]);

  const [compactTools, setCompactTools] = React.useState(false);
  const [toolsOpen, setToolsOpen] = useMapReadingState('drawingToolsOpen', false);
  const toolsHidden = compactTools && !toolsOpen;
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const restoreFilterFocusAfterResize = React.useRef(false);
  React.useLayoutEffect(() => {
    const focused = document.activeElement;
    if (restoreFilterFocusAfterResize.current && !isFullListVisible && (focused === document.body || !focused?.isConnected)) {
      focusFilterButton();
    }
    restoreFilterFocusAfterResize.current = false;

    const viewport = window.visualViewport;
    const update = () => {
      const nextCompactTools = window.innerWidth <= 1100;
      restoreFilterFocusAfterResize.current = false;
      if (nextCompactTools !== compactTools) {
        const focused = document.activeElement;
        const summary = mapWorkspaceRef.current?.querySelector('.map-filter-summary');
        // The disclosure is portaled to the body, outside the summary's DOM tree.
        const popupId = summary?.querySelector('summary')?.getAttribute('aria-controls');
        restoreFilterFocusAfterResize.current = Boolean(summary?.contains(focused)
          || (popupId && document.getElementById(popupId)?.contains(focused)));
      }
      setCompactTools(nextCompactTools);
      const height = viewport?.height ?? window.innerHeight;
      viewportRef.current?.style.setProperty('--map-viewport-height', `${height}px`);
      viewportRef.current?.toggleAttribute('data-short-viewport', height < 520);
    };
    update(); viewport?.addEventListener('resize', update); window.addEventListener('resize', update);
    return () => { viewport?.removeEventListener('resize', update); window.removeEventListener('resize', update); };
  }, [compactTools, focusFilterButton, isFullListVisible]);
  React.useEffect(() => {
    if (!isFullListVisible && previouslyFullList.current) Array.from(mapWorkspaceRef.current?.querySelectorAll<HTMLElement>('[aria-label="完整列表"], .map-header-navigation-mobile summary') ?? []).find(el => el.getClientRects().length > 0)?.focus({ preventScroll: true });
    previouslyFullList.current = isFullListVisible;
  }, [isFullListVisible]);

  const searchTerm = keyword.trim();
  const searchChoices = React.useMemo(() => rankMapSearchCandidates(
    fullBuildingList,
    searchTerm,
  ), [fullBuildingList, searchTerm]);
  const filterCount = activeFilterChips.length + compareGroups.length;
  const hasNarrowedSearch = filterCount > 0;
  const searchChoicesVisible = (searchChoicesOpen || rightKind === 'search') && Boolean(searchTerm) && !isFullListVisible
    && !competitorContext && mapReady && !mapError;
  const hasActiveFilters = hasNarrowedSearch || Boolean(searchTerm);
  const filterSummaryActive = !isFullListVisible && (!compactTools || (isFilterPanelOpen && !focusMode));
  const filterSummary = hasActiveFilters && <MapFilterSummary chips={activeFilterChips} searchTerm={searchTerm}
    compareGroups={compareGroups} active={filterSummaryActive} onRemove={removeFilterChip}
    onClearSearch={clearSearchChip} onReset={resetFilters} onRestoreFocus={focusFilterButton} />;
  const filterContext = intelligenceContext && (
    <div className="map-filter-context">
      <span>{intelligenceContext.selectedCount ? '已选楼宇' : '客户需求'} · {intelligenceContext?.candidateCount === null ? '匹配中' : `${intelligenceContext.candidateCount} 个候选`}</span>
      <Link href={intelligenceContext.caseProject ? '/intelligence/pitch?project=' + intelligenceContext.caseProject : '/ai'}>
        {intelligenceContext.caseProject ? '返回客户提案' : '返回 Colliers AI'}
      </Link>
    </div>
  );

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (hasMapEscapeDialog() || document.querySelector('[data-map-related-leases], [data-building-metrics-edit], #__colliers_contact_modal_overlay')) return;
      if (searchChoicesVisible) {
        event.preventDefault();
        setSearchChoicesOpen(false);
        if (rightKind === 'search') onWorkspaceClose?.();
        if (event.target instanceof Element && event.target.closest('[aria-label="项目搜索候选"]')) {
          searchInputWrapRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true });
        }
        return;
      }
      if (selectedAmbientStation) {
        event.preventDefault();
        onCloseAmbientStation?.();
        return;
      }
      if (listMoreOpen) closeListMore();
      else if (isFilterPanelOpen && event.target instanceof Element && event.target.closest('.map-workspace-left')) onFilterPanelOpenChange(false);
      else if (rightKind || isListVisible || isSupplyOpen) { if (onWorkspaceClose) onWorkspaceClose(); else if (isListVisible) onCloseList(); else onSupplyOpenChange(false); }
      else if (isFilterPanelOpen) onFilterPanelOpenChange(false);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeListMore, listMoreOpen, searchChoicesVisible, selectedAmbientStation, onCloseAmbientStation, rightKind, onWorkspaceClose, isFilterPanelOpen, onFilterPanelOpenChange, isListVisible, isSupplyOpen, onCloseList, onSupplyOpenChange]);

  const [dismissedTileWarning, setDismissedTileWarning] = React.useState<string | null>(null);
  const visibleTileWarning = baseTileWarning && baseTileWarning !== dismissedTileWarning ? baseTileWarning : null;

  const toggleFilterPanel = () => {
    setSearchChoicesOpen(false);
    const nextOpen = !isFilterPanelOpen;
    onFilterPanelOpenChange(nextOpen);
  };

  const toggleSupplyPanel = () => {
    setSearchChoicesOpen(false);
    const nextOpen = !isSupplyOpen;
    onSupplyOpenChange(nextOpen);
  };

  const openBuildingList = () => {
    setSearchChoicesOpen(false);
    onOpenList();
  };

  const filters = (
      <div className="map-workspace-filter-shell">
        <div
          id={filtersPanelId}
          data-map-focus-left
          aria-hidden={!filterPanelOpen}
          inert={!filterPanelOpen || undefined}
          className="map-workspace-filter"
        >
          <WorkspacePanelHeader
            title={isFullListVisible ? '更多筛选' : '市场筛选'}
            onClose={isFullListVisible ? closeListMore : () => onFilterPanelOpenChange(false)}
            closeLabel="关闭筛选"
            primaryAction={!isFullListVisible && (
              <button type="button" className="map-filter-results" disabled={!canOpenList || fullListBusy}
                onClick={() => { onFilterPanelOpenChange(false); openBuildingList(); }}>
                {fullListBusy ? '正在更新…' : !canOpenList || listError ? '查看项目列表' : `查看 ${combinedBuildingList.length} 个项目`}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          />
          {compactTools && filterPanelOpen && !isFullListVisible && hasActiveFilters && (
            <div className="map-filter-drawer-summary">{filterSummary}</div>
          )}
          <div ref={filterScroll} className="workspace-scroll min-h-0 flex-1 overflow-y-auto p-3">
            <SidebarFilter
              embedded
              defaultExpanded
              expandedSections={filterSections} onExpandedSectionsChange={setFilterSections}
              presentation={isFullListVisible ? 'list-more' : undefined}
              title="全局筛选"
              districts={MAP_DISTRICTS}
              submarkets={MAP_SUBMARKETS}
              submarketsSecondary={MAP_SUBMARKETS_SECONDARY}
              leeds={MAP_LEEDS}
              subwayLines={MAP_SUBWAYS}
              availableStations={currentSubwayStations}
              initialState={filterState ?? undefined}
              initialCompareGroups={filterCompareGroups ?? compareGroups}
              onFilterChange={onFilterChange}
              onCompareGroupsChange={onCompareGroupsChange}
              filterCommand={filterCommand}
            />
          </div>
        </div>

      </div>
  );
  const effectiveKind = rightKind ?? (isSupplyOpen ? 'supply' : isListVisible ? 'list' : submarketDetailPanel ? 'submarket' : null);
  const focusedBuildingName = rightView?.kind === 'building' ? truncateTitleSegment(rightView.building.name, 12) : null;
  useDocumentTitle(
    focusedBuildingName
      ? [focusedBuildingName, '地图']
      : effectiveKind === 'list'
        ? ['楼宇列表', '地图']
        : effectiveKind === 'supply'
          ? ['未来供应', '地图']
          : ['市场地图'],
  );
  const panelKind = (searchChoicesVisible ? 'search' : effectiveKind ?? 'list') as WorkspaceKind;
  const preferredWidth = panelKind === 'submarket' ? rightWidths?.submarket
    : rightWidths ? rightWidths[panelKind] ?? contentPanelWidth(panelKind, panelKind === 'search' ? searchChoices.matchedCount : panelKind === 'supply' ? futureSupplies.length : combinedBuildingList.length, rightView?.kind === 'building' ? rightView.building.name ?? '' : '') : rightWidth;
  const rightOpen = Boolean(effectiveKind || searchChoicesVisible);
  const [listVisited, setListVisited] = React.useState(false);
  if (!listVisited && (effectiveKind === 'list' || effectiveKind === 'compare')) setListVisited(true);
  const closeRight = onWorkspaceClose ?? (() => { onSupplyOpenChange(false); onCloseList(); });
  const rightContent = <>
              {searchChoicesVisible ? (
                <div ref={searchChoicesRef} role="region" aria-label="项目搜索候选"
                  className="map-workspace-search"
                  onKeyDown={event => {
                    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                    const choices = Array.from(searchChoicesRef.current?.querySelectorAll<HTMLButtonElement>('[data-map-search-choice]') ?? []);
                    const index = choices.indexOf(event.target as HTMLButtonElement);
                    if (index < 0) return;
                    event.preventDefault();
                    if (event.key === 'ArrowUp' && index === 0) {
                      searchInputWrapRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
                    } else {
                      choices[Math.max(0, Math.min(choices.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
                    }
                  }}>
                  <WorkspacePanelHeader title={fullListBusy ? '正在匹配项目…' : `匹配项目 · ${searchChoices.total}`} subtitle={hasNarrowedSearch ? '当前筛选范围' : '全部已授权项目'}
                    onClose={() => { setSearchChoicesOpen(false); if (rightKind === 'search') onWorkspaceClose?.(); }} closeLabel="收起" />
                  <div className="workspace-scroll">
                  {fullListBusy ? (
                    <div role="status" className="px-3 py-4 text-[14px] text-[#64748b]">正在更新匹配结果…</div>
                  ) : searchChoices.items.length > 0 ? (
                    <ul className="divide-y divide-[#edf0f4]">
                      {searchChoices.items.map(building => (
                        <li key={`${building._dataType ?? 'existing'}:${building.id}`}>
                          <button type="button" data-map-search-choice
                            className="flex min-h-11 w-full flex-col items-start gap-1 px-3 py-2 text-left hover:bg-[#f3f7fb] focus-visible:bg-[#edf4fb] focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#003e7e]"
                            onClick={() => { setSearchChoicesOpen(false); (onSearchBuildingClick ?? onBuildingClick)(building); }}>
                            <span className="min-w-0 break-words text-[14px] font-semibold text-[#172033]">{building.name || '未命名项目'}</span>
                            <span className="min-w-0 break-words text-sm text-[#64748b]">
                              <span className="block">{building._dataType === 'future' ? '未来供应 · ' : ''}{building.submarket || building.district || '其他'}</span>
                              <span className="block text-[#596779]">匹配：{describeMapSearchMatch(building, searchTerm)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div role="status" className="px-3 py-4 text-[14px] text-[#64748b]">
                      {searchChoices.matchedCount > 0
                        ? `有 ${searchChoices.matchedCount} 个匹配项目，但缺少坐标，暂时无法在地图定位。`
                        : '当前筛选范围内没有匹配项目，可修改关键词或清空筛选条件。'}
                      <button type="button" className="workspace-action mt-3" onClick={() => {
                        setSearchChoicesOpen(false); onKeywordChange(''); void onSearch('');
                        searchInputWrapRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
                      }}>清空关键词</button>
                    </div>
                  )}
                  {!fullListBusy && searchChoices.missingCoordinates > 0 ? (
                    <div role="status" className="border-t border-[#e7ebf0] px-3 py-2 text-sm text-[#64748b]">
                      {searchChoices.missingCoordinates} 个项目未提供坐标，仍可打开详情。
                    </div>
                  ) : null}
                  {!fullListBusy && (searchChoices.matchedCount > searchChoices.items.length) ? (
                    <button type="button"
                      className="min-h-11 w-full border-t border-[#e7ebf0] px-3 text-left text-[14px] font-normal text-[#003e7e] hover:bg-[#f3f7fb]"
                      onClick={() => { setSearchChoicesOpen(false); onOpenFullList?.(); }}>
                      查看全部 {searchChoices.matchedCount} 个匹配项目
                    </button>
                  ) : null}
                  </div>
                </div>
              ) : null}
<div hidden={searchChoicesVisible} data-workspace-kind={effectiveKind} className={searchChoicesVisible ? 'hidden' : 'map-workspace-view'}>
    <div hidden={effectiveKind !== 'submarket'} className={effectiveKind === 'submarket' ? 'map-workspace-view' : 'hidden'}>{submarketDetailPanel}</div>
    <div hidden={effectiveKind !== 'building'} className={effectiveKind === 'building' ? 'map-workspace-view' : 'hidden'}>{buildingDetailPanel}</div>
    <div hidden={effectiveKind !== 'supply'} className={effectiveKind === 'supply' ? 'map-workspace-view' : 'hidden'}>
      <SupplyPanel loading={futureSupplyLoading} active={effectiveKind === 'supply' && !searchChoicesVisible} warning={fullListWarning} calendar={futureSupplyCalendar} total={futureSuppliesCount}
        commercialProjects={futureSupplies.filter(supply => !isPendingFutureSupply(supply) && isCommercialFutureSupply(supply))}
        officeProjects={futureSupplies.filter(supply => !isPendingFutureSupply(supply) && !isCommercialFutureSupply(supply))}
        pendingProjects={futureSupplies.filter(isPendingFutureSupply)}
        onSelect={project => onBuildingClick({ ...project, _dataType: 'future' })} onClose={closeRight} />
    </div>
    <div hidden={effectiveKind !== 'list' && effectiveKind !== 'compare'} className={effectiveKind === 'list' || effectiveKind === 'compare' ? 'map-workspace-view' : 'hidden'}>
      {listVisited ? <FloatingBuildingList active={(effectiveKind === 'list' || effectiveKind === 'compare') && !searchChoicesVisible} buildings={combinedBuildingList} displayOverrides={displayOverrides}
        onClose={closeRight} onBuildingClick={onBuildingClick} targetBuildingId={targetBuildingId} targetBuildingType={targetBuildingType}
        onBuildingHover={onBuildingHover} selectedComparisonBuildings={selectedComparisonBuildings}
        onComparisonSelectionChange={handleComparisonSelectionChange} onAdjustFilters={() => onFilterPanelOpenChange(true)} /> : null}
    </div>
  </div></>;

  return (
    <div ref={viewportRef} data-map-focus-root className="map-workbench relative overflow-clip">
      {/* Keep SDK visibility measurable during direct list startup; opacity and inert hide the inactive map. */}
      <div ref={mapWorkspaceRef} className={isFullListVisible ? 'opacity-0 pointer-events-none absolute inset-0' : 'absolute inset-0'} inert={isFullListVisible || undefined} aria-hidden={isFullListVisible || undefined}>
    <div className="map-workbench-page flex h-full flex-col overflow-hidden bg-[var(--cd-color-workspace)] text-[var(--cd-color-text-primary)]">
      <div className="map-workbench-tools">
      <header className="relative z-[500] shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <div className="map-page-header">
          <Link href={origin.href} className="workspace-header-link map-page-back" aria-label={origin.href === '/' ? '主页' : origin.label}>{origin.href === '/' ? <Home size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}<span>{origin.href === '/' ? '主页' : origin.label}</span></Link>
          <BrokerSearchLink />
          <div className="map-page-identity"><MapMarketDataDetails title="北京办公楼市场地图" stats={stats} active={!isFullListVisible} /></div>
          {compactTools && <button type="button" className="map-tool-button map-tools-toggle"
            aria-controls="map-market-metrics map-drawing-tools" aria-expanded={toolsOpen} onClick={() => setToolsOpen(open => !open)}>
            市场与制图<ChevronDown size={14} aria-hidden="true" />
          </button>}
          <MetricStrip hidden={toolsHidden} stats={stats} busy={mapDataLoading || (!mapReady && !mapError)} />
          <div className="map-header-navigation">
            <Button variant="secondary" size="sm" onClick={() => onOpenFullList?.()} aria-label="完整列表">完整列表</Button>
            {process.env.NODE_ENV === 'development' ? <Button variant="secondary" size="sm" onClick={() => { void onExportMapData(); }} disabled={isExporting || !mapReady || isImpersonationReadOnly()}>{isImpersonationReadOnly() ? '模拟期间不可导出地图' : isExporting ? '导出中…' : '导出地图数据'}</Button> : null}
          </div>
          <div className="map-header-navigation-mobile"><MapDisclosure width={208} active={!isFullListVisible} label={<><MoreHorizontal size={18} aria-hidden="true" /><span className="sr-only">页面导航</span></>}>
            <Link href="/search" prefetch={false} className="workspace-header-link map-mobile-search">统一搜索</Link>
            <button type="button" className="workspace-header-link" aria-label="完整列表" onClick={() => onOpenFullList?.()}><List size={16} aria-hidden="true" />完整列表</button>
          </MapDisclosure></div>
        </div>
        {(brokerContext?.back || brokerContext?.unavailable || brokerContext?.filtered) && <div className="flex flex-wrap items-center gap-x-3 px-4 text-sm">
          {brokerContext.back && <a className="inline-flex min-h-11 items-center text-[var(--cd-color-brand)] underline" href={brokerContext.back}>返回来源</a>}
          {brokerContext.filtered && <span role="status">原项目不在当前筛选结果中，已保留筛选并单独打开详情。</span>}
          {brokerContext.unavailable && <span role="status">项目不存在或当前身份无权访问。</span>}
        </div>}
        {queryPanel}
      </header>

        <div data-map-focus-top data-inline-filters={!compactTools || undefined} data-tools-collapsed={toolsHidden || undefined} className="map-workspace-toolbar">
          <div className="map-toolbar-primary">
            <IconButton label={focusMode ? '恢复工作区' : '地图专注'} active={focusMode} onClick={() => onFocusModeChange?.()}>
              {focusMode ? <PanelRightOpen size={16} strokeWidth={1.75} aria-hidden="true" /> : <PanelRightClose size={16} strokeWidth={1.75} aria-hidden="true" />}
            </IconButton>
            <IconButton label="筛选" text="筛选" active={isFilterPanelOpen} filterCount={compactTools ? filterCount : 0} onClick={toggleFilterPanel}>
              <ListFilter size={16} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          </div>

          <div className="map-toolbar-search">
            <div className="relative" ref={searchInputWrapRef}>
              <div className="map-workspace-search-input">
                <SearchBar
                  searchContextKey={searchContextKey}
                  inputLabel="搜索楼宇、子市场、业主或物业"
                  clearLabel="清空地图搜索"
                  placeholder={compactTools ? "搜索楼宇" : "搜索楼宇、子市场、业主…"}
                  debounceMs={220}
                  value={keyword}
                  onChange={value => {
                    setSearchChoicesOpen(Boolean(value.trim()));
                    if (value.trim() && !isFullListVisible) {
                      if (focusMode) onFocusModeChange?.();
                    }
                    onKeywordChange(value);
                  }}
                  onSearch={onSearch}
                  onSubmit={value => {
                    setSearchChoicesOpen(Boolean(value.trim()));
                    if (onSearchSubmit) onSearchSubmit(value);
                    else void onSearch(value);
                  }}
                  onArrowDown={searchChoicesVisible && !fullListBusy && searchChoices.items.length > 0
                    ? () => searchChoicesRef.current?.querySelector<HTMLButtonElement>('[data-map-search-choice]')?.focus()
                    : undefined}
                />
              </div>

            </div>

          </div>

          <div id="map-drawing-tools" hidden={toolsHidden} className="map-toolbar-mode-group"><div className="map-workspace-modes" role="group" aria-label="地图显示模式">
            {MODE_OPTIONS.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={renderMode === mode}
                onClick={() => onRenderModeChange(mode)}
                className="map-mode-option"
              >
                {label}
              </button>
            ))}
          </div>

            <select className="map-mode-select" aria-label="地图显示模式" value={renderMode} onChange={event => onRenderModeChange(event.currentTarget.value as RenderMode)}>{MODE_OPTIONS.map(option => <option key={option.mode} value={option.mode}>{option.label}</option>)}</select>
            <MapLegend mode={renderMode} compareGroups={compareGroups} active={!isFullListVisible && !toolsHidden} futureVisible={futureMarkersEnabled ?? filterState?.showFutureSupply ?? true} pointsVisible={baseMapPointsVisible} onPointsChange={onBaseMapPointsChange} subwayVisible={ambientSubwayVisible} onSubwayChange={onAmbientSubwayChange} mapReady={mapReady} />
          </div>
          {!compactTools && <div className="map-filter-summary-slot">{filterContext}{filterSummary}</div>}
          <div className="map-toolbar-actions">
            <IconButton label="未来供应" text="供应" active={isSupplyOpen} onClick={toggleSupplyPanel}>
              <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
            <button
              type="button"
              onClick={openBuildingList}
              disabled={!canOpenList}
              className="map-tool-button map-tool-button--text"
              aria-label="项目列表" title="当前筛选项目列表"
            >
              <List size={16} strokeWidth={1.75} aria-hidden="true" />
              <span aria-hidden="true">列表</span>
            </button>
          </div>
          {compactTools && filterContext}
        </div>


      </div>
      {dataNotice ? <div role="alert" className="workspace-data-notice"><span>{dataNotice}</span><button type="button" className="workspace-business-action" onClick={() => { void onRetryNotice?.(); }}>重新读取</button></div> : null}
      <MapWorkspaceLayout contentPending={rightKind === 'submarket' && fullListBusy} left={isFullListVisible ? null : filters} right={rightContent}
        leftOpen={isFilterPanelOpen} rightOpen={rightOpen} focus={focusMode} width={preferredWidth} kind={panelKind}
        researchView={rightView?.kind === 'submarket' ? rightView : undefined}
        contentKey={rightView?.kind === 'building' ? `building:${rightView.building.id}` : rightView?.kind === 'submarket' ? `submarket:${rightView.name}` : panelKind}
        backLabel={!searchChoicesVisible || rightKind === 'search' ? backLabel : null} onBack={onWorkspaceBack}
        onWidthChange={value => onWorkspaceWidth?.(value, panelKind)}>
      <main className="relative min-h-0 flex-1 overflow-hidden map-workspace-canvas">
        <div id="map-container" className="absolute inset-0 bg-[#f3f6f8]" aria-label="北京办公楼地理分布" />

        {mapReady && !mapError && selectedAmbientStation ? (
          <div
            role="dialog"
            aria-label={`${selectedAmbientStation.name}站周边楼宇查询`}
            className="map-station-quick-card"
            data-map-avoidance
          >
            <div className="map-station-quick-head">
              <div className="min-w-0">
                <div className="map-station-quick-title">{selectedAmbientStation.name}站</div>
                <div className="map-station-quick-lines">{selectedAmbientStation.lines.join(' · ')}</div>
              </div>
              <button
                type="button"
                aria-label="关闭地铁站查询"
                onClick={() => onCloseAmbientStation?.()}
                className="map-station-quick-close"
              >
                ×
              </button>
            </div>
            <div className="map-station-quick-actions" role="group" aria-label="选择步行辐射半径">
              {[500, 1000, 1500].map(distance => {
                const isActive = filterState?.subwayStation?.name === selectedAmbientStation.name && filterState?.subwayDistance === distance;
                return (
                  <button
                    key={distance}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onApplyAmbientStationRadius?.(selectedAmbientStation, distance)}
                    className={`map-station-quick-btn ${isActive ? 'is-active' : ''}`}
                  >
                    查 {distance}m 周边
                  </button>
                );
              })}
              {filterState?.subwayStation?.name === selectedAmbientStation.name ? (
                <button
                  type="button"
                  onClick={() => onClearAmbientStationRadius?.()}
                  className="map-station-quick-clear"
                >
                  清除筛选
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {mapReady && !mapError && visibleTileWarning ? (
          <div
            role="status"
            aria-live="polite"
            className="absolute left-3 top-3 z-[220] flex max-w-[min(460px,calc(100%-6rem))] items-start gap-2.5 rounded-[var(--cd-radius-md)] border border-amber-300/80 bg-white/95 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 shadow-[var(--cd-shadow-panel)] backdrop-blur-sm"
          >
            <span className="min-w-0 flex-1">{visibleTileWarning}</span>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="shrink-0 font-medium text-[var(--cd-color-brand)] hover:underline"
            >
              刷新
            </button>
            <button
              type="button"
              aria-label="关闭底图提示"
              onClick={() => setDismissedTileWarning(visibleTileWarning)}
              className="shrink-0 text-slate-400 hover:text-slate-600"
            >
              ×
            </button>
          </div>
        ) : null}

        {mapReady && !mapError && onZoom && onResetCamera ? (
          <div className="map-camera-controls" data-map-avoidance role="group" aria-label="地图视角">
            <button type="button" aria-label="放大" title="放大" onClick={() => onZoom(1)}><Plus size={14} aria-hidden="true" /></button>
            <button type="button" aria-label="缩小" title="缩小" onClick={() => onZoom(-1)}><Minus size={14} aria-hidden="true" /></button>
            <button type="button" aria-label="复位视角" title="复位视角" onClick={onResetCamera}><RotateCcw size={14} aria-hidden="true" /></button>
          </div>
        ) : null}

        {mapError ? (
          <div className="map-workspace-feedback absolute inset-0 z-[240] flex items-center justify-center bg-slate-50/80 p-4">
            <div className="w-full max-w-[460px] rounded-[var(--cd-radius-lg)] border border-[color:rgb(201_54_43_/_0.15)] bg-[var(--cd-color-surface)] p-5 shadow-[var(--cd-shadow-panel)]">
              <div className="text-sm font-semibold text-[var(--cd-color-danger)]">地图加载失败</div>
              <div className="mt-2 break-all text-sm leading-relaxed text-[var(--cd-color-text-secondary)]">{mapError}</div>
              <Button type="button" variant="danger" size="sm" onClick={onRetryMap} className="mt-4">重新加载</Button>
            </div>
          </div>
        ) : null}

        {!mapReady && !mapError ? (
          <div className="map-workspace-feedback absolute inset-0 z-[230] flex items-center justify-center bg-[#eef3f7]">
            <div className="flex items-center gap-2 text-[14px] font-normal text-slate-500">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--cd-color-brand)] border-t-transparent" />
              {mapStage === 'tiles' ? '正在加载地图底图…' : '正在加载地图组件…'}
            </div>
          </div>
        ) : null}

        {mapReady && mapDataLoading && !hasBuildings && !mapError ? (
          <div className="map-workspace-feedback absolute inset-0 z-[225] flex items-center justify-center bg-white/70">
            <div className="flex items-center gap-2 text-[14px] text-slate-500">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--cd-color-brand)] border-t-transparent" />
              正在读取楼宇数据…
            </div>
          </div>
        ) : null}



      </main>
      </MapWorkspaceLayout>
    </div>
      </div>
      {(isFullListVisible || hasVisitedFullList) ? (
        <div className={isFullListVisible ? 'absolute inset-0' : 'hidden'} inert={!isFullListVisible || undefined} aria-hidden={!isFullListVisible || undefined}>
          <FullBuildingList searchContextKey={searchContextKey} active={isFullListVisible} buildings={fullBuildingList} queryKey={fullListQueryKey}
            activeFilterChips={activeFilterChips} compareGroupCount={compareGroups.length} requirementContext={Boolean(intelligenceContext)} competitorContext={competitorContext} filterState={filterState} onPatchFilters={onRemoveFilterChip}
            keyword={keyword} loading={fullListBusy} error={listError === undefined ? mapError : listError} warning={[fullListWarning, dataNotice].filter(Boolean).join(' ') || null}
            filtersOpen={listMoreOpen} moreFiltersTriggerId={moreFiltersTriggerId} filtersPanelId={filtersPanelId}
            displayOverrides={displayOverrides} targetBuildingId={targetBuildingId} targetBuildingType={targetBuildingType}
            onBack={() => onCloseFullList?.()} onToggleFilters={() => {
              if (listMoreOpen) closeListMore();
              else setListMoreContext({ key: searchContextKey });
            }}
            onKeywordChange={onKeywordChange} onSearch={onFullListSearch ?? onSearch} onResetFilters={onResetFilters}
            onRetry={dataNotice ? () => { void onRetryNotice?.(); } : onRetryMap} onBuildingClick={building => onFullListBuildingClick?.(building)} />
        </div>
      ) : null}
      {isFullListVisible && listMoreOpen ? <div className="map-full-list-filters">{filters}</div> : null}

    </div>
  );
}
