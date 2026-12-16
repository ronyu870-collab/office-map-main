import { reconcilePitchAttachments } from './attachment-facts';
import type { PitchRetrievedFact } from './evidence-contract';
import { leaseCostQuote } from './brief-material';
import { computeLeaseCostModel, hasConfirmedLeaseCostAssumptions } from './cost-model';
import { localizedTerm } from './localized-copy';
import { publicPitchModelText } from './model-input';
import type { PitchKnowledgeHighlight, PitchMarketSnapshot, PitchOutlinePlan } from './outline-types';
import { collectPublicPitchPageFacts, nonOfficePitchTableSource, pageFieldLabel } from './page-writing-evidence';
import { isNonOfficePitchScenario } from './scenarios';
import type { PitchBuilding } from './server-data';
import type { LeaseCostCandidate } from './types';
import type { PitchMarketUse } from './market-request';
import type { PitchLanguage } from './locale';
import { groundPitchChart, pitchGroundingTables } from './chart-grounding';
import type { ConsultingDiagramSlide } from './types';

type FactSource = 'brief' | 'building' | 'market' | 'comparison' | 'document' | 'retrieved';

export type VerifiedPitchFact = {
  id: string;
  source: FactSource;
  label: string;
  value: string;
  subject?: string;
  period?: string;
  reference?: string;
  citation?: string;
  modelAllowed?: boolean;
  marketUse?: PitchMarketUse;
  relativeTo?: { left: string; right: string; direction: 'higher' | 'lower'; symmetric: boolean };
};

export type VerifiedFactLedger = {
  facts: readonly VerifiedPitchFact[];
  propertyNames: readonly string[];
  office: boolean;
};

type LedgerInput = {
  plan?: PitchOutlinePlan;
  buildings?: readonly PitchBuilding[];
  market?: PitchMarketSnapshot;
  highlights?: readonly PitchKnowledgeHighlight[];
  sourceText?: string;
  retrievedFacts?: readonly PitchRetrievedFact[];
  language?: PitchLanguage;
};

type Fact = Omit<VerifiedPitchFact, 'id'>;

/** Verify the complete ordered series against one authorized dataset. */
export function groundPitchFunnel(diagram: Extract<ConsultingDiagramSlide, { kind: 'funnel-stages' }>['diagram'],
  ledger: VerifiedFactLedger, tables: ReturnType<typeof pitchGroundingTables>) {
  const { measure, nodes } = diagram;
  return measure ? groundPitchChart({
    type: 'horizontal-bar', categories: nodes.map(node => node.heading), unit: measure.unit,
    series: [{ name: measure.label, values: measure.values }],
  }, ledger, tables) : [];
}

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8, useGrouping: false });
const derivedNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

const isFiniteAmount = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value >= 0;

function factId(key: string) {
  let hash = BigInt('0xcbf29ce484222325');
  const prime = BigInt('0x100000001b3');
  for (let index = 0; index < key.length; index++) hash = BigInt.asUintN(64, (hash ^ BigInt(key.charCodeAt(index))) * prime);
  const stable = hash.toString(36).padStart(13, '0');
  return `fact-${stable.slice(0, 6)}-${stable.slice(6)}`;
}

export function buildVerifiedFactLedger({ plan, buildings = [], market, highlights = [], sourceText, retrievedFacts = [], language = plan?.language }: LedgerInput): VerifiedFactLedger {
  const office = plan ? !isNonOfficePitchScenario(plan.scenario) : Boolean(buildings.length || market || retrievedFacts.length);
  const clean = (value: string) => publicPitchModelText(value, office);
  const term = (zh: string, en: string) => language === 'en' ? en : zh;
  const currency = term('元', 'RMB');
  const rentUnit = term('元/㎡/月', 'RMB/m²/mo');
  const quoteUnit = term('元/㎡/天', 'RMB/m²/day');
  const names = new Set<string>();
  const facts: VerifiedPitchFact[] = [];
  const seen = new Set<string>();
  function add(fact: Fact) {
    const { label, value, subject, period } = fact;
    if (!value || ![label, value, subject, period].every(text => text === undefined || clean(text) === text)) return;
    const key = JSON.stringify([fact.source, label, value, subject, period]);
    if (seen.has(key)) return;
    seen.add(key);
    facts.push({ ...fact, id: factId(key) });
  }
  function comparison(label: string, value: number, unit: string, subject: string, period?: string,
    marketUse?: PitchMarketUse, relativeTo?: Fact['relativeTo']) {
    if (Number.isFinite(value)) add({ source: 'comparison', label, value: `${derivedNumber.format(value)}${unit === '%' ? '' : ' '}${unit}`, subject, period, marketUse, relativeTo });
  }

  if (office) {
    for (const row of buildings) {
      if (clean(row.name) !== row.name) continue;
      names.add(row.name);
      for (const [label, value, unit] of [
        [term('净有效租金', 'Net effective rent'), row.effectiveRent, rentUnit],
        [term('业主报价', 'Asking rent'), row.rentPerSqmDay, quoteUnit],
        [term('物业费', 'Management fee'), row.managementFee, rentUnit],
        [term('空置率', 'Vacancy rate'), row.vacancyRate == null ? undefined : row.vacancyRate * 100, '%'],
        [term('季度总面积', 'Quarterly total area'), row.totalArea, term('㎡', 'm²')],
        [term('季度空置面积', 'Quarterly vacant area'), row.vacantArea, term('㎡', 'm²')],
        [term('建成年份', 'Completion year'), row.completionYear, term('年', '')],
      ] as const) {
        if (isFiniteAmount(value)) add({ source: 'building', label, value: unit ? `${number.format(value)}${unit === '%' ? '' : ' '}${unit}` : number.format(value),
          subject: row.name, period: row.quarterLabel });
      }
    }

    for (const [key, label, unit] of [
      ['effectiveRent', term('净有效租金', 'Net effective rent'), rentUnit],
      ['rentPerSqmDay', term('业主报价', 'Asking rent'), quoteUnit],
    ] as const) {
      // Compare each authorized shortlist group on one quarterly basis and one rent definition.
      const groups = new Map<string, { name: string; rent: number }[]>();
      for (const row of buildings) {
        const rent = row[key];
        if (!row.quarterLabel || !names.has(row.name) || !isFiniteAmount(rent)) continue;
        const group = groups.get(row.quarterLabel) ?? [];
        group.push({ name: row.name, rent });
        groups.set(row.quarterLabel, group);
      }
      for (const [period, group] of groups) {
        if (group.length < 2) continue;
        const sorted = group.sort((a, b) => a.rent - b.rent || a.name.localeCompare(b.name, 'en'));
        const low = sorted[0];
        const high = sorted.at(-1)!;
        const subject = term(`${high.name} 对比 ${low.name}`, `${high.name} vs ${low.name}`);
        const pair = { left: high.name, right: low.name, direction: 'higher' as const };
        const spread = high.rent - low.rent;
        comparison(`${label} · ${term('同组最高与最低差额', 'High–low spread')}`, spread, unit, subject, period, undefined, { ...pair, symmetric: true });
        if (low.rent > 0) comparison(`${label} · ${term('最高较最低增幅', 'Premium to lowest')}`, spread / low.rent * 100, '%',
          subject, period, undefined, { ...pair, symmetric: false });
        if (high.rent > 0) comparison(`${label} · ${term('最低较最高折幅', 'Discount to highest')}`, spread / high.rent * 100, '%',
          term(`${low.name} 对比 ${high.name}`, `${low.name} vs ${high.name}`), period, undefined,
          { left: low.name, right: high.name, direction: 'lower', symmetric: false });
      }
    }

    const quarterIndex = (period: string) => {
      const match = /^(\d{4})-Q([1-4])$/i.exec(period);
      return match ? Number(match[1]) * 4 + Number(match[2]) : undefined;
    };
    for (const { name, metric = 'rent', categories, values } of market?.series ?? []) {
      const label = metric === 'rent' ? term('净有效租金', 'Net effective rent') : term('空置率', 'Vacancy rate');
      const subject = localizedTerm(name, language, 'submarket');
      const unit = metric === 'rent' ? rentUnit : '%';
      const observations = categories.flatMap((period, index) => isFiniteAmount(values[index])
        ? [{ period, value: values[index], quarter: quarterIndex(period) }] : []);
      for (const { period, value } of observations) {
        const amount = metric === 'vacancy' ? value * 100 : value;
        add({ source: 'market', label, subject, period, value: `${number.format(amount)}${unit === '%' ? '' : ' '}${unit}`,
          marketUse: { name, metric, periods: [period] } });
      }
      const end = observations.at(-1);
      if (!end || observations.length < 2) continue;
      const previous = observations.at(-2)!;
      const first = observations[0];
      const change = (start: typeof first, basis: string) => {
        const period = `${start.period} → ${end.period}`;
        const marketUse = { name, metric, periods: [start.period, end.period] };
        const delta = end.value - start.value;
        const direction = delta < 0 ? term('下降', 'decrease') : term('上升', 'increase');
        if (start.value > 0) comparison(`${label} · ${basis}${direction}`, Math.abs(delta / start.value * 100), '%', subject, period, marketUse);
        if (metric === 'vacancy') comparison(`${label} · ${basis}${direction}`, Math.abs(delta) * 100, term('个百分点', 'percentage points'), subject, period, marketUse);
      };
      if (end.quarter !== undefined && previous.quarter === end.quarter - 1) change(previous, term('环比', 'QoQ '));
      change(first, term('首末期', 'First-to-last '));
    }

    // Keep scenario defaults and partially sourced quotes out of the verified total.
    if (plan && hasConfirmedLeaseCostAssumptions(plan)) {
      const candidates = buildings.flatMap((row): LeaseCostCandidate[] => {
        if (!names.has(row.name)) return [];
        const quote = leaseCostQuote(row, plan.briefMaterial?.quotes);
        const { quoteRentPerSqmDay, managementFeePerSqmMonth } = quote;
        if (!isFiniteAmount(quoteRentPerSqmDay) || !isFiniteAmount(managementFeePerSqmMonth)) return [];
        return [{ ...quote, buildingName: row.name, submarket: row.submarket, quoteRentPerSqmDay, managementFeePerSqmMonth }];
      });
      if (candidates.length) {
        const { rows } = computeLeaseCostModel(plan.assumptions, candidates);
        const lowest = rows[0];
        const basis = term('按确认面积、租期及装修测算，缺免租按零，未计递增',
          'Confirmed area, term and fit-out; missing incentives at zero; before escalation');
        for (const row of rows) comparison(`${term('全租期成本', 'Full-term cost')} · ${basis}`, row.totalCost, currency, row.buildingName);
        // A spread cannot be verified when any candidate is using an estimated quote.
        for (const row of candidates.length === buildings.length ? rows.slice(1) : []) {
          const subject = term(`${row.buildingName} 对比 ${lowest.buildingName}`, `${row.buildingName} vs ${lowest.buildingName}`);
          const pair = { left: row.buildingName, right: lowest.buildingName, direction: 'higher' as const, symmetric: true };
          comparison(`${term('全租期成本差额', 'Full-term cost difference')} · ${basis}`, row.totalCost - lowest.totalCost,
            currency, subject, undefined, undefined, pair);
          if (language !== 'en') comparison(`全租期成本差额 · ${basis}`, row.differenceToLowestWan,
            '万元', subject, undefined, undefined, pair);
        }
      }
    }
  }

  if (office) for (const fact of retrievedFacts) {
    add({ source: 'retrieved', label: fact.label, value: fact.value, subject: fact.subject, period: fact.period,
      reference: fact.id, citation: fact.source, modelAllowed: fact.modelAllowed });
  }

  if (plan) {
    const merged = plan.documentMode !== 'faithful' && (plan.scenario === 'general-document' || plan.directorProfile || plan.documentMode === 'enrich' && plan.slides.some(page => /^(?:markdown-|document-)/.test(page.id)))
      ? reconcilePitchAttachments(plan.prompt, plan.intake?.materials ?? [], language, office) : undefined;
    // A regular business brief can contain an original KPI table alongside unrelated office data.
    const tables = !office && !merged && plan.documentMode !== 'faithful'
      ? reconcilePitchAttachments('', (plan.intake?.materials ?? []).map(material => ({
          ...material, text: nonOfficePitchTableSource(material.text),
        })).filter(material => material.text.trim()), language, false) : undefined;
    for (const fact of merged?.facts ?? tables?.facts ?? []) add(fact);
    const sourcePlan = merged ? { ...plan, prompt: merged.prompt,
      intake: plan.intake && { ...plan.intake, materials: merged.materials } } : plan;
    for (const fact of collectPublicPitchPageFacts({ plan: sourcePlan, buildings: office ? buildings : [], market: office ? market : undefined, highlights }, office)) {
      if (fact.field === 'focus' || fact.field === 'trend' && fact.marketUse) continue;
      if (fact.field === 'project' && clean(fact.value) === fact.value) names.add(fact.value);
      const source = fact.marketUse ? 'market' : fact.source.kind === 'building' || fact.source.kind === 'knowledge' ? 'building' : 'brief';
      add({ source, label: fact.label ?? pageFieldLabel(fact.field, language), value: fact.value,
        period: fact.period, marketUse: fact.marketUse, subject: fact.marketUse
          ? localizedTerm(fact.marketUse.name, language, 'submarket') : buildings.find(building => building.id === fact.buildingId)?.name });
    }
  }
  for (const value of clean(sourceText ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
    add({ source: 'document', label: term('原稿', 'Source document'), value });
  }
  const limits = { comparison: 55, market: 45, building: 65, brief: 45, document: 120, retrieved: 36 };
  return { facts: (Object.keys(limits) as FactSource[]).flatMap(source =>
    facts.filter(fact => fact.source === source).slice(0, limits[source])), propertyNames: [...names], office };
}

export function compactFactLedger(ledger: VerifiedFactLedger) {
  // Publish the same bounded fact set used by the model response guard.
  return ledger.facts.filter(fact => fact.modelAllowed !== false).map(({ id, source, label, value, subject, period }) => ({ id, source, label, value, subject, period }));
}
