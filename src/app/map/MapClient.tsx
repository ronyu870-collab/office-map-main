'use client';
import { matchesMapConditions } from '@/src/utils/mapFilterConditions';
import { coordinateIssue } from '@/src/lib/map-coordinates';
import { serializableMapFilters } from './model/mapFilterPreference';
import {type ReadingEntry} from '@/src/utils/readingAuditContext';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';

import { MapReadingContext, mapReturnToken, readMapReturn, saveMapReturn, rememberMapEntry, compactView, restoreWorkspace, type Camera, type MapReturnSnapshot } from './workspace/continuity';
import { useMapReturnFocus } from './workspace/useMapReturnFocus';
import { workspaceReducer, initialWorkspaceState } from './workspace/workspaceState';
import type { WorkspaceBuildingDetail } from './workspace/buildingDetail';
import { observeMapCanvas } from './runtime/observeMapCanvas';
import { WorkspaceBuildingDetail as BuildingDetailView, type BuildingReadingState } from './components/WorkspaceBuildingDetail';
import { MapQuerySelection } from './MapQuerySelection';
import { MapBuildingCompareBridge } from './MapBuildingCompareBridge';
import { readMapFilterPreference } from './model/mapFilterPreference';
import { getImpersonationTargetUserId, isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import type { BuildingFocus } from './MapRouteGate';
import * as React from 'react';
import dynamic from 'next/dynamic';
import type { SidebarFilterState, CompareGroup, SidebarFilterCommand } from '@/src/components/SidebarFilter';
import { useAppSession } from '@/src/components/SessionProvider';
import type { BuildingWithMetrics } from '@/src/types';
import type { SubwayLine } from '@/src/utils/exportMapData';
import type { MapController } from '@/src/services/MapController';
// 🌟 1. 引入日志工具
import { logAction } from '@/src/utils/audit';
import { createLatestFrameScheduler, type LatestFrameScheduler } from '@/src/utils/frameCoalescer';
import { retryAsync } from '@/src/utils/retryAsync';
import { isPendingFutureSupply } from '@/src/lib/future-supply-status';
import {
  MAP_DISTRICTS as MOCK_DISTRICTS,
  MAP_SUBMARKETS,
  MAP_SUBMARKETS_SECONDARY,
  buildActiveFilterChips,
  buildDistrictLeedStats,
  buildFutureSupplyCalendar,
  computeStatsFromBuildings,
  createDefaultFilterState,
  filterFutureSupplies,
  getBeijingBenchmarkFilters,
  getConfiguredCompareGroups,
  isDefaultFilterState,
  isDefaultStockFilterState,
  type MapStatsState,
  type RenderMode,
} from './model/mapDomain';
import { MapDataStore } from './model/MapDataStore';
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { normalizeMapSubmarket } from './model/mapDomain';
import { aggregateFutureSupply } from './model/marketStatistics';
import { submarketSummary } from './model/submarketOverview';
import { useMapRuntime } from './runtime/useMapRuntime';
import { MAP_BUILDING_TIER_MIN_ZOOM } from './runtime/mapMarkerZoom';
import { recordMapStartup } from '@/src/utils/mapStartupProbe';
import { useMapWorkspaceView } from './runtime/useMapWorkspaceView';
import { hasBuildingLocation, type FullListBuilding } from './model/fullBuildingList';
import { searchViewportTargets } from './model/mapSearchCandidates';
import { MapWorkbenchView } from './components/MapWorkbenchView';
import { MapLoadingShell } from './components/MapLoadingShell';
import type { IntelligenceMapRouteState } from './model/intelligenceMapHandoff';
import type { AmbientSubwayStation } from './model/subwayOverlay';

const SubmarketDetailPanel = dynamic(
  () => import('./components/SubmarketDetailPanel').then(module => module.SubmarketDetailPanel),
  { ssr: false },
);

// Resolve the quarterly edit destination only when an admin opens the dialog.
const BuildingMetricsEditModal = dynamic(
  () => import('@/src/components/map/BuildingMetricsEditModal').then(module => module.BuildingMetricsEditModal),
  { ssr: false },
);

const ALL_SUBMARKETS = [...MAP_SUBMARKETS, ...MAP_SUBMARKETS_SECONDARY];

type MapSupply = FullListBuilding & Record<string, unknown>;

// Keep frequent scroll and tab changes out of React rendering. Only the
// current workspace owns these values, and each navigation gets a new copy.
function createBuildingReadings(initial: MapReturnSnapshot['reading']['buildings']) {
  const states = new Map<string, BuildingReadingState>(Object.entries(initial ?? {}));
  return {
    get: (key: string) => states.get(key),
    remember: (key: string, state: BuildingReadingState) => { states.set(key, state); },
    snapshot: () => Object.fromEntries(states),
  };
}

export default function MapWorkbenchPage({ initialIntelligenceHandoff, buildingFocus, resume }: { initialIntelligenceHandoff: IntelligenceMapRouteState | null; buildingFocus?: BuildingFocus | null; resume?: string | null }) {
  const { session: appSession, status: appSessionStatus } = useAppSession();
  const allowed = appSessionStatus === 'authenticated' && Boolean(appSession);
  const userRole = appSession?.role || 'viewer';
  const currentUserId = appSession?.user?.id || null;
  const userRoleRef = React.useRef(userRole);
  const impersonationTarget = getImpersonationTargetUserId();
  const canViewStackingPlan = allowed && userRole === 'admin' && (!impersonationTarget || currentUserId === impersonationTarget);
  const canOpenQuarterlyEditor = allowed && userRole === 'admin' && !isImpersonationReadOnly();
  const researchScopeKey = JSON.stringify([currentUserId, userRole, impersonationTarget]);
  const readingScope = JSON.stringify([currentUserId, userRole, appSession?.sessionId, impersonationTarget]);
  const [returnToken] = React.useState(() => mapReturnToken(resume));
  const [returnState] = React.useState(() => {
    if (initialIntelligenceHandoff) return null;
    const state = readMapReturn(readingScope, returnToken);
    return state && (!buildingFocus || state.selected === buildingFocus.id) ? state : null;
  });
  const [initialScope] = React.useState(readingScope);
  const readingStore = React.useMemo<MapReturnSnapshot['reading']>(() =>
    readingScope === initialScope ? { ...returnState?.reading } : {}, [readingScope, initialScope, returnState]);
  const [baseMapPointsVisible, setBaseMapPointsVisible] = React.useState(readingStore.baseMapPointsVisible === true);
  const [ambientSubwayVisible, setAmbientSubwayVisible] = React.useState(readingStore.ambientSubwayVisible !== false);
  const [selectedAmbientStation, setSelectedAmbientStation] = React.useState<AmbientSubwayStation | null>(null);
  const restoreCamera = React.useRef<Camera | null>(returnState?.camera ?? null);
  const restoredReturn = React.useRef(false);
  const canvasCoordinator = React.useRef<ReturnType<typeof observeMapCanvas> | null>(null);
  const closedSubmarket = React.useRef<string | null>(null);
  const cancelClosedSubmarketFit = React.useCallback(() => {
    closedSubmarket.current = null;
    canvasCoordinator.current?.cancel('closed-submarket');
  }, []);
  const buildingReadingStates = React.useMemo(() => createBuildingReadings(readingStore.buildings), [readingStore]);
  React.useLayoutEffect(() => { userRoleRef.current = userRole; }, [userRole]);

  const preferenceKey = currentUserId ? `broker-map:v1:${researchScopeKey}` : '';
  const [savedPreferences] = React.useState(() => !initialIntelligenceHandoff && preferenceKey ? readMapFilterPreference(preferenceKey) : null);
  const initialFilters = initialIntelligenceHandoff?.filterState ?? returnState?.filters ?? savedPreferences?.filters ?? null;

  const [allBuildings, setAllBuildings] = React.useState<BuildingWithMetrics[]>([]);
  const [futureLoadState, setFutureLoadState] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const futureLoaded = futureLoadState !== 'loading';
  const [futureSupplies, setFutureSupplies] = React.useState<MapSupply[]>([]);
  const [displayOverrides, setDisplayOverrides] = React.useState<Map<string, Map<string, { display_label: string; display_value: string }>>>(new Map());
  const [filterState, setFilterState] = React.useState<SidebarFilterState | null>(() => initialFilters);
  const [filterCommand, setFilterCommand] = React.useState<SidebarFilterCommand | null>(() => initialFilters
    ? { id: 1, type: 'patch', patch: initialFilters }
    : null);
  const [compareGroups, setCompareGroups] = React.useState<CompareGroup[]>(returnState?.groups ?? []);
  const activeCompareGroups = React.useMemo(() => getConfiguredCompareGroups(compareGroups), [compareGroups]);
  const mapDataStoreRef = React.useRef(new MapDataStore());

  // 管理员编辑楼宇指标数据弹窗状态
  const [editingBuilding, setEditingBuilding] = React.useState<{ id: string; name: string } | null>(null);
  
  // 🌟 Phase 1: 状态提升 - 将过滤后的楼宇数据提升为组件状态
  const [filteredBuildings, setFilteredBuildings] = React.useState<BuildingWithMetrics[]>([]);
  const [benchmarkStock, setBenchmarkStock] = React.useState<{ filterKey: string; buildings: ReturnType<MapDataStore['filter']> }>();
  // 🌟 新增：过滤后的未来供应数据
  const [filteredFutureSupplies, setFilteredFutureSupplies] = React.useState<MapSupply[]>([]);
  const [filteredFutureState, setFilteredFutureState] = React.useState<{ filterKey: string; status: 'ready' | 'error' } | null>(null);
  // 🌟 竞品分析模式：当有值时，列表显示竞品楼宇而非过滤结果
  const [competitorBuildings, setCompetitorBuildings] = React.useState<BuildingWithMetrics[] | null>(null);
  const [targetBuildingId, setTargetBuildingId] = React.useState<string | null>(null);
  // Update synchronously on native map events so delayed supply reads cannot redraw F while comparing.
  const competitorModeRef = React.useRef(false);

  // 监听竞品分析事件（联动地图与列表）
  React.useEffect(() => {
    const onFound = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      // CL-013: 新格式 { buildings, targetBuildingId }，兼容旧格式
      if (Array.isArray(detail)) {
        competitorModeRef.current = true;
        setCompetitorBuildings(detail);
        setTargetBuildingId(null);
      } else if (detail && Array.isArray(detail.buildings)) {
        competitorModeRef.current = true;
        setCompetitorBuildings(detail.buildings);
        setTargetBuildingId(detail.targetBuildingId || null);
      }
    };
    const onCleared = () => { competitorModeRef.current = false; setCompetitorBuildings(null); setTargetBuildingId(null); };
    window.addEventListener('competitors-found', onFound);
    window.addEventListener('competitors-cleared', onCleared);
    return () => {
      window.removeEventListener('competitors-found', onFound);
      window.removeEventListener('competitors-cleared', onCleared);
    };
  }, []);

  // 监听管理员编辑楼宇指标数据事件
  React.useEffect(() => {
    const handleEditBuildingMetrics = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (canOpenQuarterlyEditor && detail?.buildingId && detail?.buildingName) {
        setEditingBuilding({
          id: detail.buildingId,
          name: detail.buildingName,
        });
      }
    };

    window.addEventListener('editBuildingMetrics', handleEditBuildingMetrics);
    return () => {
      window.removeEventListener('editBuildingMetrics', handleEditBuildingMetrics);
    };
  }, [canOpenQuarterlyEditor]);

  // 🌟 合并现有楼宇和未来供应数据到一个列表中
  const combinedBuildingList = React.useMemo<FullListBuilding[]>(() => {
    // 竞品分析模式：只显示竞品楼宇
    if (competitorBuildings) {
      return competitorBuildings.map(b => ({ ...b, _dataType: 'existing' as const }));
    }
    const existingWithType = filteredBuildings.map(b => ({ ...b, _dataType: 'existing' as const }));
    const futureWithType = filteredFutureSupplies.map(f => ({ ...f, _dataType: 'future' as const }));
    return [...existingWithType, ...futureWithType];
  }, [filteredBuildings, filteredFutureSupplies, competitorBuildings]);
  const coordinateDiagnosticKey = React.useMemo(() => JSON.stringify(combinedBuildingList.flatMap(building => {
    const issue = coordinateIssue(building);
    return issue && issue !== 'missing' ? [{ id: building.id, issue }] : [];
  })), [combinedBuildingList]);
  React.useEffect(() => {
    if (coordinateDiagnosticKey !== '[]') console.warn('[Map] coordinate diagnostics; records remain readable in the list', JSON.parse(coordinateDiagnosticKey));
  }, [coordinateDiagnosticKey]);
  // Keep the synchronous event ref aligned with the committed React state.
  React.useEffect(() => {
    competitorModeRef.current = competitorBuildings !== null;
  }, [competitorBuildings]);

  // 🌟 Phase 1: 悬浮列表可见性控制
  const [workspace, dispatchWorkspace] = React.useReducer(workspaceReducer, initialWorkspaceState);
  const [buildingDetail, setBuildingDetail] = React.useState<WorkspaceBuildingDetail | null>(null);
  const restoringResearchRef = React.useRef(false);
  const workspaceRef = React.useRef(workspace);
  React.useLayoutEffect(() => { workspaceRef.current = workspace; }, [workspace]);
  const isListVisible = workspace.right?.kind === 'list' || workspace.right?.kind === 'compare';
  const [, setUserHasInteracted] = React.useState(Boolean(initialIntelligenceHandoff));
  const isSupplyOpen = workspace.right?.kind === 'supply';
  const isFilterPanelOpen = workspace.leftOpen;
  const setIsFilterPanelOpen = React.useCallback((open: boolean) => dispatchWorkspace({ type: 'left', open }), []);
  const researchView = [workspace.right, ...workspace.history.slice().reverse()].find(view => view?.kind === 'submarket');
  const selectedSubmarket = researchView?.kind === 'submarket' ? researchView.name : null;
  const hasSubmarketFilter = filterState != null && filterState.submarkets.length < ALL_SUBMARKETS.length;
  const overviewFilters = React.useMemo(() => hasSubmarketFilter && filterState?.submarkets.length && !initialIntelligenceHandoff
    ? { ...filterState, submarkets: ALL_SUBMARKETS } : undefined, [filterState, hasSubmarketFilter, initialIntelligenceHandoff]);

  const selectedSummary = React.useMemo(() => selectedSubmarket
    ? submarketSummary(filteredBuildings, selectedSubmarket) : null, [filteredBuildings, selectedSubmarket]);
  const selectedFuture = React.useMemo(() => aggregateFutureSupply(selectedSubmarket
    ? filteredFutureSupplies.filter(supply => normalizeMapSubmarket(supply.submarket) === selectedSubmarket) : []),
    [filteredFutureSupplies, selectedSubmarket]);

  const activeFilterChips = React.useMemo(() => buildActiveFilterChips(filterState), [filterState]);

  const issueFilterCommand = React.useCallback((type: SidebarFilterCommand['type'], patch?: Partial<SidebarFilterState>) => {
    cancelClosedSubmarketFit();
    setFilterState(previous => type === 'reset' ? createDefaultFilterState() : { ...(previous ?? createDefaultFilterState()), ...patch });
    if (type === 'reset') setCompareGroups([]);
    setFilterCommand(previous => ({ id: (previous?.id ?? 0) + 1, type, patch }));
  }, [cancelClosedSubmarketFit]);
  
  const [searchInput, setSearchInput] = React.useState(returnState?.input ?? savedPreferences?.input ?? '');
  React.useEffect(() => {
    if (!preferenceKey || initialIntelligenceHandoff || buildingFocus) return;
    try {
      // Strip SDK metadata while retaining the station identity and distance criteria.
      const filters = serializableMapFilters(filterState);
      window.sessionStorage.setItem(preferenceKey, JSON.stringify({ leedCatalogVersion: 3, input: searchInput.slice(0, 200), filters }));
    } catch { /* Map filtering remains available when storage is blocked. */ }
  }, [preferenceKey, buildingFocus, initialIntelligenceHandoff, filterState, searchInput]);
  const keyword = searchInput.trim();
  const fullListFilterKey = React.useMemo(() => JSON.stringify([keyword, filterState, compareGroups]), [keyword, filterState, compareGroups]);
  const candidateIds = React.useMemo(() => initialIntelligenceHandoff?.candidateIds
    ? new Set(initialIntelligenceHandoff.candidateIds) : null, [initialIntelligenceHandoff]);
  const futureSupplyEnabled = !candidateIds && (filterState?.showFutureSupply ?? true);
  const researchFutureState = !futureSupplyEnabled ? 'disabled'
    : filteredFutureState?.filterKey === fullListFilterKey ? filteredFutureState.status : 'loading';
  const [settledFullListFilterKey, setSettledFullListFilterKey] = React.useState<string | null>(null);
  const [fullListWarning, setFullListWarning] = React.useState<string | null>(null);
  const fullBuildingList = React.useMemo<FullListBuilding[]>(() => {
    if (competitorBuildings) return competitorBuildings.map(building => ({ ...building, _dataType: 'existing' }));
    return [
      ...filteredBuildings.map(building => ({ ...building, _dataType: 'existing' as const })),
      ...filteredFutureSupplies.map(building => ({ ...building, _dataType: 'future' as const })),
    ];
  }, [competitorBuildings, filteredBuildings, filteredFutureSupplies]);
  const fullListQueryKey = React.useMemo(() => JSON.stringify([fullListFilterKey, competitorBuildings?.map(building => building.id) ?? null]), [fullListFilterKey, competitorBuildings]);
  const [searchSubmitRevision, setSearchSubmitRevision] = React.useState(0);
  const searchCameraRevision = React.useRef(0);
  const previousSearchSubmitRef = React.useRef(0);
  const hadSubmarketFilter = React.useRef(false);
  const hadActiveFiltersRef = React.useRef(false);
  
  const [currentSubwayStations, setCurrentSubwayStations] = React.useState<SubwayLine['stations']>([]);
  const lastFetchedLine = React.useRef<string | null>(null);
  const intelligenceAutoFitDoneRef = React.useRef(false);
  const intelligenceAuditDoneRef = React.useRef(false);
  const filterAuditTimerRef = React.useRef<number | null>(null);
  const pendingFilterAuditRef = React.useRef<SidebarFilterState | null>(null);
  const [intelligenceCandidatesResolved, setIntelligenceCandidatesResolved] = React.useState(false);

  const queueSettledFilterAudit = React.useCallback((state: SidebarFilterState) => {
    pendingFilterAuditRef.current = state;
    if (filterAuditTimerRef.current) window.clearTimeout(filterAuditTimerRef.current);
    filterAuditTimerRef.current = window.setTimeout(() => {
      const settled = pendingFilterAuditRef.current;
      pendingFilterAuditRef.current = null;
      filterAuditTimerRef.current = null;
      if (!settled) return;
      logAction(undefined, 'MAP_FILTER', {
        filter: JSON.stringify(settled),
        settled: true,
        target_name: '地图筛选',
      });
    }, 900);
  }, []);

  React.useEffect(() => () => {
    if (filterAuditTimerRef.current) window.clearTimeout(filterAuditTimerRef.current);
    const settled = pendingFilterAuditRef.current;
    pendingFilterAuditRef.current = null;
    if (settled) {
      logAction(undefined, 'MAP_FILTER', {
        filter: JSON.stringify(settled),
        settled: true,
        source: 'unmount_flush',
        target_name: '地图筛选',
      });
    }
  }, []);

  React.useEffect(() => {
    if (!initialIntelligenceHandoff || intelligenceAuditDoneRef.current) return;
    intelligenceAuditDoneRef.current = true;
    logAction(undefined, 'MAP_FILTER', {
      source: 'intelligence',
      applied_capabilities: initialIntelligenceHandoff.appliedCapabilities,
      filter: JSON.stringify(initialIntelligenceHandoff.filterState),
    });
  }, [initialIntelligenceHandoff]);

  const [mapError, setMapError] = React.useState<string | null>(null);
  const [dataError, setDataError] = React.useState<string | null>(null);
  const [mapDataLoading, setMapDataLoading] = React.useState(false);
  const [stockLoaded, setStockLoaded] = React.useState(false);
  const filterFrameSchedulerRef = React.useRef<LatestFrameScheduler | null>(null);
  const futureSupplyRequestTokenRef = React.useRef(0);
  const hoveredBuildingIdRef = React.useRef<{ id: string; type: 'existing' | 'future' } | null>(null);
  const listNavigationTokenRef = React.useRef(0);
  const pendingNavigationTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNavigationFrameRef = React.useRef<number | null>(null);
  const cancelPendingBuildingNavigation = React.useCallback(() => {
    listNavigationTokenRef.current += 1;
    if (pendingNavigationTimerRef.current !== null) clearTimeout(pendingNavigationTimerRef.current);
    if (pendingNavigationFrameRef.current !== null) window.cancelAnimationFrame(pendingNavigationFrameRef.current);
    pendingNavigationTimerRef.current = null;
    pendingNavigationFrameRef.current = null;
  }, []);
  const { view: workspaceView, revision: workspaceRevision, listVisited: hasVisitedFullList, viewRef: workspaceViewRef, changeView: changeWorkspaceView } = useMapWorkspaceView(cancelPendingBuildingNavigation);
  React.useEffect(() => cancelPendingBuildingNavigation, [cancelPendingBuildingNavigation]);
  React.useEffect(() => { cancelPendingBuildingNavigation(); }, [fullListFilterKey, competitorBuildings, cancelPendingBuildingNavigation]);


  const getFilterFrameScheduler = React.useCallback(() => {
    if (!filterFrameSchedulerRef.current) {
      filterFrameSchedulerRef.current = createLatestFrameScheduler(
        callback => window.requestAnimationFrame(callback),
        frameId => window.cancelAnimationFrame(frameId),
      );
    }
    return filterFrameSchedulerRef.current;
  }, []);

  const loadMapData = React.useCallback(async (
    controller: MapController,
    isCancelled: () => boolean = () => false,
  ) => {
    setMapDataLoading(true);
    setSettledFullListFilterKey(null);
    setFilteredFutureState(null);
    futureSupplyRequestTokenRef.current += 1;
    setMapError(null);
    setDataError(null);

    try {
      recordMapStartup('stock_read_start');
      const buildings = await retryAsync(
        () => controller.fetchMapData(),
        { attempts: 3, baseDelayMs: 300, maxDelayMs: 800 },
      );
      if (isCancelled()) return;
      if (!Array.isArray(buildings)) {
        throw new Error('服务器没有返回楼宇数据');
      }

      // viewer/editor/admin 读取同一楼宇范围；角色差异只体现在业务写权限。索引只构建一次。
      const role = userRoleRef.current;
      mapDataStoreRef.current.replaceBuildings(candidateIds ? buildings.filter(building => candidateIds.has(building.id)) : buildings);
      const visible = mapDataStoreRef.current.getRoleVisible(role);
      recordMapStartup('stock_data_ready');
      setAllBuildings(visible);
      setStockLoaded(true);
      setDisplayOverrides(controller.getDisplayOverridesCache());
    } catch (error) {
      if (isCancelled()) return;
      console.error('[MapClient] 楼宇数据重试后仍加载失败:', error);
      const message = error instanceof Error ? error.message : '未知错误';
      setMapError(`楼宇数据加载失败：${message}`);
      setDataError(`楼宇数据加载失败：${message}`);
    } finally {
      if (!isCancelled()) setMapDataLoading(false);
    }
  }, [candidateIds]);

  const { controllerRef, mapReady, mapStage, baseTileWarning, controllerGeneration, shouldReloadOnRetry, retryMap } = useMapRuntime({
    enabled: allowed,
    containerId: 'map-container',
    userRole,
    currentUserId,
    initialCamera: returnState?.camera,
    onEditBuildingMetrics: (buildingId, buildingName) => {
      if (canOpenQuarterlyEditor) setEditingBuilding({ id: buildingId, name: buildingName });
    },
    onReady: async (controller, isCancelled) => {
      controller.showCandidateMarkers = Boolean(candidateIds);
      controller.setBaseMapPointsVisible(baseMapPointsVisible);
      controller.setAmbientSubwayVisible?.(ambientSubwayVisible);
      controller.setAmbientSubwayStationClickHandler?.(station => {
        if (isCancelled()) return;
        setSelectedAmbientStation(station);
      });
      controller.setWorkspaceDetailHandler(detail => {
        if (isCancelled()) return;
        setSelectedAmbientStation(null);
        cancelPendingBuildingNavigation();
        if (window.innerWidth < 1000) dispatchWorkspace({ type: 'left', open: false });
        setBuildingDetail(detail);
        dispatchWorkspace({ type: 'open', view: { kind: 'building', building: detail.building } });
        window.dispatchEvent(new CustomEvent('map-workspace-selection', { detail: detail.building }));
      });
      // Both reads are independent; future supply must not delay stock startup.
      setFutureLoadState('loading');
      const [, future] = await Promise.allSettled([
        loadMapData(controller, isCancelled),
        candidateIds ? Promise.resolve([]) : controller.fetchFutureSupplies(),
      ]);
      if (isCancelled()) return;
      if (future.status === 'fulfilled') {
        setFutureSupplies(future.value);
        setFutureLoadState('ready');
      } else {
        setFutureLoadState('error');
        setFullListWarning('未来供应暂时无法读取，当前仅显示存量楼宇。');
      }
    },
    onError: setMapError,
  });
  // Startup status only drives the SDK fallback; a startup failure must not trigger a new map request.
  const fallbackFutureState = mapReady ? 'loading' : futureLoadState;

  React.useEffect(() => {
    const controller = controllerRef.current;
    const container = document.getElementById('map-container');
    if (!mapReady || !controller || !container) return;
    const coordinator = observeMapCanvas(container, controller.map);
    canvasCoordinator.current = coordinator;
    controller.setWorkspaceCameraHandler?.((fit: (immediately?: boolean) => void) => coordinator.focus({ fit }));
    return () => { controller.setWorkspaceCameraHandler?.(null); coordinator(); canvasCoordinator.current = null; };
  }, [controllerRef, mapReady]);

  const lastCameraTarget = React.useRef('');
  React.useEffect(() => {
    const view = workspace.right;
    const controller = controllerRef.current;
    if (!view || workspace.focus) {
      lastCameraTarget.current = '';
      if (!view && closedSubmarket.current) canvasCoordinator.current?.claim('closed-submarket');
      else canvasCoordinator.current?.cancel();
      return;
    }
    closedSubmarket.current = null;
    if (!mapReady || !controller || !canvasCoordinator.current) return;
    const key = view.kind === 'building' && hasBuildingLocation(view.building) ? `building:${view.building._dataType}:${view.building.id}` : view.kind === 'submarket' ? `submarket:${view.name}` : '';
    if (!key) {
      // A restored list can own an exact overview intent; only cancel a stale geographic selection.
      if (lastCameraTarget.current) canvasCoordinator.current.cancel();
      lastCameraTarget.current = ''; restoreCamera.current = null; return;
    }
    canvasCoordinator.current.cancel();
    lastCameraTarget.current = key;
    if (view.kind === 'building' && hasBuildingLocation(view.building)) {
      canvasCoordinator.current.focus({ center: [view.building.location_lng!, view.building.location_lat!], camera: restoreCamera.current });
      restoreCamera.current = null;
    } else if (view.kind === 'submarket') {
      // Establish ownership immediately; the settled rendering collection below
      // supplies the extent. Never fit the previous region or an unfiltered set.
      if (restoreCamera.current) {
        const camera = restoreCamera.current; restoreCamera.current = null;
        canvasCoordinator.current.focus({ center: camera.center, camera, exact: true });
      } else canvasCoordinator.current.claim(key);
    }
  }, [workspace.right, workspace.focus, controllerRef, mapReady]);

  const researchExitGuard = React.useRef<(() => boolean) | null>(null);
  const registerResearchExitGuard = React.useCallback((guard: (() => boolean) | null) => { researchExitGuard.current = guard; }, []);
  const closeWorkspace = React.useCallback(() => {
    if (researchExitGuard.current && !researchExitGuard.current()) return;
    const view = workspaceRef.current.right;
    closedSubmarket.current = view?.kind === 'submarket' ? view.name : null;
    canvasCoordinator.current?.cancel();
    controllerRef.current?.closeWorkspaceBuilding?.();
    dispatchWorkspace({ type: 'close' });
    dispatchWorkspace({ type: 'retain' });
    window.dispatchEvent(new CustomEvent('map-workspace-selection', { detail: null }));
    controllerRef.current?.disposeWorkspaceTrend?.();
  }, [controllerRef]);
  const setIsListVisible = React.useCallback((open: boolean) => {
    if (open) { if (window.innerWidth < 1000) dispatchWorkspace({ type: 'left', open: false }); dispatchWorkspace({ type: 'open', view: { kind: 'list' } }); }
    else if (workspaceRef.current.right?.kind === 'list' || workspaceRef.current.right?.kind === 'compare') closeWorkspace();
  }, [closeWorkspace]);
  const setIsSupplyOpen = React.useCallback((open: boolean) => {
    if (open) { if (window.innerWidth < 1000) dispatchWorkspace({ type: 'left', open: false }); dispatchWorkspace({ type: 'open', view: { kind: 'supply' } }); }
    else if (workspaceRef.current.right?.kind === 'supply') closeWorkspace();
  }, [closeWorkspace]);
  React.useEffect(() => {
    const view = workspace.right;
    if (view?.kind !== 'building') controllerRef.current?.closeWorkspaceBuilding?.();
    else if (mapReady) controllerRef.current?.restoreWorkspaceBuilding?.(view.building);
  }, [workspace.right, controllerRef, mapReady]);
  const disposeDetailTrend = React.useCallback(() => controllerRef.current?.disposeWorkspaceTrend?.(), [controllerRef]);

  React.useEffect(() => {
    const open = (event: Event) => {
      const name = normalizeMapSubmarket((event as CustomEvent<{ name?: string }>).detail?.name);
      if (!name || name === '其他') return;
      if (researchExitGuard.current && !researchExitGuard.current()) return;
      cancelPendingBuildingNavigation();
      const map = controllerRef.current?.map;
      const center = map?.getCenter?.();
      if (window.innerWidth < 1000) dispatchWorkspace({ type: 'left', open: false });
      dispatchWorkspace({ type: 'research', name, snapshot: {
        filters: filterState ?? createDefaultFilterState(), input: searchInput,
        center: center ? [center.getLng?.() ?? center.lng, center.getLat?.() ?? center.lat] : undefined,
        zoom: map?.getZoom?.(), retained: false,
      } });
      controllerRef.current?.closeWorkspaceBuilding?.();
      const next = { ...(filterState ?? createDefaultFilterState()), submarkets: [name] };
      setFilterState(next);
      issueFilterCommand('patch', next);
      setUserHasInteracted(true);
      controllerRef.current?.clearCompetitorElements?.();
      window.dispatchEvent(new CustomEvent('map-workspace-selection', { detail: null }));
    };
    window.addEventListener('map-submarket-open', open);
    return () => window.removeEventListener('map-submarket-open', open);
  }, [controllerRef, filterState, searchInput, issueFilterCommand, cancelPendingBuildingNavigation]);

  React.useEffect(() => {
    return () => filterFrameSchedulerRef.current?.cancel();
  }, []);

  const [stats, setStats] = React.useState<MapStatsState>({ totalArea: '…', avgRent: '…', overallVacancyPct: '…', projectCount: '…', visibleProjectCount: '…' });
  // Project count follows the same displayed stock/future/competitor scope as the list.
  // Financial aggregates retain their existing stock-quarter calculation.
  const displayedStats = React.useMemo(() => stats.visibleProjectCount === '…' ? stats : ({
    ...stats, visibleProjectCount: combinedBuildingList.filter(hasBuildingLocation).length.toString(),
  }), [stats, combinedBuildingList]);
  
  const districtLeedStats = React.useMemo(() => buildDistrictLeedStats(allBuildings), [allBuildings]);
  
  const scopedFutureSupplies = React.useMemo(() => futureSupplies.filter(supply =>
    (filterState?.submarkets.length !== 1 || normalizeMapSubmarket(supply.submarket) === filterState.submarkets[0])
    && matchesMapConditions(filterState?.numericFilters, field => supply[field]),
  ), [filterState, futureSupplies]);
  const futureSupplyCalendar = React.useMemo(() => buildFutureSupplyCalendar(scopedFutureSupplies), [scopedFutureSupplies]);
  React.useEffect(() => {
    if (mapReady) controllerRef.current?.setWorkspaceSubmarkets?.(hasSubmarketFilter ? filterState?.submarkets ?? [] : []);
  }, [controllerRef, mapReady, filterState?.submarkets, hasSubmarketFilter]);
  
  // 新增：地图标记渲染模式状态
  const [renderMode, setRenderMode] = React.useState<RenderMode>(returnState?.mode ?? 'default');
  React.useEffect(() => {
    if (mapReady) controllerRef.current?.setBaseMapPointsVisible(baseMapPointsVisible);
  }, [baseMapPointsVisible, controllerRef, mapReady]);
  React.useEffect(() => {
    if (mapReady) controllerRef.current?.setAmbientSubwayVisible?.(ambientSubwayVisible);
  }, [ambientSubwayVisible, controllerRef, mapReady]);
  const showAreaPlaceholders = !keyword && activeCompareGroups.length === 0
    && !initialIntelligenceHandoff && (filterState === null || isDefaultStockFilterState(overviewFilters ?? filterState));
  const selectStock = React.useCallback((filters: SidebarFilterState, controller: MapController) => mapDataStoreRef.current.filter({
    filterState: filters,
    compareGroups,
    keyword,
    role: userRoleRef.current,
    calculateDistance: (buildingPoint, stationPoint) => controller.calculateDistance(buildingPoint, stationPoint),
  }), [compareGroups, keyword]);
  const renderStock = React.useCallback((controller: MapController, buildings: Parameters<MapController['renderMarkers']>[0],
    overviewBuildings?: Parameters<MapController['renderMarkers']>[5]) => {
    const args: Parameters<MapController['renderMarkers']> = [buildings, renderMode, districtLeedStats,
      activeCompareGroups.length > 0 ? activeCompareGroups : undefined, showAreaPlaceholders];
    if (overviewBuildings) args[5] = overviewBuildings;
    controller.renderMarkers(...args);
  }, [renderMode, districtLeedStats, activeCompareGroups, showAreaPlaceholders]);

  // 🌟 CL-011: 退出周边项目对比时，恢复之前的地图标记
  const prevCompetitorRef = React.useRef(competitorBuildings);
  React.useEffect(() => {
    if (prevCompetitorRef.current !== null && competitorBuildings === null && controllerRef.current && mapReady) {
      const ctrl = controllerRef.current;
      renderStock(ctrl, filteredBuildings, overviewFilters ? selectStock(overviewFilters, ctrl) : undefined);
      if ((filterState?.showFutureSupply ?? true) && filteredFutureSupplies.length > 0) {
        ctrl.renderFutureMarkers(filteredFutureSupplies, renderMode);
      }
    }
    prevCompetitorRef.current = competitorBuildings;
  }, [competitorBuildings, filteredBuildings, filteredFutureSupplies, renderMode, mapReady, filterState, controllerRef, overviewFilters, selectStock, renderStock]);

  // 新增：开发者工具状态
  const [isExporting, setIsExporting] = React.useState(false);

  const originalResearchFilters = workspace.research?.filters;
  const canCompareWithBeijing = !initialIntelligenceHandoff && !keyword
    && !workspace.research?.input.trim() && competitorBuildings === null && activeCompareGroups.length === 0;
  const benchmarkFilters = React.useMemo(() => canCompareWithBeijing
    ? getBeijingBenchmarkFilters(filterState, originalResearchFilters, selectedSubmarket) : undefined,
  [canCompareWithBeijing, filterState, originalResearchFilters, selectedSubmarket]);

  // 用户交互筛选后的过滤逻辑
  React.useEffect(() => {
    const scheduler = getFilterFrameScheduler();
    const futureSupplyRequestToken = ++futureSupplyRequestTokenRef.current;
    if (!controllerRef.current || !stockLoaded) {
      scheduler.cancel();
      return;
    }

    scheduler.schedule(() => {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      const activeFilterState = filterState ?? createDefaultFilterState();
      // A hidden future-supply layer must not return invisible search matches.
      const loadFuture = futureSupplyEnabled;

    // ================ 核心过滤引擎 ================
    // An explicit authorized identity remains visible when its grade/district is
    // unknown; the default category checkboxes must not silently drop it. Any
    // deliberate narrowing/search continues through the existing filter engine.
    const exactQueryGroup = candidateIds && !keyword && activeCompareGroups.length === 0 && isDefaultStockFilterState(activeFilterState);
    const filtered = (exactQueryGroup ? mapDataStoreRef.current.getRoleVisible(userRoleRef.current) : selectStock(activeFilterState, ctrl))
      .filter(building => activeFilterState.submarkets.length !== 1 || activeFilterState.submarkets.includes(normalizeMapSubmarket(building.submarket)));
    const overviewBuildings = overviewFilters ? selectStock(overviewFilters, ctrl) : undefined;
    setBenchmarkStock(benchmarkFilters ? { filterKey: fullListFilterKey, buildings: overviewBuildings ?? selectStock(benchmarkFilters, ctrl) } : undefined);

    if (initialIntelligenceHandoff && stockLoaded && !intelligenceCandidatesResolved) setIntelligenceCandidatesResolved(true);
    if (!mapReady) {
      // Business data remains usable while the SDK/tiles are loading or unavailable.
      setFilteredBuildings(filtered);
      setStats(computeStatsFromBuildings(filtered));
      setFilteredFutureSupplies(loadFuture && fallbackFutureState === 'ready'
        ? filterFutureSupplies(futureSupplies, activeFilterState, keyword, (a, b) => ctrl.calculateDistance(a, b)) as MapSupply[] : []);
      setFilteredFutureState(loadFuture && fallbackFutureState !== 'loading'
        ? { filterKey: fullListFilterKey, status: fallbackFutureState } : null);
      setSettledFullListFilterKey(fullListFilterKey);
      return;
    }

    // Keyword edits must not implicitly end an active competitor session.
    if (!activeFilterState.showFutureSupply) ctrl.clearFutureMarkers?.();

    if (activeFilterState.showBoundaries) {
      const distToDraw = activeFilterState.districts?.length > 0 ? activeFilterState.districts : MOCK_DISTRICTS;
      ctrl.drawDistrictBoundaries(distToDraw);
    } else {
      ctrl.clearDistrictBoundaries();
    }

    if (activeFilterState.subwayLine) {
      if (lastFetchedLine.current !== activeFilterState.subwayLine) {
         const lineToFetch = activeFilterState.subwayLine;
         lastFetchedLine.current = lineToFetch;
         setCurrentSubwayStations(prev => prev.length > 0 ? [] : prev);
         ctrl.fetchAndDrawSubwayLine(lineToFetch).then((stations: SubwayLine['stations']) => {
           // 竞态保护：如果用户已切换到其他线路，跳过
           if (lastFetchedLine.current === lineToFetch) {
             setCurrentSubwayStations(stations);
           }
         });
      }
      if (activeFilterState.subwayStation && activeFilterState.subwayDistance) {
         if (!competitorModeRef.current) ctrl.drawSubwayRadius(activeFilterState.subwayStation, activeFilterState.subwayDistance);
      } else {
         if (typeof ctrl.clearSubwayRadiusOnly === 'function') {
           ctrl.clearSubwayRadiusOnly();
         } else {
           if (ctrl.radiusCircle) { ctrl.map.remove(ctrl.radiusCircle); ctrl.radiusCircle = null; }
           if (ctrl.stationMarker) { ctrl.map.remove(ctrl.stationMarker); ctrl.stationMarker = null; }
         }
      }
    } else {
      lastFetchedLine.current = null;
      ctrl.clearSubwayElements();
      setCurrentSubwayStations(prev => prev.length > 0 ? [] : prev);
    }

    // 🌟 Phase 1: 将过滤结果同步到组件状态，供悬浮列表使用
    setFilteredBuildings(filtered);
    setFullListWarning(null);
    // Changing the draft filters results only; a deliberate Enter/button search relocates the map.
    const shouldFitSearch = Boolean(keyword) && searchSubmitRevision !== previousSearchSubmitRef.current;
    const fitSubmittedSearch = (matches: FullListBuilding[]) => {
      if (!shouldFitSearch || competitorModeRef.current || workspaceViewRef.current !== 'map') return;
      const targets = searchViewportTargets(matches, keyword);
      if (targets.length > 0) canvasCoordinator.current?.update(`search:${searchSubmitRevision}`, {
        fit: immediately => ctrl.fitToBuildings(targets as Parameters<typeof ctrl.fitToBuildings>[0], true, immediately),
      });
    };
    if (!loadFuture) setSettledFullListFilterKey(fullListFilterKey);

    // 竞品分析模式下跳过地图标记渲染，避免覆盖竞品标记
    if (!competitorModeRef.current) {
      if (filtered.length > 0) recordMapStartup('stock_render_start');
      // The overview keeps geographic context while project markers obey the selected regions.
      renderStock(ctrl, filtered, overviewBuildings);
      if (filtered.length > 0) recordMapStartup('stock_render_returned');
    }
    setStats(computeStatsFromBuildings(filtered));
    if (initialIntelligenceHandoff && !intelligenceAutoFitDoneRef.current && filtered.length > 0) {
      intelligenceAutoFitDoneRef.current = true;
      ctrl.fitToBuildings(filtered, false, false, Boolean(candidateIds));
    }

    // ================= 🌟 未来新增供应分支逻辑 (修复后) =================
    if (loadFuture) {
      setFilteredFutureState(null);
      setSettledFullListFilterKey(null);
      void (async () => {
        try {
          const supplies = await ctrl.fetchFutureSupplies();
          if (futureSupplyRequestToken !== futureSupplyRequestTokenRef.current) return;
          const filteredSupplies = filterFutureSupplies(
            supplies,
            activeFilterState,
            keyword,
            (buildingPoint, stationPoint) => ctrl.calculateDistance(buildingPoint, stationPoint),
          ).filter(supply => activeFilterState.submarkets.length !== 1 || activeFilterState.submarkets.includes(normalizeMapSubmarket(supply.submarket)));

          if (futureSupplyRequestToken !== futureSupplyRequestTokenRef.current) return;
          setFilteredFutureSupplies(filteredSupplies as MapSupply[]);
          setFilteredFutureState({ filterKey: fullListFilterKey, status: 'ready' });
          setSettledFullListFilterKey(fullListFilterKey);
          if (!competitorModeRef.current) {
            ctrl.renderFutureMarkers(filteredSupplies, renderMode);
            fitSubmittedSearch([
              ...filtered.map(building => ({ ...building, _dataType: 'existing' as const })),
              ...filteredSupplies
                .filter(supply => typeof supply.id === 'string' && supply.id.length > 0)
                .map(supply => ({ ...supply, id: supply.id as string, _dataType: 'future' as const })),
            ]);
          }
        } catch (e) {
          if (futureSupplyRequestToken !== futureSupplyRequestTokenRef.current) return;
          console.error('[MapClient] future supply fetch/render failed', e);
          setFilteredFutureSupplies([]);
          setFilteredFutureState({ filterKey: fullListFilterKey, status: 'error' });
          setFullListWarning('未来供应暂时无法读取，当前仅显示存量楼宇。');
          setSettledFullListFilterKey(fullListFilterKey);
          fitSubmittedSearch(filtered);
        }
      })();
    } else {
      setFilteredFutureSupplies([]);
      setFilteredFutureState(null);
    }

    // 清除区域筛选或恢复默认存量条件时，回到全市视角。
    const hasActiveFilters = !isDefaultStockFilterState(activeFilterState);
    const clearedSubmarkets = hadSubmarketFilter.current && !hasSubmarketFilter;
    if (!restoringResearchRef.current && (clearedSubmarkets || !hasActiveFilters && hadActiveFiltersRef.current && !keyword)) {
      ctrl.resetToDefaultView?.();
    }
    hadActiveFiltersRef.current = hasActiveFilters;
    hadSubmarketFilter.current = hasSubmarketFilter;
    restoringResearchRef.current = false;

    if (!loadFuture) fitSubmittedSearch(filtered);
    previousSearchSubmitRef.current = searchSubmitRevision;
    });

  }, [activeCompareGroups.length, controllerRef, workspaceViewRef, filterState, keyword, searchSubmitRevision, allBuildings, mapReady, renderMode, compareGroups, getFilterFrameScheduler, fullListFilterKey, mapDataLoading, stockLoaded, futureSupplies, fallbackFutureState, futureSupplyEnabled, benchmarkFilters, overviewFilters, hasSubmarketFilter, selectStock, renderStock, candidateIds, initialIntelligenceHandoff, intelligenceCandidatesResolved]);

  const handleFilterChange = React.useCallback((state: SidebarFilterState) => {
    if (JSON.stringify(state) !== JSON.stringify(filterState)) cancelClosedSubmarketFit();
    cancelPendingBuildingNavigation();
    if (competitorModeRef.current && state.subwayStation && (state.subwayStation.name !== filterState?.subwayStation?.name
      || state.subwayDistance !== filterState?.subwayDistance || state.subwayLine !== filterState?.subwayLine)) {
      controllerRef.current?.clearCompetitorElements?.();
    }
    const researchSubmarket = workspaceRef.current.research?.submarket;
    if (researchSubmarket && (state.submarkets.length !== 1 || state.submarkets[0] !== researchSubmarket)) {
      dispatchWorkspace({ type: 'end-research' });
    }
    const isDefault = isDefaultFilterState(state);
    const hasOtherWorkspaceState = activeCompareGroups.length > 0 || Boolean(keyword);
    setUserHasInteracted(!isDefault || hasOtherWorkspaceState);
    setFilterState(prev => {
      if (prev?.subwayLine !== state.subwayLine) setCurrentSubwayStations([]);
      return state;
    });
    if (isDefault && !hasOtherWorkspaceState) setIsListVisible(false);
    queueSettledFilterAudit(state);
  }, [activeCompareGroups.length, keyword, queueSettledFilterAudit, cancelPendingBuildingNavigation, cancelClosedSubmarketFit, controllerRef, filterState, setIsListVisible]);

  const handleCompareGroupsChange = React.useCallback((groups: CompareGroup[]) => {
    cancelClosedSubmarketFit();
    cancelPendingBuildingNavigation();
    setCompareGroups(groups);
    const hasCompareGroups = getConfiguredCompareGroups(groups).length > 0;
    const hasGlobalFilters = Boolean(filterState && !isDefaultFilterState(filterState));
    const hasSearch = Boolean(keyword);
    setUserHasInteracted(hasCompareGroups || hasGlobalFilters || hasSearch);
    if (!hasCompareGroups && !hasGlobalFilters && !hasSearch) setIsListVisible(false);
  }, [filterState, keyword, cancelPendingBuildingNavigation, cancelClosedSubmarketFit, setIsListVisible]);

  // 🌟 CL-013: 悬停联动 — 卡片悬停时地图 marker 弹跳
  const handleBuildingHover = React.useCallback((buildingId: string | null, type: 'existing' | 'future' = 'existing') => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const previous = hoveredBuildingIdRef.current;
    if (previous && (previous.id !== buildingId || previous.type !== type)) ctrl.stopBounceMarker(previous.id, previous.type);
    if (buildingId) {
      ctrl.bounceMarker(buildingId, type);
      hoveredBuildingIdRef.current = { id: buildingId, type };
    } else {
      hoveredBuildingIdRef.current = null;
    }
  }, [controllerRef]);

  // 🌟 地图联动：点击列表卡片时，地图自动定位到对应楼宇并打开信息窗口
  const handleBuildingClick = React.useCallback((building: FullListBuilding, entry:ReadingEntry='map_list'): boolean => {
    if (workspaceViewRef.current !== 'map') return false;
    cancelPendingBuildingNavigation();
    if (!controllerRef.current || !stockLoaded) return false;
    
    const ctrl = controllerRef.current;
    if (building._dataType === 'future') ctrl.openFutureSupplyInfoWindow(building,entry);
    else ctrl.openBuildingInfoWindow(building.id,entry);

    return true;
  }, [stockLoaded, cancelPendingBuildingNavigation, workspaceViewRef, controllerRef]);

  const fullListBusy = mapDataLoading || !stockLoaded || settledFullListFilterKey !== fullListFilterKey;
  useDraftEntry('submarket', target => {
    if (userRole !== 'admin' || impersonationTarget || !mapReady || fullListBusy || workspaceView !== 'map') return false;
    if (selectedSubmarket) return true;
    const names = new Set([...ALL_SUBMARKETS, ...combinedBuildingList.map(row => normalizeMapSubmarket(row.submarket))]);
    const name = Array.from(names).find(value => value && value !== '其他' && formDraft('submarket', value).draftId === target.draft_id);
    if (!name) return false;
    window.dispatchEvent(new CustomEvent('map-submarket-open', { detail: { name } }));
    return true;
  });
  const beijingBenchmarkBuildings = benchmarkFilters && benchmarkStock?.filterKey === fullListFilterKey
    ? benchmarkStock.buildings : undefined;
  React.useEffect(() => {
    const view = workspace.right;
    if (workspace.focus || workspaceView !== 'map' || !mapReady || !stockLoaded || competitorBuildings) return;
    const name = !view ? closedSubmarket.current : view.kind === 'submarket' ? view.name : null;
    if (!name) return;
    if (filterState?.submarkets.length !== 1 || normalizeMapSubmarket(filterState.submarkets[0]) !== name) {
      if (!view) cancelClosedSubmarketFit();
      return;
    }
    const controller = controllerRef.current;
    if (!controller || (view && fullListBusy)) return;
    // Stock is already authorized and can be fitted while the independent
    // future supply read settles. Use that read as a fallback if stock has no coordinates.
    const projects = fullListBusy ? selectStock(filterState, controller) : combinedBuildingList;
    const matches = projects.filter(building => normalizeMapSubmarket(building.submarket) === name && hasBuildingLocation(building));
    if (!matches.length) {
      if (!view && !fullListBusy) closedSubmarket.current = null;
      return;
    }
    const extentKey = JSON.stringify([...new Set(matches.map(building => `${building.location_lng},${building.location_lat}`))].sort());
    if (!view) closedSubmarket.current = null;
    canvasCoordinator.current?.update(view ? `submarket:${name}` : 'closed-submarket', {
      extentKey,
      fit: immediately => controller.fitToBuildings(matches, true, immediately, false, view ? undefined : MAP_BUILDING_TIER_MIN_ZOOM),
    });
  }, [workspace.right, workspace.focus, workspaceView, fullListBusy, stockLoaded, competitorBuildings, combinedBuildingList, filterState, controllerRef, mapReady, selectStock, cancelClosedSubmarketFit]);
  const handleFullListBuildingClick = React.useCallback((building: FullListBuilding) => {
    if (workspaceViewRef.current !== 'list' || fullListBusy) return;
    cancelPendingBuildingNavigation();
    changeWorkspaceView('map');
    dispatchWorkspace({ type: 'open', view: { kind: 'full-list' } });
    handleBuildingClick(building,'map_full_list');
  }, [fullListBusy, cancelPendingBuildingNavigation, changeWorkspaceView, workspaceViewRef, handleBuildingClick]);

  React.useEffect(() => {
    if (!returnState || restoredReturn.current || !mapReady || mapDataLoading || !stockLoaded) return;
    if (returnState.right?.future && !futureLoaded) return;
    restoredReturn.current = true;
    const state = restoreWorkspace(returnState, allBuildings, futureSupplies);
    const targetId = returnState.nearby?.target ?? (returnState.competitors ? returnState.target : null);
    const target = targetId && allBuildings.find(building => building.id === targetId);
    if (target) controllerRef.current.restoreNearbyComparison(target, returnState.nearby);
    if (state.right?.kind === 'building') {
      const ctrl = controllerRef.current;
      if (state.right.building._dataType === 'future') ctrl.openFutureSupplyInfoWindow(state.right.building,'map_return');
      else ctrl.openBuildingInfoWindow(state.right.building.id,'map_return');
    }
    dispatchWorkspace({ type: 'restore', state });
    if (state.right?.kind !== 'building' && returnState.camera) {
      canvasCoordinator.current?.focus({ center: returnState.camera.center, camera: returnState.camera, exact: true });
      restoreCamera.current = null;
    }
    window.dispatchEvent(new CustomEvent('map-workspace-selection', { detail: state.right?.kind === 'building' ? state.right.building : null }));
  }, [returnState, mapReady, mapDataLoading, stockLoaded, allBuildings, futureSupplies, futureLoaded, controllerRef]);

  // Focus only once the restored panel and its data refer to the same project.
  useMapReturnFocus(Boolean(returnState?.right?.kind === 'building' && mapReady && stockLoaded && !mapDataLoading
    && workspace.right?.kind === 'building' && workspace.right.building.id === returnState.right.id
    && buildingDetail?.building.id === returnState.right.id));

  const [focusStatus, setFocusStatus] = React.useState<{ key: string; found: boolean }>();
  const openedFocus = React.useRef('');
  const focusKey = buildingFocus ? JSON.stringify(buildingFocus) : '';
  React.useEffect(() => {
    const ctrl = controllerRef.current;
    if (!buildingFocus || !mapReady || !ctrl || openedFocus.current === focusKey) return;
    if (returnState && !restoredReturn.current) return;
    let cancelled = false;
    const open = async () => {
      if (!buildingFocus.future && mapDataLoading) return;
      const items: FullListBuilding[] = buildingFocus.future ? await ctrl.fetchFutureSupplies() : allBuildings;
      if (cancelled || controllerRef.current !== ctrl) return;
      const item = items.find(entry => entry.id === buildingFocus.id);
      if (!item) { setFocusStatus({ key: focusKey, found: false }); return; }
      openedFocus.current = focusKey;
      const restoredBuilding = returnState?.right?.kind === 'building'
        && returnState.right.id === item.id && Boolean(returnState.right.future) === buildingFocus.future;
      if (!restoredBuilding) {
        changeWorkspaceView('map');
        if (buildingFocus.future) ctrl.openFutureSupplyInfoWindow(item,buildingFocus.back?.startsWith('/search')?'search':'direct_link');
        else ctrl.openBuildingInfoWindow(item.id,buildingFocus.back?.startsWith('/search')?'search':'direct_link');
      }
      if (!buildingFocus.future && buildingFocus.section) {
        window.dispatchEvent(new CustomEvent('broker:building-section', {
          detail: { id: item.id, name: item.name, section: buildingFocus.section },
        }));
      }
      setFocusStatus({ key: focusKey, found: true });
    };
    void open().catch(() => { if (!cancelled) setFocusStatus({ key: focusKey, found: false }); });
    return () => { cancelled = true; };
  }, [buildingFocus, focusKey, allBuildings, changeWorkspaceView, controllerRef, mapDataLoading, mapReady, returnState, workspace.right, futureSupplies]);

  // 🌟 2. 抽离出的地图搜索处理函数及埋点逻辑
  const handleSearch = (val: string) => {
    const trimmed = val.trim();
    // The input already applied this keyword. A late debounce must not cancel
    // a project detail selected from the search results in the meantime.
    if (trimmed !== keyword) {
      cancelClosedSubmarketFit();
      cancelPendingBuildingNavigation();
    }
    // Submitting the current query must not rewrite the draft or move its caret.
    setSearchInput(current => current.trim() === trimmed ? current : val);
    const hasGlobalFilters = Boolean(filterState && !isDefaultFilterState(filterState));
    const hasCompareGroups = activeCompareGroups.length > 0;
    setUserHasInteracted(Boolean(trimmed) || hasGlobalFilters || hasCompareGroups);
    // Clearing search is handled synchronously by onKeywordChange. A late
    // debounce cannot close a list the user explicitly opened afterwards.
    if (trimmed) {
      logAction(appSession?.user?.email || '未知用户', 'SEARCH', { keyword: trimmed, module: 'map' });
    }
  };

  const handleSearchSubmit = (val: string) => {
    cancelClosedSubmarketFit();
    cancelPendingBuildingNavigation();
    handleSearch(val);
    if (val.trim()) {
      const revision = ++searchCameraRevision.current;
      canvasCoordinator.current?.claim(`search:${revision}`);
      setSearchSubmitRevision(revision);
    }
  };

  const handleRenderModeChange = React.useCallback((mode: RenderMode) => {
    if (competitorBuildings !== null) controllerRef.current?.clearCompetitorElements?.();
    setRenderMode(mode);
  }, [competitorBuildings, controllerRef]);

  const handleResetAllFilters = React.useCallback(() => {
    setSearchInput('');
    issueFilterCommand('reset');
  }, [issueFilterCommand]);

  // 新增：一键导出地图数据
  const handleExportMapData = async () => {
    if (isImpersonationReadOnly()) return;
    if (!controllerRef.current || !mapReady) {
      alert('地图尚未初始化完成，请稍后再试');
      return;
    }

    setIsExporting(true);
    try {
      const { downloadAmapData } = await import('@/src/utils/exportMapData');
      const AMap = (window as Window & { AMap?: unknown }).AMap;
      await authorizeCriticalExport('EXPORT_MAP_DATA', 'map_geometry', 0, 'json');
      if (isImpersonationReadOnly()) return;
      await downloadAmapData(controllerRef.current.getMapInstance(), AMap);
      logAction(appSession?.user?.email || '未知用户', 'EXPORT_MAP_DATA', {});
      alert('✅ 数据导出成功！请将下载的 beijing_map_data.json 文件放到 public/data/ 目录下');
    } catch (error) {
      console.error('导出失败:', error);
      alert('❌ 数据导出失败: ' + (error instanceof Error ? error.message : '未知错误'));
    } finally {
      setIsExporting(false);
    }
  };

  const showSubmarketBuildings = () => {
    if (!selectedSubmarket) return;
    dispatchWorkspace({ type: 'open', view: { kind: 'list' } });
  };

  const saveReturn = React.useEffectEvent(() => {
    if (!allowed || (returnState && !restoredReturn.current) || initialIntelligenceHandoff || (buildingFocus && focusStatus?.key !== focusKey)) return;
    const map = controllerRef.current?.map;
    const center = map?.getCenter?.();
    const point: [number, number] | null = center ? [center.getLng?.() ?? center.lng ?? center[0], center.getLat?.() ?? center.lat ?? center[1]] : null;
    const snapshot: MapReturnSnapshot = {
      savedAt: Date.now(), focus: workspace.focus, selected: workspace.right?.kind === 'building' ? workspace.right.building.id : null,
      camera: point && point.every(Number.isFinite) ? { center: point, zoom: map?.getZoom?.() ?? 14 } : null,
      mode: renderMode, input: searchInput.slice(0, 200),
      filters: serializableMapFilters(filterState),
      right: compactView(workspace.right), history: workspace.history.map(compactView).filter((item): item is NonNullable<typeof item> => Boolean(item)),
      leftOpen: workspace.leftOpen, widths: workspace.widths,
      reading: { ...readingStore, buildings: buildingReadingStates.snapshot(), baseMapPointsVisible, ambientSubwayVisible },
      comparison: [], nearby: controllerRef.current?.getNearbyComparison?.(),
      groups: compareGroups,
      research: workspace.research ? { ...workspace.research, filters: serializableMapFilters(workspace.research.filters) ?? createDefaultFilterState() } : null,
    };
    saveMapReturn(readingScope, returnToken, snapshot);
    rememberMapEntry(returnToken, workspace.right?.kind === 'building' ? { id: workspace.right.building.id, future: workspace.right.building._dataType === 'future' } : null);
  });
  React.useEffect(() => {
    if (!mapReady || !stockLoaded) return;
    saveReturn();
  }, [workspace.right, workspace.focus, competitorBuildings, mapReady, stockLoaded, focusKey, focusStatus?.key]);
  React.useEffect(() => {
    const save = () => saveReturn();
    // Capture before client navigation, middle-click or a new-tab context menu.
    const leave = (event: Event) => { if ((event.target as Element)?.closest?.('a[href]')) save(); };
    window.addEventListener('map-workspace-save-return', save); window.addEventListener('pagehide', save); document.addEventListener('click', leave, true);
    document.addEventListener('auxclick', leave, true); document.addEventListener('contextmenu', leave, true);
    return () => { window.removeEventListener('map-workspace-save-return', save); window.removeEventListener('pagehide', save); document.removeEventListener('click', leave, true);
      document.removeEventListener('auxclick', leave, true); document.removeEventListener('contextmenu', leave, true); };
  }, []);
  const restoredComparisonBuildings = React.useMemo(() => {
    if (!futureLoaded || !returnState?.reading.comparisonIds) return [];
    const byKey = new Map<string, FullListBuilding>([
      ...allBuildings.map(building => [`existing:${building.id}`, building] as const),
      ...futureSupplies.map(building => [`future:${building.id}`, { ...building, _dataType: 'future' as const }] as const),
    ]);
    return returnState.reading.comparisonIds.flatMap(key => {
      const building = byKey.get(key);
      return building ? [building] : [];
    });
  }, [futureLoaded, returnState, allBuildings, futureSupplies]);
  const stackingBack = buildingDetail ? `/map?building=${encodeURIComponent(buildingDetail.building.id)}&resume=${returnToken}` : undefined;

  if (!allowed) return <MapLoadingShell />;

  return (
    <MapReadingContext.Provider value={readingStore}>
      <MapBuildingCompareBridge />
      <MapWorkbenchView
        restoredComparisonBuildings={restoredComparisonBuildings}
        comparisonIdentityKey={readingScope}
        rightView={workspace.right}
        rightKind={workspace.right?.kind}
        rightWidth={workspace.width}
        rightWidths={workspace.widths}
        focusMode={workspace.focus}
        onWorkspaceWidth={(width, kind) => dispatchWorkspace({ type: 'width', width, kind })}
        onFocusModeChange={() => dispatchWorkspace({ type: 'focus' })}
        onWorkspaceClose={closeWorkspace}
        backLabel={workspace.history.length ? ({ submarket: '子市场研究', list: '项目列表', supply: '未来供应', search: '搜索结果', compare: '楼宇比较', building: '楼宇详情', 'full-list': '完整列表' })[workspace.history.at(-1)!.kind] : null}
        onWorkspaceBack={() => {
          disposeDetailTrend();
          if (workspace.history.at(-1)?.kind === 'full-list') { changeWorkspaceView('list'); dispatchWorkspace({ type: 'close' }); }
          else {
            const previous = workspace.history.at(-1);
            dispatchWorkspace({ type: 'back' });
            if (previous?.kind === 'building') handleBuildingClick(previous.building);
            else controllerRef.current?.closeWorkspaceBuilding?.();
          }
          window.dispatchEvent(new CustomEvent('map-workspace-selection', { detail: workspace.history.at(-1)?.kind === 'building' ? (workspace.history.at(-1) as { kind: 'building'; building: FullListBuilding }).building : null }));
        }}
        buildingDetailPanel={buildingDetail && workspace.right?.kind === 'building' ? <BuildingDetailView
          key={JSON.stringify([readingScope, buildingDetail.building._dataType, buildingDetail.building.id, controllerGeneration])} detail={{ ...buildingDetail, canEdit: buildingDetail.canEdit && canOpenQuarterlyEditor }}
          canViewStackingPlan={canViewStackingPlan}
          outsideResults={!fullListBusy && !combinedBuildingList.some(item => item.id === buildingDetail.building.id && item._dataType === buildingDetail.building._dataType)}
          readingState={buildingReadingStates.get(`${buildingDetail.building._dataType}:${buildingDetail.building.id}`)}
          onReadingChange={state => buildingReadingStates.remember(`${buildingDetail.building._dataType}:${buildingDetail.building.id}`, state)}
          stackingBack={stackingBack}
          onClose={closeWorkspace} onDisposeTrend={disposeDetailTrend}
          onAction={(action, trendReading) => { if (action === 'locate' && hasBuildingLocation(buildingDetail.building)) canvasCoordinator.current?.focus({ center: [buildingDetail.building.location_lng!, buildingDetail.building.location_lat!] }); else if (action !== 'locate') controllerRef.current?.runWorkspaceBuildingAction(action, buildingDetail.building, trendReading); }} /> : null}
        submarketDetailPanel={selectedSubmarket && selectedSummary ? <SubmarketDetailPanel key={selectedSubmarket}
          name={selectedSubmarket} summary={selectedSummary} buildings={filteredBuildings}
          getResearchBuildings={() => mapDataStoreRef.current.getRoleVisible('admin')} futureState={researchFutureState}
          futureCount={selectedFuture.count} futureArea={selectedFuture.area}
          futureAreaSamples={selectedFuture.areaSamples} researchScopeKey={researchScopeKey} beijingBenchmarkBuildings={beijingBenchmarkBuildings}
          mapLocationNotice={!fullListBusy && !combinedBuildingList.some(item => normalizeMapSubmarket(item.submarket) === selectedSubmarket && hasBuildingLocation(item)) ? '当前筛选下暂无可定位项目。' : undefined}
          canEdit={canOpenQuarterlyEditor} suspended={workspace.right?.kind !== 'submarket' || workspace.focus || workspaceView !== 'map'}
          onExitGuardChange={registerResearchExitGuard}
          onClose={closeWorkspace} onShowAll={showSubmarketBuildings}
          onOpenBuilding={id => {
            // Deep analysis is authorization-wide. Use the already authorized catalog,
            // not the filtered view, and preserve the filter and research return stack.
            const building = mapDataStoreRef.current.getRoleVisible(userRoleRef.current).find(item => item.id === id);
            if (building) handleBuildingClick(building, 'submarket');
          }} /> : null}
        queryPanel={<MapQuerySelection />}
        stats={displayedStats}
        futureSupplyCalendar={futureSupplyCalendar}
        futureSuppliesCount={scopedFutureSupplies.filter(supply => !isPendingFutureSupply(supply)).length}
        futureSupplies={scopedFutureSupplies}
        futureSupplyLoading={!futureLoaded ? 'initial' : fullListBusy ? 'updating' : null}
        activeFilterChips={activeFilterChips}
        keyword={searchInput}
        filterState={filterState}
        renderMode={renderMode}
        baseMapPointsVisible={baseMapPointsVisible}
        ambientSubwayVisible={ambientSubwayVisible}
        futureMarkersEnabled={futureSupplyEnabled && competitorBuildings === null}
        onBaseMapPointsChange={setBaseMapPointsVisible}
        onAmbientSubwayChange={visible => {
          setAmbientSubwayVisible(visible);
          if (!visible) setSelectedAmbientStation(null);
        }}
        selectedAmbientStation={selectedAmbientStation}
        onCloseAmbientStation={() => setSelectedAmbientStation(null)}
        onApplyAmbientStationRadius={(station, distance) => {
          setUserHasInteracted(true);
          if (competitorModeRef.current) {
            competitorModeRef.current = false;
            setCompetitorBuildings(null);
            controllerRef.current?.clearCompetitorElements?.();
          }
          issueFilterCommand('patch', {
            subwayLine: station.primaryLine,
            subwayStation: { id: station.id, name: station.name, center: station.center },
            subwayDistance: distance,
          });
          setSelectedAmbientStation(null);
        }}
        onClearAmbientStationRadius={() => {
          issueFilterCommand('patch', { subwayLine: null, subwayStation: null, subwayDistance: 1000 });
          setSelectedAmbientStation(null);
        }}
        compareGroups={activeCompareGroups}
        filterCompareGroups={compareGroups}
        isFilterPanelOpen={isFilterPanelOpen}
        isSupplyOpen={isSupplyOpen}
        isListVisible={isListVisible}
        canOpenList={stockLoaded}
        currentSubwayStations={currentSubwayStations}
        filterCommand={filterCommand}
        mapReady={mapReady}
        mapStage={mapStage}
        mapError={mapError}
        baseTileWarning={baseTileWarning}
        listError={dataError}
        mapDataLoading={mapDataLoading}
        hasBuildings={allBuildings.length > 0}
        isExporting={isExporting}
        combinedBuildingList={combinedBuildingList}
        displayOverrides={displayOverrides}
        targetBuildingId={workspace.right?.kind === 'building' ? workspace.right.building.id : competitorBuildings ? targetBuildingId : buildingDetail?.building.id ?? null}
        targetBuildingType={workspace.right?.kind === 'building' ? workspace.right.building._dataType === 'future' ? 'future' : 'existing' : competitorBuildings ? 'existing' : buildingDetail?.building._dataType === 'future' ? 'future' : 'existing'}
        brokerContext={buildingFocus ? {
          back: buildingFocus.back,
          filtered: workspace.right?.kind === 'building' && workspace.right.building.id === buildingFocus.id && !combinedBuildingList.some(item => item.id === buildingFocus.id),
          unavailable: focusStatus?.key === focusKey && !focusStatus.found,
        } : null}
        intelligenceContext={initialIntelligenceHandoff ? {
          selectedCount: candidateIds?.size,
          caseProject: initialIntelligenceHandoff.caseProject,
          candidateCount: intelligenceCandidatesResolved ? filteredBuildings.length : null,
          appliedCapabilities: initialIntelligenceHandoff.appliedCapabilities,
        } : null}
        onFilterPanelOpenChange={setIsFilterPanelOpen}
        onSupplyOpenChange={setIsSupplyOpen}
        onFilterChange={handleFilterChange}
        onCompareGroupsChange={handleCompareGroupsChange}
        onKeywordChange={value => {
          if (value.trim() !== keyword) cancelClosedSubmarketFit();
          cancelPendingBuildingNavigation(); setSearchInput(value);
          if (!value.trim() && workspaceRef.current.right?.kind === 'search') {
            if (workspaceRef.current.history.length) dispatchWorkspace({ type: 'back' });
            else closeWorkspace();
          }
        }}
        onSearch={value => { if (workspaceViewRef.current === 'map') handleSearch(value); }}
        onSearchSubmit={value => { if (workspaceViewRef.current === 'map') handleSearchSubmit(value); }}
        onRemoveFilterChip={patch => issueFilterCommand('patch', patch)}
        onResetFilters={handleResetAllFilters}
        onRenderModeChange={handleRenderModeChange}
        onZoom={step => {
          cancelClosedSubmarketFit();
          canvasCoordinator.current?.cancel();
          controllerRef.current?.zoomBy(step);
        }}
        onResetCamera={() => {
          cancelClosedSubmarketFit();
          canvasCoordinator.current?.cancel();
          controllerRef.current?.resetToDefaultView(true);
        }}
        onOpenList={() => setIsListVisible(true)}
        onCloseList={() => setIsListVisible(false)}
        onRetryMap={() => {
          const controller = controllerRef.current;
          if (controller && mapReady) void loadMapData(controller);
          else if (mapStage === 'sdk' || shouldReloadOnRetry()) window.location.reload();
          else retryMap();
        }}
        onExportMapData={handleExportMapData}
        onBuildingClick={handleBuildingClick}
        onSearchBuildingClick={building => { dispatchWorkspace({ type: 'open', view: { kind: 'search' } }); handleBuildingClick(building,'map_search'); }}
        onBuildingHover={handleBuildingHover}
        searchContextKey={JSON.stringify([workspaceRevision, currentUserId, userRole])}
        isFullListVisible={workspaceView === 'list'}
        hasVisitedFullList={hasVisitedFullList}
        fullBuildingList={fullBuildingList}
        fullListQueryKey={fullListQueryKey}
        fullListBusy={fullListBusy}
        fullListWarning={[fullListWarning, mapError && !dataError && stockLoaded ? '底图暂不可用，已读取的项目资料仍可查阅。' : null].filter(Boolean).join(' ') || null}
        competitorContext={competitorBuildings !== null}
        onOpenFullList={() => { if (!researchExitGuard.current || researchExitGuard.current()) changeWorkspaceView('list'); }}
        onCloseFullList={() => changeWorkspaceView('map')}
        onFullListBuildingClick={handleFullListBuildingClick}
        onFullListSearch={value => { if (workspaceViewRef.current === 'list') handleSearch(value); }}
      />

      {canOpenQuarterlyEditor && editingBuilding && (
        <BuildingMetricsEditModal
          buildingId={editingBuilding.id}
          buildingName={editingBuilding.name}
          isOpen={true}
          onClose={() => setEditingBuilding(null)}
        />
      )}
    </MapReadingContext.Provider>
  );
}
