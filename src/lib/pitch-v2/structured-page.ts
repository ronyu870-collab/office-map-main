import { fitsLayout, layoutLimits, type ClassicLayout } from '../shared-intelligence/design/spec';
import { isBuildingProfile } from './editorial-visuals';
import { z } from 'zod';
import { groundPitchChart, groundPitchMatrix, groundPitchMetric, groundPitchTextFact, pitchGroundingTables, pitchTableFacts } from './chart-grounding';
import { groundedDocumentCopy, hasUngroundedPitchRule, repairPitchSentences, verifiedAdvisoryCopy } from './copy-guard';
import { groundPitchFunnel, type VerifiedFactLedger } from './fact-ledger';
import { cleanPitchText } from './intake';
import { layoutGuide } from './layout-catalog';
import { type PitchLanguage } from './locale';
import type { PitchMarketUse } from './market-request';
import { publicPitchModelText } from './model-input';
import { consultingDiagramInputSchema, isConsultingDiagramKind, pitchChartSchema, pitchSlideSchema, slideKindSchema, type PitchChart, type PitchSlide, type SlideKind } from './types';
import { consultingTable } from './consulting-source';
import { hasConsultingDiagramOverflow } from './visual-audit';

export const pitchBoundedCopy = (max: number) => z.preprocess(value => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text.length <= max || text.length > max * 1.25 + 8) return text;
  const compact = text.replace(/(?:^|(?<=[。；;]))\s*(?:值得注意的是|需要说明的是|综上所述)[，,：:\s]*/gu, '')
    .replace(/[ \t]{2,}/g, ' ').replace(/[。；;]+$/, '');
  if (compact.length <= max) return compact;
  const split = [...compact.matchAll(/[。！？；;](?=.)/gu)].findLast(match => match.index >= max * .72 && match.index <= max);
  if (split && !/[\p{N}¥$€£%]|不得|必须|禁止|至少|至多|上限|下限|LEED|认证|保密|REDACTED/iu.test(compact.slice(split.index + 1))) {
    return compact.slice(0, split.index).trim();
  }
  return compact;
}, z.string().trim().min(1).max(max));
const copy = pitchBoundedCopy;
const short = copy(64);
const text = copy(280);
const note = z.object({ heading: short, body: text });
const fact = z.object({ label: short, value: short });
const metric = fact.extend({ detail: text.optional(), delta: short.optional() });
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).max(max).optional();
const amount = z.object({ label: short, value: z.number() });

export const structuredPageFields = {
  kind: slideKindSchema.optional(), variant: short.optional(), title: copy(100).optional(), subtitle: text.optional(),
  speakerNotes: copy(1400).optional(), verdict: text.optional(), conclusion: text.optional(), recommendation: text.optional(),
  metrics: list(metric, 4), points: list(note, 6), sections: list(note, 4), insights: list(note, 3),
  rationale: list(note, 3), actions: list(note.extend({ tag: short.optional() }), 4),
  chart: pitchChartSchema.optional(),
  diagram: consultingDiagramInputSchema.optional(),
  pillars: list(note.extend({ stat: short.optional() }), 3),
  matrix: z.object({
    dimensions: z.array(z.object({ label: short, weight: z.number() })).max(6),
    options: z.array(z.object({ name: short, scores: z.array(z.number()).max(6) })).max(4),
  }).optional(),
  scenarios: list(z.object({ name: short, headline: text, metric: short, benefits: z.array(text).max(3),
    considerations: z.array(text).max(3), timing: short.optional() }), 3),
  criteria: list(z.object({ label: short, values: z.array(short).max(3) }), 5),
  milestones: list(note.extend({ period: short }), 6), periods: list(short, 6),
  streams: list(z.object({ name: short, owner: short.optional(), tasks: z.array(z.object({
    label: short, start: z.number().int(), span: z.number().int(), milestone: z.boolean().optional(),
  })).max(3) }), 4),
  checkpoint: fact.optional(),
  members: list(z.object({ name: short, title: short, roleTag: short, experience: text,
    credentials: z.array(short).max(2), lead: z.literal(true).optional() }), 4),
  client: short.optional(), challenge: text.optional(), strategy: text.optional(), outcome: text.optional(),
  facts: list(fact, 6),
  projectName: short.optional(), positioning: text.optional(), specs: list(fact, 4),
  highlights: list(note.extend({ metric: short.optional() }), 4),
  demands: list(z.object({ need: text, response: text }), 4),
  clientContext: text.optional(), commitment: text.optional(),
  basis: text.optional(), totalLabel: short.optional(), totalValue: short.optional(),
  rows: list(z.object({ stage: short, deliverable: text, fee: short, trigger: text }), 5),
  commitments: list(note, 3),
  unit: short.optional(), start: amount.optional(), adjustments: list(amount, 5),
  endLabel: short.optional(), endValue: z.number().optional(), budget: z.number().optional(),
};

type StructuredCopy = z.infer<z.ZodObject<typeof structuredPageFields>>;
type Boundary = {
  ledger: VerifiedFactLedger;
  allowOfficeTerms?: boolean; sources: readonly string[]; language?: PitchLanguage; internal?: boolean;
};
const freeCopyKinds = new Set<SlideKind>(['cover', 'executive-summary', 'key-points', 'freeform', 'timeline', 'kpi-showcase',
  'chart-insight', 'decision-matrix', 'scenario-options', 'workstream-roadmap', 'cost-waterfall',
  'team-roster', 'case-study', 'project-highlights', 'value-proposition', 'fee-structure']);
export const acceptsStructuredPage = (kind: SlideKind) => freeCopyKinds.has(kind) || isConsultingDiagramKind(kind);

const numericCopy = /\p{N}|[¥$€£]|[零一二两三四五六七八九十百千万亿]+\s*(?:万|亿|元|人|项|份)/u;
const placeholderCopy = /^(?:[-–—]+|待补充|待核验|待确认|to confirm|tbd|n\/?a)$/iu;
const textEntries = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object'
  ? Object.values(value).flatMap(textEntries) : [];

function checkedRoadmap(page: Extract<PitchSlide, { kind: 'workstream-roadmap' }>, tables: ReturnType<typeof pitchGroundingTables>, sources: readonly string[]) {
  if (new Set(page.periods).size !== page.periods.length) return false;
  const matrices = tables.flatMap(table => {
    const parsed = consultingTable(page.title, { kind: 'table', ...table }, 'zh');
    return parsed && 'streams' in parsed && parsed.streams ? [parsed] : [];
  });
  if (matrices.length) return matrices.some(matrix => matrix.periods?.length === page.periods.length
    && matrix.periods.every((period, index) => period === page.periods[index])
    && page.streams.every(stream => matrix.streams?.some(record => record.name === stream.name
      && (!stream.owner || record.owner === stream.owner) && stream.tasks.every(task => record.tasks.some(original =>
        original.label === task.label && original.start === task.start && original.span === task.span
        && Boolean(original.milestone) === Boolean(task.milestone))))));
  return page.streams.every(({ name, owner, tasks }) => (!owner || tables.some(table => table.rows.some(row => row.includes(name) && row.includes(owner)))
    || sources.some(source => source.split('\n').some(line => line.includes(name) && line.includes(owner)))) && tasks.every(({ label, start, span, milestone }) => {
    const first = page.periods[start];
    const last = page.periods[start + span - 1];
    if (!first || !last || milestone && span !== 1) return false;
    const records = tables.flatMap(({ headers, rows }) => {
      const owner = headers.findIndex(header => /^(?:条线|工作流|负责组|团队|workstream|team)$/i.test(header));
      const task = headers.findIndex(header => /^(?:任务|事项|task|activity)$/i.test(header));
      const begins = headers.findIndex(header => /^(?:开始|起始|开始时间|开始日期|start(?: date)?)$/i.test(header));
      const ends = headers.findIndex(header => /^(?:结束|完成时间|结束时间|结束日期|end(?: date)?)$/i.test(header));
      const mark = headers.findIndex(header => /^(?:里程碑|milestone)$/i.test(header));
      return rows.filter(row => (owner < 0 ? row.includes(name) : row[owner] === name)
        && (task < 0 ? row.includes(label) : row[task] === label))
        .map(row => ({ row, begins, ends, mark, periodColumn: headers.indexOf(first) }));
    });
    const scheduled = records.filter(({ begins, ends }) => begins >= 0 || ends >= 0);
    const matchesMilestone = (row: string[], mark: number) => !milestone || mark >= 0 && /^(?:是|yes|true)$/i.test(row[mark]);
    if (scheduled.length) return scheduled.every(({ row, begins, ends, mark }) =>
      matchesMilestone(row, mark) && (begins < 0 ? span === 1 : row[begins] === first)
      && (ends < 0 ? span === 1 : row[ends] === last));
    if (records.length) return span === 1 && records.some(({ row, mark, periodColumn }) =>
      matchesMilestone(row, mark) && (row.includes(first) || row[periodColumn] === label));
    return span === 1 && !milestone && sources.some(source => source.split(/\r?\n/).some(line =>
      !/[|\t]/.test(line) && [name, label, first].every(part => line.includes(part))));
  }));
}

export function buildStructuredPage(copy: StructuredCopy, base: { id: string; kind: SlideKind; variant: string; title: string; subtitle?: string },
  boundary: Boundary) {
  if (!acceptsStructuredPage(base.kind) || copy.kind && copy.kind !== base.kind || copy.variant && copy.variant !== base.variant) return;
  const { ledger, sources, language } = boundary;
  const tables = pitchGroundingTables(sources, ledger.office);
  const scoped = { ...ledger, facts: [...ledger.facts, ...pitchTableFacts(tables)] };
  const evidence = sources.join('\n');
  const used: PitchMarketUse[] = [];
  const market = (facts: VerifiedFactLedger['facts']) => {
    for (const fact of facts) if (fact.marketUse) used.push(fact.marketUse);
  };
  function safe(text: string) {
    const clean = cleanPitchText(text);
    return !placeholderCopy.test(text) && !clean.privateMaterial && !clean.redactedContact
      && !/\{\{REDACTED_/i.test(text) && publicPitchModelText(text, ledger.office) === text
      && !(ledger.office && hasUngroundedPitchRule(text, evidence))
      && !(language === 'en' && /\p{Script=Han}/u.test(text));
  }
  function verified(text: string) {
    if (!safe(text)) return false;
    if (ledger.office) {
      return text.split(/\r?\n/).every(line => {
        const result = verifiedAdvisoryCopy(line, 1400, { language, factLedger: scoped, propertyEvidence: evidence, requireCalculatedCost: true });
        if (!result) return false;
        used.push(...result.marketUses);
        return true;
      });
    }
    return groundedDocumentCopy(text, evidence, language, { factLedger: scoped, allowOfficeTerms: boundary.allowOfficeTerms });
  }
  const repair = (text: string) => repairPitchSentences(text, evidence, verified);
  copy = { ...copy };
  for (const key of ['points', 'sections', 'insights', 'rationale', 'actions'] as const) {
    const items = copy[key];
    if (!items) continue;
    const revised = items.flatMap(item => {
      const body = repair(item.body);
      const heading = repair(item.heading);
      return body && heading ? [{ ...item, heading, body }] : [];
    });
    copy[key] = revised;
  }
  for (const key of ['title', 'subtitle', 'speakerNotes', 'recommendation', 'verdict', 'conclusion'] as const) {
    const value = copy[key];
    if (value) copy[key] = repair(value);
  }
  const title = copy.title ?? base.title;
  const chars = layoutGuide(base.kind).charsPerSlot;
  const units = (value: string) => [...value].reduce((size, char) => size + (/\p{Script=Han}/u.test(char) ? 1 : .53), 0);
  if (copy.title && units(copy.title) > Math.max(30, chars) || copy.subtitle && units(copy.subtitle) > chars * 2) return;
  const metrics = copy.metrics ?? [];
  const rationale = copy.rationale ?? copy.points ?? [];
  const actions = copy.actions ?? [];
  const missing = [!metrics.length && ['指标', 'metrics'], !rationale.length && ['依据', 'evidence'],
    !actions.length && ['后续动作', 'follow-up actions']].filter(item => item !== false);
  if (base.kind === 'executive-summary' && missing.length > 1) return;
  const normalized = { ...copy,
    ...(base.kind === 'executive-summary' && { verdict: copy.verdict ?? copy.conclusion, metrics, rationale, actions,
      partialEvidence: metrics.length < 2 || rationale.length < 2 || !actions.length ? true : undefined }),
    ...(['decision-matrix', 'kpi-showcase'].includes(base.kind) && { conclusion: copy.conclusion ?? copy.verdict }) };
  const parsed = pitchSlideSchema.safeParse({ ...normalized, ...base, title, sourcePageIds: undefined, subtitle: copy.subtitle ?? base.subtitle });
  if (!parsed.success) return;
  if (parsed.data.kind === 'process-flow' && (parsed.data.diagram.startAt ?? 1) > 1) return;
  const page = parsed.data;
  if (Object.hasOwn(layoutLimits, page.kind)) {
    const kind = page.kind as ClassicLayout;
    const notes = (items: { body: string }[]) => items.map(item => item.body);
    const facts = (items: { value: string }[]) => items.map(item => item.value);
    const groups: string[][] = [];
    let rows = 0, columns = 0;
    switch (page.kind) {
      case 'cover': groups.push([page.recommendation]); break;
      case 'agenda': groups.push(page.items.map(item => item.title)); break;
      case 'executive-summary': groups.push(notes(page.rationale), notes(page.actions), facts(page.metrics)); break;
      case 'key-points': groups.push(notes(page.points)); break;
      case 'chart-insight':
        groups.push(notes(page.insights));
        rows = page.chart.categories.length; columns = page.chart.series.length + 1; break;
      case 'spotlight': groups.push(notes(page.highlights), facts(page.facts)); break;
      case 'comparison':
        rows = page.options.length; columns = page.columns.length + 1;
        groups.push(page.columns.map(column => column.label)); break;
      case 'cost-model': rows = page.candidates.length; break;
      case 'cost-waterfall': groups.push(notes(page.actions), page.adjustments.map(item => item.label)); break;
      case 'timeline': groups.push(notes(page.milestones)); break;
      case 'freeform': groups.push(notes(page.sections)); break;
      case 'closing-contact': groups.push(facts(page.contacts)); break;
    }
    if (!fitsLayout(kind, title, [], rows, columns) || groups.some(group => !fitsLayout(kind, title, group))) return;
  }
  if (page.kind === 'project-highlights' && !ledger.propertyNames.includes(page.projectName)
    && !isBuildingProfile(page.projectName, title)) return;
  if (page.kind === 'freeform' && (page.variant === 'decision-hero' && page.sections.length !== 1
    || page.variant === 'photo-essay' && page.sections.length < 3
    || page.variant === 'photo-comparison' && ![2, 3].includes(page.sections.length))) return;
  if (page.kind === 'key-points' && page.variant === 'open-columns' && page.points.length !== 3) return;
  const { kind, speakerNotes } = page;
  const fields: Record<string, unknown> = { ...page };
  for (const key of ['id', 'kind', 'variant', 'title', 'subtitle', 'speakerNotes']) delete fields[key];
  if (copy.title && !verified(copy.title) || copy.subtitle && !verified(copy.subtitle) || speakerNotes && !verified(speakerNotes)) return;
  function checkedChart(chart: PitchChart) {
    const checked = pitchChartSchema.safeParse(chart);
    if (!checked.success || !textEntries(chart).every(safe)) return false;
    const labelBudget = chart.type === 'horizontal-bar' || chart.type === 'donut' ? 18
      : Math.min(18, Math.floor((base.variant === 'wide-chart' ? 57 : 35) / chart.categories.length));
    if (chart.categories.some(label => units(label) > labelBudget)
      || chart.series.some(series => units(series.name) > 25)) return false;
    const matches = groundPitchChart(checked.data, ledger, tables);
    if (!matches) return false;
    market(matches);
    return true;
  }
  if (kind === 'chart-insight' || kind === 'cost-waterfall') {
    const chart: PitchChart = kind === 'chart-insight' ? page.chart : {
      type: 'waterfall', unit: page.unit, categories: [page.start.label, ...page.adjustments.map(item => item.label), page.endLabel],
      series: [{ name: page.unit, values: [page.start.value, ...page.adjustments.map(item => item.value), copy.endValue ?? NaN] }],
      budget: page.budget,
    };
    if (kind === 'cost-waterfall' && !checkedChart(chart)) {
      // The cost bridge has no legend, so use the exact source column as its series name.
      const columnNames = tables.flatMap(table => table.headers.slice(1).map(column => column.replace(/\s*[（(][^()（）]+[)）]$/u, '')));
      if (!columnNames.some(name => checkedChart({ ...chart, series: [{ ...chart.series[0], name }] }))) return;
    } else if (kind === 'chart-insight' && !checkedChart(chart)) return;
    for (const key of ['chart', 'unit', 'start', 'adjustments', 'endLabel', 'budget']) delete fields[key];
  }
  if (kind === 'decision-matrix' && page.matrix) {
    if (!textEntries(page.matrix).every(safe) || !groundPitchMatrix(page.matrix, tables, ledger)) return;
    delete fields.matrix;
  }
  if (kind === 'funnel-stages') {
    const matched = groundPitchFunnel(page.diagram, ledger, tables);
    if (!matched) return;
    market(matched);
  }
  if (isConsultingDiagramKind(kind) && hasConsultingDiagramOverflow(page, language)) return;
  if (kind === 'workstream-roadmap') {
    if (!textEntries(page.streams).concat(page.periods).every(safe) || !checkedRoadmap(page, tables, sources)) return;
    delete fields.streams;
    delete fields.periods;
  }
  for (const key of ['metrics', 'facts', 'specs', 'checkpoint'] as const) {
    if (!fields[key]) continue;
    const entries = fields[key] as z.infer<typeof metric>[] | z.infer<typeof metric>;
    for (const { label, value, delta, detail } of Array.isArray(entries) ? entries : [entries]) {
      if (!safe(label) || !safe(value) || delta && !verified(`${label} ${delta}`) || detail && !verified(detail)) return;
      if (numericCopy.test(value)) {
        const exact = groundPitchMetric(label, value, ledger, tables);
        if (!exact && (!verified(label) || !verified(`${label}：${value}`))) return;
        const reference = verifiedAdvisoryCopy(`${label} ${value}`, 160, { language, factLedger: scoped, propertyEvidence: evidence });
        if (reference) used.push(...reference.marketUses);
        market(ledger.facts.filter(fact => label.includes(fact.label) && value === fact.value
          && (!fact.subject || label.includes(fact.subject))));
      } else if (!groundPitchTextFact(label, value, ledger, tables, sources)) return;
    }
    delete fields[key];
  }
  for (const name of [kind === 'team-roster' && page.members.map(member => member.name), kind === 'scenario-options' && page.scenarios.map(option => option.name),
    kind === 'case-study' && [page.client], kind === 'project-highlights' && [page.projectName]].flatMap(names => names || [])) {
    if (!safe(name) || !evidence.includes(name) && !scoped.propertyNames.includes(name)
      && !scoped.facts.some(fact => fact.subject === name || fact.value === name)) return;
  }
  const prose = textEntries(fields);
  if (prose.some(text => units(text) > Math.max(55, chars * 2.5) || !verified(text))) return;
  return { page, marketUses: [...new Map(used.map(use => [JSON.stringify(use), use])).values()] };
}
