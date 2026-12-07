import { formalQuarterRentEligible } from '../marketSamplePolicy';
import type { RecommendationBuildingSource } from './recommendationEngine';
import type { ParsedRequirement } from './requirementSchema';

export type RecommendationAdvisory = {
  advisorySummary: string[];
  tradeoffNotes: string[];
  negotiationLevers: string[];
  siteVisitChecklist: string[];
};

export type RecommendationProfile = {
  metroAccess: string | null;
  standardFloorArea: number | null;
  leedCertification: string | null;
  wellCertification: string | null;
  greenBuildingStandard: string | null;
  delivery: string | null;
  hvac: string | null;
};

export type RecommendationAdvisoryContext = {
  profiles: ReadonlyMap<string, RecommendationProfile>;
  vacantUnits: ReadonlyMap<string, readonly { area: number; asOf: string }[]>;
  futureSupply: ReadonlyMap<string, number>;
};

type WeightedSample = { area: number; weighted: number; count: number };
type MarketSample = { rent: WeightedSample; vacancy: WeightedSample };
const emptySample = (): WeightedSample => ({ area: 0, weighted: 0, count: 0 });
const marketKey = (period: string, submarket: string) => JSON.stringify([period, submarket]);
const format = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const fmt = (value: number) => format.format(value);

function addSample(sample: WeightedSample, area: number, value: number) {
  sample.area += area;
  sample.weighted += area * value;
  sample.count++;
}

function marketSamples(universe: readonly RecommendationBuildingSource[]) {
  const markets = new Map<string, MarketSample>();
  const periods = new Map<string, { vacancy: WeightedSample; submarkets: Set<string> }>();
  for (const { metricPeriod, submarket, metrics } of universe) {
    const { totalArea: area, netEffectiveRentMonthly: rent, vacancyRate: vacancy } = metrics;
    if (!metricPeriod || !submarket || area == null || !Number.isFinite(area) || area <= 0) continue;
    const key = marketKey(metricPeriod, submarket);
    const market = markets.get(key) ?? { rent: emptySample(), vacancy: emptySample() };
    markets.set(key, market);
    if (rent != null && formalQuarterRentEligible(area, rent)) addSample(market.rent, area, rent);
    if (vacancy != null && Number.isFinite(vacancy) && vacancy >= 0 && vacancy <= 1) {
      addSample(market.vacancy, area, vacancy);
      const period = periods.get(metricPeriod) ?? { vacancy: emptySample(), submarkets: new Set<string>() };
      periods.set(metricPeriod, period);
      addSample(period.vacancy, area, vacancy);
      period.submarkets.add(submarket);
    }
  }
  return { markets, periods };
}

export function recommendationAdvisor(
  parsed: ParsedRequirement,
  universe: readonly RecommendationBuildingSource[],
  context?: RecommendationAdvisoryContext,
) {
  const samples = marketSamples(universe);
  const hasAreaTarget = parsed.area.minSqm !== null || parsed.area.maxSqm !== null;
  const preferences = parsed.otherPreferences.join('，');

  return (building: RecommendationBuildingSource, walk: { minutes: number | null; distanceMeters: number | null }) => {
    const advisorySummary: string[] = [];
    const tradeoffNotes: string[] = [];
    const negotiationLevers: string[] = [];
    const profile = context?.profiles.get(building.id);
    const units = context?.vacantUnits.get(building.id) ?? [];
    const fits = ({ area }: { area: number }) =>
      (parsed.area.minSqm === null || area >= parsed.area.minSqm) && (parsed.area.maxSqm === null || area <= parsed.area.maxSqm);
    const unit = units.find(fits) ?? units[0];
    const { metricPeriod, submarket } = building;
    const market = metricPeriod && submarket ? samples.markets.get(marketKey(metricPeriod, submarket)) : undefined;
    const marketRent = market?.rent;
    const rent = building.metrics.netEffectiveRentMonthly;
    const askingRent = building.metrics.askingRentMonthly;
    if (marketRent && marketRent.count >= 2) {
      const average = marketRent.weighted / marketRent.area;
      const basis = `${submarket} ${metricPeriod} 获权楼宇按面积加权的净有效租金为 ${fmt(average)} 元/㎡/月（${marketRent.count} 栋）`;
      if (rent != null && Number.isFinite(rent) && rent > 0) {
        const gap = Math.round((rent - average) * 10) / 10;
        if (gap < 0) advisorySummary.push(`本楼同季净有效租金为 ${fmt(rent)} 元/㎡/月，低于片区样本 ${fmt(-gap)} 元/㎡/月。${basis}。`);
        else if (gap > 0) tradeoffNotes.push(`本楼同季净有效租金为 ${fmt(rent)} 元/㎡/月，高于片区样本 ${fmt(gap)} 元/㎡/月。${basis}。`);
        else advisorySummary.push(`本楼同季净有效租金与片区样本相近。${basis}。`);
      } else {
        tradeoffNotes.push(`${basis}。本楼同季净有效租金待核。`);
      }
      if (askingRent != null && Number.isFinite(askingRent) && askingRent > average) {
        negotiationLevers.push(`已有报价参考 ${fmt(askingRent)} 元/㎡/月，高于同片区季度净有效租金。请业主提供有效报价，折算免租和补贴后再比较，按差距谈降租或补贴。`);
      } else if (rent != null && Number.isFinite(rent) && rent > average) {
        negotiationLevers.push('用同季片区净有效租金做对标，要求业主把免租和装修补贴一并报价，再谈缩小净有效成本差距。');
      }
    } else {
      if (metricPeriod && rent != null && Number.isFinite(rent) && rent > 0) advisorySummary.push(`本楼 ${metricPeriod} 净有效租金为 ${fmt(rent)} 元/㎡/月。`);
      tradeoffNotes.push('同片区同季租金对标样本不足，议价基准待核。');
    }

    const period = metricPeriod ? samples.periods.get(metricPeriod) : undefined;
    const vacancy = market?.vacancy;
    if (vacancy && vacancy.count >= 2 && period && period.submarkets.size > 1) {
      const marketPct = vacancy.weighted / vacancy.area * 100;
      const allPct = period.vacancy.weighted / period.vacancy.area * 100;
      if (Math.round(marketPct * 10) > Math.round(allPct * 10)) {
        negotiationLevers.push(`${submarket} ${metricPeriod} 获权样本空置率 ${fmt(marketPct)}%（${vacancy.count} 栋），高于同季获权片区整体 ${fmt(allPct)}%（${period.vacancy.count} 栋）。先争取交付验收后起算免租，并请业主单列装修补贴。`);
      }
    }
    const supplyCount = context?.futureSupply.get(submarket);
    if (supplyCount) negotiationLevers.push(`同片区获权供应目录有 ${supplyCount} 个未入市的未来项目。先核办公用途、入市和交付时间，再用能赶上搬迁的项目做备选报价。`);
    if (!negotiationLevers.length) negotiationLevers.push('请业主同时报租金、免租和装修补贴，按可比租期折算净有效成本后比价。');

    let areaFit = 0;
    if (unit) {
      const basis = `销控资料截至 ${unit.asOf}，有已核验的空置办公单元 ${fmt(unit.area)}㎡`;
      const min = parsed.area.minSqm;
      const max = parsed.area.maxSqm;
      const belowMin = min !== null && unit.area < min;
      const aboveMax = max !== null && unit.area > max;
      if (belowMin || aboveMax) {
        areaFit = -1;
        tradeoffNotes.push(`${basis}。已核验单元中未找到目标面积，核对最新合并或分割方案后再决定是否保留。`);
      } else {
        areaFit = hasAreaTarget ? 1 : 0;
        const margin = min !== null && unit.area > min ? `，较面积下限多 ${fmt(unit.area - min)}㎡` : '';
        advisorySummary.push(`${basis}${margin}，当前可租状态待核。`);
      }
    } else {
      const floor = building.brochure?.standardFloorArea;
      tradeoffNotes.push(floor != null && Number.isFinite(floor) && floor > 0
        ? `楼书标准层 ${fmt(floor)}㎡可供看楼参考，连续可租面积和余量待核。`
        : '没有已核验的空置单元资料，连续可租面积和余量待核。');
    }
    if (hasAreaTarget && areaFit <= 0) tradeoffNotes.push('现场仍无法确认符合要求的连续单元时移出短名单。');

    if (walk.distanceMeters !== null || walk.minutes !== null) {
      const distance = walk.distanceMeters === null ? `${fmt(walk.minutes ?? 0)} 分钟` : `${fmt(walk.distanceMeters)} 米`;
      const max = parsed.metro.maxDistanceMeters;
      if (max !== null && walk.distanceMeters !== null && walk.distanceMeters > max)
        tradeoffNotes.push(`楼书记载步行 ${distance}，超过客户上限。实走仍超限且通勤条件不可调整时移出短名单。`);
      else advisorySummary.push(`楼书记载地铁步行 ${distance}${max !== null && walk.distanceMeters !== null ? '，在客户距离上限内' : ''}。`);
      if (max !== null && walk.distanceMeters === null) tradeoffNotes.push('地铁步行距离待核，现有步行时间无法核对客户的距离上限。');
    } else if (parsed.metro.preferred || parsed.metro.maxDistanceMeters !== null) {
      tradeoffNotes.push('地铁实际步行路线与距离待核。');
    }
    if (parsed.moveInMonth) tradeoffNotes.push(`请业主确认 ${parsed.moveInMonth} 前的交付与装修窗口。无法按期进驻时移出短名单。`);
    const siteVisitChecklist = [
      '请招商拿最新销控及楼层图，核对即时可租单元、连续面积、分割边界和交付日期。',
      '向业主索取书面有效报价、有效期、免租起算日和装修补贴条件。',
      `和物业工程核验机电容量、楼板荷载、末端改造限制及空调加时的分区和计费。${profile?.hvac ? '楼书有空调系统说明，加时服务条款待核。' : ''}`,
    ];
    if (profile?.delivery) siteVisitChecklist.push('对照楼书交付标准，逐项列出可复用工程、业主交付责任及验收清单。');
    if (parsed.metro.preferred || parsed.metro.maxDistanceMeters !== null) siteVisitChecklist.push('从办公入口实走至常用地铁出入口，核对步行距离和高峰动线。');
    if (/接待|来访|访客|大堂|形象/.test(preferences)) siteVisitChecklist.push('按客户来访路线走一遍车行落客、大堂门禁和访客电梯，核对接待形象。');
    if (/值班|加班|夜间|研发|机房/.test(preferences)) negotiationLevers.push('请物业按排班试算空调加时费用，争取固定免费额度及超额费用封顶。');
    return { advisorySummary, tradeoffNotes, negotiationLevers, siteVisitChecklist, areaFit };
  };
}
