import { briefNameKey, extractBriefMaterial, mergeBriefMaterials, modelPitchBrief, privatePitchPattern, splitPitchBrief } from './brief-material';
import { inferPitchTone, pitchCopy, pitchTones, type PitchLanguage, type PitchTone } from './locale';
import { outlineCopy } from './outline-copy';
import { localizedTerm } from './localized-copy';
import type { PitchBuilding, PitchDataPort } from './server-data';
import { DAYS_PER_RENT_MONTH } from './cost-model';
import { MAX_PITCH_CANDIDATES, pitchOutlinePlanSchema,
  type OutlineBuildingCandidate, type OutlineSlideDraft, type PitchOutlinePlan, type PitchScenario, type PlanPitchRequest,
} from './outline-types';
import type { PitchThemeId, SlideKind } from './types';
import { commercialAdvisory } from '@/src/lib/intelligence/commercialAdvisory.mjs';
import { advisoryCopy } from './copy-guard';

export type PitchWritingPort = (input: { stage: 'outline' | 'insights'; brief: string; language?: PitchLanguage; tone?: PitchTone }) => Promise<unknown>;
export type PitchEngineOptions = { write?: PitchWritingPort };

const markets: readonly [string, RegExp][] = [
  ['CBD', /\bCBD\b|国贸商圈|国贸|central business district/i],
  ['金融街', /金融街|financial street/i], ['中关村', /中关村|zhongguancun/i],
  ['望京-酒仙桥', /望京|酒仙桥|wangjing|jiuxianqiao/i], ['亚奥', /亚奥|奥体/],
  ['燕莎', /燕莎/], ['东直门', /东直门/], ['东二环', /东二环/], ['东城商务区', /东城商务区/],
  ['丽泽', /丽泽/], ['通州', /通州/], ['上地', /上地/], ['亦庄', /亦庄|经济技术开发区/],
  ['北清路', /北清路/], ['通惠河传媒走廊', /通惠河/], ['丰台科技园', /丰台科技园/],
  ['玉渊潭', /玉渊潭/], ['四季青', /四季青/], ['立水桥', /立水桥/],
];

const focusAreas = [
  { title: '同楼成交参照', aliases: /成交|租赁案例/, action: '对照相同期间成交记录，核对样本范围和面积口径。' },
  { title: '楼层销控与单元状态', aliases: /销控|楼层|单元状态/, action: '对照来源日期，请业主书面确认单元状态与可交付时间。' },
  { title: '地铁通勤与周边生态', aliases: /地铁|轨道|通勤|周边|律所生态|金融生态|商业生态/i,
    action: '实走早高峰通勤和访客路径，按团队驻地、客户到访与日常配套分别核对。' },
  { title: 'ESG 与楼宇认证', aliases: /ESG|LEED|WELL|绿色建筑|低碳|可持续/i,
    action: '向业主索取证书及有效期，核对认证楼座、适用范围与能耗披露。' },
  { title: '交付与谈判风险', aliases: /风险|谈判|议价|免租|提前进场|递增/,
    action: '用同一交付标准拿书面报价，把免租、递增、提前进场和恢复原状责任一起比较。' },
  { title: '租赁成本与现金安排', aliases: /成本|预算|报价|租金|押金|装修/,
    action: '统一面积和租期，分开核对月度支出、首次投入及押金占用。' },
] as const;
export const pitchTopicGuidance = (topic: string) => focusAreas.filter(item => item.aliases.test(topic));
const numberWords: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function numberValue(value: string | undefined) {
  return value ? (numberWords[value] ?? Number(value.replaceAll(',', ''))) : undefined;
}

export function pitchIntent(prompt: string, handoffSummary?: string) {
  const original = prompt.normalize('NFKC');
  const text = [original, handoffSummary?.normalize('NFKC')].filter(Boolean).join('；');
  const digits = '[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?';
  const count = '[0-9]{1,2}|[一二两三四五六七八九十]';
  const area = new RegExp(`(${digits})\\s*(万)?(?:\\s*(?:[-–—~～至到])\\s*(${digits})\\s*(万)?)?\\s*(?:平方米|平米|㎡|m2|sqm|sq\\.?\\s*m|平)(?![/\\d])`, 'i').exec(text);
  const areaMin = numberValue(area?.[1]);
  const areaMax = numberValue(area?.[3]);
  const minAreaSqm = areaMin === undefined ? undefined : areaMin * (area?.[2] || area?.[4] && areaMax && areaMin <= areaMax ? 10_000 : 1);
  const maxAreaSqm = areaMax === undefined ? undefined : areaMax * (area?.[4] ? 10_000 : 1);

  const areaBudget = new RegExp(`(${digits})(?:\\s*[-–—~～至到]\\s*(${digits}))?\\s*元\\s*(?:[/每]\\s*)?(?:平方米|平米|㎡|m2|平)\\s*(?:[/每]\\s*)?(月|天|日)`, 'i').exec(text);
  const monthly = new RegExp(`(?:月(?:度)?预算|预算|月租(?:金)?|每月)\\D{0,12}(${digits})(?:\\s*万?\\s*[-–—~～至到]\\s*(${digits}))?\\s*(万)?\\s*元?(?!\\s*(?:元|[/每]\\s*(?:㎡|m2|平|天|日)|㎡|m2|平))`, 'i').exec(text);
  const monthlyTotal = monthly && !areaBudget ? numberValue(monthly[2] || monthly[1])! * (monthly[3] ? 10_000 : 1) : undefined;
  const unitBudget = numberValue(areaBudget?.[2] || areaBudget?.[1]);
  const areaForCost = minAreaSqm && maxAreaSqm && maxAreaSqm >= minAreaSqm
    ? (minAreaSqm + maxAreaSqm) / 2 : minAreaSqm || 1000;
  const maxRentPerMonth = unitBudget !== undefined ? unitBudget * (areaBudget?.[3] === '月' ? 1 : DAYS_PER_RENT_MONTH)
    : monthlyTotal && minAreaSqm ? monthlyTotal / areaForCost : undefined;

  const pageMatch = new RegExp(`(${count})(?:\\s*[-–—~～至到]\\s*(${count}))?\\s*(?:页|slides?|pages?)`, 'i').exec(original);
  const explicitPages = numberValue(pageMatch?.[2] || pageMatch?.[1]);
  const pageCount = explicitPages && explicitPages <= 30 ? explicitPages : undefined;
  const candidateCount = numberValue(new RegExp(`(${count})\\s*(?:栋|座)(?:楼|写字楼|办公楼)`).exec(original)?.[1]);
  const submarkets = markets.map(([name, alias]) => ({ name, index: text.search(alias) }))
    .filter(item => item.index >= 0).sort((a, b) => a.index - b.index).map(item => item.name);
  const move = /(?:搬迁|迁入|入驻|启用|交付|进驻)(?:时间|日期|计划|目标|要求)?[\s为在于:：]*(20\d{2}\s*(?:年\s*)?(?:第?[一二三四1-4]\s*季(?:度)?|Q[1-4]|\d{1,2}\s*月(?:\d{1,2}\s*日)?|年底|年初|年中)?)/i.exec(text)?.[1]
    ?? /(20\d{2}\s*(?:年\s*)?(?:第?[一二三四1-4]\s*季(?:度)?|Q[1-4]|\d{1,2}\s*月(?:\d{1,2}\s*日)?|年底|年初|年中))\s*(?:前|内|完成)?\s*(?:搬迁|迁入|入驻|启用|交付)/i.exec(text)?.[1]
    ?? /(?:明年|今年|下季度|下个季度|本季度|下半年|上半年|年底)(?:[一二三四1-4]季度)?(?=.{0,4}(?:搬迁|迁入|入驻|启用|交付))/.exec(text)?.[0];
  const buildingToken = '(?:大厦|中心|广场|大楼|大座|写字楼|SOHO|银泰|国贸|嘉里|国际)(?:\\s*[A-Z0-9一二三四]+座)?(?:\\s*[（(][^）)]{1,12}[）)])?';
  const named = new RegExp(`[「“《]([^」”》]{2,40}${buildingToken})[」”》]`, 'i').exec(original)?.[1]
    ?? new RegExp(`(?:推介|介绍|单楼精讲)\\s*[:：]?\\s*(?:一下)?\\s*([\\p{L}\\p{N}·]{2,22}?${buildingToken})`, 'iu').exec(original)?.[1]
    ?? new RegExp(`(?:给|为|对|^)([\\p{L}\\p{N}·]{2,22}?${buildingToken})\\s*(?:做|出|写)?\\s*(?:一份)?\\s*(?:楼宇|项目|招商|业主)?(?:推介|介绍|单楼方案|代理提案|招商代理|去化方案|业主提案)`, 'iu').exec(original)?.[1];
  const extra = /(?:自定义(?:专题|页)?|专题(?:页)?|专门(?:一页)?(?:讲|分析|看))\s*[:：为：是]?\s*[「“《]?([^」”》；;。！？\n，,]{2,80})/.exec(original)?.[1]?.trim();
  const quarterlyBrief = /季度(?:市场)?(?:简报|研报|报告|回顾|行情)|市场季报|写字楼(?:市场)?季报|商圈行情(?:简报|分析)|quarterly (?:market |office )?(?:brief|report|review)/i.test(original);
  const leasingAgency = !quarterlyBrief && /招商代理|业主提案|招租策略|去化方案|代理提案|业主汇报|招租推广|租赁代理|leasing agency|landlord (?:pitch|mandate)/i.test(original);
  const single = !quarterlyBrief && !leasingAgency && (Boolean(named) || /单楼|单个楼宇|一栋(?:楼|写字楼)|单栋|项目推介|single-building|building proposal/i.test(original));
  const quick = !quarterlyBrief && !leasingAgency && ((pageCount !== undefined && pageCount <= 5) || /快报|速览|快速对比|精简|简报|一页纸/.test(original));
  const scenario: PitchScenario = quarterlyBrief ? 'quarterly-brief'
    : leasingAgency ? 'leasing-agency'
    : single ? 'single-building' : 'site-selection';
  const effectiveSubmarkets = quarterlyBrief && !submarkets.length
    ? ['CBD', '金融街', '中关村', '望京-酒仙桥'] : submarkets;
  const scope = {
    ...(effectiveSubmarkets.length ? { submarkets: effectiveSubmarkets } : {}),
    ...(maxRentPerMonth ? { maxRentPerMonth } : {}),
    ...(minAreaSqm ? { minAreaSqm } : {}),
  };
  const duration = /(?:租(?:赁)?期|lease term|lease length)\s*(?:为|of|is)?\s*[:：=]?\s*([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(个?月|年|months?|years?)/i.exec(text)
    ?? /(?<![0-9])([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(个?月|年)\s*(?:的)?租(?:赁)?期/i.exec(text)
    ?? /\b(?:lease(?:d)?\b[^.;,]{0,24}\bfor|for)\s+(\d{1,3})\s*(months?|years?)\b/i.exec(text);
  const durationText = duration?.[1];
  const tens = durationText?.split('十');
  const durationCount = tens?.length === 2
    ? (numberWords[tens[0]] ?? 1) * 10 + (numberWords[tens[1]] ?? 0)
    : numberValue(durationText);
  const parsedMonths = durationCount === undefined ? undefined : durationCount * (/年|year/i.test(duration![2]) ? 12 : 1);
  const assumedTerm = parsedMonths === undefined || parsedMonths < 1 || parsedMonths > 240;
  const termMonths = assumedTerm ? 36 : parsedMonths;
  return {
    termMonths, assumedTerm, scope, submarkets: effectiveSubmarkets, minAreaSqm, maxAreaSqm, areaForCost, monthlyTotal, unitBudget,
    unitPeriod: areaBudget?.[3], includesManagement: /(?:预算|成本).{0,16}(?:含|包含)物业费|租金及物业费|租金和物业费/.test(text),
    move, pageCount, candidateCount, named, scenario, quick, single, leasingAgency, quarterlyBrief,
    topics: [...new Set([...pitchTopicGuidance(text).filter(item => !item.title.startsWith('租赁成本') || /成本专题|现金流/.test(text))
      .map(item => item.title), ...(extra ? [extra] : [])])].slice(0, 4),
  };
}
type Intent = ReturnType<typeof pitchIntent>;

const formats = {
  cover: 'atelier-editorial', agenda: 'colliers-agenda', 'chapter-divider': 'dark-split', 'key-points': 'anchor-split',
  'executive-summary': 'board-brief', 'dual-showcase': 'side-by-side',
  'renewal-relocation': 'cash-columns', 'mep-esg': 'specification', 'monograph-spread': 'detail-pair',
  'cost-waterfall': 'bridge', 'positioning-matrix': 'quadrants', 'location-schematic': 'transit',
  'stacking-plan': 'vertical', 'credentials-team': 'method-team', 'closing-contact': 'contact',
  'scenario-options': 'three-columns', 'case-study': 'editorial-case',
  'fee-structure': 'milestone-fees', 'workstream-roadmap': 'swimlane-gantt',
  'market-overview': 'pulse-submarkets', 'project-highlights': 'hero-pillars',
  'team-roster': 'advisory-grid', 'value-proposition': 'brief-alignment',
  'chart-insight': 'kpi-band-chart', 'kpi-showcase': 'hero-four-up', 'property-gallery': 'three-up-cards',
  spotlight: 'data-only', comparison: 'matrix-table', 'decision-matrix': 'three-pillar-verdict',
  'cost-model': 'executive-ledger', timeline: 'milestone-track', freeform: 'two-column-story',
} as const satisfies Record<SlideKind, string>;

const draft = (id: string, kind: SlideKind, title: string, purpose: string,
  extras: Partial<Pick<OutlineSlideDraft, 'buildingId' | 'customTopic' | 'variant'>> = {}): OutlineSlideDraft => ({
  id, kind, variant: formats[kind], title, purpose, ...extras,
});

function candidateReasons(row: PitchBuilding, intent: Intent) {
  const reasons: string[] = [];
  if (intent.submarkets.length && !intent.submarkets.includes(row.submarket)) reasons.push('为相邻选区或区外参照');
  if (intent.scope.maxRentPerMonth !== undefined) {
    if (row.effectiveRent == null) reasons.push('季度净有效租金待核实');
    else if (row.effectiveRent > intent.scope.maxRentPerMonth) reasons.push('季度净有效租金高于筛选上限');
    else if (intent.includesManagement && row.managementFee == null) reasons.push('含物业费预算待书面核实');
    else if (intent.includesManagement && row.managementFee != null && row.effectiveRent + row.managementFee > intent.scope.maxRentPerMonth)
      reasons.push('净有效租金加物业费高于筛选上限');
  }
  if (intent.scope.minAreaSqm !== undefined) {
    if (row.vacantArea == null) reasons.push('季度空置面积待核实');
    else if (row.vacantArea < intent.scope.minAreaSqm) reasons.push('季度空置面积低于目标下限');
  }
  return reasons;
}

export async function readPitchCandidates(ports: PitchDataPort, ids: string[], period?: string, periods?: Record<string, string | null | undefined>) {
  const groups = new Map<string | undefined, string[]>();
  for (const id of ids) {
    const key = periods?.[id] || period;
    groups.set(key, [...groups.get(key) ?? [], id]);
  }
  return (await Promise.all([...groups].map(([key, buildingIds]) =>
    ports.searchBuildings({ buildingIds, limit: buildingIds.length, ...(key && { period: key }) })))).flat();
}

async function selectCandidates(input: PlanPitchRequest, ports: PitchDataPort, intent: Intent, period = input.handoff?.period, periods?: Record<string, string>) {
  const pinned = [...new Set(input.pinnedBuildingIds ?? [])];
  const desired = input.handoff?.source.kind === 'buildings' ? pinned.length : Math.min(MAX_PITCH_CANDIDATES, Math.max(pinned.length, intent.single ? 1 : intent.candidateCount || (intent.quick ? 3 : 4)));
  const [explicit, pinnedRows] = await Promise.all([
    pinned.length >= desired || !intent.named ? [] : ports.searchBuildings({ keyword: intent.named, limit: 4 }),
    readPitchCandidates(ports, pinned, period, periods),
  ]);
  const byId = new Map(pinnedRows.map(row => [row.id, row]));
  const selected: OutlineBuildingCandidate[] = pinned.flatMap(id => {
    const row = byId.get(id) ?? byId.get(id.toLowerCase());
    return row ? [{ ...row, matchStatus: 'pinned', matchReason: '按指定清单保留。' }] : [];
  });
  const pinnedCount = selected.length;
  if (selected.length >= desired) return { selected, missingPins: pinnedCount < pinned.length };

  if (intent.named) {
    const normalize = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const exact = explicit.filter(row => normalize(row.name) === normalize(intent.named!));
    const building = exact.length === 1 ? exact[0] : explicit.length === 1 ? explicit[0] : explicit[0];
    if (building && !selected.some(row => row.id === building.id)) {
      selected.push({ ...building, matchStatus: 'matched', matchReason: '按需求指定楼宇纳入。' });
    }
    if (!intent.leasingAgency) return { selected, missingPins: pinnedCount < pinned.length };
    // For leasing-agency pitches, supplement 2-3 same-submarket peers ranked by grade match & rent proximity.
    const anchorMarket = building?.submarket && building.submarket !== '待核实' ? building.submarket : intent.submarkets[0];
    if (anchorMarket && selected.length < desired) {
      const peers = await ports.searchBuildings({ submarkets: [anchorMarket], limit: 24 });
      const gradeRank = (grade?: string) => grade === 'P' ? 3 : grade === 'A' ? 2 : grade === 'B' ? 1 : 0;
      const anchorGrade = gradeRank(building?.grade);
      const anchorRent = building?.effectiveRent;
      const rankedPeers = [...peers].sort((a, b) => {
        const gradeMatchA = anchorGrade > 0 && gradeRank(a.grade) >= anchorGrade ? 1 : 0;
        const gradeMatchB = anchorGrade > 0 && gradeRank(b.grade) >= anchorGrade ? 1 : 0;
        if (gradeMatchA !== gradeMatchB) return gradeMatchB - gradeMatchA;
        if (gradeRank(a.grade) !== gradeRank(b.grade)) return gradeRank(b.grade) - gradeRank(a.grade);
        const completeA = (a.effectiveRent != null ? 1 : 0) + (a.vacancyRate != null ? 1 : 0);
        const completeB = (b.effectiveRent != null ? 1 : 0) + (b.vacancyRate != null ? 1 : 0);
        if (completeA !== completeB) return completeB - completeA;
        if (anchorRent != null && a.effectiveRent != null && b.effectiveRent != null) {
          return Math.abs(a.effectiveRent - anchorRent) - Math.abs(b.effectiveRent - anchorRent);
        }
        return (b.totalArea ?? 0) - (a.totalArea ?? 0);
      });
      for (const peer of rankedPeers) {
        if (selected.length >= desired) break;
        if (selected.some(item => item.id === peer.id)) continue;
        selected.push({ ...peer, matchStatus: 'matched', matchReason: '同商圈核心竞品对标样本。' });
      }
    }
    return { selected, missingPins: pinnedCount < pinned.length };
  }

  if (intent.quarterlyBrief && intent.submarkets.length > 1) {
    const gradeRank = (grade?: string) => grade === 'P' ? 3 : grade === 'A' ? 2 : grade === 'B' ? 1 : 0;
    const perMarket = await Promise.all(intent.submarkets.slice(0, 4).map(market =>
      ports.searchBuildings({ submarkets: [market], limit: 16 }),
    ));
    for (const rows of perMarket) {
      const ranked = [...rows].sort((a, b) => {
        if (gradeRank(a.grade) !== gradeRank(b.grade)) return gradeRank(b.grade) - gradeRank(a.grade);
        const completeA = (a.effectiveRent != null ? 1 : 0) + (a.vacancyRate != null ? 1 : 0);
        const completeB = (b.effectiveRent != null ? 1 : 0) + (b.vacancyRate != null ? 1 : 0);
        if (completeA !== completeB) return completeB - completeA;
        return (b.totalArea ?? 0) - (a.totalArea ?? 0);
      });
      const pick = ranked.find(row => !selected.some(item => item.id === row.id));
      if (pick && selected.length < desired) {
        selected.push({ ...pick, matchStatus: 'matched', matchReason: `${pick.submarket}商圈季度代表样本。` });
      }
    }
    if (selected.length >= Math.min(desired, 2)) return { selected, missingPins: pinnedCount < pinned.length };
  }

  const add = (rows: PitchBuilding[], relax: boolean) => {
    const ranked = rows.map(row => ({ row, reasons: candidateReasons(row, intent) }))
      .sort((a, b) => a.reasons.length - b.reasons.length);
    for (const { row, reasons } of ranked) {
      if (selected.length >= desired) break;
      if (selected.some(item => item.id === row.id) || (!relax && reasons.length)) continue;
      selected.push({ ...row, matchStatus: reasons.length ? 'relaxed' : 'matched',
        matchReason: reasons.length ? reasons.join('；') + '。' : intent.minAreaSqm
          ? '通过季度数据初筛，连续可租单元待带看确认。' : '符合已填写的筛选条件。' });
    }
  };
  const limit = Math.min(MAX_PITCH_CANDIDATES, Math.max(desired + pinned.length, 8));
  const original = await ports.searchBuildings({ ...intent.scope, limit });
  add(original, false);
  if (selected.length < desired && Object.keys(intent.scope).length) {
    const within = await ports.searchBuildings({ ...(intent.submarkets.length && { submarkets: intent.submarkets }), limit });
    add(within, true);
    if (selected.length < desired && intent.submarkets.length) add(await ports.searchBuildings({ limit }), true);
  }
  return { selected, missingPins: pinnedCount < pinned.length };
}

function buildSlides(intent: Intent, candidates: OutlineBuildingCandidate[], market?: PitchOutlinePlan['marketSnapshot']) {
  const one = candidates[0];
  const title = intent.quarterlyBrief
    ? '北京写字楼季度市场简报'
    : intent.leasingAgency
      ? (one ? `${one.name}招商代理与去化策略` : '写字楼招商代理与去化策略')
      : intent.single && one ? `${one.name}办公推介` : intent.quick ? '北京办公选址决策简报' : '北京办公选址与租赁策略';
  const cover = draft('opening', 'cover', title, intent.quarterlyBrief
    ? '概览核心商圈本季净有效租金、空置走势与应对建议。'
    : intent.leasingAgency
      ? '明确项目竞争定位、目标租户画像与分阶段去化路径。'
      : '给出建议推进对象和本轮要决定的事项。');
  const needs = draft('requirements', 'key-points', '本轮选址要解决什么', '按商圈、面积、预算与迁入时间明确筛选优先级。');
  const kpi = draft('metrics', 'kpi-showcase', '锁定首轮核验指标', '明确报价、空间和交付条件的比较口径。');
  const marketSlide = market?.series.length
    ? draft('market', 'chart-insight', '用季度行情确定谈判参照', '对照目标商圈正式净有效租金与空置率。') : undefined;
  const comparison = draft('compare', 'comparison', '候选楼宇横向对比', '并排比较候选楼宇的租金、空置、面积与各自取舍。');
  const verdict = draft('decision', 'decision-matrix', '首轮带看与取舍', '按空间、交通、成本与交付风险组织决策。');
  const cost = draft('cost', 'cost-model', '按统一租期比较租赁成本', '用确认后的面积、租期及费用假设比较支出。');
  const next = draft('next', 'timeline', '从带看到签约的推进安排', '安排带看、方案征询、谈判和迁入确认。');
  const spotlight = one && draft('spotlight', 'spotlight', `${one.name}｜重点核验`, '结合楼宇数据和楼书梳理看楼及交付核验项。',
    { buildingId: one.id, variant: 'photo-left' });
  const topics = intent.topics.map((topic, i) =>
    draft(`topic-${i + 1}`, 'freeform', topic, `围绕「${topic}」汇总证据与待确认事项。`, { customTopic: topic }));

  let slides: OutlineSlideDraft[];
  if (intent.quarterlyBrief) {
    const headlineKpi = draft('market-kpi', 'kpi-showcase', '核心商圈季度关键指标', '汇总重点商圈当季净有效租金与空置率基线。');
    const rentChart = market?.series.some(s => (s.metric ?? 'rent') === 'rent')
      ? draft('rent-trend', 'chart-insight', '核心商圈净有效租金走势', '比较重点商圈连续季度净有效租金变化趋势。') : undefined;
    const vacancyChart = market?.series.some(s => s.metric === 'vacancy')
      ? draft('vacancy-trend', 'chart-insight', '核心商圈空置率走势', '跟踪重点商圈去化压力与空置率变动。', { variant: 'dual-split', customTopic: '空置率走势' }) : undefined;
    const sampleComp = candidates.length >= 2
      ? draft('sample-compare', 'comparison', '核心商圈代表楼宇样本', '对照各商圈在册代表楼宇的正式季度租金与空置率。') : undefined;
    const outlook = draft('market-verdict', 'decision-matrix', '租户与业主双方策略判断', '分别给出租户谈判抓手与业主稳租去化建议。');
    const horizon = draft('market-horizon', 'timeline', '未来季度关注节点与行动建议', '梳理近中远期租约窗口、供应压力与调价节奏。');
    slides = [cover, headlineKpi, ...(rentChart ? [rentChart] : []), ...(vacancyChart ? [vacancyChart] : []),
      ...(sampleComp ? [sampleComp] : []), ...topics, outlook, horizon];
  } else if (intent.leasingAgency) {
    const baseline = one
      ? draft('project-baseline', 'kpi-showcase', `${one.name}｜当前经营基线`, '锁定项目正式季度净有效租金、空置率与体量基线。', { buildingId: one.id })
      : kpi;
    const submarketChart = market?.series.length
      ? draft('submarket-trend', 'chart-insight', '所在商圈租金与空置走势', '以正式季度行情校准项目招租定价区间。') : undefined;
    const peerCompare = candidates.length >= 2
      ? draft('peer-compare', 'comparison', '同商圈核心竞品横向对标', '对照直接竞品的租金、空置率与楼宇等级。') : undefined;
    const positioning = one
      ? draft('project-positioning', 'spotlight', `${one.name}｜核心卖点与差异化定位`, '提炼楼宇核心参数与面向目标租户的差异化卖点。',
          { buildingId: one.id, variant: 'photo-left' })
      : undefined;
    const strategy = draft('agency-strategy', 'key-points', '目标租户画像与招租定价策略', '明确主力客群、免租递增杠杆与渠道激励抓手。', { variant: 'numbered-cards' });
    const agencyTimeline = draft('agency-timeline', 'timeline', '招商推广与去化推进节奏', '安排包装上线、渠道联动、定向带看与签约复盘。');
    slides = [cover, baseline, ...(submarketChart ? [submarketChart] : []), ...(peerCompare ? [peerCompare] : []),
      ...(positioning ? [positioning] : []), ...topics, strategy, agencyTimeline];
  } else if (intent.quick) {
    const count = intent.pageCount ?? 4;
    slides = [cover, candidates.length >= 2 ? comparison : spotlight || needs];
    const content = [...topics, ...(one ? [cost] : []), verdict, next, ...(marketSlide ? [marketSlide] : []), kpi, needs];
    slides.push(...content.filter(slide => !slides.some(existing => existing.id === slide.id)).slice(0, Math.max(0, count - slides.length)));
  } else if (intent.single) {
    const facts = one ? draft('building-metrics', 'kpi-showcase', `${one.name}｜核心指标`, '集中展示楼宇的正式租金、面积与空置率。', { buildingId: one.id }) : needs;
    slides = [cover, facts, ...(spotlight ? [spotlight] : []), ...topics, ...(one ? [cost] : []), next];
  } else {
    const chapter = draft('chapter', 'chapter-divider', '从空间需求到候选取舍', '用同一筛选口径说明选楼逻辑。');
    const gallery = draft('gallery', 'property-gallery', '安排首轮带看', '按候选顺序浏览楼宇及其首轮核验重点。');
    slides = [cover, chapter, needs, ...(marketSlide ? [marketSlide] : [kpi]),
      ...(candidates.length >= 2 ? [gallery, comparison] : []), ...(spotlight ? [spotlight] : []),
      ...topics, verdict, ...(one ? [cost] : []), next];
    // Make room for requested topics without repeating the shortlist.
    for (const id of ['gallery', 'spotlight', 'chapter']) {
      if (slides.length > (intent.pageCount ?? 11)) slides = slides.filter(slide => slide.id !== id);
    }
    if (slides.length < 8 && !slides.includes(kpi)) slides.splice(3, 0, kpi);
  }
  if (intent.pageCount && slides.length > intent.pageCount) slides = slides.slice(0, intent.pageCount);
  if (intent.pageCount && slides.length < intent.pageCount) {
    const sections = ['需求确认', '现场带看', '报价核对', '交付踏勘', '审批准备', '签约条件', '迁入安排'];
    const additions = [marketSlide, kpi, needs, verdict, next].filter((slide): slide is OutlineSlideDraft =>
      !!slide && !slides.some(existing => existing.id === slide.id));
    slides.push(...additions.slice(0, intent.pageCount - slides.length));
    for (let i = 0; slides.length < intent.pageCount; i++) {
      const name = candidates[i % Math.max(1, candidates.length)]?.name;
      const section = sections[i % sections.length];
      const heading = name ? `${name}｜${section}` : section;
      slides.push(draft(`follow-up-${i + 1}`, 'freeform', heading, `记录${section}的确认事项与责任方。`, { customTopic: section }));
    }
  }
  return { title, slides };
}

export function pitchMarketTargets(intent: Intent, candidates: readonly PitchBuilding[]) {
  return intent.submarkets.length ? intent.submarkets : [...new Set(candidates.map(candidate => candidate.submarket))];
}

function clientBrief(intent: Intent) {
  const facts = [
    intent.submarkets.length ? `重点商圈 ${intent.submarkets.join('、')}` : '北京写字楼',
    intent.minAreaSqm ? `目标面积 ${intent.minAreaSqm}${intent.maxAreaSqm ? `–${intent.maxAreaSqm}` : ''} ㎡` : '',
    intent.move ? `计划 ${intent.move}迁入` : '',
    intent.topics.length ? `重点核对${intent.topics.join('、')}` : '',
  ].filter(Boolean);
  return facts.join('，') + '。';
}

export async function planPitchOutline(input: PlanPitchRequest, ports: PitchDataPort, options: PitchEngineOptions = {}): Promise<PitchOutlinePlan> {
  const privateBrief = Boolean(input.privateBrief || input.briefMaterial || privatePitchPattern.test(input.prompt));
  const visibility = privatePitchPattern.test(input.prompt) ? splitPitchBrief(input.prompt) : undefined;
  if (visibility) input = { ...input, prompt: visibility.text || '北京办公选址' };
  const referral = input.handoff || input.projectId ? await ports.readHandoff?.(input) : undefined;
  const source = input.aiEvidence ? await ports.readAiReference(input.aiEvidence) : undefined;
  const language = input.language ?? referral?.language;
  const tone = input.tone ?? inferPitchTone(input.prompt);
  const handoffSummary = [input.handoffSummary, referral?.brief, source?.brief].filter(Boolean).join(' · ');
  const intent = pitchIntent(input.prompt, handoffSummary);
  const promptMaterial = extractBriefMaterial(input.prompt);
  const promptBudget = promptMaterial.budgetInput !== undefined || promptMaterial.rentBudget !== undefined
    || promptMaterial.review?.includes('budget-period');
  const attachments = input.briefMaterial;
  const material = (attachments || promptBudget) ? mergeBriefMaterials([{
    markets: [], quotes: [], termMonths: intent.assumedTerm ? undefined : intent.termMonths,
  }, {
    markets: attachments?.markets ?? [], quotes: attachments?.quotes ?? [], areaSqm: attachments?.areaSqm,
    termMonths: attachments?.termMonths,
    budgetInput: promptBudget ? promptMaterial.budgetInput : attachments?.budgetInput,
    monthlyBudget: promptBudget ? promptMaterial.monthlyBudget : attachments?.monthlyBudget,
    rentBudget: promptBudget ? promptMaterial.rentBudget : attachments?.rentBudget,
    review: [...(attachments?.review ?? []).filter(review => !promptBudget || review !== 'budget-period'), ...(promptMaterial.review ?? [])],
  }]) : undefined;
  if (material) {
    if (!intent.minAreaSqm && material.areaSqm) {
      intent.minAreaSqm = intent.areaForCost = material.areaSqm;
      intent.scope.minAreaSqm = material.areaSqm;
    }
    if (intent.assumedTerm && material.termMonths) {
      intent.assumedTerm = false;
      intent.termMonths = material.termMonths;
    }
    if (promptBudget || material.budgetInput || material.monthlyBudget !== undefined || material.rentBudget !== undefined
      || material.review?.includes('budget-period')) {
      intent.monthlyTotal = material.monthlyBudget;
      intent.scope.maxRentPerMonth = material.rentBudget ?? (material.monthlyBudget && intent.minAreaSqm
        ? material.monthlyBudget / intent.areaForCost : undefined);
    }
    intent.submarkets = [...new Set([...intent.submarkets, ...material.markets])].slice(0, 8);
    if (intent.submarkets.length) intent.scope.submarkets = intent.submarkets;
  }
  if (input.handoff?.source.kind === 'submarket') intent.scope.submarkets = intent.submarkets = [input.handoff.source.key];

  const imported = await Promise.all((material?.quotes ?? []).filter(quote => !privatePitchPattern.test(quote.name)).map(async quote => {
    const options = await ports.searchBuildings({ keyword: quote.name, limit: 4, period: referral?.period });
    const exact = options.filter(row => briefNameKey(row.name) === briefNameKey(quote.name));
    return exact.length === 1 ? exact[0].id : undefined;
  }));
  const pinnedBuildingIds = [...new Set([...(input.pinnedBuildingIds ?? []), ...(source?.buildingIds ?? []), ...(referral?.buildingIds ?? []), ...imported.flatMap(id => id ?? [])])].slice(0, MAX_PITCH_CANDIDATES);
  const selection = source && !pinnedBuildingIds.length && !intent.submarkets.length && !intent.named
    ? { selected: [], missingPins: false }
    : await selectCandidates({ ...input, pinnedBuildingIds }, ports, intent, referral?.period, referral?.periods);
  const { selected: candidates, missingPins } = selection;
  const [marketSnapshot, knowledgeHighlights] = await Promise.all([
    ports.getMarketTrends(pitchMarketTargets(intent, candidates), ...(referral?.period ? [referral.period] : [])),
    privateBrief ? [] : ports.searchBrochureHighlights(candidates.map(row => row.name), modelPitchBrief(input.prompt), candidates.map(row => row.id)),
  ]);
  const outline = buildSlides(intent, candidates, marketSnapshot);
  if (source && input.aiEvidence) {
    const slide = { ...draft('ai-reference', 'freeform', source.title, source.caption), aiEvidence: input.aiEvidence };
    if (outline.slides.length === intent.pageCount) outline.slides.splice(outline.slides.length > 1 ? 1 : 0, 1, slide);
    else outline.slides.splice(1, 0, slide);
  }
  if (referral?.pages.length) {
    const room = Math.min(29, referral.pages.length);
    const slots = referral.pages.slice(0, room).map((page): OutlineSlideDraft => ({
      id: page.id, kind: page.kind, variant: page.variant, title: page.title.slice(0, 120),
      purpose: page.sourceNote ?? '来源资料', handoffEvidence: true,
    }));
    outline.slides = [outline.slides[0], ...slots, ...outline.slides.slice(1)].slice(0, 30);
  }
  const titles: Record<PitchScenario, string> = {
    'site-selection': 'Beijing Office Selection', 'single-building': 'Building Leasing Proposal',
    'leasing-agency': 'Leasing Agency Proposal', 'quarterly-brief': 'Beijing Office Market Brief',
  };
  let title = pitchCopy(language, outline.title, titles[intent.scenario]);
  const publicIntent = { ...pitchIntent(input.prompt), submarkets: intent.submarkets, minAreaSqm: intent.minAreaSqm, areaForCost: intent.areaForCost };
  let clientSummary = pitchCopy(language, clientBrief(publicIntent),
    [publicIntent.submarkets.map(market => localizedTerm(market, 'en')).join(', ') || 'Beijing office leasing',
      publicIntent.minAreaSqm ? `${publicIntent.areaForCost.toLocaleString('en-US')} m²` : undefined, publicIntent.move,
      tone ? pitchTones[tone].focus : undefined].filter(Boolean).join(' · '));
  if (language && language !== 'zh') outline.slides = outline.slides.map(slide => slide.handoffEvidence || slide.aiEvidence
    ? slide : { ...slide, ...outlineCopy(slide.kind, language, slide.title, slide.purpose, slide.id) });
  let engineMode: PitchOutlinePlan['engineMode'] = 'structured';
  const formatLabel: Record<PitchScenario, string> = {
    'site-selection': intent.quick ? '办公选址简报' : '办公选址方案',
    'single-building': '单楼推介',
    'leasing-agency': '招商代理提案',
    'quarterly-brief': '季度市场简报',
  };
  if (options.write && !privateBrief) {
    const result = await options.write({ stage: 'outline', language, tone,
      brief: JSON.stringify({ format: formatLabel[intent.scenario], guidance: commercialAdvisory[intent.scenario],
        clientRequest: modelPitchBrief(input.prompt), focus: publicIntent.topics,
        slides: outline.slides.map(slide => slide.handoffEvidence || slide.aiEvidence
          ? { kind: slide.kind } : { kind: slide.kind, role: slide.purpose, defaultTitle: slide.title }) }),
    }).catch(() => undefined);
    if (result && typeof result === 'object') {
      const copy = result as { title?: unknown; summary?: unknown; titles?: unknown };
      const nextTitle = advisoryCopy(copy.title, 36);
      const summary = advisoryCopy(copy.summary, 90);
      if (nextTitle) title = nextTitle;
      if (summary) clientSummary = `${clientSummary}\n${summary}`;
      const titles = Array.isArray(copy.titles) ? copy.titles : [];
      const proposed = outline.slides.map((slide, i) =>
        slide.aiEvidence || slide.handoffEvidence || slide.buildingId || slide.customTopic || slide.kind === 'cover' ? undefined : advisoryCopy(titles[i], 36));
      outline.slides = outline.slides.map((slide, i) => ({ ...slide, title: proposed[i] ?? slide.title }));
      if (nextTitle || summary || proposed.some(Boolean)) engineMode = 'ai';
    }
  }
  if (outline.slides[0].kind === 'cover') outline.slides[0].title = title;
  const reviewNotes = {
    'budget-period': '预算期间待核对，暂未纳入筛选与测算',
    'fee-unit': '部分物业费单位待核对，暂未采用附件值',
    'rent-free-unit': '部分免租期单位待核对，暂未采用附件值',
    'private-boundary': '内部段落截止位置待核对，相关内容已隔离',
  } as const;
  const reviews = new Set([...((material ?? promptMaterial).review ?? []), ...(visibility?.review ? ['private-boundary' as const] : [])]);
  const dataNotes = [
    ...[...reviews].map(item => reviewNotes[item]),
    ...(imported.some(id => !id) ? ['部分附件楼名待核对'] : []),
    ...(missingPins ? ['部分带入楼宇当前不可读取，已保留其余获权候选。'] : []),
    ...(!candidates.length ? ['当前没有可确认的候选楼宇，可补充获权楼宇后再生成对比。'] : []),
    ...(intent.monthlyTotal && !intent.minAreaSqm ? ['月度总预算需要租赁面积才能换算筛选单价。'] : []),
    ...(candidates.some(row => row.managementFee == null || row.rentPerSqmDay == null)
      ? ['部分楼宇缺报价或物业费，成本页会集中标明情景参考。'] : []),
    ...(candidates.some(row => row.effectiveRent == null || row.totalArea == null || row.vacancyRate == null)
      ? ['部分正式季度指标待核实。'] : []),
    ...(intent.assumedTerm ? [pitchCopy(language, '未明确租期，测算暂按 36 个月。', 'Lease term unspecified. Estimates assume 36 months.')] : []),
    ...(!intent.minAreaSqm ? ['测算暂按 1,000 ㎡，可在确认大纲时修改。'] : []),
    ...(!marketSnapshot ? ['当前无足够正式季度市场样本可绘制趋势。'] : []),
  ];
  const defaultTheme: Record<PitchScenario, PitchThemeId> = {
    'site-selection': 'warm-atelier',
    'single-building': 'architectural-stone',
    'leasing-agency': 'executive-navy',
    'quarterly-brief': 'colliers-ink',
  };
  return pitchOutlinePlanSchema.parse({
    title, prompt: input.prompt, clientSummary, briefMaterial: material, privateBrief: privateBrief ? true : undefined, scenario: intent.scenario, language, tone, handoff: input.handoff, projectId: input.projectId, handoffFingerprint: referral?.fingerprint,
    themeId: input.themeId ?? defaultTheme[intent.scenario], candidates,
    quarterLabel: candidates.flatMap(row => row.quarterLabel ?? []).sort().at(-1) ?? marketSnapshot?.quarterLabel,
    assumptions: { areaSqm: intent.areaForCost, termMonths: intent.termMonths, fitOutPerSqm: 0, depositMonths: 3 },
    slides: outline.slides, marketSnapshot, knowledgeHighlights, dataNotes, engineMode,
  });
}
