'use client';

import { useMemo } from 'react';
import { MIN_RESEARCH_MARKET_SAMPLES, type SubmarketTrendPoint } from '../model/submarketMarketTrend';
import type { MarketBuilding, SubmarketSummary } from '../model/submarketOverview';
import { describeCurrentResearchMarket, researchNumber } from '../model/submarketResearch';
import { representativeResearchMetric } from '../model/submarketProductResearch';
import { summarizeSubmarketTrend, type MarketTrendMetric } from '../model/submarketTrendDigest';
import { marketTrendLabels, type MarketTrendRange } from '../model/marketTrendPresentation';
import { MarketComposition } from './MarketComposition';
import { SubmarketTrendChart } from './SubmarketTrendChart';
import { ResearchCoreMetrics, type ResearchCoreMetric } from './SubmarketResearchPresentation';
import styles from './SubmarketResearchData.module.css';

export type SubmarketResearchTrendState = 'loading' | 'error' | 'ready';
export type SubmarketResearchFutureState = 'disabled' | 'loading' | 'error' | 'ready';
type Supply = { futureState: SubmarketResearchFutureState; futureCount: number; futureArea?: number | null; futureAreaSamples?: number };
type Inventory = Pick<SubmarketSummary, 'stockArea' | 'areaSamples'>;

function supplyArea({ futureState, futureCount, futureArea, futureAreaSamples }: Supply) {
  return futureState === 'ready' && futureArea != null && Number.isFinite(futureArea) && futureArea >= 0
    && futureAreaSamples != null && futureAreaSamples > 0 && futureAreaSamples <= futureCount ? futureArea : null;
}

const areaLabel = (area: number) => `约 ${researchNumber(area / 10000, area < 100000 ? 1 : 0)} 万㎡`;
function coveredArea(area: number, samples: number, total: number) {
  return samples < total ? `已知面积${areaLabel(area)}（${samples}/${total} 栋）` : areaLabel(area);
}
const gradeComposition = (summary: SubmarketSummary) => [
  { label: '甲级', count: summary.gradeACount },
  { label: '乙级', count: summary.gradeBCount },
  { label: '产业园', count: summary.parkCount },
].filter(item => item.count > 0);

export function SubmarketMarketKpis({ summary, buildings, benchmark, parkTrend, parkOnly, inventory, layout, withCover, supply }: {
  summary: SubmarketSummary;
  buildings: readonly MarketBuilding[];
  benchmark?: readonly MarketBuilding[];
  parkTrend: readonly SubmarketTrendPoint[];
  parkOnly: boolean;
  inventory: Inventory;
  layout: 'expanded' | 'standard' | 'quick';
  withCover?: boolean;
  supply: Supply;
}) {
  const current = useMemo(() => describeCurrentResearchMarket(summary.name, buildings, benchmark), [summary.name, buildings, benchmark]);
  // Locate the latest observation before applying the sample threshold.
  const { latestRent, latestVacancy } = useMemo(() => summarizeSubmarketTrend(parkTrend), [parkTrend]);
  const rent = parkOnly ? representativeResearchMetric(latestRent ?? undefined, 'rent')
    : summary.rentSampleCount >= MIN_RESEARCH_MARKET_SAMPLES ? summary.rent : null;
  const vacancy = parkOnly ? representativeResearchMetric(latestVacancy ?? undefined, 'vacancyPct')
    : summary.vacancySampleCount >= MIN_RESEARCH_MARKET_SAMPLES ? summary.vacancyPct : null;
  const context = (metric: MarketTrendMetric) => {
    const isRent = metric === 'rent';
    if ((isRent ? rent : vacancy) == null) return null;
    if (parkOnly) return `${(isRent ? latestRent : latestVacancy)?.period} · 全区`;
    const local = current[metric];
    const period = local.periods.length === 1 ? local.periods[0] : null;
    if (layout === 'quick') return period;

    const comparison = local.benchmark?.difference;
    const vacancyUnit = marketTrendLabels.vacancyPct.changeUnit;
    const city = comparison == null ? '' : Math.abs(comparison) < 0.05 ? '与北京持平'
      : `${comparison > 0 ? '高于' : '低于'}北京 ${researchNumber(Math.abs(comparison))} ${isRent ? '元' : vacancyUnit}`;
    const notes = [period, city].filter(Boolean);
    return notes.length ? <span className="submarket-kpi-context">
      {notes.map(note => <span key={note}>{note}{' '}</span>)}
    </span> : null;
  };
  const stock = parkOnly ? summary.parkCount : summary.officeCount;
  const expanded = layout === 'expanded';
  const area = inventory.areaSamples > 0 ? inventory.stockArea : null;
  const future = supplyArea(supply);
  const stockArea = expanded && area != null && inventory.areaSamples === stock;
  const filteredContext = (areaContext?: string) => parkOnly
    ? ['当前筛选', areaContext].filter(Boolean).join(' · ') : areaContext;
  const items: ResearchCoreMetric[] = [
    { key: 'rent', label: '平均净有效租金', value: rent, unit: '元/㎡/月', context: context('rent') },
    { key: 'vacancy', label: '平均空置率', value: vacancy, unit: '%', context: context('vacancyPct') },
    { key: 'stock', label: parkOnly ? '园区存量' : '在统存量', value: stockArea ? area / 10000 : stock,
      precision: stockArea && area < 100000 ? 1 : 0, unit: stockArea ? '万㎡' : '栋', approximate: stockArea,
      context: filteredContext(stockArea && !parkOnly ? gradeComposition(summary).filter(item => item.label !== '产业园').map(item => `${item.label} ${item.count}`).join(' · ')
        : area != null && !stockArea && (layout !== 'quick' || inventory.areaSamples < stock)
          ? coveredArea(area, inventory.areaSamples, stock) : undefined) },
  ];
  if ((expanded || (layout === 'standard' && withCover)) && supply.futureState === 'ready' && supply.futureCount > 0) {
    items.push({ key: 'future', label: '未来供应', value: supply.futureCount, precision: 0, unit: '栋',
      context: filteredContext(future != null ? coveredArea(future, supply.futureAreaSamples!, supply.futureCount) : undefined) });
  }
  const acrossQuarters = (rent != null && current.rent.periods.length > 1) || (vacancy != null && current.vacancyPct.periods.length > 1);
  return <ResearchCoreMetrics items={items} scope={parkOnly ? undefined : acrossQuarters ? '当前地图筛选 · 跨季度' : '当前地图筛选'} />;
}

export function SubmarketStockStructure({ summary, inventory, supply }: { summary: SubmarketSummary; inventory: Inventory; supply: Supply }) {
  const composition = gradeComposition(summary);
  const future = supplyArea(supply);
  const hasStockArea = inventory.areaSamples > 0;
  const hasFuture = supply.futureState === 'ready' && supply.futureCount > 0;
  return <section className="submarket-guide-copy submarket-stock-structure">
    <h4>存量结构与未来供应</h4>
    {composition.length ? <MarketComposition segments={composition} /> : <p className="submarket-muted">暂无楼宇存量。</p>}
    {(hasStockArea || hasFuture || supply.futureState === 'error') && <div className="submarket-stock-totals">
      {(hasStockArea || hasFuture) && <dl>
        {hasStockArea && <div>
          <dt>{summary.officeCount && summary.parkCount ? '办公存量面积' : '存量面积'}</dt>
          <dd>{coveredArea(inventory.stockArea, inventory.areaSamples, summary.officeCount || summary.parkCount)}</dd>
        </div>}
        {hasFuture && <div>
          <dt>未来供应</dt>
          <dd>{supply.futureCount} 栋{future != null && ` · ${coveredArea(future, supply.futureAreaSamples!, supply.futureCount)}`}</dd>
        </div>}
      </dl>}
      {supply.futureState === 'error' && <p role="status" className="submarket-muted">未来供应暂不可用。</p>}
    </div>}
  </section>;
}

export function SubmarketResearchTrend({ data, state, active, range, onRangeChange, onRetry }: {
  data: readonly SubmarketTrendPoint[];
  state: SubmarketResearchTrendState;
  active: boolean;
  range: MarketTrendRange;
  onRangeChange: (range: MarketTrendRange) => void;
  onRetry?: () => void;
}) {
  if (state === 'loading') return <p role="status" className={styles.chartStatus}>正在读取季度行情…</p>;
  if (state === 'error') return <div className={styles.chartStatus}>
    <p role="status">历史行情暂不可用。</p>
    {onRetry && <button type="button" className={styles.retry} onClick={onRetry}>重新加载</button>}
  </div>;
  return <div className={styles.research}><SubmarketTrendChart data={data} range={range} onRangeChange={onRangeChange} active={active} /></div>;
}
