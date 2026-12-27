import { isPublicationHandoff } from '@/src/lib/pitch-shared/handoff-navigation';
import { normalizePitchSourceCopy, quarterlyPitchSource } from './provenance';
import { coreScenario } from './scenarios';
import { cleanChatBrief } from './brief-spec';
import { paginateCandidatePages } from './candidate-pages';
import { classicOutline, distinctOfficeOutlinePages, fitAiHandoffOutline, isDocumentOutline, siteSelectionPages } from './classic-generation';
import { directorHeading } from './document-copy';
import { reconcilePitchAttachments } from './attachment-facts';
import { directorDocuments, directorSourceDigest, directorSourceSections, publicDirectorSection } from './director-source';
import { inferDirectorProfile } from './director-profile';
import { briefNameKey, extractBriefMaterial, hasBriefMaterial, mergeBriefMaterials, privatePitchPattern, splitPitchBrief, withoutPerPersonArea, type BriefMaterial } from './brief-material';
import { inferPitchTone, pitchCopy, pitchTones, type PitchLanguage, type PitchTone } from './locale';
import { applyOutlineCopy, isSingleBuildingOutlineKind, outlineCopy } from './outline-copy';
import { englishPitchCopy, localizedTerm } from './localized-copy';
import { cleanPitchKnowledgeHighlights } from './page-writing-evidence';
import type { PitchBuilding, PitchBuildingQuery, PitchDataPort } from './server-data';
import { DAYS_PER_RENT_MONTH } from './cost-model';
import { MAX_PITCH_CANDIDATES, isOutlineSourcePage, pitchOutlinePlanSchema,
  type OutlineBuildingCandidate, type OutlineSlideDraft, type PitchOutlinePlan, type PitchScenario, type PlanPitchRequest,
} from './outline-types';
import type { PitchThemeId, SlideKind } from './types';
import { commercialAdvisory } from '@/src/lib/intelligence/commercialAdvisory.mjs';
import { advisoryCopy, groundedDocumentCopy, officePitchContent } from './copy-guard';
import { isNonOfficePitchScenario, resolvePitchScenario } from './scenarios';
import { buildDocumentOutline, buildGuidedOutline } from './guided-outline';
import { cleanPitchIntake, cleanPitchText, pitchIntakeText } from './intake';
import { matchesPitchMarketPeriod, pitchMarketRequest, type PitchMarketSource } from './market-request';

import { publicPitchModelText, redactPitchForModel, restorePitchPlaceholders, withoutPitchPlaceholders, type PitchPlaceholderMap } from './model-input';
import { documentIntakeSummary, documentLanguage, documentTheme, markdownSource } from './markdown-deck';
import { compactCatalogForScenario } from './layout-catalog';
import { buildVerifiedFactLedger, compactFactLedger } from './fact-ledger';
import { parsePitchBriefSpec, type PitchBriefWritingPort } from './brief-spec';
import { directPitchEvidence, type PitchEvidenceDirector, type PitchEvidenceTool } from './planner-evidence';
import type { PitchEvidenceReference, PitchEvidenceRequest, PitchEvidenceResult, PitchRetrievedFact } from './evidence-contract';
import { pitchRetrievedEvidencePage } from './retrieved-evidence-page';
import { pitchReferenceHints, type PitchReferenceReader } from './team-slides';
import { leadPitchSentences, pitchOpeningSummary } from './sentence-copy';

import type { PitchWriteFailureCode } from './writing-batches';

export type PitchWritingPort = (input: { stage: 'outline' | 'insights' | 'interview' | 'pages' | 'document-translation' | 'document-enrich'; brief: string; language?: PitchLanguage; tone?: PitchTone; signal?: AbortSignal; scenario?: PitchScenario; batch?: { deep: boolean; retry?: PitchWriteFailureCode } }) => Promise<unknown>;
export type PitchGeneratedSources = { buildingIds: string[]; topics: ('transactions' | 'floors')[]; market?: PitchMarketSource; retrievedEvidence?: PitchEvidenceReference[] };
export type PitchEngineOptions = { write?: PitchWritingPort; parseBrief?: PitchBriefWritingPort; directEvidence?: PitchEvidenceDirector;
  signal?: AbortSignal; captureSources?: (sources: PitchGeneratedSources) => void };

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

export function pitchIntent(prompt: string, handoffSummary?: string, explicitScenario?: PitchScenario, guided = false) {
  const original = prompt.normalize('NFKC');
  const text = [original, handoffSummary?.normalize('NFKC')].filter(Boolean).join('；');
  const digits = '[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?';
  const count = '[0-9]{1,2}|[一二两三四五六七八九十]';
  const areaInput = withoutPerPersonArea(text);
  const areaUnit = '(?:平方米|平米|㎡|m2|sqm|sq\\.?\\s*m|平)(?![/\\d])';
  const areaRange = `(${digits})\\s*(万)?(?:\\s*(?:[-–—~～至到])\\s*(${digits})\\s*(万)?)?\\s*${areaUnit}`;
  const area = new RegExp(`(?:目标|需求|扩租(?:至|到)?|新租|新签|拟租|计划租(?:用)?|寻找|筛选)(?:办公)?(?:面积|空间)?[^\\d\\n]{0,12}${areaRange}`, 'i').exec(areaInput)
    ?? new RegExp(areaRange, 'i').exec(areaInput);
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
  const candidateCount = numberValue(new RegExp(`(${count})\\s*(?:栋|座)[^，,。；;\\n]{0,12}?(?:楼宇|楼|写字楼|办公楼|项目)`).exec(original)?.[1]);
  const submarkets = markets.map(([name, alias]) => ({ name, index: text.search(alias) }))
    .filter(item => item.index >= 0).sort((a, b) => a.index - b.index).map(item => item.name);
  const move = /(?:搬迁|迁入|入驻|启用|交付|进驻)(?:时间|日期|计划|目标|要求)?[\s为在于:：]*(20\d{2}\s*(?:年\s*)?(?:第?[一二三四1-4]\s*季(?:度)?|Q[1-4]|\d{1,2}\s*月(?:\d{1,2}\s*日)?|年底|年初|年中)?)/i.exec(text)?.[1]
    ?? /(20\d{2}\s*(?:年\s*)?(?:第?[一二三四1-4]\s*季(?:度)?|Q[1-4]|\d{1,2}\s*月(?:\d{1,2}\s*日)?|年底|年初|年中))\s*(?:前|内|完成)?\s*(?:搬迁|迁入|入驻|启用|交付)/i.exec(text)?.[1]
    ?? /(?:明年|今年|下季度|下个季度|本季度|下半年|上半年|年底)(?:[一二三四1-4]季度)?(?=.{0,4}(?:搬迁|迁入|入驻|启用|交付))/.exec(text)?.[0];
  const buildingToken = '(?:大厦|中心|广场|大楼|大座|写字楼|SOHO|银泰|国贸|嘉里|国际)(?:\\s*[A-Z0-9一二三四]+座)?(?:\\s*[（(][^）)]{1,12}[）)])?';
  const named = /(?:楼宇名称|楼名|物业名称|building name|property name|subject property)\s*[:：]\s*[「“《"']?([^\n。；;，,」”》"']{2,100})/i.exec(original)?.[1]?.trim()
    ?? (explicitScenario === 'single-building' || explicitScenario === 'landlord-leasing' || /单楼|single-building/i.test(original)
      ? /(?:^|[。；;，,\n])\s*(?:(?:请|麻烦|帮我)\s*){0,2}(?:给|为|对)\s*[「“《"']?([^\n。；;，,」”》"']{2,64}?)[」”》"']?\s*(?:做|出|写|制作|生成|准备|策划)\s*(?:一份|一版|个)?\s*(?:单楼|单栋)(?:方案|推介|介绍|提案)/u.exec(original)?.[1]?.trim()
        ?? /[「“《"']([^」”》"']{2,64})[」”》"']/.exec(original)?.[1]
        ?? /(?:项目名称|project name)\s*[:：]\s*([^\n。；;，,]{2,100})/i.exec(original)?.[1]?.trim() : undefined)
    ?? new RegExp(`[「“《]([^」”》]{2,40}${buildingToken})[」”》]`, 'i').exec(original)?.[1]
    ?? new RegExp(`(?:推介|介绍|单楼精讲)\\s*[:：]?\\s*(?:一下)?\\s*([\\p{L}\\p{N}·]{2,22}?${buildingToken})`, 'iu').exec(original)?.[1]
    ?? new RegExp(`(?:给|为|对|^)([\\p{L}\\p{N}·]{2,22}?${buildingToken})\\s*(?:做|出|写)?\\s*(?:一份)?\\s*(?:楼宇|项目|招商|业主)?(?:推介|介绍|单楼方案|代理提案|招商代理|去化方案|业主提案)`, 'iu').exec(original)?.[1];
  const extra = /(?:自定义(?:专题|页)?|专题(?:页)?|专门(?:一页)?(?:讲|分析|看))\s*[:：为：是]?\s*[「“《]?([^」”》；;。！？\n，,]{2,80})/.exec(original)?.[1]?.trim();
  const scenario = resolvePitchScenario(original, explicitScenario, !!named, guided);
  const quarterlyBrief = scenario === 'quarterly-brief';
  const single = scenario === 'landlord-leasing' && (explicitScenario === 'single-building'
    || /单栋|单楼|单个楼宇|项目推介|single-building|building proposal/i.test(original)
    || !!named && !/招商代理|代理提案|业主|招租|去化|landlord|agency/i.test(original));
  const leasingAgency = scenario === 'landlord-leasing' && !single;
  const quick = !quarterlyBrief && !leasingAgency && ((pageCount !== undefined && pageCount <= 5) || /快报|速览|快速对比|精简|简报|一页纸/.test(original));
  const specifiedMarket = /(?:商圈|子市场)\s*[:：]\s*([^\n，,。；;]{2,40})/.exec(text)?.[1]?.trim()
    ?? /(?:于|在|只看|聚焦|限定)\s*[「“]?([\p{L}\p{N}·-]{2,18})商圈/iu.exec(text)?.[1];
  const scopedMarkets = submarkets.length ? submarkets : specifiedMarket ? [specifiedMarket] : [];
  const effectiveSubmarkets = quarterlyBrief && !guided && !scopedMarkets.length
    ? ['CBD', '金融街', '中关村', '望京-酒仙桥'] : scopedMarkets;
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
    unitPeriod: areaBudget?.[3], includesManagement: /(?:预算|成本|总包).{0,16}(?:含|包含)物业费|租金及物业费|租金和物业费/.test(text),
    move, pageCount, candidateCount, named, scenario, quick, single, leasingAgency, quarterlyBrief,
    topics: [...new Set([...pitchTopicGuidance(text).filter(item => !item.title.startsWith('租赁成本') || /成本专题|现金流/.test(text))
      .map(item => item.title), ...(extra ? [extra] : [])])].slice(0, 4),
  };
}
type Intent = ReturnType<typeof pitchIntent>;

export function pitchSingleBuildingTarget(input: Pick<PlanPitchRequest, 'intake'>, named?: string) {
  const picked = input.intake?.answers.find(answer => answer.id === 'property')?.value
    .split(/[\n。；;]/, 1)[0].replace(/^(?:楼名|楼宇名称|项目名称|building name|property name|project name)\s*[:：]\s*/i, '')
    .replace(/^[「“《"']|[」”》"']$/g, '').trim();
  return picked && picked.length <= 100 ? picked : named;
}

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
  'process-flow': 'stage-sequence', 'funnel-stages': 'stage-taper', 'matrix-2x2': 'strategy-quadrants',
  'layered-architecture': 'layer-stack', 'pros-cons-split': 'paired-columns',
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

function pitchCandidateQueries(ids: string[], period?: string, periods?: Record<string, string | null | undefined>) {
  const groups = new Map<string | undefined, string[]>();
  for (const id of ids) {
    const key = periods?.[id] || period;
    groups.set(key, [...groups.get(key) ?? [], id]);
  }
  return [...groups].map(([key, buildingIds]) => ({ buildingIds, limit: buildingIds.length, ...(key && { period: key }) }));
}

export async function readPitchCandidates(ports: PitchDataPort, ids: string[], period?: string, periods?: Record<string, string | null | undefined>) {
  return (await Promise.all(pitchCandidateQueries(ids, period, periods).map(query => ports.searchBuildings(query)))).flat();
}

function exactPitchBuildings(rows: PitchBuilding[], name: string) {
  const key = briefNameKey(name);
  return [...new Map(rows.filter(row => briefNameKey(row.name) === key).map(row => [row.id, row])).values()];
}

async function readPlannerBuildings(ports: PitchDataPort, query: PitchBuildingQuery,
  relaxed?: Extract<PitchEvidenceRequest, { tool: 'search_buildings' }>['relaxed']) {
  if (!ports.readEvidence) {
    const buildings = await ports.searchBuildings(query);
    return { status: buildings.length ? 'ok' as const : 'empty' as const, buildings };
  }
  const { keyword, limit, ...scope } = query;
  const result = await ports.readEvidence({ tool: 'search_buildings', ...scope, query: keyword,
    ...(limit && { limit: Math.min(limit, MAX_PITCH_CANDIDATES) }), ...(relaxed?.length && { relaxed }) });
  return { status: result.status, buildings: result.status === 'ok' ? result.buildings ?? [] : [] };
}

type CandidateSelection = {
  selected: OutlineBuildingCandidate[];
  missingPins: boolean;
  searchStatus?: PitchEvidenceResult['status'];
};

function failedCandidateQuery(results: readonly { status: PitchEvidenceResult['status'] }[]) {
  if (results.some(result => result.status === 'denied')) return 'denied';
  if (results.some(result => result.status === 'error')) return 'error';
}

export async function selectPitchCandidates(input: PlanPitchRequest, ports: PitchDataPort, intent: Intent, period = input.handoff?.period, periods?: Record<string, string>, spec?: ReturnType<typeof parsePitchBriefSpec>): Promise<CandidateSelection> {
  if (isNonOfficePitchScenario(intent.scenario)) return { selected: [], missingPins: false };
  const withPeriod = period ? { period } : {};
  const pinned = [...new Set(input.pinnedBuildingIds ?? [])];
  const lockedReads = (ids: string[]) => Promise.all(pitchCandidateQueries(ids, period, periods).map(query => readPlannerBuildings(ports, query)));
  const namedRead = (keyword: string) => readPlannerBuildings(ports, { keyword, limit: 4, ...withPeriod });
  if (intent.single) {
    const results = intent.named ? [await namedRead(intent.named)] : await lockedReads(pinned.slice(0, 1));
    const rows = results.flatMap(result => result.buildings);
    const matched = intent.named ? exactPitchBuildings(rows, intent.named) : [...new Map(rows.map(row => [row.id, row])).values()];
    const selected: OutlineBuildingCandidate[] = matched.length === 1 ? [{
      ...matched[0], matchStatus: intent.named ? 'matched' : 'pinned', matchReason: '按指定楼宇纳入。',
    }] : [];
    return { selected, missingPins: !intent.named && pinned.length > 0 && selected.length === 0,
      searchStatus: failedCandidateQuery(results) ?? results[0]?.status };
  }
  const desired = input.handoff?.source.kind === 'buildings' || input.handoff?.source.kind === 'ai-evidence' && pinned.length ? pinned.length : Math.min(MAX_PITCH_CANDIDATES, Math.max(pinned.length, intent.single ? 1 : intent.candidateCount || (intent.quick ? 3 : 4)));
  const [named, locked] = await Promise.all([
    pinned.length >= desired || !intent.named ? undefined : namedRead(intent.named),
    lockedReads(pinned),
  ]);
  const pinnedRows = locked.flatMap(result => result.buildings);
  const failure = failedCandidateQuery(named ? [named, ...locked] : locked);
  const byId = new Map(pinnedRows.map(row => [row.id, row]));
  const selected: OutlineBuildingCandidate[] = pinned.flatMap(id => {
    const row = byId.get(id) ?? byId.get(id.toLowerCase());
    return row ? [{ ...row, matchStatus: 'pinned', matchReason: '按指定清单保留。' }] : [];
  });
  const pinnedCount = selected.length;
  if (selected.length >= desired) return { selected, missingPins: pinnedCount < pinned.length, searchStatus: failure };
  const alreadySelected = (row: PitchBuilding) => selected.some(item => item.id === row.id
    || briefNameKey(item.name) === briefNameKey(row.name));

  if (intent.named) {
    const explicit = named?.buildings ?? [];
    const exact = exactPitchBuildings(explicit, intent.named);
    const building = exact.length === 1 ? exact[0] : input.authoring ? undefined : explicit[0];
    if (building && !alreadySelected(building)) {
      selected.push({ ...building, matchStatus: 'matched', matchReason: '按需求指定楼宇纳入。' });
    }
    if (failure || !intent.leasingAgency || input.authoring && !building) {
      return { selected, missingPins: pinnedCount < pinned.length, searchStatus: failure ?? named?.status };
    }
    let searchStatus = named?.status;
    // For leasing-agency pitches, supplement 2-3 same-submarket peers ranked by grade match & rent proximity.
    const anchorMarket = building?.submarket && building.submarket !== '待核实' ? building.submarket : intent.submarkets[0];
    if (anchorMarket && selected.length < desired) {
      const { buildings: peers, status } = await readPlannerBuildings(ports, { submarkets: [anchorMarket], limit: 24, ...withPeriod });
      searchStatus = status;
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
        if (alreadySelected(peer)) continue;
        selected.push({ ...peer, provenance: peer.provenance ?? 'unverified', matchStatus: 'matched', matchReason: '同商圈核心竞品对标样本。' });
      }
    }
    return { selected, missingPins: pinnedCount < pinned.length, searchStatus };
  }

  if (failure) return { selected, missingPins: pinnedCount < pinned.length, searchStatus: failure };

  if (intent.quarterlyBrief && intent.submarkets.length > 1) {
    const gradeRank = (grade?: string) => grade === 'P' ? 3 : grade === 'A' ? 2 : grade === 'B' ? 1 : 0;
    const perMarket = await Promise.all(intent.submarkets.slice(0, 4).map(market =>
      readPlannerBuildings(ports, { submarkets: [market], limit: 16, ...withPeriod }),
    ));
    for (const { buildings: rows } of perMarket) {
      const ranked = [...rows].sort((a, b) => {
        if (gradeRank(a.grade) !== gradeRank(b.grade)) return gradeRank(b.grade) - gradeRank(a.grade);
        const completeA = (a.effectiveRent != null ? 1 : 0) + (a.vacancyRate != null ? 1 : 0);
        const completeB = (b.effectiveRent != null ? 1 : 0) + (b.vacancyRate != null ? 1 : 0);
        if (completeA !== completeB) return completeB - completeA;
        return (b.totalArea ?? 0) - (a.totalArea ?? 0);
      });
      const pick = ranked.find(row => !alreadySelected(row));
      if (pick && selected.length < desired) {
        selected.push({ ...pick, matchStatus: 'matched', matchReason: `${pick.submarket}商圈季度代表样本。` });
      }
    }
    const marketFailure = failedCandidateQuery(perMarket);
    if (marketFailure || selected.length >= Math.min(desired, 2)) {
      return { selected, missingPins: pinnedCount < pinned.length, searchStatus: marketFailure };
    }
  }

  const gradeRank = (grade?: string) => grade === 'P' || grade === 'A' ? 2 : grade === 'B' ? 1 : 0;
  const candidateQuality = (row: PitchBuilding) =>
    Number(row.rentPerSqmDay != null && row.managementFee != null) * 16
    + gradeRank(row.grade) * 4
    + Number(row.effectiveRent != null) + Number(row.vacancyRate != null) + Number(row.vacantArea != null) + Number(row.totalArea != null);
  const add = (rows: PitchBuilding[], relax: boolean) => {
    const ranked = rows.map(row => ({ row, reasons: candidateReasons(row, intent), quality: candidateQuality(row) }))
      .sort((a, b) => a.reasons.length - b.reasons.length || b.quality - a.quality);
    const pushRow = (row: PitchBuilding, reasons: string[]) => {
      if (selected.length >= desired || alreadySelected(row) || (!relax && reasons.length)) return false;
      selected.push({ ...row, matchStatus: reasons.length ? 'relaxed' : 'matched',
        matchReason: reasons.length ? reasons.join('；') + '。' : intent.minAreaSqm
          ? '通过季度数据初筛，连续可租单元待带看确认。' : '符合已填写的筛选条件。' });
      return true;
    };
    if (!relax && intent.submarkets.length >= 2 && desired - selected.length >= 2) {
      const primary = intent.submarkets[0];
      const secondary = new Set(intent.submarkets.slice(1));
      const primaryQuota = Math.max(1, desired - selected.length - 1);
      let pickedPrimary = 0;
      for (const { row, reasons } of ranked) {
        if (pickedPrimary >= primaryQuota) break;
        if (row.submarket === primary && pushRow(row, reasons)) pickedPrimary++;
      }
      for (const { row, reasons } of ranked) {
        if (selected.length >= desired) break;
        if (secondary.has(row.submarket) && pushRow(row, reasons)) break;
      }
    }
    for (const { row, reasons } of ranked) {
      if (selected.length >= desired) break;
      pushRow(row, reasons);
    }
  };
  const limit = Math.min(MAX_PITCH_CANDIDATES, Math.max(desired * 3 + pinned.length, 12));
  const search = (scope: typeof intent.scope) => readPlannerBuildings(ports, { ...scope, limit, ...withPeriod }, [
    ...(intent.scope.minAreaSqm && !scope.minAreaSqm ? ['area' as const] : []),
    ...(intent.scope.maxRentPerMonth && !scope.maxRentPerMonth ? ['rent' as const] : []),
    ...(intent.scope.submarkets?.length && !scope.submarkets?.length ? ['submarket' as const] : []),
  ]);
  const original = await search(intent.scope);
  let searchStatus = original.status;
  add(original.buildings, false);
  if (original.status === 'empty' && spec && ports.readEvidence && !selected.length && !pinned.length && !input.handoff) {
    const softer = { ...intent.scope };
    if (spec.hardArea && !spec.hardBudget) delete softer.maxRentPerMonth;
    else if (!spec.hardArea) delete softer.minAreaSqm;
    const relaxed = [softer, { ...softer }];
    if (!spec.hardBudget) delete relaxed[1].maxRentPerMonth;
    if (spec.flexibleSubmarket) delete relaxed[1].submarkets;
    const visited = new Set([JSON.stringify(intent.scope)]);
    for (const scope of relaxed) {
      const key = JSON.stringify(scope);
      if (visited.has(key)) continue;
      visited.add(key);
      const result = await search(scope);
      searchStatus = result.status;
      add(result.buildings.filter(row => candidateReasons(row, intent).every(reason =>
        !(scope.minAreaSqm !== undefined && /面积/.test(reason))
        && !(scope.maxRentPerMonth !== undefined && /租金|预算/.test(reason))
        && !(scope.submarkets?.length && /选区/.test(reason)))), true);
      if (result.status !== 'empty') break;
    }
  } else if (!ports.readEvidence && original.status !== 'denied' && original.status !== 'error' && !input.authoring && selected.length < desired
    && spec?.hardMinimumAreaSqm === undefined && Object.keys(intent.scope).length) {
    const within = await ports.searchBuildings({ ...(intent.submarkets.length && { submarkets: intent.submarkets }), limit, ...withPeriod });
    add(within, true);
    if (selected.length < desired && intent.submarkets.length) add(await ports.searchBuildings({ limit, ...withPeriod }), true);
  }
  return { selected, missingPins: pinnedCount < pinned.length, searchStatus };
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
    ? draft('market', 'chart-insight', '用季度行情确定谈判参照', '对照目标商圈净有效租金与空置率。') : undefined;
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
      ? draft('sample-compare', 'comparison', '核心商圈代表楼宇样本', '对照各商圈代表楼宇的季度租金与空置率。') : undefined;
    const outlook = draft('market-verdict', 'decision-matrix', '租户与业主双方策略判断', '分别给出租户谈判抓手与业主稳租去化建议。');
    const horizon = draft('market-horizon', 'timeline', '未来季度关注节点与行动建议', '梳理近中远期租约窗口、供应压力与调价节奏。');
    slides = [cover, headlineKpi, ...(rentChart ? [rentChart] : []), ...(vacancyChart ? [vacancyChart] : []),
      ...(sampleComp ? [sampleComp] : []), ...topics, outlook, horizon];
  } else if (intent.leasingAgency) {
    const baseline = one
      ? draft('project-baseline', 'kpi-showcase', `${one.name}｜当前经营基线`, '查看项目季度净有效租金、空置率与总面积。', { buildingId: one.id })
      : kpi;
    const submarketChart = market?.series.length
      ? draft('submarket-trend', 'chart-insight', '所在商圈租金与空置走势', '参考季度行情制定招租挂牌区间。') : undefined;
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
    const facts = one ? draft('building-metrics', 'kpi-showcase', `${one.name}｜核心指标`, '汇总楼宇的租金、面积与空置率。', { buildingId: one.id }) : needs;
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

function intakeConflictNotes(prompt: BriefMaterial, materials: BriefMaterial[], candidates: OutlineBuildingCandidate[], language?: PitchLanguage) {
  const options = [prompt, ...materials];
  const rentTerm = options.find(item => item.termMonths)?.termMonths;
  const budgets = options.flatMap(item => mergeBriefMaterials([{ ...item, termMonths: item.termMonths ?? rentTerm }]).monthlyBudget ?? []);
  const quotes = new Map<string, NonNullable<BriefMaterial['quotes'][number]['dailyRent']>[]>();
  for (const item of options) for (const quote of item.quotes) {
    if (quote.dailyRent === undefined) continue;
    const key = briefNameKey(quote.name);
    quotes.set(key, [...(quotes.get(key) ?? []), quote.dailyRent]);
  }
  for (const candidate of candidates) {
    const key = briefNameKey(candidate.name);
    if (candidate.rentPerSqmDay != null && quotes.has(key)) quotes.get(key)!.push(candidate.rentPerSqmDay);
  }
  return [
    ...(budgets.some(budget => Math.abs(budget - budgets[0]) > 0.01) ? [pitchCopy(language,
      '口述与附件预算换算为月度总额后有差异，筛选暂按口述，确认后再测算。',
      'Spoken and attached budgets differ on a monthly basis. Screening uses the spoken budget pending confirmation.')] : []),
    ...([...quotes.values()].some(values => values.some(value => Math.abs(value - values[0]) > 0.01)) ? [pitchCopy(language,
      '同一楼宇的口述、附件或季度报价存在差异。报价保留各自来源，季度净有效租金另列。',
      'Asking rents differ across sources. Keep them attributed and report quarterly effective rent separately.')] : []),
    ...(rentTerm && options.some(item => item.termMonths && item.termMonths !== rentTerm) ? [pitchCopy(language,
      '口述与附件的租期存在差异，需确认同一租期后比较总成本。',
      'The stated lease terms differ. Confirm a common term before comparing total costs.')] : []),
  ];
}

export function pitchSourcePorts(ports: PitchDataPort, enabled?: boolean): PitchDataPort {
  if (enabled !== false) return ports;
  return {
    readReferences: ports.readReferences,
    searchBuildings: async () => [],
    getMarketTrends: async () => undefined,
    searchBrochureHighlights: async () => [],
    readAiReference: async () => ({ title: '', caption: '', sections: [], buildingIds: [] }),
    readTopic: async () => ({ title: '', caption: '', sections: [], available: false }),
  };
}

async function writePitchOutline(plan: PitchOutlinePlan & { scenario: PitchScenario }, options: PitchEngineOptions, input: {
  format: string; clientRequest: string; focus?: string[]; retrievedFacts?: PitchRetrievedFact[]; readReferences?: PitchReferenceReader;
}) {
  const { write } = options;
  if (!write || plan.modelWithheld || plan.documentMode === 'faithful') return plan;
  const directedDocument = plan.scenario === 'general-business' && (isDocumentOutline(plan) || !!plan.directorProfile);
  const { scenario, language, tone } = plan;
  const office = !isNonOfficePitchScenario(scenario);
  const reconciled = directedDocument
    ? reconcilePitchAttachments(plan.prompt, plan.intake?.materials ?? [], plan.language) : undefined;
  const directorProfile = inferDirectorProfile(plan.prompt, input.clientRequest);
  const sections = reconciled ? directorSourceSections(directorDocuments(reconciled.prompt, reconciled.materials)).flatMap(section => {
    const text = publicDirectorSection(section);
    const title = publicPitchModelText(section.title, false);
    return text ? [{ ...section, title, text }] : [];
  }) : [];
  const sectionDigest = directorSourceDigest(sections);
  const sourceText = office ? withoutPitchPlaceholders(input.clientRequest)
    : sectionDigest.map(({ excerpt }) => excerpt).join('\n');
  const factLedger = buildVerifiedFactLedger({ plan, buildings: plan.candidates, market: plan.marketSnapshot,
    highlights: plan.knowledgeHighlights, sourceText, retrievedFacts: input.retrievedFacts });
  const facts = compactFactLedger(factLedger).filter(fact => fact.value.length <= 300).slice(0, 96);
  const references = !plan.privateBrief && input.readReferences
    ? await input.readReferences(scenario, options.signal).catch(() => []) : [];
  const styleReferences = pitchReferenceHints(references, scenario, [input.clientRequest, ...input.focus ?? []].join('\n'));
  const output = await Promise.resolve().then(() => write({ stage: 'outline', scenario, language, tone,
    brief: JSON.stringify({
      scenario, directorProfile, uploadedPhotoCount: plan.intake?.uploadedPhotoCount,
      ...(directedDocument && { documentSections: sectionDigest, documentPlanning: true }),
      format: publicPitchModelText(input.format, office) || pitchCopy(language, '商务演示', 'Business presentation'),
      guidance: office ? commercialAdvisory[scenario === 'landlord-leasing' ? 'leasing-agency' : scenario] : undefined,
      clientRequest: directedDocument ? publicPitchModelText(markdownSource(plan.prompt, plan.intake?.materials)?.instructions
        ?? plan.prompt, false).slice(0, 1500) : input.clientRequest, focus: input.focus,
      ...(directedDocument && { preferences: plan.intake?.answers.map(({ value }) => publicPitchModelText(value, false)) }),
      pageCount: plan.pageCount, draftPageCount: Math.min(30, plan.slides.filter(page => !isOutlineSourcePage(page)).length),
      layoutCatalog: compactCatalogForScenario(scenario), factLedger: facts,
      ...(styleReferences.length ? { styleReferences } : {}),
      diagramSelection: '流程步骤选流程图，层层筛选选分层图，两个独立维度选四象限，治理职责选层级图，收益与代价选对照图。缺量化依据时保留定性关系。',
      marketMetrics: plan.marketSnapshot && [...new Set(plan.marketSnapshot.series.map(series => series.metric ?? 'rent'))],
      candidates: office ? plan.candidates.filter(({ id, name }) => publicPitchModelText(id, true) === id
        && publicPitchModelText(name, true) === name).map(({ id, name }) => ({ id, name })) : undefined,
      slides: plan.slides.slice(0, 30).map(slide => directedDocument || isOutlineSourcePage(slide) ? { kind: slide.kind }
        : { kind: slide.kind, role: publicPitchModelText(slide.purpose, office), defaultTitle: publicPitchModelText(slide.title, office) }),
    }),
  })).catch(() => undefined);
  options.signal?.throwIfAborted();
  const backing = sections.map(section => section.text).join('\n');
  const boundary = { language, factLedger,
    propertyEvidence: office ? [sourceText, ...plan.candidates.map(row => row.name)].join('\n') : undefined };
  const copy = (value: unknown, limit: number) => {
    if (typeof value !== 'string' || /[\r\n]/.test(value)) return;
    // The outline is reused by later model stages, so it only carries public copy.
    const restored = restorePitchPlaceholders(value);
    if (directedDocument) {
      const text = directorHeading(restored);
      return text.length <= limit && /[\p{L}]/u.test(text) && groundedDocumentCopy(text, backing, language, {
        factLedger, allowOfficeTerms: true,
      }) ? text : undefined;
    }
    const checked = advisoryCopy(restored, limit, boundary);
    return checked && (office || !officePitchContent.test(checked)) ? checked : undefined;
  };
  const applied = applyOutlineCopy(plan, output, copy, new Set(facts.map(fact => fact.id)),
    directedDocument ? new Set(sectionDigest.map(section => section.id)) : undefined);
  if (!applied) return { ...plan, generationFallback: true as const };
  return { ...plan, title: applied.title, slides: applied.slides, engineMode: 'ai' as const,
    directorProfile: applied.directorProfile ?? (directedDocument || office ? directorProfile : undefined),
    ...(directedDocument && { documentMode: 'enrich' as const }),
    aiSummary: applied.summary,
    clientSummary: applied.summary ? office ? `${plan.clientSummary}\n${applied.summary}` : applied.summary : plan.clientSummary };
}

async function prepareOutline(input: PlanPitchRequest, ports: PitchDataPort, options: PitchEngineOptions = {}): Promise<PitchOutlinePlan> {
  ports = pitchSourcePorts(ports, input.commercialSources);
  const relatedText = [input.prompt, pitchIntakeText(input.intake), input.handoffSummary, ...(input.intake?.materials ?? []).map(item => item.name)]
    .filter(Boolean).join('\n');
  const cleaned = cleanPitchIntake(input.intake, relatedText);
  const useGuidance = Boolean(input.authoring || input.scenario && !input.handoff && !input.aiEvidence && !input.projectId || input.themeId === 'colliers-official' || input.intake || input.pageCount);
  const hasOfficeSource = Boolean(input.pinnedBuildingIds?.length || input.handoff || input.aiEvidence || input.projectId || input.briefMaterial?.quotes.length);
  const scenarioText = [input.prompt, ...cleaned.intake?.materials.map(material => material.text) ?? []].join('\n');
  const document = markdownSource(cleanPitchText(input.prompt).text, cleaned.intake?.materials);
  const explicitSource = Boolean(input.pinnedBuildingIds?.length || input.handoff || input.aiEvidence || input.projectId);
  const legacyReport = input.scenario === 'executive-report' || input.scenario === 'project-review';
  const report = input.documentMode !== 'faithful' && input.scenario !== 'general-document' && (legacyReport ||
    !/^\s*#{1,6}\s/m.test(input.prompt) && /复盘|季度汇报|工作汇报|管理层汇报|经营汇报|经营分析|标题[:：]|title:|project review|delivery review|executive report|quarterly update|board report/i.test(input.prompt));
  const scenario = input.documentMode === 'faithful' ? 'general-business' : input.scenario ? coreScenario(input.scenario) : (useGuidance && document && input.commercialSources === false && !explicitSource ? 'general-business'
    : pitchIntent(scenarioText, undefined, undefined, useGuidance && !hasOfficeSource).scenario);
  const internal = isNonOfficePitchScenario(scenario);
  const guided = internal || useGuidance;
  const authoring = guided ? 'guided' as const : undefined;
  const privateBrief = Boolean(input.privateBrief || !guided && input.briefMaterial || input.briefMaterial?.review?.includes('private-boundary')
    || cleaned.privateMaterial || privatePitchPattern.test(input.prompt));
  const visibility = privatePitchPattern.test(input.prompt) ? splitPitchBrief(input.prompt) : undefined;
  const prompt = cleanPitchText(input.prompt, relatedText);
  const placeholders: PitchPlaceholderMap = new Map();
  const publicRequest = [input.prompt, ...(input.intake?.answers ?? []).flatMap(({ id, value }) => {
    const label = cleanPitchText(id, relatedText);
    if (!label.text || label.privateMaterial || label.redactedContact) return [];
    return !internal && /^(?:focus:)?budget$/.test(id) ? `租赁预算：${value}` : value;
  }), ...(input.intake?.materials ?? []).map(item => cleanPitchText(item.name, relatedText).privateMaterial ? '# 绝密原件' : item.text),
  input.handoffSummary ?? '']
    .map(value => redactPitchForModel(value, !internal, relatedText, placeholders).text).filter(Boolean).join('\n');
  const modelWithheld = input.modelWithheld || !/[\p{L}\p{N}]/u.test(withoutPitchPlaceholders(publicRequest));
  input = { ...input, authoring, intake: cleaned.intake, handoffSummary: cleanPitchText(input.handoffSummary ?? '', relatedText).text || undefined,
    prompt: prompt.text || pitchCopy(input.language, '商务演示', 'Business presentation') };
  const intakeText = pitchIntakeText(input.intake);
  const documentBrief = scenario === 'general-business' && !report ? document : undefined;
  const count = input.pageCount ?? pitchIntent(documentBrief?.instructions ?? input.prompt).pageCount
    ?? (scenario === 'general-business' ? undefined : pitchIntent(intakeText).pageCount);
  if (scenario === 'general-business') input.language ??= documentLanguage(input.prompt, documentBrief);
  const guidedTheme = input.themeId
    ?? (scenario === 'general-business' ? documentTheme(documentBrief?.instructions ?? input.prompt) : undefined)
    ?? 'colliers-official';
  if (internal) {
    const documentMode = scenario === 'general-business' ? input.documentMode ?? 'enrich' : input.documentMode;
    if (scenario === 'general-business' && !documentBrief && (/^#{1,6}\s+[^\n]+\s*$/.test(prompt.text) || modelWithheld && /^\s*#/u.test(input.prompt)))
      throw new Error('PITCH_DOCUMENT_CONTENT_REQUIRED');
    const mergedSources = documentMode === 'enrich'
      ? reconcilePitchAttachments(input.prompt, input.intake?.materials ?? [], input.language) : undefined;
    let documentPlan: ReturnType<typeof buildDocumentOutline> | undefined;
    if (scenario === 'general-business' && (documentBrief || documentMode === 'faithful'
      || input.intake?.answers.some(answer => answer.id === 'general-content'))) {
      try {
        documentPlan = buildDocumentOutline({ ...input, themeId: guidedTheme, pageCount: count,
          ...(mergedSources?.notes.length && {
            prompt: mergedSources.prompt, intake: input.intake && { ...input.intake, materials: mergedSources.materials },
          }) });
      } catch (error) {
        if (documentMode !== 'enrich' || !(error instanceof Error)
          || error.message !== 'PITCH_DOCUMENT_TOO_MANY_PAGES') throw error;
      }
    }
    const differences = mergedSources?.notes ?? [];
    const outline = documentPlan?.outline
      ?? buildGuidedOutline(scenario, guidedTheme, input.language, count, { prompt: input.prompt, material: intakeText });
    const coverage = documentIntakeSummary(documentBrief);
    const pageNote = documentBrief && count && count !== outline.slides.length
      ? pitchCopy(input.language, `为保留原有章节，本稿共 ${outline.slides.length} 页，原定 ${count} 页。`,
        `The original sections need ${outline.slides.length} slides. The requested count was ${count}.`) : undefined;
    const plan = await writePitchOutline({
      ...outline, prompt: input.prompt, clientSummary: outline.title, scenario, authoring, pageCount: count,
      intake: input.intake, commercialSources: input.commercialSources, language: input.language, tone: input.tone, themeId: guidedTheme, documentMode: input.documentMode,
      ...(!documentPlan && !report && scenario === 'general-business' && {
        documentMode, directorProfile: inferDirectorProfile(input.prompt, intakeText),
      }),
      privateBrief: privateBrief ? true : undefined, assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 },
      candidates: [], engineMode: 'structured', modelWithheld: modelWithheld ? true : undefined, generationFallback: input.generationFallback,
      dataNotes: [
        ...differences,
        ...(coverage ? [pitchCopy(input.language, `使用 ${coverage.sections.length} 份原始资料${coverage.chapterCount ? `，共 ${coverage.chapterCount} 章` : ''}。`,
          `Uses ${coverage.sections.length} original documents${coverage.chapterCount ? ` with ${coverage.chapterCount} sections` : ''}.`)] : []),
        ...(pageNote ? [pageNote] : []),
        ...(documentPlan?.needsTranslation ? ['Sections from the Chinese source are marked for translation until English copy is available.'] : []),
        ...(cleaned.removedMaterial ? [pitchCopy(input.language, '已略过重复或无有效文字的资料。', 'Duplicate or unreadable material was skipped.')] : []),
      ],
    }, options, { format: outline.title, clientRequest: publicRequest, readReferences: ports.readReferences });
    if (plan.engineMode === 'ai' && pageNote) plan.dataNotes = plan.dataNotes.filter(note => note !== pageNote);
    return pitchOutlinePlanSchema.parse(plan);
  }
  const referral = input.handoff || input.projectId ? await ports.readHandoff?.(input) : undefined;
  const source = input.aiEvidence ? await ports.readAiReference(input.aiEvidence) : undefined;
  const language = input.language ?? referral?.language;
  const tone = input.tone ?? inferPitchTone(input.prompt);
  const handoffSummary = [input.handoffSummary, referral?.brief, source?.brief, intakeText]
    .flatMap(value => value?.split(/[。；;\n]| · /).map(part => cleanPitchText(part).text) ?? []).filter(Boolean).join(' · ');
  const publicBrief = publicPitchModelText(withoutPitchPlaceholders(publicRequest), true);
  const modelBrief = !modelWithheld && publicBrief && options.parseBrief
    ? await options.parseBrief(publicBrief.slice(0, 4_000), options.signal) : undefined;
  options.signal?.throwIfAborted();
  const spec = parsePitchBriefSpec([input.prompt, handoffSummary].join('；'), publicBrief, modelBrief);
  const intent = pitchIntent(input.prompt, handoffSummary, scenario, guided);
  if (spec.hardMinimumAreaSqm !== undefined && spec.hardMinimumAreaSqm > (intent.minAreaSqm ?? 0)) {
    intent.minAreaSqm = intent.scope.minAreaSqm = spec.hardMinimumAreaSqm;
    intent.areaForCost = Math.max(intent.areaForCost, spec.hardMinimumAreaSqm);
    if (intent.monthlyTotal && intent.unitBudget === undefined) intent.scope.maxRentPerMonth = intent.monthlyTotal / intent.areaForCost;
  }
  if (intent.single) intent.named = pitchSingleBuildingTarget(input, intent.named);
  intent.pageCount = count;
  const promptMaterial = extractBriefMaterial(input.prompt);
  const promptBudget = promptMaterial.budgetInput !== undefined || promptMaterial.rentBudget !== undefined
    || promptMaterial.review?.includes('budget-period');
  const rawMaterials = (input.intake?.materials ?? []).map(item => extractBriefMaterial(item.text));
  const answerMaterials = (input.intake?.answers ?? []).map(item => extractBriefMaterial(item.value));
  const importedMaterials = [...answerMaterials, ...rawMaterials, ...(input.briefMaterial ? [input.briefMaterial] : [])];
  const attachments = importedMaterials.length ? mergeBriefMaterials(importedMaterials) : undefined;
  const material = (attachments || promptBudget || guided) ? mergeBriefMaterials([{
    markets: [], quotes: [], termMonths: intent.assumedTerm ? undefined : intent.termMonths,
    areaSqm: guided ? intent.minAreaSqm : undefined,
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
  const areaFromHeadcount = !intent.minAreaSqm && spec.headcountAreaSqm;
  if (areaFromHeadcount) {
    intent.minAreaSqm = intent.areaForCost = intent.scope.minAreaSqm = areaFromHeadcount;
    if (!intent.scope.maxRentPerMonth && intent.monthlyTotal) intent.scope.maxRentPerMonth = intent.monthlyTotal / areaFromHeadcount;
  }
  if (input.handoff?.source.kind === 'submarket') intent.scope.submarkets = intent.submarkets = [input.handoff.source.key];
  const marketRequest = guided && intent.quarterlyBrief
    ? pitchMarketRequest([...input.intake?.answers.filter(answer => /^(?:focus:)?(?:reporting-period|market-scope)$/.test(answer.id)).map(answer => answer.value) ?? [], input.prompt, handoffSummary].join('\n'),
        intent.submarkets, referral?.period ?? input.handoff?.period, input.handoff?.source.kind === 'submarket' ? input.handoff.source.key : undefined)
    : undefined;
  if (marketRequest && input.commercialSources && !marketRequest.submarkets.length && !/仅全市|只看全市|citywide only/i.test(input.prompt)
    && /商圈|分市场|子市场|submarket/i.test(input.prompt)) {
    marketRequest.submarkets = ['北京', ...(intent.submarkets.length ? intent.submarkets : ['CBD', '金融街', '中关村'])].slice(0, 4);
  }
  const catalogPeriod = marketRequest?.period ?? referral?.period;

  const imported = await Promise.all((intent.single ? [] : material?.quotes ?? []).filter(quote => !privatePitchPattern.test(quote.name)).map(async quote => {
    const { buildings } = await readPlannerBuildings(ports, { keyword: quote.name, limit: 4, period: catalogPeriod });
    const exact = exactPitchBuildings(buildings, quote.name);
    return exact.length === 1 ? exact[0].id : undefined;
  }));
  const pinnedBuildingIds = [...new Set([...(input.pinnedBuildingIds ?? []), ...(source?.buildingIds ?? []), ...(referral?.buildingIds ?? []), ...imported.flatMap(id => id ?? [])])].slice(0, MAX_PITCH_CANDIDATES);
  const selection: CandidateSelection = (source && !intent.submarkets.length && !intent.named || marketRequest) && !pinnedBuildingIds.length
    ? { selected: [], missingPins: false }
    : await selectPitchCandidates({ ...input, pinnedBuildingIds }, ports, intent, catalogPeriod, referral?.periods, spec);
  const { selected: candidates, missingPins, searchStatus } = selection;
  const subject = candidates[0];
  if (guided && input.commercialSources && intent.single && subject && /竞品|对标|竞标|benchmark|competing/i.test(input.prompt)) {
    const peers = await readPlannerBuildings(ports, { submarkets: [subject.submarket], period: subject.quarterLabel, limit: 12 });
    for (const peer of peers.buildings) {
      if (candidates.length >= 4) break;
      if (peer.submarket !== subject.submarket || !subject.quarterLabel || peer.quarterLabel !== subject.quarterLabel
        || peer.grade !== subject.grade || candidates.some(item => item.id === peer.id || item.name === peer.name)) continue;
      candidates.push({ ...peer, provenance: peer.provenance ?? 'unverified', matchStatus: 'matched', matchReason: '同商圈、同等级及同季度竞品。' });
    }
  }
  const hasNativeTools = Boolean(ports.readEvidence);
  const submarkets = marketRequest?.submarkets ?? pitchMarketTargets(intent, candidates);
  const reportingPeriod = marketRequest?.period ?? catalogPeriod;
  const marketTool = { tool: 'quarterly_market', submarkets, period: reportingPeriod } as const;
  const readMarketEvidence = !intent.single || candidates.length ? ports.readEvidence?.(marketTool) : undefined;

  const [marketReading, knowledgeHighlights] = await Promise.all([
    intent.single && !candidates.length ? undefined
      : readMarketEvidence ? readMarketEvidence.then(result => result.status === 'ok' ? result.market : undefined)
        : ports.getMarketTrends(submarkets, ...(reportingPeriod ? [reportingPeriod] : [])),
    hasNativeTools || modelWithheld || !candidates.length ? [] : ports.searchBrochureHighlights(candidates.map(row => row.name), publicPitchModelText(input.prompt, true), candidates.map(row => row.id)),
  ]);
  const matchedMarket = matchesPitchMarketPeriod(marketReading, marketRequest?.period);
  const marketSnapshot = matchedMarket && { ...matchedMarket,
    provenance: matchedMarket.provenance ?? 'unverified' as const,
    sourceNote: quarterlyPitchSource([matchedMarket], language, 'market', matchedMarket.sourceNote).sourceNote!,
  };
  const buildingIds = candidates.slice(0, 4).map(row => row.id);
  const researchPrompt = [submarkets[0], spec.industry, ...spec.coreIssues, ...intent.topics,
    ...(intent.quarterlyBrief ? ['市场展望 租金 空置率 需求'] : [])].filter(Boolean).join(' ').slice(0, 180);
  const occupier = /租户洞察|租户调查|occupier insight|occupier survey/i.test(publicBrief);
  const marketResearch = intent.quarterlyBrief || /研报|报告观点|研究结论|市场展望|quarterly report|market outlook/i.test(publicBrief);
  const evidenceRequests: PitchEvidenceRequest[] = [
    ...(buildingIds.length ? [
      { tool: 'search_buildings', buildingIds, period: reportingPeriod },
      { tool: 'same_building_transactions', buildingIds }, { tool: 'floor_availability', buildingIds },
      { tool: 'search_brochures', buildingIds, query: [publicBrief.replace(/[^\p{L}\p{N}\s-]/gu, ' '), ...spec.coreIssues].join(' ').trim().slice(0, 180) || '交付标准与楼宇配置' },
    ] satisfies PitchEvidenceRequest[] : []),
    ...(readMarketEvidence ? [marketTool] : []),
    { tool: 'search_research', reportType: occupier ? 'occupier' : 'quarterly', period: occupier ? undefined : reportingPeriod,
      query: researchPrompt || (occupier ? '选址优先级 办公策略 租赁痛点' : '市场展望 租金 空置率') },
  ];
  const required = new Set<PitchEvidenceTool>();
  if (occupier || marketResearch) required.add('search_research');
  if (intent.topics.some(topic => /成交/.test(topic))) required.add('same_building_transactions');
  if (intent.topics.some(topic => /销控|单元状态/.test(topic))) required.add('floor_availability');
  if (/楼书|交付标准|楼宇配置|brochure|handover specification/i.test(publicBrief)) required.add('search_brochures');
  const retrieval = await directPitchEvidence(ports, evidenceRequests, required, publicBrief.slice(0, 2000),
    !modelWithheld && publicBrief ? options.directEvidence : undefined, options.signal,
    readMarketEvidence ? { quarterly_market: readMarketEvidence } : undefined);

  const outline = guided ? buildGuidedOutline(scenario, guidedTheme, language, count, {
    prompt: input.prompt, material: intakeText, candidateCount: candidates.length,
    marketMetrics: marketSnapshot?.series.map(series => series.metric ?? 'rent'),
    marketFocus: input.intake?.answers.find(answer => /^(?:focus:)?market-metrics$/.test(answer.id))?.value,
  }) : buildSlides(intent, candidates, marketSnapshot);
  const subjects = intent.named ? exactPitchBuildings(candidates, intent.named) : candidates;
  if (subjects.length === 1) outline.slides = outline.slides.map(slide => isSingleBuildingOutlineKind(slide.kind) && !slide.buildingId
    ? { ...slide, buildingId: subjects[0].id } : slide);
  const basePages = outline.slides.length;
  for (const reference of retrieval.references) {
    const tool = reference.request.tool;
    if (tool !== 'search_research' && tool !== 'search_brochures') continue;
    const page = pitchRetrievedEvidencePage(reference, retrieval.factsByVersion.get(reference.version) ?? [], language);
    if (!page) continue;
    const slide = draft(page.id, page.kind, page.title, page.title, { variant: page.variant });
    const closing = outline.slides.findIndex(page => page.kind === 'closing-contact');
    outline.slides.splice(closing >= 0 ? closing : outline.slides.length, 0, slide);
  }
  if (source && input.aiEvidence) {
    const slide = { ...draft('ai-reference', 'freeform', source.title, source.caption), aiEvidence: input.aiEvidence };
    if (guided) {
      const closing = outline.slides.findIndex(page => page.kind === 'closing-contact');
      outline.slides.splice(closing >= 0 ? closing : outline.slides.length, 0, slide);
    } else if (outline.slides.length === intent.pageCount) outline.slides.splice(outline.slides.length > 1 ? 1 : 0, 1, slide);
    else outline.slides.splice(1, 0, slide);
  }
  const handoffPages = referral?.compactPages?.length ? referral.compactPages : referral?.pages ?? [];
  if (handoffPages.length) {
    const slots = handoffPages.map((page): OutlineSlideDraft => ({
      id: page.id, kind: page.kind, variant: page.variant,
      title: leadPitchSentences(page.title, 120) ?? outlineCopy(page.kind, language).title,
      purpose: page.sourceNote ?? '来源资料', handoffEvidence: true,
    }));
    const closing = outline.slides.findIndex(page => page.kind === 'closing-contact');
    outline.slides.splice(guided ? closing >= 0 ? closing : outline.slides.length : 1, 0, ...slots);
  }
  if (outline.slides.length > 120) throw new Error('PITCH_HANDOFF_TOO_LARGE');
  const titles: Record<typeof scenario, string> = {
    'site-selection': 'Beijing Office Selection', 'single-building': 'Building Leasing Proposal',
    'landlord-leasing': intent.single ? 'Building Proposal' : 'Landlord Leasing Proposal',
    'leasing-agency': 'Leasing Agency Proposal', 'quarterly-brief': 'Beijing Office Market Brief',
  };
  let title = guided ? outline.title : pitchCopy(language, outline.title, titles[scenario]);
  const publicIntent = { ...pitchIntent(input.prompt), submarkets: intent.submarkets, minAreaSqm: intent.minAreaSqm, areaForCost: intent.areaForCost };
  let clientSummary = pitchCopy(language, clientBrief(publicIntent),
    [publicIntent.submarkets.map(market => localizedTerm(market, 'en')).join(', ') || 'Beijing office leasing',
      publicIntent.minAreaSqm ? `${publicIntent.areaForCost.toLocaleString('en-US')} m²` : undefined, publicIntent.move,
      tone ? pitchTones[tone].focus : undefined].filter(Boolean).join(' · '));
  if (!guided && language && language !== 'zh') outline.slides = outline.slides.map(slide => slide.handoffEvidence || slide.aiEvidence
    ? slide : { ...slide, ...outlineCopy(slide.kind, language, slide.title, slide.purpose, slide.id) });
  const formatLabel = {
    'site-selection': intent.quick ? '办公选址简报' : '办公选址方案',
    'single-building': '单楼推介',
    'landlord-leasing': intent.single ? '单楼推介' : '业主招商',
    'leasing-agency': '招商代理提案',
    'quarterly-brief': '季度市场简报',
  };
  if (outline.slides[0].kind === 'cover') outline.slides[0].title = title;
  outline.slides = outline.slides.map(slide => {
    const fallback = outlineCopy(slide.kind, language, undefined, undefined, slide.id);
    const text = (value: string, otherwise: string) => {
      const cleaned = cleanPitchText(value);
      return (language === 'en' ? englishPitchCopy(cleaned.text) : cleaned.text) || otherwise;
    };
    return { ...slide, title: text(slide.title, fallback.title), purpose: text(slide.purpose, fallback.purpose),
      customTopic: slide.customTopic && (text(slide.customTopic, '') || undefined) };
  });
  if (language === 'en') {
    title = englishPitchCopy(title) || titles[scenario];
    clientSummary = englishPitchCopy(clientSummary) || title;
  }
  const reviewNotes = {
    'budget-period': ['预算期间待核对，暂未纳入筛选与测算', 'Confirm the budget period before screening or calculating costs.'],
    'fee-unit': ['部分物业费单位待核对，暂未采用附件值', 'Some service charges need a confirmed unit.'],
    'rent-free-unit': ['部分免租期单位待核对，暂未采用附件值', 'Some rent-free terms need a confirmed unit.'],
    'private-boundary': ['内部段落截止位置待核对，相关内容已隔离', 'Private passages were withheld pending confirmation of their boundaries.'],
  } as const;
  const reviews = new Set([...((material ?? promptMaterial).review ?? []), ...(visibility?.review ? ['private-boundary' as const] : [])]);
  const conflictNotes = guided ? intakeConflictNotes(promptMaterial, importedMaterials, candidates, language) : [];
  const queryNote = searchStatus === 'error'
    ? pitchCopy(language, '楼宇查询暂不可用，请稍后重试。', 'The building search is temporarily unavailable. Try again shortly.')
    : searchStatus === 'denied'
      ? pitchCopy(language, '当前账号无法查询部分指定楼宇或检索范围。', 'The current account cannot read part of the requested building scope.')
      : undefined;
  const dataNotes = [
    ...conflictNotes,
    ...(areaFromHeadcount && spec.headcount ? [pitchCopy(language,
      `按 ${spec.headcount} 人、人均 ${spec.areaPerPerson} ㎡估算 ${areaFromHeadcount.toLocaleString('zh-CN')} ㎡。`,
      `Screening area of ${areaFromHeadcount.toLocaleString('en-US')} m² uses ${spec.headcount} people at ${spec.areaPerPerson} m² per person.`)] : []),
    ...(candidates.some(row => row.matchStatus === 'relaxed') && guided ? [pitchCopy(language,
      '原条件无匹配，已按项目要求放宽可调整条件。每栋备选的取舍见候选清单。',
      'The initial screen returned no matches. See the shortlist for each alternative’s trade-offs.')] : []),
    ...(cleaned.removedMaterial ? [pitchCopy(language, '已略过重复或无有效文字的资料。', 'Duplicate or unreadable material was skipped.')] : []),
    ...[...reviews].map(item => {
      const [zh, en] = reviewNotes[item];
      return pitchCopy(language, zh, en);
    }),
    ...(imported.some(id => !id) ? [pitchCopy(language, '部分附件楼名待核对', 'Confirm the building names in the attachments.')] : []),
    ...(missingPins && !queryNote ? [pitchCopy(language, '部分带入楼宇当前不可读取，已保留其余获权候选。', 'Some linked buildings are unavailable. The accessible candidates were retained.')] : []),
    ...(queryNote ? [queryNote] : !candidates.length && !intent.quarterlyBrief ? [intent.single
      ? pitchCopy(language, '没有匹配楼宇，指定项目待核实。请确认楼宇全名或补充楼书。', 'No building matches the exact name. Confirm the name or provide property details.')
      : pitchCopy(language, '当前没有匹配楼宇，可放宽筛选或补充实际报价。', 'No buildings match. Widen the search or provide a firm quote.')] : []),
    ...(intent.monthlyTotal && !intent.minAreaSqm ? [pitchCopy(language, '月度总预算需要租赁面积才能换算筛选单价。', 'Enter the leased area to convert the monthly budget to a screening rate.')] : []),
    ...(!guided && candidates.some(row => row.managementFee == null || row.rentPerSqmDay == null)
      ? [pitchCopy(language, '请补充缺失的楼宇租金或物业费，才能生成成本页。', 'Add the missing rents or management fees to calculate lease costs.')] : []),
    ...(candidates.some(row => row.effectiveRent == null || row.totalArea == null || row.vacancyRate == null)
      ? [pitchCopy(language, '部分楼宇缺少季度指标。', 'Some buildings have missing quarterly figures.')] : []),
    ...(!guided && intent.assumedTerm ? [pitchCopy(language, '未明确租期，测算暂按 36 个月。', 'Lease term unspecified. Estimates assume 36 months.')] : []),
    ...(!guided && !intent.minAreaSqm ? [pitchCopy(language, '测算暂按 1,000 ㎡，可在确认大纲时修改。', 'The estimate uses 1,000 m², which can be changed in the outline.')] : []),
    ...(!marketSnapshot ? [pitchCopy(language, '当前样本不足以绘制季度趋势。', 'Available quarterly data is insufficient to plot a market trend.')] : []),
  ];
  const defaultTheme: Record<typeof scenario, PitchThemeId> = {
    'site-selection': 'warm-atelier',
    'single-building': 'swiss-slate', 'landlord-leasing': 'swiss-slate',
    'leasing-agency': 'swiss-slate',
    'quarterly-brief': 'pine-editorial',
  };
  const plan = await writePitchOutline({
    title: normalizePitchSourceCopy(title, undefined, language), prompt: input.prompt,
    clientSummary: leadPitchSentences(referral?.summary, 800) || clientSummary,
    briefMaterial: material && (!guided || hasBriefMaterial(material)) ? material : undefined,
    privateBrief: privateBrief ? true : undefined, modelWithheld: modelWithheld ? true : undefined, generationFallback: input.generationFallback,
    scenario, language, tone, handoff: input.handoff, projectId: input.projectId,
    handoffFingerprint: referral?.compactFingerprint ?? referral?.fingerprint,
    authoring, commercialSources: input.commercialSources, intake: input.intake, documentMode: input.documentMode, pageCount: count, themeId: guided ? guidedTheme : input.themeId ?? defaultTheme[scenario],
    candidates: candidates.map(row => ({ ...row, provenance: row.provenance ?? 'unverified' })),
    quarterLabel: marketRequest ? marketSnapshot?.quarterLabel : candidates.flatMap(row => row.quarterLabel ?? []).sort().at(-1) ?? marketSnapshot?.quarterLabel,
    ...(areaFromHeadcount && spec.headcount && { areaEstimate: { headcount: spec.headcount, sqmPerPerson: spec.areaPerPerson } }),
    handoffEconomics: referral?.hasEconomics ? true : undefined,
    assumptions: { areaSqm: referral?.leaseInputs?.areaSqm ?? (guided ? (intent.minAreaSqm ? intent.areaForCost : material?.areaSqm) ?? (areaFromHeadcount || 1) : intent.areaForCost),
      termMonths: referral?.leaseInputs?.termMonths ?? (guided ? material?.termMonths ?? 1 : intent.termMonths), fitOutPerSqm: 0, depositMonths: guided ? 0 : 3 },
    slides: outline.slides, marketSnapshot, marketRequest, retrievedEvidence: retrieval.references.length ? retrieval.references : undefined, knowledgeHighlights: cleanPitchKnowledgeHighlights(knowledgeHighlights), dataNotes, engineMode: 'structured',
  }, options, { format: formatLabel[scenario], clientRequest: publicRequest,
    focus: [...publicIntent.topics, ...spec.coreIssues, ...[spec.industry, spec.audience].flatMap(value => value ?? [])]
      .map(topic => publicPitchModelText(topic, true)).filter(Boolean), retrievedFacts: retrieval.facts, readReferences: ports.readReferences });
  if (referral?.summary) plan.aiSummary = pitchOpeningSummary(referral.summary, 90) ?? plan.aiSummary;
  const sourcePages = plan.slides.length === outline.slides.length ? outline.slides.length - basePages
    : plan.slides.filter(isOutlineSourcePage).length;
  if (sourcePages > 0 && !referral?.compactPages?.length) plan.dataNotes.unshift(pitchCopy(language,
    `保留全部来源页，现为 ${plan.slides.length} 页，超出原大纲 ${sourcePages} 页。`,
    `All source pages are preserved. The outline is now ${plan.slides.length} pages, ${sourcePages} over the original count.`));
  return pitchOutlinePlanSchema.parse(plan);
}

export async function planPitchOutline(input: PlanPitchRequest, ports: PitchDataPort, options: PitchEngineOptions = {}) {
  if (isPublicationHandoff(input.handoff)) {
    options.signal?.throwIfAborted();
    if (input.commercialSources === false || !ports.readHandoff) throw new Error('QUERY_DENIED');
    const reviewed = await ports.readHandoff(input);
    const page = reviewed?.compactPages?.[0];
    if (!page || reviewed?.compactPages?.length !== 1 || !reviewed.compactFingerprint) throw new Error('PITCH_HANDOFF_CHANGED');
    return pitchOutlinePlanSchema.parse({
      title: page.title, prompt: input.prompt, clientSummary: page.subtitle || page.title,
      scenario: 'quarterly-brief', pageCount: 1, themeId: input.themeId ?? 'pine-editorial',
      language: input.language ?? reviewed.language ?? 'zh', tone: input.tone, authoring: input.authoring,
      handoff: input.handoff, projectId: input.projectId, handoffFingerprint: reviewed.compactFingerprint,
      quarterLabel: reviewed.period, commercialSources: true, modelWithheld: true,
      assumptions: { areaSqm: 1, termMonths: 1, fitOutPerSqm: 0, depositMonths: 0 },
      candidates: [], dataNotes: ['限内部使用，生成和下载时将复核来源。'], engineMode: 'structured',
      slides: [{ id: page.id, kind: page.kind, variant: page.variant, title: page.title,
        purpose: page.subtitle || page.title, handoffEvidence: true }],
    });
  }
  if (/^\s*#.*(?:绝密|机密)/u.test(input.prompt) && !cleanPitchText(input.prompt).text && !input.intake?.materials.length)
    throw new Error('PITCH_DOCUMENT_CONTENT_REQUIRED');
  const prompt = cleanChatBrief(input.prompt) || input.prompt;
  const bound = Boolean(input.handoff || input.aiEvidence || input.projectId || input.pinnedBuildingIds?.length);
  const inferred = pitchIntent(prompt).scenario;
  const scenario = input.scenario ?? (bound && inferred === 'general-business'
    && !markdownSource(prompt, input.intake?.materials) ? 'site-selection' : undefined);
  const language = input.language ?? (/中英双语|双语|bilingual/i.test(prompt) ? 'bilingual'
    : /全英文|英文版|in English/i.test(prompt) || !/\p{Script=Han}/u.test(prompt) && /[a-z]{3}/i.test(prompt) ? 'en' : undefined);
  const plan = await prepareOutline({ ...input, prompt, scenario, language }, ports, options);
  // A source-preserving import keeps the original document's tables and native diagrams.
  // The creation API projects them to the classic catalogue when generating a new slide.
  const classic = classicOutline(siteSelectionPages(plan), plan.slides.some(page => /^(?:markdown-|document-)/.test(page.id)));
  return fitAiHandoffOutline(distinctOfficeOutlinePages(paginateCandidatePages(classic)));
}
