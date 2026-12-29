'use client';

import * as React from 'react';
import { ChevronRight, Pencil } from 'lucide-react';
import { observeBusinessReading } from '@/src/utils/businessReadingAudit';
import { useIsDemo } from '@/src/components/demo';
import { PitchHandoffLink } from '@/src/components/pitch-shared/PitchHandoffLink';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
import { WorkspacePanelContext, WorkspacePanelHeader } from './WorkspacePanelHeader';
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { SubmarketProfileEditor } from './SubmarketProfileEditor';
import { SubmarketCoverFigure } from './SubmarketCoverFigure';
import { GuideTags, SubmarketGuide, SubmarketHighlights, SubmarketRegionalNotes } from './SubmarketResearchPresentation';
import { ProductResearchStructure } from './SubmarketProductResearch';
import { belongsToResearchProduct, configuredResearchMarketType, representativeProductTrend } from '../model/submarketProductResearch';
import { buildResearchPresentation } from '../model/submarketResearchPresentation';
import { marketResearchArrangement } from '../model/submarketResearchArrangement';
import { hasSubmarketProfileContent, SubmarketResearchProfile } from './SubmarketResearchProfile';
import { SubmarketMarketKpis, SubmarketResearchTrend, SubmarketStockStructure, type SubmarketResearchFutureState } from './SubmarketResearchData';
import { MarketGradeComparison, SubmarketQuarterData } from './SubmarketTrendChart';
import { normalizeMapSubmarket } from '../model/marketIdentity';
import { SubmarketMarketDataDetails } from './MarketDataDetails';
import { SubmarketRepresentativeProjects } from './SubmarketRepresentativeProjects';
import { useSubmarketWorkspaceDetail } from './useSubmarketWorkspaceDetail';
import { describeQuarterlyResearchMarket } from '../model/submarketResearch';
import type { MarketTrendRange } from '../model/marketTrendPresentation';
import { aggregateMarket, type MarketBuilding } from '../model/marketStatistics';
import type { SubmarketSummary } from '../model/submarketOverview';
import { useMapObjectReadingState, useMapReadingScroll } from '../workspace/continuity';
import './submarket-research.css';

const officeGradeNames = [['all', '甲乙级'], ['a', '甲级'], ['b', '乙级']] as const;
const parkGradeNames = [['park', '产业园']] as const;
const mixedGradeNames = [['all', '甲乙级办公'], ['park', '产业园']] as const;
const emptyTrend = [] as const;
type Grade = (typeof officeGradeNames)[number][0] | 'park';
const initialReading: { grade: Grade; trendRange?: MarketTrendRange } = { grade: 'all' };

type Props = {
  name: string;
  summary: SubmarketSummary;
  buildings: MarketBuilding[];
  getResearchBuildings?: () => readonly MarketBuilding[];
  futureState: SubmarketResearchFutureState;
  futureCount: number;
  futureArea?: number | null;
  futureAreaSamples?: number;
  beijingBenchmarkBuildings?: readonly MarketBuilding[];
  researchScopeKey?: string;
  canEdit: boolean;
  suspended?: boolean;
  mapLocationNotice?: string;
  onExitGuardChange?: (guard: (() => boolean) | null) => void;
  onClose: () => void;
  onShowAll: () => void;
  onOpenBuilding: (id: string) => void;
};

export function SubmarketDetailPanel(props: Props) {
  const identity = props.researchScopeKey == null ? props.name : JSON.stringify([props.researchScopeKey, props.name]);
  return <SubmarketWorkspace key={JSON.stringify([identity, props.canEdit])} {...props} identity={identity} />;
}

function SubmarketWorkspace({
  identity, name, summary, buildings, getResearchBuildings, futureState, futureCount, futureArea, futureAreaSamples, beijingBenchmarkBuildings,
  canEdit, suspended: suspendedProp = false, mapLocationNotice, onExitGuardChange, onClose, onShowAll, onOpenBuilding,
}: Props & { identity: string }) {
  const workspace = React.useContext(WorkspacePanelContext);
  const isDemo = useIsDemo();
  const suspended = suspendedProp || workspace?.active === false;
  const expanded = workspace?.mode === 'full';
  const quick = Boolean(workspace?.compact && workspace.mode === 'compact');
  const [reading, setReading] = useMapObjectReadingState('submarkets', identity, initialReading);
  const { grade: savedGrade } = reading;
  const detail = useSubmarketWorkspaceDetail(name);
  const marketType = detail.payload?.marketProducts?.type ?? configuredResearchMarketType(name);
  const parkOnly = marketType === 'park';
  const productResearch = marketType !== 'office';
  const gradeNames: readonly (readonly [Grade, string])[] = parkOnly ? parkGradeNames : productResearch ? mixedGradeNames : officeGradeNames;
  const grade = gradeNames.some(([id]) => id === savedGrade) ? savedGrade : gradeNames[0][0];
  const editing = canEdit && detail.editor != null;
  useDraftEntry('submarket', target => {
    if (!canEdit || isDemo || editing || suspended || !detail.payload?.profileAvailable || detail.loading || detail.error
      || formDraft('submarket', name).draftId !== target.draft_id) return false;
    detail.beginEditing();
    if (quick) workspace?.setMode('reading');
    return true;
  });
  const canExit = React.useCallback(() => !detail.saving && (!editing || window.confirm('当前编辑尚未保存，确定放弃更改并离开子市场介绍吗？')), [editing, detail.saving]);
  React.useEffect(() => {
    onExitGuardChange?.(canExit);
    return () => onExitGuardChange?.(null);
  }, [canExit, onExitGuardChange]);
  const closePanel = React.useCallback(() => {
    // The parent applies the same guard to toolbar, SDK area changes and close.
    if (onExitGuardChange || canExit()) onClose();
  }, [canExit, onExitGuardChange, onClose]);

  React.useEffect(() => {
    if (suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      closePanel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [suspended, closePanel]);

  const { payload, profile, trendState, retry } = detail;
  const layout = quick && !editing ? 'quick' : expanded ? 'expanded' : 'standard';
  const showCover = layout !== 'quick' && !suspended;
  const auditGrade = expanded ? grade : parkOnly ? 'park' : 'all';
  const lastReading = React.useRef('');
  React.useEffect(() => {
    if (suspended) { lastReading.current = ''; return; }
    if (!payload || editing || detail.error || detail.loading) return;
    const key = JSON.stringify([name, auditGrade]);
    if (lastReading.current === key) return;
    lastReading.current = key;
    observeBusinessReading('VIEW_SUBMARKET', 'map', { target_table: 'submarket_profiles', target_id: name,
      submarket: name, section: 'overview', grade: auditGrade, observation: 'view_displayed' }, 'submarket');
  }, [name, auditGrade, suspended, payload, editing, detail.error, detail.loading]);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const mastheadRef = React.useRef<HTMLParagraphElement>(null);
  const [mastheadAbove, setMastheadAbove] = React.useState(false);
  const projectsRef = React.useRef<HTMLHeadingElement>(null);
  const jumpToProjects = React.useRef(false);
  const surface = editing ? 'editor' : layout;
  const resetScroll = useMapReadingScroll(scrollRef, JSON.stringify([identity, surface]), !suspended, 0, 'submarketScrolls');
  React.useLayoutEffect(() => {
    const title = mastheadRef.current;
    const scroller = scrollRef.current;
    if (!expanded || suspended || editing || !title || !scroller) return;
    const update = () => setMastheadAbove(title.getBoundingClientRect().bottom < scroller.getBoundingClientRect().top);
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    resize?.observe(scroller);
    resize?.observe(title);
    return () => { scroller.removeEventListener('scroll', update); resize?.disconnect(); };
  }, [expanded, suspended, editing]);
  React.useLayoutEffect(() => {
    if (!expanded || editing || suspended || !jumpToProjects.current) return;
    const heading = projectsRef.current;
    const scroll = scrollRef.current;
    if (!heading || !scroll) return;
    jumpToProjects.current = false;
    resetScroll(scroll.scrollTop + heading.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12);
    heading.focus({ preventScroll: true });
  }, [expanded, editing, resetScroll, suspended]);

  const research = profile?.research;
  const presentation = React.useMemo(() => research ? buildResearchPresentation(research) : null, [research]);
  const guide = presentation?.guide;
  const positioning = presentation ? presentation.positioning : profile?.headline;
  const profileState = hasSubmarketProfileContent(profile) ? 'ready'
    : detail.loading ? 'loading' : detail.error || payload?.profileAvailable === false ? 'error' : 'ready';
  const allTrend = payload?.trends.all ?? emptyTrend;
  const selectedTrend = payload?.trends[grade] ?? emptyTrend;
  const sparseOffice = marketType === 'office' && Boolean(marketResearchArrangement(name)?.projectFirst);
  const displayedTrend = React.useMemo(() => representativeProductTrend(selectedTrend, sparseOffice),
    [selectedTrend, sparseOffice]);
  const hasRegionalTrend = displayedTrend.some(point => point.rent != null || point.vacancyPct != null);
  const maskedSparseTrend = sparseOffice && trendState === 'ready' && displayedTrend.some((point, index) =>
    (point.rent == null && selectedTrend[index].rent != null) || (point.vacancyPct == null && selectedTrend[index].vacancyPct != null));
  const parkTrend = payload?.trends.park ?? emptyTrend;
  const inventory = React.useMemo(() => parkOnly
    ? aggregateMarket(buildings.filter(building => normalizeMapSubmarket(building.submarket) === normalizeMapSubmarket(name)
      && belongsToResearchProduct(building.grade, 'park'))) : summary,
  [parkOnly, buildings, summary, name]);
  const supply = { futureState, futureCount, futureArea, futureAreaSamples };
  const methodProps = { name, summary, buildings, benchmarkBuildings: beijingBenchmarkBuildings, parkOnly };
  const quarter = React.useMemo(() => describeQuarterlyResearchMarket(allTrend), [allTrend]);
  const handoffPeriod = trendState === 'ready' ? [quarter.rent.latest?.period, quarter.vacancy.latest?.period].sort().findLast(Boolean) : undefined;
  const pitchHandoff = !detail.loading && !productResearch && !isDemo && !getImpersonationTargetUserId()
    ? <PitchHandoffLink source={{ kind: 'submarket', key: name }} period={handoffPeriod?.replace('Q', '-Q')}
        className="submarket-tool-link" label="将子市场行情加入 Pitch" />
    : null;

  // Formal quarters come from the full authorized market, independent of the filtered examples.
  const formalQuarters = [...allTrend, ...parkTrend]
    .filter(point => point.rentSamples > 0 || point.vacancySamples > 0 || (point.stockSamples ?? 0) > 0)
    .map(point => point.year * 4 + point.quarter - 1);
  const authorizedQuarter = formalQuarters.length ? Math.max(...formalQuarters) : null;
  const marketKpis = <SubmarketMarketKpis summary={summary} buildings={buildings} benchmark={beijingBenchmarkBuildings}
    parkTrend={parkOnly ? parkTrend : emptyTrend} parkOnly={parkOnly} inventory={inventory}
    layout={layout} withCover={showCover && Boolean(profile?.hasCover)} supply={supply} />;
  const intro = <div className="submarket-intro">
    {expanded && <>
      <p ref={mastheadRef} className="submarket-masthead-title" aria-hidden="true">{name}</p>
      {positioning && <p className="submarket-lead">{positioning}</p>}
    </>}
    {guide && presentation && <>
      <GuideTags tags={presentation.tags} label="商圈特点" />
      <p className="submarket-overview-copy">{presentation.summary}</p>
    </>}
  </div>;
  const regionalProfile = guide ? <SubmarketGuide name={name} guide={guide} compact={!expanded} />
    : presentation?.regionalNotes.length ? <SubmarketRegionalNotes notes={expanded ? presentation.regionalNotes : presentation.regionalNotes.slice(0, 2)} />
    : <SubmarketResearchProfile profile={profile} state={profileState} onRetry={profileState === 'error' && !detail.error ? retry : undefined} />;
  const [quartersOpen, setQuartersOpen] = React.useState(false);
  const tools = expanded && trendState === 'ready' && selectedTrend.length > 0 ? <>
    <details className="submarket-tool" onToggle={event => setQuartersOpen(event.currentTarget.open)}>
      <summary>查看季度明细 <ChevronRight size={14} aria-hidden="true" /></summary>
      {quartersOpen && <SubmarketQuarterData data={selectedTrend} />}
    </details>
    {pitchHandoff}
  </> : pitchHandoff;

  return <div hidden={suspended || undefined} aria-hidden={suspended || undefined}
    className={suspended ? 'map-submarket-workspace hidden' : 'map-submarket-workspace'}>
    <section data-map-submarket-panel data-submarket-compact={layout === 'quick' || undefined} data-submarket-layout={layout}
      data-submarket-market-type={marketType} aria-labelledby="submarket-dialog-heading"
      className="map-submarket-workspace-panel submarket-research-panel">
      <WorkspacePanelHeader title={name} titleId="submarket-dialog-heading" onClose={closePanel} closeLabel="关闭子市场介绍"
        expandLabel="展开全屏" directModeToggle titleHidden={expanded && !editing && !mastheadAbove}
        metadata={!editing && quick
          ? <div className="submarket-header-context">{positioning ? <p className="submarket-headline" title={positioning}>{positioning}</p> : null}</div>
          : !editing && !expanded && positioning ? <p className="submarket-headline">{positioning}</p> : null}
        primaryAction={!editing ? <button type="button" className="workspace-panel-primary-action" aria-label="查看全部项目" onClick={onShowAll}>全部项目</button> : null}
        actions={canEdit && payload?.profileAvailable && !editing && !detail.loading && !detail.error
          ? <button type="button" aria-label="维护资料" title="维护资料" className="workspace-icon" onClick={() => {
            detail.beginEditing();
            if (quick) workspace?.setMode('reading');
          }}><Pencil size={16} aria-hidden="true" /></button> : null} />

      <div ref={scrollRef} tabIndex={0} role="region" aria-label={editing ? '编辑子市场资料' : '商圈概况'}
        className="workspace-scroll submarket-research-scroll">
        <div className="submarket-research-content">
          {mapLocationNotice && <p role="status" className="workspace-note">{mapLocationNotice}</p>}
          {editing && detail.editor ? <div className="submarket-editor-surface">
            <div className="submarket-chapter-heading"><h3>维护区域资料</h3>
              {workspace && !expanded && <button type="button" className="submarket-quiet-action" onClick={() => workspace.setMode('full')}>展开编辑</button>}
            </div>
            <SubmarketProfileEditor name={name} baseVersion={(detail.payload?.draftProfile ?? detail.payload?.profile)?.updatedAt ?? null} value={detail.editor} saving={detail.saving} error={detail.saveError}
              onCancel={detail.cancelEditing} onSave={detail.save} buildings={getResearchBuildings?.() ?? buildings} />
            {canEdit && !suspended && <SubmarketMarketDataDetails {...methodProps} />}
          </div> : <>
            {(detail.error || (detail.loading && payload)) && <div className="submarket-read-status">
              <p role="status">{detail.loading ? '正在更新子市场资料…' : payload ? '更新失败，显示上次读取的数据。' : '子市场资料暂不可用。'}</p>
              {!detail.loading && <button type="button" className="submarket-quiet-action" onClick={retry}>重新加载</button>}
            </div>}
            {layout === 'quick' ? <div className="submarket-quick-summary" data-workspace-summary>
              {marketKpis}
              <div className="submarket-quick-actions">
                <button type="button" className="submarket-link-action submarket-primary" onClick={() => workspace?.setMode('full')}>
                  查看完整商圈手册 <ChevronRight size={14} aria-hidden="true" />
                </button>
                <button type="button" className="submarket-link-action" onClick={() => {
                  jumpToProjects.current = true;
                  workspace?.setMode('full');
                }}>查看代表项目 <ChevronRight size={14} aria-hidden="true" /></button>
              </div>
            </div> : <>
              <div className={expanded ? 'submarket-hero' : 'submarket-section-flow'}>
                <div className="submarket-hero-spread">
                  {showCover && <SubmarketCoverFigure name={name} hasCover={Boolean(profile?.hasCover)} />}
                  {(expanded || guide) && intro}
                </div>
                {marketKpis}
              </div>
              {!expanded && workspace && <button type="button" className="submarket-expand submarket-link-action submarket-primary" onClick={() => workspace.setMode('full')}>
                <span>展开完整商圈手册<span className="submarket-expand-note">趋势图、交通配套与选址分析</span></span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>}
              {regionalProfile}
              {expanded ? <>
                <section className="submarket-section-flow submarket-chapter" aria-labelledby="submarket-trend-heading">
                  <div className="submarket-chapter-heading">
                    <h3 id="submarket-trend-heading">租金与空置率行情</h3>
                    {!parkOnly && <div role="group" aria-label={productResearch ? '产品类型' : '楼宇等级'} className="submarket-grade-selector">
                      {gradeNames.map(([id, label]) => <button type="button" key={id} aria-pressed={grade === id}
                        onClick={() => setReading(previous => ({ ...previous, grade: id }))}>{label}</button>)}
                    </div>}
                  </div>
                  <p className="submarket-muted">完整子市场季度行情 · 不随地图筛选变化</p>
                  {maskedSparseTrend && !hasRegionalTrend
                    ? <p className="submarket-muted">暂无连续区域趋势，请查看下方具体项目行情。</p>
                    : <SubmarketResearchTrend data={displayedTrend} state={trendState} onRetry={detail.error ? undefined : retry}
                      active={!suspended} range={reading.trendRange ?? 'default'}
                      onRangeChange={trendRange => setReading(previous => ({ ...previous, trendRange }))} />}
                  <div className="submarket-research-pair">
                    {!parkOnly && grade !== 'park' && trendState === 'ready' && payload && <MarketGradeComparison series={payload.trends} />}
                    <SubmarketStockStructure summary={summary} inventory={inventory} supply={supply} />
                  </div>
                </section>
                {Boolean(presentation?.highlights.length) && presentation && <SubmarketHighlights highlights={presentation.highlights} />}
              </> : null}
              <SubmarketRepresentativeProjects buildings={buildings} submarket={name}
                onOpen={onOpenBuilding} compact={!expanded} curated={presentation?.projects} headingRef={projectsRef}
                active={!suspended} researchIdentity={identity} marketType={marketType} authorizedQuarter={authorizedQuarter}
                guideProjects={Boolean(guide)} showAnalytics={expanded} footerActions={tools}
                analysisExtras={productResearch ? <ProductResearchStructure type={marketType} series={payload?.trends} state={trendState} /> : undefined} />
            </>}
          </>}
        </div>
      </div>
    </section>
  </div>;
}
