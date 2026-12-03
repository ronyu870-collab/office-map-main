'use client';
import * as React from 'react';
import { z } from 'zod';
import { Button } from '@/src/components/ui/Button';
import { catalogDimensions, numericFields } from '@/src/lib/intelligence/query/registry';
import { quarterSchema } from '@/src/lib/intelligence/query/contracts';
import { metroSource, units, type QueryResultView } from '@/src/lib/intelligence/query/presentation';
import { metricLabels, resultMetrics, resultMetricAnalysis } from '@/src/lib/intelligence/query/multiMetricView';
import type { ResearchAnalysis } from '@/src/lib/intelligence/query/researchAnalysisView';
import { HomeQueryDetailContent } from './HomeQueryDetailPanel';
import styles from './HomeQuery.module.css';
import experienceStyles from './HomeQueryResultExperience.module.css';
export function HomeQuerySources({ detailId, selected, sources, sourcePage, setSourcePage, onClose, panelRef }: {
  detailId: string;
  selected: { ids: readonly string[]; label: string }; sources: QueryResultView['sources']; sourcePage: number;
  setSourcePage: React.Dispatch<React.SetStateAction<number>>;
  onClose: () => void; panelRef: React.RefObject<HTMLElement | null>;
}) {
  const sourceRef = React.useCallback((node: HTMLElement | null) => {
    panelRef.current = node;
    node?.focus({ preventScroll: true });
  }, [panelRef]);
  return <HomeQueryDetailContent id={detailId}><section data-detail-autofocus ref={sourceRef} tabIndex={-1} className={`${styles.sources} ${experienceStyles.sources}`} aria-label="来源详情">
    <div className={styles.sourceHeading}><h3>{selected.label}</h3><Button variant="ghost" onClick={onClose}>关闭来源</Button></div>

    {!sources.length ? <p>暂无关联来源。</p> : <>
      {sources.slice(sourcePage * 10, (sourcePage + 1) * 10).map(source => {
        const { original, rawValue } = source;
        const location = original?.location || (original
          ? [original.page && `第 ${original.page} 页`, original.sheet && `表 ${original.sheet}`, original.row && `第 ${original.row} 行`].filter(Boolean).join(' · ')
          : '');
        const isMetroLocation = source.table === 'buildings' && source.field === metroSource.locationField;
        const value = isMetroLocation ? '楼宇位置' : typeof rawValue === 'string' || typeof rawValue === 'number' ? rawValue : null;
        const field = [...Object.values(numericFields), ...Object.values(catalogDimensions)].find(item => item.table === source.table && item.column === source.field);
        const unit = units[source.unit];
        return <div className={styles.source} key={source.id}><dl>
          {value !== null && value !== '' && <><dt>{field?.label ?? '记录值'}</dt><dd>{value}{unit && ` ${unit}`}</dd></>}
          {source.period && <><dt>数据期间</dt><dd>{source.period.year} 年第 {source.period.quarter} 季度</dd></>}
          {source.table === metroSource.table && <><dt>来源</dt><dd><a href={metroSource.path} target="_blank" rel="noopener noreferrer">北京地图站点目录</a></dd></>}
          {location && <><dt>原件位置</dt><dd>{location}</dd></>}
          <dt>资料状态</dt><dd>{{ database_only: '业务记录', verified_original: '已核验原件', unreviewed: '待核验资料', historical: '历史资料' }[source.verification]}</dd>
          {source.businessAsOf && <><dt>资料日期</dt><dd>{source.businessAsOf}</dd></>}
        </dl></div>;
      })}
        <div className={styles.tableFooter}><p>来源 {sourcePage * 10 + 1}–{Math.min((sourcePage + 1) * 10, sources.length)}，共 {sources.length} 条</p>
          {sources.length > 10 && <div className={styles.actions}><Button variant="ghost" disabled={!sourcePage} onClick={() => setSourcePage(value => value - 1)}>上一组来源</Button><Button variant="ghost" disabled={(sourcePage + 1) * 10 >= sources.length} onClick={() => setSourcePage(value => value + 1)}>下一组来源</Button></div>}
        </div>
    </>}
  </section></HomeQueryDetailContent>;
}

const analysisCoverageSchema = z.object({ coverage: z.object({ valid: z.number().int().nonnegative(), total: z.number().int().nonnegative().optional() }) });
function sampleCount(valid: number, total?: number) {
  return total !== undefined && total !== valid ? `${valid} / ${total} 栋` : `${valid} 栋`;
}
function sourceOverviewLabel(result: QueryResultView): string {
  const periods = ['period', 'start', 'end', 'base', 'current'].flatMap(key => {
    const parsed = quarterSchema.safeParse(result.parameters[key]);
    return parsed.success ? [`${parsed.data.year} Q${parsed.data.quarter}`] : [];
  });
  if (!periods.length) for (const source of result.sources) if (source.period) periods.push(`${source.period.year} Q${source.period.quarter}`);
  const distinct = [...new Set(periods)].sort();
  const period = distinct.length <= 2 ? distinct.join(result.operation === 'compare' ? ' 与 ' : ' 至 ') : `${distinct[0]} 至 ${distinct.at(-1)}`;
  const scope = z.object({ inventory: z.string().optional(), from: z.string().optional(), to: z.string().optional(), source: z.string().optional() }).safeParse(result.parameters.scope).data;
  const dateRange = scope?.from && scope?.to ? scope.from === scope.to ? scope.from : `${scope.from} 至 ${scope.to}` : period;
  if (result.parameters.dataDomain === 'lease-research/1') return [dateRange, scope?.source === 'live' ? '当前成交记录' : scope?.source === 'history' ? '历史成交记录' : '获权成交记录'].filter(Boolean).join('，');
  if (result.parameters.dataDomain === 'business-research/1') return [period, '获权业务资料'].filter(Boolean).join('，');
  if (result.parameters.domain === 'knowledge-research/1') return result.parameters.evidenceKind === 'external_public' ? '公开研究来源' : '获权知识资料';
  if (result.parameters.dataDomain === 'deep-research/1' || result.parameters.agentReport) return '组合研究来源，各部分保留原期间';
  if (result.parameters.dataDomain || result.parameters.domain) return [period, '获权数据来源'].filter(Boolean).join('，');
  if (result.sources.some(item => item.table === metroSource.table)) return '获权楼宇定位与北京地图站点目录';
  const hasQuarter = result.sources.some(source => source.period !== null) || periods.length > 0;
  const source = hasQuarter ? scope?.inventory === 'tracked' ? '季度跟踪样本' : '楼宇季度数据'
    : result.sources.some(item => item.table === 'building_brochure_data') ? '楼宇目录及楼书参数'
      : result.sources.some(item => item.table === 'buildings') ? '当前获权楼宇目录' : '获权数据来源';
  return [period, source].filter(Boolean).join('，');
}

export function SourceOverview({ result, research }: { result: QueryResultView; research: ResearchAnalysis | null }) {
  const sourceLabel = <p>数据来源：{sourceOverviewLabel(result)}</p>;
  const metrics = resultMetrics(result);
  if (metrics.length > 1) return <section className={`${experienceStyles.basis} ${experienceStyles.multipleBasis}`} aria-label="数据依据摘要">
    {sourceLabel}
    {metrics.map(metric => {
      const series = research?.series.filter(item => item.metric === metric) ?? [];
      const coverage = analysisCoverageSchema.safeParse(resultMetricAnalysis(result, metric));
      const latest = series.length === 1 ? series[0].periods.at(-1) : null;
      const sample = latest ? `${sampleCount(latest.usedCount, latest.coverage.total)}（${latest.period.year} Q${latest.period.quarter}）`
        : coverage.success ? sampleCount(coverage.data.coverage.valid, coverage.data.coverage.total)
          : series.length ? series.slice(0, 4).map(item => `${item.label || '当前范围'} ${item.periods.at(-1)?.usedCount ?? 0} 栋`).join('；') + (series.length > 4 ? `；其余 ${series.length - 4} 组见计算明细` : '')
            : '各组分别核验，参与数量和分母见结果表';
      return <section key={metric} aria-label={`${metricLabels[metric]}依据`} className={experienceStyles.basisMetric}>
        <h3>{metricLabels[metric]}</h3><p>有效样本：{sample}</p>
        <p>统计方式：{metricMethod(metric)}</p>
      </section>;
    })}
  </section>;
  const coverage = analysisCoverageSchema.safeParse(result.analysis);
  const single = research?.series.length === 1 ? research.series[0] : null;
  const latest = single?.periods.at(-1);
  const sample = latest ? `${latest.period.year} Q${latest.period.quarter} ${sampleCount(latest.usedCount, latest.coverage.total)}`
    : coverage.success ? sampleCount(coverage.data.coverage.valid, coverage.data.coverage.total) : research && research.series.length > 1 ? '各组独立统计，见分析明细' : null;
  const method = metrics.length === 1 ? metricMethod(metrics[0]) : null;
  return <section className={experienceStyles.basis} aria-label="数据依据摘要">
    {sourceLabel}{sample && <p>有效样本：{sample}</p>}{method && <p>统计方式：{method}</p>}
  </section>;
}

function metricMethod(metric: 'rent' | 'vacancy' | 'totalArea'): string {
  return metric === 'rent' ? '按有效总面积加权' : metric === 'vacancy' ? '有效空置面积合计 ÷ 有效总面积合计' : '有效季度总面积求和';
}

