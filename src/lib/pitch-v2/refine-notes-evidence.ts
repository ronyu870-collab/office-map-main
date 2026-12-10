import { groundPitchChart } from './chart-grounding';
import type { VerifiedFactLedger, VerifiedPitchFact } from './fact-ledger';
import type { PitchLanguage } from './locale';
import { localizedTerm } from './localized-copy';
import { requestedPitchQuarter } from './market-request';
import { publicPitchModelText } from './model-input';
import type { PitchSlide } from './types';

const key = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
const supportedMetrics = [
  ['净有效租金', 'Net effective rent', '元/㎡/月', 'RMB/m²/mo', ['Eff. rent', 'Effective rent']],
  ['空置率', 'Vacancy rate', '%', '%', ['Vacancy']],
  ['季度总面积', 'Quarterly total area', '㎡', 'm²', ['总面积', 'Total area', '总面积 / Total area']],
  ['季度空置面积', 'Quarterly vacant area', '㎡', 'm²', ['空置面积', 'Vacant area', '空置 / Vacant area']],
  ['业主报价', 'Asking rent', '元/㎡/天', 'RMB/m²/day', ['日租金', 'Daily rent']],
  ['物业费', 'Management fee', '元/㎡/月', 'RMB/m²/mo', ['Mgmt fee']],
  ['建成年份', 'Completion year', '年', '', []],
] as const;
const comparisonKeys: Readonly<Record<string, string>> = { area: '季度总面积', rent: '净有效租金', vacancy: '空置率' };

type VisibleValue = { subject: string; label: string; value: string | number; period?: string; metric?: string; rounded?: boolean };

export function isReadOnlyNotePage(slide: PitchSlide) {
  return ['comparison', 'property-gallery', 'dual-showcase', 'chart-insight', 'cost-model', 'spotlight'].includes(slide.kind);
}

function displayedValues(slide: PitchSlide): VisibleValue[] {
  const sourcePeriods = new Set((slide.sourceNote ?? '').match(/20\d{2}-Q[1-4]/gi) ?? []);
  const period = sourcePeriods.size > 1 ? undefined : requestedPitchQuarter(slide.sourceNote ?? '');
  switch (slide.kind) {
    case 'comparison': return slide.options.flatMap(({ name, values }) => slide.columns.filter(column => !column.commentary && Object.hasOwn(comparisonKeys, column.key))
      .flatMap(({ key: field, label }) => values[field] === undefined ? [] : [{ subject: name, label, value: values[field], metric: comparisonKeys[field],
        period: typeof values.quarter === 'string' ? values.quarter : undefined, rounded: true }]));
    case 'property-gallery': case 'dual-showcase': return slide.properties.flatMap(({ name, facts }) => facts.map(({ label, value }) =>
      ({ subject: name, label, value, period, rounded: true })));
    case 'spotlight': return slide.facts.map(({ label, value }) => ({ subject: slide.buildingName, label, value, period, rounded: true }));
    case 'cost-model': return slide.variant === 'assumption-ledger' ? slide.candidates.flatMap(candidate => [
      { subject: candidate.buildingName, label: '业主报价', value: candidate.quoteRentPerSqmDay, period, rounded: true },
      { subject: candidate.buildingName, label: '物业费', value: candidate.managementFeePerSqmMonth, period, rounded: true },
    ]) : [];
    default: return [];
  }
}

export function noteBuildingPeriods(slides: readonly PitchSlide[]) {
  const periods = new Map<string, Set<string>>();
  for (const { subject, period } of slides.flatMap(displayedValues)) {
    if (!period || !/^20\d{2}-Q[1-4]$/i.test(period)) continue;
    const name = key(subject);
    const known = periods.get(name) ?? new Set<string>();
    known.add(period.toUpperCase());
    periods.set(name, known);
  }
  return periods;
}

export function noteBuildingNameKey(name: string, language?: PitchLanguage) {
  return key(localizedTerm(name, language, 'name'));
}

function amount(input: string | number) {
  const match = /^(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(.*)$/u.exec(String(input).normalize('NFKC').trim());
  if (match) return { value: Number(match[1].replaceAll(',', '')), unit: key(match[2]) };
}

function displayedMetric(fact: VerifiedPitchFact, label: string, expected?: string) {
  const metric = supportedMetrics.find(([zh, en]) => [zh, en].some(name => key(name) === key(fact.label)));
  if (!metric || expected && metric[0] !== expected) return;
  const [zh, en, zhUnit, enUnit, aliases] = metric;
  const units = [zhUnit, enUnit].filter(Boolean);
  const canonical = (language?: PitchLanguage) => [localizedTerm(zh, language), localizedTerm(`${zh}（${zhUnit}）`, language)];
  const labels = [zh, en, ...aliases, ...canonical('zh'), ...canonical('en'), ...canonical('bilingual'), `${en} (${enUnit})`];
  if (labels.some(name => key(name) === key(label))) return units.map(key);
}

function matchingValue(fact: VerifiedPitchFact, visible: VisibleValue, language?: PitchLanguage) {
  if (!fact.subject || key(visible.subject) !== key(fact.subject) && key(visible.subject) !== noteBuildingNameKey(fact.subject, language)
    || visible.period !== undefined && key(visible.period) !== key(fact.period ?? '')) return;
  const units = displayedMetric(fact, visible.label, visible.metric);
  const shown = amount(visible.value), original = amount(fact.value);
  if (!units || !original || !shown || shown.unit && !units.includes(shown.unit)) return;
  if (shown.value === original.value) return fact;
  if (visible.rounded && shown.value === Number(original.value.toFixed(2))) {
    return { ...fact, value: fact.value.replace(/^\d+(?:\.\d+)?/, String(shown.value)) };
  }
}

function visibleChartFacts(slide: Extract<PitchSlide, { kind: 'chart-insight' }>, ledger: VerifiedFactLedger, language?: PitchLanguage) {
  const { chart } = slide;
  const ground = groundPitchChart(chart, ledger);
  if (ground?.length) return ground;
  // The Studio's generated trend uses the market name as a series and includes the metric in the axis unit.
  return chart.series.flatMap(series => chart.categories.flatMap((period, index) => ledger.facts.filter(fact =>
    fact.marketUse && fact.source === 'market' && fact.period === period
    && [fact.subject, fact.marketUse.name, localizedTerm(fact.marketUse.name, language, 'name')].some(name => name && key(name) === key(series.name))
    && displayedMetric(fact, chart.unit) && amount(fact.value)?.value === Number(series.values[index].toFixed(8)))));
}

export function notePageLedger(slide: PitchSlide, authorized: VerifiedFactLedger | undefined, language?: PitchLanguage): VerifiedFactLedger {
  const facts = (authorized?.facts ?? []).filter(fact => fact.modelAllowed !== false
    && [fact.label, fact.value, fact.subject, fact.period].every(text => text === undefined || publicPitchModelText(text, true) === text));
  const visible = displayedValues(slide);
  const latest = new Map<string, string>();
  for (const fact of facts) {
    if (fact.source !== 'building' || !fact.subject || !fact.period) continue;
    if (fact.period > (latest.get(fact.subject) ?? '')) latest.set(fact.subject, fact.period);
  }
  const used = slide.kind === 'chart-insight' ? visibleChartFacts(slide, { facts, office: true, propertyNames: [] }, language)
    : facts.flatMap(fact => fact.source === 'building' ? visible.flatMap(value => value.period === undefined && fact.period && fact.subject
      && latest.get(fact.subject) !== fact.period ? [] : matchingValue(fact, value, language) ?? []) : []);
  const selected = [...new Map(used.map(fact => [fact.id, fact])).values()].slice(0, 32);
  return { facts: selected, propertyNames: [...new Set(selected.flatMap(fact => fact.subject ?? []))], office: true };
}
