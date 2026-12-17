import { collectPublicPitchPageFacts } from './page-writing-evidence';
import { publicPitchModelText, redactPitchForModel, restorePitchPlaceholders, type PitchPlaceholderMap } from './model-input';
import { commercialAdvisory } from '@/src/lib/intelligence/commercialAdvisory.mjs';
import { officePitchContent, verifiedAdvisoryCopy } from './copy-guard';
import { isNonOfficePitchScenario, outlineEvidenceTopic, type PitchMarketSnapshot, type PitchOutlinePlan, type PitchScenario } from './outline-types';
import type { PitchWritingPort } from './planner';
import type { PitchBuilding } from './server-data';
import { pitchCopy, type PitchLanguage } from './locale';
import { localizedTerm } from './localized-copy';
import { cleanPitchText, pitchIntakeText } from './intake';
import type { PitchChart } from './types';
import type { PitchMarketUse, RecordPitchMarketUse } from './market-request';
import { buildVerifiedFactLedger, compactFactLedger } from './fact-ledger';

const businessInsightGuidance = {
  'opening.summary': '用一句话概括听众应先做的决定或采取的行动。',
  'summary.subtitle': '根据现有依据写清一个取舍条件或下一步动作。',
};
export const scenarioInsightGuidance: Partial<Record<PitchScenario, Record<string, string>>> = {
  'general-business': businessInsightGuidance,
  'site-selection': {
    'opening.summary': '一句话给出适合该行业的首推路径及转向备选的前提。',
    'compare.subtitle': '说明首推、备选或排除的差异条件；仅有短名单时写明排序与取舍，避免断言尚未确认的可租或交付条件。',
    'requirements.subtitle': '把客户行业、硬性需求、审批或现金流约束转成选址优先级。',
    'market.action': '区分正式季度租金、实际询价与底价，用同商圈可比条件说明压价依据及成立前提。',
    'decision.choice': '指出为什么先看首推、何时启用备选、哪项硬条件不达标就淘汰。不得把清单顺序当业主承诺。',
    'decision.inspect': '写清随行客户、工程或物业各核验的关键行业硬条件，点明如何测量或书面确认。',
    'decision.terms': '按替代楼条件或可比租金提出压价、免租、装修补贴或空调包时和封顶，说明优先顺序及交换条件。',
    'cost.subtitle': '说明怎样统一租金口径并把免租、装修补贴或空调包时纳入议价。',
    'next.2': '按客户的进驻硬期限倒排审批、工程验收和搬迁；若有关键审批未锁定，写明保留备选的触发条件。',
  },
  'landlord-leasing': {
    'spotlight.action': '按现场能做的动作写通勤复走、工位或机房复尺、向物业核对交付边界。',
    'cost.subtitle': '分开核租金溢价、经常支出与一次性改造，约定加时空调包时或封顶及超额规则。',
    'next.0': '安排按员工驻地和访客路径分开实走，说明需要复测的交通或落客问题。',
    'next.1': '向业主按统一面积、服务时段和改造范围书面询价；写明可谈的运营费用封顶或包时条件。',
    'next.2': '约物业和工程同场复测，核验交付、改造与恢复责任，用书面结果作为签约前提。',

    'opening.summary': '给业主一个基于该项目竞争条件的招商优先动作，禁止承诺去化结果。',
    'peer-compare.subtitle': '用同商圈、相近等级及交付条件说明哪些可以作竞品，哪些差异会限制租金比较。',
    'submarket-trend.action': '把项目与同商圈同季度的市场参照关联起来，说明如何校准报价和让利。',
    'project-positioning.action': '指出哪类客户最适配楼宇条件和现场验证动作，把未披露的交付、空置或机电条件留作核验。',
    'agency-strategy.0': '写出目标行业、典型搬迁动因和硬条件，说明哪些客群应延后邀约。',
    'agency-strategy.1': '按楼层或客群用免租、分割或交付弹性应对竞品，写明什么条件下才让利。',
    'agency-strategy.2': '给出用带看反馈、有效报价和拒绝原因调整渠道和条件的具体做法。',
  },
  'quarterly-brief': {
    'opening.summary': '给出租户或业主当季动作，明示依赖的观察口径，避免把原因写成已证实。',
    'rent-trend.action': '写租金与空置联动待验证的成因，提出需要补查的样本构成、真实让利或成交证据。',
    'vacancy-trend.action': '写空置变化的供需核验路径，区分实际交付、需求、有效样本和租户迁移。',
    'market-verdict.choice': '写租户如何以已观察的市场变化确定询价、续租或启动比选的条件。',
    'market-verdict.inspect': '写业主在不同需求表现下如何调整稳租、交付和放量策略。',
    'market-horizon.1': '写按期入市条件下的租户议价窗口及业主应对，禁止指定无依据的项目或日期。',
    'market-horizon.2': '写延期入市时与按期入市不同的动作，以及如何跟踪交付以触发切换。',
  },
};

export const scenarioKindInsightGuidance: Partial<Record<PitchScenario, Partial<Record<string, Record<string, string>>>>> = {
  'general-business': {
    cover: { summary: businessInsightGuidance['opening.summary'] },
    'executive-summary': { subtitle: businessInsightGuidance['summary.subtitle'] },
  },
  'site-selection': {
    cover: { summary: scenarioInsightGuidance['site-selection']!['opening.summary'] },
    comparison: { subtitle: scenarioInsightGuidance['site-selection']!['compare.subtitle'] },
    'chart-insight': { action: scenarioInsightGuidance['site-selection']!['market.action'] },
    spotlight: { action: scenarioInsightGuidance['landlord-leasing']!['spotlight.action'] },
    'cost-model': { subtitle: scenarioInsightGuidance['site-selection']!['cost.subtitle'] },
    'cost-waterfall': { subtitle: scenarioInsightGuidance['site-selection']!['cost.subtitle'] },
    timeline: { 2: scenarioInsightGuidance['site-selection']!['next.2'] },
  },
  'landlord-leasing': {
    cover: { summary: scenarioInsightGuidance['landlord-leasing']!['opening.summary'] },
    comparison: { subtitle: scenarioInsightGuidance['landlord-leasing']!['peer-compare.subtitle'] },
    'chart-insight': { action: scenarioInsightGuidance['landlord-leasing']!['submarket-trend.action'] },
    spotlight: { action: scenarioInsightGuidance['landlord-leasing']!['project-positioning.action'] },
    'cost-model': { subtitle: scenarioInsightGuidance['landlord-leasing']!['cost.subtitle'] },
    'cost-waterfall': { subtitle: scenarioInsightGuidance['landlord-leasing']!['cost.subtitle'] },
  },
  'quarterly-brief': {
    cover: { summary: scenarioInsightGuidance['quarterly-brief']!['opening.summary'] },
    'chart-insight': { action: scenarioInsightGuidance['quarterly-brief']!['rent-trend.action'] },
  },
};

export function resolveScenarioInsightSlots(
  scenario: PitchScenario | undefined,
  slides: PitchOutlinePlan['slides'],
  onlySlideId?: string,
): [string, string][] {
  if (!scenario) return [];
  const guidance = scenarioInsightGuidance[scenario];
  const byKind = scenarioKindInsightGuidance[scenario];
  if (!guidance && !byKind) return [];
  const targetSlides = slides.filter(slide => (!onlySlideId || slide.id === onlySlideId)
    && !slide.aiEvidence && !slide.handoffEvidence && !outlineEvidenceTopic(slide));
  const entries = new Map<string, string>();
  if (guidance) {
    for (const [key, instruction] of Object.entries(guidance)) {
      if (targetSlides.some(slide => key.startsWith(`${slide.id}.`))) entries.set(key, instruction);
    }
  }
  if (byKind) {
    for (const slide of targetSlides) {
      const kindSlots = byKind[slide.kind];
      if (!kindSlots) continue;
      for (const [suffix, rawInstruction] of Object.entries(kindSlots)) {
        const key = `${slide.id}.${suffix}`;
        if (entries.has(key)) continue;
        const instruction = scenario === 'quarterly-brief' && slide.kind === 'chart-insight' && suffix === 'action'
          && (slide.marketMetric === 'vacancy' || /空置/.test(slide.title))
          ? scenarioInsightGuidance['quarterly-brief']!['vacancy-trend.action']
          : rawInstruction;
        entries.set(key, instruction);
      }
    }
  }
  return [...entries];
}

export function isAllowedScenarioInsightSlot(scenario: PitchScenario | undefined, slot: string, instruction: unknown): boolean {
  if (!scenario || typeof instruction !== 'string') return false;
  const guidance = scenarioInsightGuidance[scenario];
  if (guidance && Object.hasOwn(guidance, slot) && guidance[slot] === instruction) return true;
  const dot = slot.lastIndexOf('.');
  if (dot <= 0) return false;
  const suffix = slot.slice(dot + 1);
  const byKind = scenarioKindInsightGuidance[scenario];
  if (!byKind) return false;
  const allowedInstructions = new Set<string>(Object.values(byKind).flatMap(group =>
    group && Object.hasOwn(group, suffix) ? [group[suffix]] : []));
  if (scenario === 'quarterly-brief' && suffix === 'action') {
    allowedInstructions.add(scenarioInsightGuidance['quarterly-brief']!['vacancy-trend.action']);
  }
  return allowedInstructions.has(instruction);
}

export async function writeScenarioInsights(
  write: PitchWritingPort,
  scenario: PitchScenario,
  plan: PitchOutlinePlan,
  buildings: PitchBuilding[],
  factLedger = buildVerifiedFactLedger({ plan, buildings }),
  onlySlideId?: string,
) {
  const nonOffice = isNonOfficePitchScenario(scenario);
  const slots = resolveScenarioInsightSlots(scenario, plan.slides, onlySlideId);
  const topics = onlySlideId
    ? plan.slides.flatMap(slide => slide.id !== onlySlideId || slide.handoffEvidence || slide.aiEvidence || outlineEvidenceTopic(slide) ? [] : slide.customTopic ?? [])
    : plan.slides.flatMap(slide => slide.handoffEvidence || slide.aiEvidence || outlineEvidenceTopic(slide) ? [] : slide.customTopic ?? []);
  if (!slots.length && !topics.length) return;
  // Market observations are written separately from the exact chart series.
  const candidates = buildings.flatMap(({ name, submarket, grade, effectiveRent, vacancyRate, vacantArea, quarterLabel }) =>
    [name, submarket, grade, quarterLabel].some(value => {
      const safe = cleanPitchText(value ?? '');
      return safe.redactedContact || safe.privateMaterial;
    }) ? [] : [{ name, submarket, grade, effectiveRent, vacancyRate, vacantArea, quarterLabel }]);
  const placeholders: PitchPlaceholderMap = new Map();
  const related = [plan.prompt, pitchIntakeText(plan.intake)].join('\n');
  const redact = (value: string) => redactPitchForModel(value, !nonOffice, related, placeholders).text;
  const clientRequest = nonOffice
    ? collectPublicPitchPageFacts({ plan, buildings: [], highlights: [] }, false)
      .map(({ label, value }) => label ? `${label}：${value}` : value).join('\n')
    : [plan.prompt, ...(plan.intake?.answers ?? []).map(({ id, value }) =>
      /^(?:focus:)?budget$/.test(id) ? `租赁预算：${value}` : value),
    ...(plan.intake?.materials ?? []).map(({ text }) => text)].map(redact).filter(Boolean).join('\n');
  const output = await Promise.resolve().then(() => write({ stage: 'insights', scenario, language: plan.language, tone: plan.tone, brief: JSON.stringify({
    scenario, guidance: nonOffice ? undefined : commercialAdvisory[scenario === 'landlord-leasing' ? 'leasing-agency' : scenario], clientRequest,
    candidates, factLedger: compactFactLedger(factLedger), slots: Object.fromEntries(slots), topics: topics.map(redact).filter(Boolean),
  }) })).catch(() => undefined);
  const record = output && typeof output === 'object' ? output as Record<string, unknown> : {};
  const insights = record.insights && typeof record.insights === 'object' && !Array.isArray(record.insights)
    ? record.insights as Record<string, unknown> : {};
  const actions = Array.isArray(output) ? output : Array.isArray(record.actions) ? record.actions : [];
  const boundary = { language: plan.language, propertyEvidence: publicPitchModelText(clientRequest, !nonOffice),
    factLedger, requireCalculatedCost: !nonOffice };
  const marketUsesByCopy = new Map<string, PitchMarketUse[]>();
  const accept = (input: unknown, max: number) => {
    if (typeof input !== 'string') return;
    const publicCopy = verifiedAdvisoryCopy(restorePitchPlaceholders(input), max, boundary);
    if (!publicCopy) return;
    const restored = restorePitchPlaceholders(input, placeholders);
    if (restored !== publicCopy.text) {
      const safe = cleanPitchText(restored);
      if (restored.length > max || safe.privateMaterial || safe.redactedContact) return;
    }
    marketUsesByCopy.set(restored, publicCopy.marketUses);
    return restored;
  };
  const copy = new Map(slots.flatMap(([key]) => {
    const value = accept(insights[key], key.endsWith('.summary') ? 48 : key.endsWith('.subtitle') ? 56 : 82);
    return value && (!nonOffice || !officePitchContent.test(value)) ? [[key, value] as const] : [];
  }));
  return { copy, fallback: !output, actions: actions.map(action => accept(action, 82)), marketUsesByCopy };
}

export function pairedMarketObservation(market: PitchMarketSnapshot | undefined, chart: PitchChart, language?: PitchLanguage,
  record?: RecordPitchMarketUse) {
  const direction = (delta: number, en = false) => delta > 0 ? (en ? 'rose' : '上行')
    : delta < 0 ? (en ? 'fell' : '下行') : (en ? 'held steady' : '持平');
  for (const { name } of chart.series) {
    const rent = market?.series.find(row => row.name === name && (row.metric ?? 'rent') === 'rent');
    const vacancy = market?.series.find(row => row.name === name && row.metric === 'vacancy');
    if (!rent || !vacancy) continue;
    const [start, end] = chart.categories.filter(period =>
      rent.categories.includes(period) && vacancy.categories.includes(period)).slice(-2);
    if (!start || !end) continue;
    const change = (row: typeof rent) => row.values[row.categories.indexOf(end)] - row.values[row.categories.indexOf(start)];
    for (const metric of ['rent', 'vacancy'] as const) record?.({ name, metric, periods: [start, end] });
    return pitchCopy(language, `${name}（${start} 至 ${end}）净有效租金${direction(change(rent))}、空置率${direction(change(vacancy))}`,
      `${localizedTerm(name, 'en')} (${start}–${end}): effective rent ${direction(change(rent), true)}; vacancy ${direction(change(vacancy), true)}`);
  }
}
