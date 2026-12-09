import { briefNameKey, extractBriefMaterial, mergeBriefMaterials, type BriefMaterial } from './brief-material';
import { DAYS_PER_RENT_MONTH } from './cost-model';
import { pitchCopy, type PitchLanguage } from './locale';
import type { PlanPitchRequest, PitchMarketSnapshot } from './outline-types';
import { pitchIntent, selectPitchCandidates } from './planner';
import { matchesPitchMarketPeriod, pitchMarketRequest } from './market-request';
import { cleanPitchText, pitchIntakeText } from './intake';
import type { PitchBuilding, PitchDataPort } from './server-data';
import type { ResolvedPitchHandoff } from './server-handoff';

export type InterviewEvidence = {
  rows: PitchBuilding[];
  market?: PitchMarketSnapshot;
  sourceText: string;
  unavailable?: boolean;
  missingPins?: boolean;
  noMatch?: boolean;
};

const noEvidence: InterviewEvidence = { rows: [], sourceText: '' };

export function officeInterviewMaterial(text: string) {
  const material = extractBriefMaterial(text);
  const intent = pitchIntent(text);
  return mergeBriefMaterials([{
    markets: [], quotes: [],
    areaSqm: intent.minAreaSqm && intent.minAreaSqm <= 1_000_000 ? intent.minAreaSqm : undefined,
    termMonths: intent.assumedTerm ? undefined : intent.termMonths,
  }, material]);
}

export function filterInterviewMaterial(material?: BriefMaterial) {
  if (!material) return;
  const validLabel = (value: string) => {
    const sanitized = cleanPitchText(value);
    return sanitized.text && !sanitized.redactedContact && !sanitized.privateMaterial;
  };
  return { ...material, markets: material.markets.filter(validLabel), quotes: material.quotes.filter(quote => validLabel(quote.name)) };
}

export async function readOfficeInterviewEvidence(input: PlanPitchRequest, ports: PitchDataPort,
  text: string, material: BriefMaterial, signal: AbortSignal, resolvedHandoff?: ResolvedPitchHandoff | null): Promise<InterviewEvidence> {
  signal.throwIfAborted();
  const intent = pitchIntent(text, input.handoffSummary, input.scenario, true);
  const citywide = /全市|北京市场|北京(?:写字楼|商办)|citywide|Beijing (?:office|market)/i.test(text);
  const marketSpecified = input.handoff?.source.kind === 'submarket' || material.markets.length > 0
    || intent.submarkets.length > 0 && !intent.quarterlyBrief || /(?:商圈|子市场)\s*[:：]|market scope/i.test(text) || citywide;
  const submarkets = input.handoff?.source.kind === 'submarket' ? [input.handoff.source.key]
    : [...new Set([...intent.submarkets, ...material.markets])].slice(0, 8);
  intent.submarkets = submarkets;
  const netBudget = material.rentBudget ?? (material.monthlyBudget && material.areaSqm
    ? material.monthlyBudget / material.areaSqm : undefined);
  intent.scope = {
    ...(submarkets.length && { submarkets }),
    ...(material.areaSqm && { minAreaSqm: material.areaSqm }),
    ...(netBudget && { maxRentPerMonth: netBudget }),
  };
  if ((input.handoff || input.projectId) && !ports.readHandoff) return { ...noEvidence, unavailable: true };
  const [handoff, ai] = await Promise.all([
    resolvedHandoff !== undefined ? resolvedHandoff : (input.handoff || input.projectId ? ports.readHandoff?.(input) : undefined),
    input.aiEvidence && ports.readAiReference(input.aiEvidence),
  ]);
  signal.throwIfAborted();
  const pins = [...new Set([...(input.pinnedBuildingIds ?? []), ...(handoff?.buildingIds ?? []), ...(ai?.buildingIds ?? [])])].slice(0, 20);
  const period = handoff?.period ?? input.handoff?.period;
  const name = intent.named ?? material.quotes[0]?.name
    ?? /(?:楼宇名称|项目名称|物业名称|building name|property name|subject property)\s*[:：]\s*([^\n，,。；;]{2,100})/i.exec(text)?.[1]?.trim();
  const sourceText = [handoff?.brief, ai?.brief].filter(Boolean).join('\n');
  if (intent.quarterlyBrief) {
    const request = pitchMarketRequest([pitchIntakeText(input.intake), text].join('\n'), submarkets, period,
      input.handoff?.source.kind === 'submarket' ? input.handoff.source.key : undefined);
    if (!marketSpecified && !request.period && !request.submarkets.length) return { ...noEvidence, sourceText };
    const returned = matchesPitchMarketPeriod(await ports.getMarketTrends(request.submarkets, request.period), request.period);
    const targets = new Set(request.submarkets.map(briefNameKey));
    const market = !targets.size || returned?.series.some(series => targets.has(briefNameKey(series.name))) ? returned : undefined;
    return { ...noEvidence, sourceText, market, noMatch: !market };
  }
  if (!pins.length && !name && !Object.keys(intent.scope).length) return { ...noEvidence, sourceText };
  intent.named = name;
  const { selected, missingPins } = await selectPitchCandidates({ ...input, pinnedBuildingIds: pins }, ports, intent, period, handoff?.periods);
  return { rows: selected, sourceText, noMatch: !selected.length, missingPins };
}

type Text = readonly [string, string];
type Source = { name: string; material: BriefMaterial };
const different = (left: number, right: number) => Math.abs(left - right) > 0.01;

export function interviewConflictNotices(sources: Source[], rows: PitchBuilding[], language: PitchLanguage) {
  const conflicts = new Map<string, string>();
  const number = new Intl.NumberFormat(language === 'zh' ? 'zh-CN' : 'en', { maximumFractionDigits: 2 });
  const tr = (copy: Text) => pitchCopy(language, ...copy);
  function compare(key: string, available: { from: string; value: number | null | undefined }[], units: Text) {
    const unique = new Set<string>();
    const values = available.filter((entry): entry is { from: string; value: number } => {
      if (entry.value == null) return false;
      const id = `${entry.from} · ${number.format(entry.value)}`;
      if (unique.has(id)) return false;
      unique.add(id);
      return true;
    });
    if (values.length < 2 || !values.slice(1).some(item => different(item.value, values[0].value))) return;
    conflicts.set(key, values.slice(0, 4).map(({ from, value }) => `${from.slice(0, 72)} · ${number.format(value)} ${tr(units)}`).join('  /  '));
  }
  const fields = {
    areaSqm: ['㎡', 'sqm'], termMonths: ['个月租期', 'months of lease term'],
    monthlyBudget: ['元/月预算', 'CNY/month budget'], rentBudget: ['元/㎡/月预算', 'CNY/sqm/month budget'],
  } as const;
  const suppliedTerms = new Set(sources.flatMap(({ material }) => material.termMonths ? [material.termMonths] : []));
  const commonTerm = suppliedTerms.size === 1 ? [...suppliedTerms][0] : undefined;
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    compare(key, sources.map(({ name, material }) => ({ from: name,
      value: key === 'monthlyBudget' && material.budgetInput?.period === 'term' && !material.termMonths && commonTerm
        ? material.budgetInput.amount / commonTerm : material[key] })), fields[key]);
  }

  const names = new Map<string, string>();
  for (const { material } of sources) for (const quote of material.quotes) {
    names.set(briefNameKey(quote.name), quote.name);
  }
  for (const [key, name] of names) {
    const inputs = sources.flatMap(({ name: from, material }) => material.quotes.filter(quote => briefNameKey(quote.name) === key)
      .map(quote => ({ ...quote, from })));
    const row = rows.find(row => briefNameKey(row.name) === key);
    const database = [tr(['楼宇库季度报价', 'Building database quarterly asking rent']), cleanPitchText(row?.quarterLabel ?? '').text].filter(Boolean).join(' ');
    compare(name + '-rent', [...inputs.map(quote => ({ from: quote.from, value: quote.dailyRent })),
      { from: database, value: row?.rentPerSqmDay }].map(entry => ({
      ...entry, value: entry.value == null ? entry.value : entry.value * DAYS_PER_RENT_MONTH,
    })), ['元/㎡/月报价', 'CNY/sqm/month asking rent']);
    compare(name + '-fee', [...inputs.map(quote => ({ from: quote.from, value: quote.managementFee })),
      { from: tr(['楼宇库物业费', 'Building database management fee']), value: row?.managementFee }], ['元/㎡/月物业费', 'CNY/sqm/month management fee']);
    compare(name + '-free', inputs.map(quote => ({ from: quote.from, value: quote.rentFreeMonths })), ['个月免租', 'months rent-free']);
  }
  return [...conflicts.values()].slice(0, 4);
}
