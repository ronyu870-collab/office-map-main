import 'server-only';
import { readAiPitchEvidence } from '@/src/features/colliers-ai/server/pitchEvidence';
import { cellTextWithUnit } from '@/src/lib/intelligence/query/presentation';
import { cleanPitchText } from './intake';
import { resolvePitchScenario } from './scenarios';
import { pitchSlideSchema } from './types';
import { digest, type PitchContext } from '@/src/lib/pitch-shared/data/store';
import { readHandoffProject, reviewDataHandoff } from '@/src/lib/pitch-shared/data/handoff';
import type { PlanPitchRequest } from './outline-types';
import type { PitchSlide } from './types';
import { pitchCopy, type PitchLanguage } from './locale';

export type HandoffRequest = Pick<PlanPitchRequest, 'handoff' | 'projectId' | 'language'>;

export interface ResolvedPitchHandoff {
  buildingIds: string[];
  brief?: string;
  summary?: string;
  scenario?: 'site-selection' | 'landlord-leasing' | 'quarterly-brief';
  hasEconomics?: boolean;
  leaseInputs?: { areaSqm: number; termMonths: number };
  period?: string;
  periods?: Record<string, string>;
  pages: PitchSlide[];
  fingerprint?: string;
  language?: PitchLanguage;
}

function groups<T>(items: readonly T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

type AiRead = Awaited<ReturnType<typeof readAiPitchEvidence>>;
const units: Record<string,string> = { 'CNY/m2/month': '元/㎡/月', 'CNY/m2/day': '元/㎡/天', CNY: '元', ratio: '%', month: '个月', 'CNY/month': '元/月', m2: '㎡' };

export function projectPitchTurn(reads: AiRead[]): ResolvedPitchHandoff {
  const pages: PitchSlide[] = [];
  const ids = new Set<string>();
  const periods = new Set<string>();
  const question = cleanPitchText(reads[0].question ?? reads[0].conversationBrief ?? '').text;
  const summary = cleanPitchText(reads[0].summary ?? '').text;
  let hasEconomics = false;
  const leases = new Map<string, NonNullable<ResolvedPitchHandoff['leaseInputs']>>();
  for (const read of reads) {
    const { table, parameters } = read.result;
    const economics = read.tool === 'calculate_lease_economics';
    hasEconomics ||= economics;
    const { areaSqm, termMonths } = parameters;
    if (economics && typeof areaSqm === 'number' && typeof termMonths === 'number') {
      leases.set(JSON.stringify([areaSqm, termMonths]), { areaSqm, termMonths });
    }
    if (read.periodKey) periods.add(read.periodKey);
    const sourceNote = ['Colliers AI', read.periodLabel].filter(Boolean).join(' · ');
    const scope = parameters.scope;
    const scoped = scope && typeof scope === 'object' && 'buildingIds' in scope ? scope.buildingIds : undefined;
    for (const list of [parameters.buildingIds, scoped, table.rows.map(row => row.entityId)]) {
      if (Array.isArray(list)) for (const id of list) if (typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) ids.add(id);
    }
    const key = table.columns.find(col => col.key === 'name' || col.key === 'building')?.key ?? table.columns[0]?.key;
    const fields = table.columns.filter(col => col.key !== key);
    if (economics) {
      const order = ['paidRent', 'totalManagementFee', 'fitoutNet', 'totalTermCost'];
      fields.sort((a,b) => (order.indexOf(a.key) + 1 || 99) - (order.indexOf(b.key) + 1 || 99));
    }
    for (const group of groups(fields, 4)) for (const rows of groups(table.rows, 4)) {
      const columns = group.map(({ key, label, unit }) => ({ key, label: label + (unit ? '（' + (units[unit] ?? unit) + '）' : '') }));
      const options = rows.map(row => {
        const name = row.cells[key];
        return { name: name?.kind === 'text' ? name.value : name ? cellTextWithUnit(name, null) : '—',
          values: Object.fromEntries(group.map(({ key, unit }) => {
            const cell = row.cells[key];
            return [key, cell?.kind === 'number' ? Number((cell.value.numeric * (unit === 'ratio' ? 100 : 1)).toPrecision(15))
              : cell?.kind === 'text' ? cell.value : '—'];
          })) };
      });
      pages.push({ id: 'source', title: economics ? '全租期成本与测算条件' : '问答中的指标对比', kind: 'comparison',
        variant: 'matrix-table', columns, options, sourceNote, rowHeading: table.columns.find(col => col.key === key)?.label });
    }
    for (const graphic of read.charts?.length ? read.charts : read.chart ? [read.chart] : []) {
      const groupsByName = graphic.series?.length ? graphic.series : graphic.facets?.length ? graphic.facets : [{ label: graphic.yLabel, points: graphic.points }];
      for (const lines of groups(groupsByName, 4)) for (const [chunk, points] of groups(lines[0].points, 8).entries()) {
        const categories = points.map(point => point.label);
        const series = lines.map(line => ({ name: line.label, values: categories.map((label, i) => {
          const point = line.points[chunk * 8 + i];
          return point?.label === label ? point.y : line.points.find(item => item.label === label)?.y;
        }) }));
        if (series.some(line => line.values.some(value => value == null))) continue;
        if (!['bar', 'line', 'faceted_line'].includes(graphic.kind)) continue;
        pages.push({ id: 'source', title: graphic.title, kind: 'chart-insight', variant: 'wide-chart', sourceNote,
          chart: { type: graphic.kind === 'bar' ? 'bar' : 'line', categories, unit: units[graphic.yUnit] ?? (graphic.yUnit || graphic.yLabel),
            series: series.map(line => ({ ...line, values: line.values.map(value => value!) })) },
          insights: [{ heading: graphic.yLabel, body: read.periodLabel || graphic.title }] });
      }
    }
  }
  if (pages.length > 100) throw new Error('PITCH_HANDOFF_TOO_LARGE');
  const normalized = pages.map((page, i) => pitchSlideSchema.parse({ ...page, id: 'handoff-reference-' + (i + 1) }));
  const inferred = resolvePitchScenario(question);
  const scenario = inferred === 'landlord-leasing' ? inferred : inferred === 'quarterly-brief'
    || !ids.size && !hasEconomics && reads.some(row => /market|submarket/.test(row.tool)) ? 'quarterly-brief' : 'site-selection';
  return { buildingIds: [...ids], brief: question, summary, scenario, hasEconomics,
    leaseInputs: leases.size === 1 ? leases.values().next().value : undefined,
    period: periods.size === 1 ? [...periods][0] : undefined, pages: normalized,
    fingerprint: digest(Buffer.from(JSON.stringify([reads.map(row => row.result.dataVersion), [...leases.values()], normalized]))) };
}

export async function resolvePitchHandoff(ctx: PitchContext, input: HandoffRequest): Promise<ResolvedPitchHandoff> {
  const { handoff, projectId } = input;
  const caseId = handoff?.caseProject ?? projectId;
  const project = caseId ? await readHandoffProject(ctx, caseId) : undefined;
  const context = project?.workspace.context;
  const brief = [project?.project.title, context?.client, context?.business, context?.notes].filter(Boolean).join(' · ');
  const source = handoff?.source;
  const language = input.language ?? handoff?.language ?? context?.language;
  const period = handoff?.period || context?.period || undefined;
  const base = { buildingIds: context?.buildingIds ?? [], brief, language, period, pages: [] };
  if (source?.kind === 'ai-evidence' && source.turnId) {
    const anchor = await readAiPitchEvidence(ctx, source);
    const reads = [anchor];
    for (const peer of anchor.peers) reads.push(await readAiPitchEvidence(ctx, peer));
    return { ...base, ...projectPitchTurn(reads) };
  }
  if (!source || source.kind === 'ai-evidence') return base;
  if (source.kind === 'stacking-plan') return { ...base, buildingIds: [source.buildingId] };
  const comparison = source.kind === 'buildings' ? source.comparison : undefined;
  const periods = comparison && source.kind === 'buildings' ? Object.fromEntries(source.buildingIds.flatMap((id, i) =>
    comparison.periods[i] ? [[id, comparison.periods[i]!]] : [])) : undefined;
  const reviewed = await reviewDataHandoff(ctx, {
    source, projectId: caseId, period: handoff?.period, language: language === 'en' ? 'en' : 'zh',
  }, project);
  const result: ResolvedPitchHandoff = { ...base, buildingIds: reviewed.buildingIds.length ? reviewed.buildingIds : base.buildingIds, periods };
  if (reviewed.status !== 'ready') return result;
  result.period = reviewed.period || period;
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const sourceNote = [tr('来源资料', 'Source extract'), reviewed.period].filter(Boolean).join(' · ');
  for (const { title, blocks } of reviewed.pages) {
    for (const block of blocks) {
      if (block.kind === 'metric') {
        result.pages.push({ id: '', title, kind: 'kpi-showcase', variant: 'hero-four-up', sourceNote,
          metrics: [{ label: block.label, value: block.value === null ? '—' : `${block.value} ${block.unit}`.trim() }],
          conclusion: sourceNote });
      } else if (block.kind === 'table') {
        const [entity, ...fields] = block.columns;
        for (const keys of groups(fields.map((label, index) => ({ key: String(index + 1), label })), 5)) {
          for (const rows of groups(block.rows, 4)) {
            if (rows.length >= 2) result.pages.push({ id: '', title, kind: 'comparison', variant: 'matrix-table', sourceNote,
              columns: keys, options: rows.map(row => ({ name: String(row[0] ?? '—'),
                values: Object.fromEntries(keys.map(({ key }) => [key, row[Number(key)] ?? '—'])) })) });
            else if (rows.length) result.pages.push({ id: '', title, kind: 'spotlight', variant: 'data-only', sourceNote,
              buildingName: String(rows[0][0] ?? entity), facts: keys.map(({ key, label }) => ({ label, value: String(rows[0][Number(key)] ?? '—') })),
              highlights: [{ heading: tr('核验口径', 'Basis of comparison'), body: sourceNote }] });
          }
        }
      } else if (block.kind === 'chart' && ['bar', 'line'].includes(block.chartType) && block.series.length <= 4) {
        for (const categories of groups(block.categories.map((name, index) => ({ name, index })), 8)) {
          const series = block.series.map(({ name, values }) => ({ name, values: categories.map(({ index }) => values[index]) }));
          if (series.some(item => item.values.some(value => value == null))) continue;
          result.pages.push({ id: '', title, kind: 'chart-insight', variant: 'wide-chart', sourceNote,
            chart: { type: block.chartType === 'line' ? 'line' : 'bar', unit: block.series[0].unit || sourceNote,
              categories: categories.map(item => item.name), series: series.map(item => ({ ...item, values: item.values.map(value => value!) })) },
            insights: [{ heading: tr('统计口径', 'Reporting scope'), body: sourceNote }] });
        }
      } else if (block.kind === 'paragraph' || block.kind === 'insight') {
        result.pages.push({ id: '', title, kind: 'freeform', variant: 'two-column-story', sourceNote,
          sections: [{ heading: tr('研究摘要', 'Research finding'), body: block.kind === 'paragraph' ? block.text : [block.claim, block.basis, ...block.limitations].join(' · ') }] });
      }
    }
  }
  // Review content carries per-read UUIDs. Its business version and the projected
  // page content stay stable until the underlying evidence or selection changes.
  result.fingerprint = digest(Buffer.from(JSON.stringify([reviewed.version, reviewed.fingerprint, result.pages])));
  result.pages = result.pages.map((page, index) => ({ ...page, id: `handoff-reference-${index + 1}` }));
  return result;
}
