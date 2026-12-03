import type { SupabaseClient } from '@supabase/supabase-js';
import { MIN_RESEARCH_MARKET_SAMPLES } from '@/src/app/map/model/submarketMarketTrend';
import { MAP_SUBMARKETS, isCommercialFutureSupply } from '@/src/app/map/model/mapDomain';
import { officeGrade } from '@/src/app/map/model/marketIdentity';
import { aggregateMarket, type MarketMetric } from '@/src/app/map/model/marketStatistics';
import { formalAssetMetric, summarizeResearchSupply, type ResearchSupply } from '@/src/app/map/model/marketAssetAnalytics';
import { latestFormalMetric, quarterKey } from '@/src/app/map/model/quarterlyFacts';
import { mapOptionalNumber } from '@/src/app/map/model/vacancyMetrics';
import { formalQuarterRentEligible, formalQuarterVacancyEligible } from '@/src/lib/marketSamplePolicy';
import { readPagedRows } from '@/src/utils/readPagedRows';

// Tongzhou belongs to the wider city catalogue but not to the quarterly report's eight core office markets.
export const coreOfficeMarkets = new Set(MAP_SUBMARKETS.filter(name => name !== '通州' && name !== '其他'));

export type ReportBuilding = {
  id: string; name: string; submarket: string | null; district: string | null; grade: string | null;
  completion_year?: string | number | null; leed_certification?: string | null;
  building_metrics?: MarketMetric[] | null;
};

export function readReportBuildings(client: SupabaseClient) {
  return readPagedRows<ReportBuilding>((from, to) => client.from('buildings')
    .select('id,name,submarket,district,grade,completion_year,leed_certification,building_metrics(id,record_year,record_quarter,total_area,net_effective_rent,vacant_area,is_locked,is_draft)')
    .eq('is_active', true).eq('tracking_scope', 'tracked').or('project_type.neq.future,project_type.is.null')
    .order('id').range(from, to));
}

export function readReportSupply(client: SupabaseClient) {
  return readPagedRows<ResearchSupply>((from, to) => client.from('future_supplies')
    .select('id,name,submarket,grade,type,status,is_entered_market,total_area,launch_year,launch_quarter')
    .eq('status', 'future').or('is_entered_market.is.null,is_entered_market.eq.false').order('id').range(from, to));
}

export function reportSupplyByMarket(rows: ResearchSupply[], market: string) {
  return summarizeResearchSupply(rows.filter(r => !isCommercialFutureSupply(r)
    && (officeGrade(r.grade) !== 'other' || r.type === '办公' || r.type === '写字楼')), market);
}

export function latestReportQuarter(buildings: ReportBuilding[]) {
  let latest: number | null = null;
  for (const building of buildings) {
    if (officeGrade(building.grade) === 'other') continue;
    const metric = latestFormalMetric(building.building_metrics);
    const period = metric && quarterKey(metric);
    if (period !== null && (latest === null || period > latest)) latest = period;
  }
  return latest;
}

export function reportQuarterStats(buildings: ReportBuilding[], period: number | null) {
  return aggregateMarket(buildings.map(b => ({ id: b.id, grade: b.grade,
    metrics: period === null ? [] : [formalAssetMetric(b.building_metrics, period)].filter(m => m !== null) })), 'quarterly_market');
}

export function marketRepresentative(stats: ReturnType<typeof reportQuarterStats>) {
  return {
    rent: stats.rentSampleCount >= MIN_RESEARCH_MARKET_SAMPLES ? stats.rent : null,
    vacancyPct: stats.vacancySampleCount >= MIN_RESEARCH_MARKET_SAMPLES ? stats.vacancyPct : null,
  };
}

export function reportMetric(metric: MarketMetric | null) {
  const area = mapOptionalNumber(metric?.total_area);
  const rent = mapOptionalNumber(metric?.net_effective_rent);
  const vacant = mapOptionalNumber(metric?.vacant_area);
  const hasVacancy = formalQuarterVacancyEligible(area, vacant);
  return {
    totalAreaSqm: area > 0 ? area : null,
    rent: formalQuarterRentEligible(area, rent) ? roundMetric(rent) : null,
    vacancyRate: hasVacancy ? roundMetric(vacant / area * 100) : null,
    vacantAreaSqm: hasVacancy ? vacant : null,
  };
}

export function roundMetric(value: number, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
