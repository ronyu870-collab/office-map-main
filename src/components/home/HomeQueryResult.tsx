'use client';

import * as React from 'react';
import { cellText, resultScopeText, units, type QueryResultView } from '@/src/lib/intelligence/query/presentation';
import { researchAnalysisSchema } from '@/src/lib/intelligence/query/researchAnalysisView';
import { resultAvailability } from '@/src/lib/intelligence/query/resultAvailability';
import { resultBuildingRows } from '@/src/lib/intelligence/query/buildingCards';
import { Button } from '@/src/components/ui/Button';
import { projectResultTable } from '@/src/lib/intelligence/query/tableView';
import { composeResponse, responseDecision, responseBuildingLocation, responseFactCells, responsePresentationSchema, responseResultContent, responseTableTitle } from '@/src/lib/intelligence/query/responsePresentation';
import type { QueryClientScope } from '@/src/services/trustedQueryClient';
import { useQueryPresentationReceipt } from './useQueryPresentationReceipt';
import { HomeQueryResearch } from './HomeQueryResearch';
import { responseBlockRenderers } from './HomeQueryResponseBlocks';
import { HomeQueryResultActions } from './HomeQueryResultActions';
import { HomeQueryArtifacts } from './HomeQueryArtifacts';
import { HomeQueryInsights } from './HomeQueryInsights';
import { HomeQuerySampleSummary } from './HomeQuerySampleSummary';
import { HomeQuerySampleMembership } from './HomeQuerySampleMembership';
import { sampleMembershipRequest } from '@/src/lib/intelligence/query/sampleMembership';
import { HomeQuerySources, SourceOverview } from './HomeQuerySources';
import { HomeQueryBoundary, type QueryRecoveryActions } from './HomeQueryBoundary';
import { useQueryDetail } from './HomeQueryDetailPanel';
import styles from './HomeQuery.module.css';
import experienceStyles from './HomeQueryResultExperience.module.css';

type ResultProps = QueryRecoveryActions & {
  result: QueryResultView; requestId?: string; scope?: QueryClientScope; delivery?: object; internalExport?: boolean;
  presentation?: 'compact' | 'expanded'; onExpand?: () => void; visible?: boolean; responseActions?: React.ReactNode; answerTask?: string; question?: string;
};

export const HomeQueryResult = React.memo(function HomeQueryResult({ busy, onRetry, onRecover, ...props }: ResultProps) {
  return <HomeQueryBoundary surface="result" requestId={props.requestId} resetKey={props.result}
    busy={busy} onRetry={onRetry} onRecover={onRecover}>
    <ResultContent {...props} />
  </HomeQueryBoundary>;
});

function ResultContent({ result, requestId, scope, delivery, internalExport = false, presentation = 'expanded', visible = true, responseActions, answerTask, question }: ResultProps) {
  const [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<{ ids: readonly string[]; label: string } | null>(null);
  const [sourcePage, setSourcePage] = React.useState(0);
  const [actionContainer, setActionContainer] = React.useState<HTMLDivElement | null>(null);
  const resultPanel = React.useRef<HTMLElement>(null);
  const sourcePanel = React.useRef<HTMLElement>(null);
  const returnFocus = React.useRef<HTMLButtonElement | null>(null);
  const sectionId = React.useId();
  const sourceDetailId = `${result.resultId}-${sectionId}-sources`;
  const detail = useQueryDetail();
  const hasDetailPanel = !!detail;
  const membershipMode = sampleMembershipRequest(question);
  const blocks = React.useMemo(() => composeResponse(undefined, result, answerTask, question).blocks, [result, answerTask, question]);
  const availability = resultAvailability(result);
  const conclusionSources = React.useMemo(() => {
    const presentation = responsePresentationSchema.safeParse(result.parameters.responsePresentation).data;
    if (!presentation?.evidence?.length) return [];
    const { table } = projectResultTable(result);
    const known = new Set(result.sources.map(source => source.id));
    return [...new Set(presentation.evidence.flatMap(({ row, field }) => table.rows[row]?.cells[field]?.sourceIds ?? []))]
      .filter(id => known.has(id));
  }, [result]);
  const decision = React.useMemo(() => responseDecision(result, answerTask, question), [result, answerTask, question]);
  const facts = React.useMemo(() => responseFactCells(result, answerTask), [result, answerTask]);
  const research = React.useMemo(() => {
    const parsed = researchAnalysisSchema.safeParse(result.parameters.researchAnalysis);
    if (!parsed.success) return null;
    const knownSources = new Set(result.sources.map(source => source.id));
    return parsed.data.findings.every(finding => finding.sourceIds.every(id => knownSources.has(id))) ? parsed.data : null;
  }, [result]);
  const { conclusion, context, primaryFinding } = React.useMemo(() => responseResultContent(result, research), [result, research]);
  const qualifications = [
    result.table.rows.some(row => Object.values(row.cells).some(cell => cell.kind === 'unknown')) && '缺失或不可用的数值不按零处理。',
    result.sources.some(source => source.verification === 'unreviewed') && '部分来源尚未核验。',
    result.sources.some(source => source.verification === 'historical') && '包含历史来源，不能据此确认当前有效性。',
  ].filter(line => typeof line === 'string');
  const [tableOpen, setTableOpen] = React.useState(false);
  const [insightsOpen, setInsightsOpen] = React.useState(false);
  const sourceMap = React.useMemo(() => new Map(result.sources.map(source => [source.id, source])), [result]);
  const sources = selected ? selected.ids.flatMap(id => sourceMap.has(id) ? [sourceMap.get(id)!] : []) : [];
  useQueryPresentationReceipt(scope, delivery, { surface: 'answer_table', page, pageSize: 25, sourceIds: sources.slice(sourcePage * 10, (sourcePage + 1) * 10).map(source => source.id) }, visible);
  function showSources(ids: readonly string[], label: string, trigger: HTMLButtonElement, detailTitle = '数据依据') {
    returnFocus.current = trigger; setSelected({ ids: [...new Set(ids)], label }); setSourcePage(0);
    detail?.open(sourceDetailId, detailTitle, trigger);
  }
  React.useEffect(() => {
    if (!selected) return;
    // This focus change follows an explicit source action, never a query result
    // refresh. Keep the expanded details visible without moving the composer.
    sourcePanel.current?.focus({ preventScroll: true });
    if (!hasDetailPanel) sourcePanel.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, hasDetailPanel]);
  const analysisSection = (requestId && scope || research) && <section id={`${sectionId}-analysis`} tabIndex={-1} className={`${experienceStyles.readingSection} ${['rank', 'trend', 'compare', 'aggregate', 'list'].includes(result.operation) ? experienceStyles.readingVisual : ''}`} aria-label="图表与分析">
    {requestId && scope && <HomeQueryArtifacts autoChart={decision.primaryExpression === 'chart'} result={result} requestId={requestId} scope={scope} internalExport={internalExport} onSource={showSources} visible={visible} actionContainer={actionContainer} responseActions={responseActions} />}
    {research && <details className={experienceStyles.details} open={insightsOpen} onToggle={event => setInsightsOpen(event.currentTarget.open)}><summary>分析与样本核查</summary><div hidden={!insightsOpen}><HomeQueryInsights research={research} primaryFindingId={primaryFinding?.id} onSource={showSources} /></div></details>}
    </section>;
  const renderers: Partial<Record<(typeof blocks)[number]['type'], () => React.ReactNode>> = {
    summary: () => (    <div className={experienceStyles.answer}>
      <p className={experienceStyles.conclusion}>{conclusion}
        {primaryFinding && <button type="button" className={experienceStyles.citation} aria-label="查看结论依据"
          onClick={event => showSources(primaryFinding.sourceIds, primaryFinding.title, event.currentTarget)}>依据</button>}
      </p>
    </div>),
    location: () => {
      const location = responseBuildingLocation(result);
      return location && <p className={experienceStyles.conclusion}>
        {location.subject}{location.scope}
        <button type="button" className={experienceStyles.citation} aria-label={`查看 ${location.submarket} 子市场依据`}
          onClick={event => showSources(location.sourceIds, '子市场依据', event.currentTarget)}>{location.submarket}</button> 子市场。
      </p>;
    },
    metrics: () => (<section className={`${styles.multiMetrics} ${experienceStyles.metrics}`} aria-label={facts.length === 1 ? "核心指标" : "关键结果"}>
      <p className={experienceStyles.factScope} aria-label="结果范围">{resultScopeText(result)}</p>
      {facts.map(({ column, cell, label, entityId }) => <section key={`${entityId}/${column.key}`} className={experienceStyles.fact} aria-label={`${label}指标`}>
        <h3>{label}</h3>
        <div className={experienceStyles.metricReading}><button type="button" className={cell.kind === 'number' ? experienceStyles.metricValue : styles.metricUnknown}
          aria-label={`查看来源：${label} ${cellText(cell, column.unit)}`}
          onClick={event => showSources(cell.sourceIds, label, event.currentTarget)}>{cellText(cell, column.unit)}</button>
          {cell.kind === 'number' && <span className={experienceStyles.metricUnit}>{units[column.unit ?? ''] ?? column.unit}</span>}
        </div>
      </section>)}
    </section>),
    research: () => (<>    {result.parameters.researchTask != null && <HomeQueryResearch result={result} requestId={requestId} scope={scope} internalExport={internalExport}
      renderResult={child => <HomeQueryResult result={child} />} />}
</>),
    file: () => (requestId && scope && <responseBlockRenderers.file result={result} requestId={requestId} scope={scope} internalExport={internalExport} />),
    chart: () => (requestId && scope && <responseBlockRenderers.chart result={result} requestId={requestId} scope={scope} internalExport={internalExport} onSource={showSources} visible={visible} />),
    analysis: () => analysisSection,
    building: () => {
      if (visible && requestId && scope && resultBuildingRows(result).length)
        return <responseBlockRenderers.building result={result} requestId={requestId} scope={scope} onSource={showSources} />;
      const row = result.table.rows[0];
      const name = row.cells.name ?? row.cells.building;
      const fields = result.table.columns.filter(column => !['name', 'building'].includes(column.key) && row.cells[column.key]);
      return <section className={experienceStyles.entity} aria-label="记录摘要">
        {name?.kind === 'text' && <h3>{name.value}</h3>}
        <dl>{fields.slice(0, 6).map(column => {
          const cell = row.cells[column.key];
          return <div key={column.key}><dt>{column.label}</dt><dd><button type="button" className={styles.cell}
            onClick={event => showSources(cell.sourceIds, column.label, event.currentTarget)}>{cellText(cell, column.unit)}</button>
            {cell.kind === 'number' && column.unit && <span> {units[column.unit] ?? column.unit}</span>}
          </dd></div>;
        })}</dl>
      </section>;
    },
    table: () => {
      const content = <responseBlockRenderers.table result={result} requestId={requestId} scope={scope} internalExport={internalExport} onSource={showSources} onPage={setPage} statusShown={!!availability} />;
      return <section id={`${sectionId}-table`} tabIndex={-1} className={`${experienceStyles.readingSection} ${result.table.rows.length <= 10 && result.table.columns.length <= 6 ? experienceStyles.readingVisual : ''}`} aria-label="结果明细">
        {decision.details === 'on_demand' ? <details className={experienceStyles.details} open={tableOpen} onToggle={event => setTableOpen(event.currentTarget.open)}>
          <summary>{availability ? '查看已返回记录' : `查看数据明细（${result.table.rows.length} 行）`}</summary><div hidden={!tableOpen}>{content}</div>
        </details> : <><h3 className={experienceStyles.sectionTitle}>{responseTableTitle(result)}</h3>{content}</>}
      </section>;
    },
    sources: () => (<section id={`${sectionId}-sources`} tabIndex={-1} className={experienceStyles.sourceSummary} aria-label="数据来源">
      <button type="button" data-query-all-sources className={experienceStyles.sourceLink} onClick={event => showSources(result.sources.map(source => source.id), '候选来源', event.currentTarget, '候选来源')}>候选来源</button>
    </section>),
  };
  function closeSources() {
    setSelected(null);
    if (detail?.active?.id === sourceDetailId) detail.close();
    if (detail) return;
    const previous = returnFocus.current;
    const destination = previous?.isConnected && !previous.closest('[hidden]') ? previous
      : resultPanel.current?.querySelector<HTMLButtonElement>('[data-result-expand]') ?? resultPanel.current;
    destination?.focus({ preventScroll: true });
  }
  return <section ref={resultPanel} tabIndex={-1} className={`${styles.result} ${experienceStyles.result}`} aria-label="查询结果" data-presentation={presentation} data-result-id={result.resultId}>
    {conclusionSources.length > 0 && <div className={experienceStyles.conclusionEvidence}>
      <Button variant="ghost" className={styles.resultDisclosure}
        onClick={event => showSources(conclusionSources, '正文的数据依据', event.currentTarget)}>查看结论依据</Button>
    </div>}
    {availability && <section className={styles.emptyState} aria-label="查询数据状态"><h3>{availability.title}</h3><p>{availability.description}</p></section>}
    {blocks.map(block => <div key={`${result.resultId}:${block.type}`} className={block.type === 'file' ? experienceStyles.readingVisual : ['analysis', 'building', 'table', 'research'].includes(block.type) ? experienceStyles.readingSection : undefined}>
      {renderers[block.type]?.()}
    </div>)}
    {membershipMode && ['aggregate', 'group_aggregate', 'cross_aggregate', 'trend', 'group_trend', 'cross_trend', 'compare'].includes(result.operation) && result.parameters.dataDomain !== 'lease-research/1' && <HomeQuerySampleMembership key={result.resultId + ':' + membershipMode} result={result} mode={membershipMode} onSource={showSources} />}
    {blocks.some(block => block.type !== 'location') && <details className={experienceStyles.sourceDisclosure}>
      <summary>查看口径</summary>
      <section className={experienceStyles.methodology} aria-label="统计口径">
        <SourceOverview result={result} research={research} />
        {research && <HomeQuerySampleSummary research={research} result={result} onSource={showSources} />}
        {[...new Set([...context, ...qualifications, ...result.limitations])].map(line => <p key={line}>{line}</p>)}
      </section>
    </details>}
    {!blocks.some(block => block.type === 'location') && <div ref={setActionContainer} className={experienceStyles.resultActions}>
      {!blocks.some(block => block.type === 'analysis') && requestId && scope && <HomeQueryResultActions result={result} requestId={requestId} scope={scope} internalExport={internalExport} responseActions={responseActions} />}
    </div>}
    {selected && (!detail || detail.active?.id === sourceDetailId) && <HomeQuerySources detailId={sourceDetailId} selected={selected} sources={sources} sourcePage={sourcePage} setSourcePage={setSourcePage} onClose={closeSources} panelRef={sourcePanel} />}
  </section>;
}
