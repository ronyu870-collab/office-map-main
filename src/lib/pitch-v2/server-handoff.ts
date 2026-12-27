import 'server-only';
import { readAiPitchEvidence } from '@/src/features/colliers-ai/server/pitchEvidence';
import { cellTextWithUnit } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { cleanPitchText } from './intake';
import { resolvePitchScenario } from './scenarios';
import { pitchSlideSchema } from './types';
import { projectQuarterlyChart } from './quarterly-chart';
import { quarterlyPitchSource } from './provenance';
import { digest, type PitchContext } from '@/src/lib/pitch-shared/data/store';
import { readHandoffProject, reviewDataHandoff } from '@/src/lib/pitch-shared/data/handoff';
import { PITCH_COMPACT_HANDOFF_PAGE_ID, type PitchOutlinePlan } from './outline-types';
import type { PitchSlide } from './types';
import { pitchCopy, type PitchLanguage } from './locale';
import { leadPitchSentences } from './sentence-copy';

export type HandoffRequest = Pick<PitchOutlinePlan, 'handoff' | 'projectId' | 'language' | 'handoffFingerprint'>;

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
  compactPages?: PitchSlide[];
  compactFingerprint?: string;
  fingerprint?: string;
  compatibleFingerprint?: string;
  language?: PitchLanguage;
}

function groups<T>(items: readonly T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

type AiRead = Awaited<ReturnType<typeof readAiPitchEvidence>>;
const units: Record<string,string> = { 'CNY/m2/month': '元/㎡/月', 'CNY/m2/day': '元/㎡/天', CNY: '元', ratio: '%', month: '个月', 'CNY/month': '元/月', m2: '㎡' };
type ComparisonPage = Extract<PitchSlide, { kind: 'comparison' }>;
const metricKey = (value: string) => value.normalize('NFKC').replace(/[\s()（）]/gu, '').replace('实付基本租金', '实付租金');

function chartRepeatsTable(page: Extract<PitchSlide, { kind: 'chart-insight' }>, tables: ComparisonPage[]) {
  const { chart } = page;
  return chart.type === 'bar' && chart.series.every(({ name, values }) =>
    tables.some(table => table.columns.some(column => {
      if (metricKey(column.label) !== metricKey(name + chart.unit)) return false;
      return chart.categories.every((category, index) => {
        const cell = table.options.find(option => option.name === category)?.values[column.key];
        return typeof cell === 'number' && Math.abs(cell - values[index]) <= Math.max(1e-8, Math.abs(cell) * 1e-12);
      });
    })));
}

export function projectPitchTurn(reads: AiRead[], includeBrochureQuotes = true, language?: PitchLanguage): ResolvedPitchHandoff {
  const pages: { page: PitchSlide; attribution: ReturnType<typeof quarterlyPitchSource> }[] = [];
  const compactPages: PitchSlide[] = [];
  const ids = new Set<string>();
  const periods = new Set<string>();
  const question = cleanPitchText(reads[0].question ?? reads[0].conversationBrief ?? '').text;
  const summary = leadPitchSentences(cleanPitchText(reads[0].summary ?? '').text, 800);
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
    // Quarter labels also accompany user quotes and calculated economics.
    // Only fresh, server-verified authoritative queries can certify metric rows.
    const sourceById = new Map((read.result.sources ?? []).map(item => [item.id, item]));
    const metrics = table.rows.flatMap(row => Object.values(row.cells)).filter(cell => cell.kind === 'number');
    const locked = read.evidence?.length > 0 && read.evidence.every(item => item.sourceType === 'authoritative-query')
      && metrics.length > 0 && metrics.every(cell => cell.sourceIds.length > 0 && cell.sourceIds.every(id => {
        const source = sourceById.get(id);
        return source?.table === 'building_metrics' && source.period && source.verification === 'database_only';
      }));
    const provenance = economics ? 'simulated' : locked ? 'official_locked' : 'unverified';
    const legacySourceNote = ['Colliers AI', read.periodLabel].filter(Boolean).join(' · ');
    const attribution = quarterlyPitchSource([{ provenance, quarterLabel: read.periodKey }], undefined, undefined, legacySourceNote);
    const addPage = (page: PitchSlide) => pages.push({ page: { ...page, sourceNote: legacySourceNote }, attribution });
    const scope = parameters.scope;
    const scoped = scope && typeof scope === 'object' && 'buildingIds' in scope ? scope.buildingIds : undefined;
    for (const list of [parameters.buildingIds, scoped, table.rows.map(row => row.entityId)]) {
      if (Array.isArray(list)) for (const id of list) if (typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) ids.add(id);
    }
    const key = table.columns.find(col => col.key === 'name' || col.key === 'building')?.key ?? table.columns[0]?.key;
    const fields = table.columns.filter(col => col.key !== key
      && (includeBrochureQuotes || read.tool !== 'compare_brochure_clauses' || col.key !== 'ask'));
    if (economics) {
      const order = ['paidRent', 'totalManagementFee', 'fitoutNet', 'totalTermCost'];
      fields.sort((a,b) => (order.indexOf(a.key) + 1 || 99) - (order.indexOf(b.key) + 1 || 99));
    }
    const comparison = (group: typeof fields, rows: typeof table.rows): ComparisonPage => {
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
      return { id: 'source', title: economics ? '全租期成本与测算条件' : '问答中的指标对比', kind: 'comparison',
        variant: 'matrix-table', columns, options, rowHeading: table.columns.find(col => col.key === key)?.label };
    };
    for (const group of groups(fields, 4)) for (const rows of groups(table.rows, 4)) addPage(comparison(group, rows));
    const compactTables: ComparisonPage[] = [];
    const costFields = ['totalTermCost', 'paidRent', 'totalManagementFee', 'fitoutNet', 'deltaVsFirst',
      'monthlyAvgOutlay', 'rentFreeSaving', 'nextFreeMonthSaving'];
    const compactFields = economics ? [
      ...costFields.flatMap(key => fields.find(col => col.key === key) ?? []),
      ...fields.filter(col => !costFields.includes(col.key)),
    ] : fields;
    const smallTable = table.rows.length <= 4 && table.rows.every(row =>
      Object.values(row.cells).every(cell => cell.kind !== 'text' || cell.value.length <= 48));
    const tableGroups = groups(compactFields, smallTable ? 8 : 4);
    for (const [groupIndex, group] of tableGroups.entries()) for (const [rowIndex, rows] of groups(table.rows, 4).entries()) {
      const projected = comparison(group, rows);
      const title = economics ? (groupIndex === 0
        ? pitchCopy(language, '全租期成本构成', 'Full-term cost breakdown')
        : pitchCopy(language, '报价与免租条件', 'Rent quotes and incentives'))
        : read.tool === 'compare_buildings' ? pitchCopy(language, '候选楼宇季度指标对比', 'Quarterly property comparison') : projected.title;
      compactTables.push({ ...projected, ...attribution,
        title: rowIndex || groupIndex && !economics ? title + pitchCopy(language, '（续）', ' (continued)') : title,
        variant: smallTable ? 'matrix-transposed' : 'matrix-table',
        ...(smallTable && { rowHeading: pitchCopy(language, '对比项目', 'Comparison criteria') }) });
    }
    const compactCharts: Extract<PitchSlide, { kind: 'chart-insight' }>[] = [];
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
        const page: Extract<PitchSlide, { kind: 'chart-insight' }> = { id: 'source', title: graphic.title, kind: 'chart-insight', variant: 'wide-chart',
          chart: { type: graphic.kind === 'bar' ? 'bar' : 'line', categories, unit: units[graphic.yUnit] ?? (graphic.yUnit || graphic.yLabel),
            series: series.map(line => ({ ...line, values: line.values.map(value => value!) })) },
          insights: [{ heading: graphic.yLabel, body: read.periodLabel || graphic.title }] };
        addPage(page);
        const decisionChart = economics && /净总成本|total (?:lease |occupancy )?cost|\bTCO\b/i.test(graphic.yLabel);
        if (decisionChart || !chartRepeatsTable(page, compactTables)) {
          compactCharts.push({ ...page, ...attribution,
            insights: [{ heading: graphic.yLabel, body: decisionChart
              ? pitchCopy(language, '按相同面积和租期比较各方案的净支出。', 'Compare net costs using the same area and lease term.')
              : graphic.title }] });
        }
      }
    }
    compactPages.push(...economics ? [...compactCharts, ...compactTables] : [...compactTables, ...compactCharts]);
  }
  if (pages.length > 100) throw new Error('PITCH_HANDOFF_TOO_LARGE');
  // Keep the existing signed fingerprint format. Display attribution is applied
  // only after hashing the original page projection and its source data versions.
  const normalized = pages.map(({ page }, i) => pitchSlideSchema.parse({ ...page, id: 'handoff-reference-' + (i + 1) }));
  const displayed = normalized.map((page, i) => pitchSlideSchema.parse({ ...page, ...pages[i].attribution }));
  const compact = compactPages.map((page, i) => pitchSlideSchema.parse({ ...page, id: PITCH_COMPACT_HANDOFF_PAGE_ID + (i + 1) }));
  const hashProjection = (projection: PitchSlide[]) =>
    digest(Buffer.from(JSON.stringify([reads.map(row => row.result.dataVersion), [...leases.values()], projection])));
  const inferred = resolvePitchScenario(question);
  const scenario = inferred === 'landlord-leasing' ? inferred : inferred === 'quarterly-brief'
    || !ids.size && !hasEconomics && reads.some(row => /market|submarket/.test(row.tool)) ? 'quarterly-brief' : 'site-selection';
  return { buildingIds: [...ids], brief: question, summary, scenario, hasEconomics,
    leaseInputs: leases.size === 1 ? leases.values().next().value : undefined,
    period: periods.size === 1 ? [...periods][0] : undefined, fingerprint: hashProjection(normalized),
    compatibleFingerprint: hashProjection(displayed), pages: displayed,
    ...(compact.length && { compactPages: compact, compactFingerprint: hashProjection(compact) }) };
}

function projectHandoffTurn(reads: AiRead[], expectedFingerprint?: string, language?: PitchLanguage) {
  if (!expectedFingerprint) return projectPitchTurn(reads, true, language);
  if (reads.some(read => read.legacyBrochure)) {
    const historical = projectPitchTurn(reads.map(read => read.legacyBrochure
      ? { ...read, result: { ...read.result, ...read.legacyBrochure } } : read), true, language);
    if (expectedFingerprint === historical.fingerprint || expectedFingerprint === historical.compatibleFingerprint) {
      // Keep the old page IDs and use the full clauses from the current parser.
      const current = projectPitchTurn(reads, false, language);
      return { ...current, fingerprint: historical.fingerprint, compatibleFingerprint: historical.compatibleFingerprint };
    }
  }
  if (reads.some(read => read.tool === 'compare_brochure_clauses' && read.result.table.columns.some(col => col.key === 'ask'))) {
    // Some handoffs already used current clause text, but predate the asking-price column.
    const withoutQuotes = projectPitchTurn(reads, false, language);
    if (expectedFingerprint === withoutQuotes.fingerprint || expectedFingerprint === withoutQuotes.compatibleFingerprint) return withoutQuotes;
  }
  return projectPitchTurn(reads, true, language);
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
    const verifyHistorical = Boolean(input.handoffFingerprint);
    const anchor = await readAiPitchEvidence(ctx, source, verifyHistorical);
    const reads = [anchor];
    for (const peer of anchor.peers) reads.push(await readAiPitchEvidence(ctx, peer, verifyHistorical));
    // Use the handoff's language binding when available. A later output-language
    // change must not alter the signed evidence.
    return { ...base, ...projectHandoffTurn(reads, input.handoffFingerprint, handoff?.language) };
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
  if (source.kind === 'quarterly-research' && source.view?.reader === 'publication') {
    const [page] = reviewed.pages;
    const block = page?.blocks[0];
    const record = page?.sources[0];
    if (reviewed.pages.length !== 1 || page.disclosure !== 'internal' || page.blocks.length !== 1 || block?.kind !== 'chart'
      || page.sources.length !== 1 || record?.kind !== 'record' || record.quarterly?.edition !== source.edition
      || JSON.stringify(record.quarterly.view) !== JSON.stringify(source.view)
      || block.sourceIds.length !== 1 || block.sourceIds[0] !== record.id) throw new Error('PITCH_HANDOFF_CHANGED');
    const projected = projectQuarterlyChart({ edition: source.edition, view: source.view, title: page.title,
      note: page.subtitle, sourceLabel: record.label, chart: block });
    const compactPages = [projected];
    return { language, period: result.period, scenario: 'quarterly-brief', buildingIds: [], pages: [], compactPages,
      compactFingerprint: digest(Buffer.from(JSON.stringify([reviewed.version, reviewed.fingerprint, compactPages]))) };
  }
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  // Reviewed handoff pages can include several evidence families. Keep a reference attribution
  // unless a data adapter establishes that every reported value comes from the locked quarter.
  const provenance = 'unverified' as const;
  const sourceNote = tr('来源资料', 'Source extract');
  const attribution = quarterlyPitchSource([{ provenance, quarterLabel: reviewed.period }], language, undefined, sourceNote);
  const projectPages = (sourceNote: string, attribution: ReturnType<typeof quarterlyPitchSource> = { sourceNote }) => {
    const pages: PitchSlide[] = [];
    for (const { title, blocks } of reviewed.pages) {
      for (const block of blocks) {
        if (block.kind === 'metric') {
          pages.push({ id: '', title, kind: 'kpi-showcase', variant: 'hero-four-up', ...attribution,
            metrics: [{ label: block.label, value: block.value === null ? '—' : `${block.value} ${block.unit}`.trim() }],
            conclusion: sourceNote });
        } else if (block.kind === 'table') {
          const [entity, ...fields] = block.columns;
          for (const keys of groups(fields.map((label, index) => ({ key: String(index + 1), label })), 5)) {
            for (const rows of groups(block.rows, 4)) {
              if (rows.length >= 2) pages.push({ id: '', title, kind: 'comparison', variant: 'matrix-table', ...attribution,
                columns: keys, options: rows.map(row => ({ name: String(row[0] ?? '—'),
                  values: Object.fromEntries(keys.map(({ key }) => [key, row[Number(key)] ?? '—'])) })) });
              else if (rows.length) pages.push({ id: '', title, kind: 'spotlight', variant: 'data-only', ...attribution,
                buildingName: String(rows[0][0] ?? entity), facts: keys.map(({ key, label }) => ({ label, value: String(rows[0][Number(key)] ?? '—') })),
                highlights: [{ heading: tr('核验口径', 'Basis of comparison'), body: sourceNote }] });
            }
          }
        } else if (block.kind === 'chart' && ['bar', 'line'].includes(block.chartType) && block.series.length <= 4) {
          for (const categories of groups(block.categories.map((name, index) => ({ name, index })), 8)) {
            const series = block.series.map(({ name, values }) => ({ name, values: categories.map(({ index }) => values[index]) }));
            if (series.some(item => item.values.some(value => value == null))) continue;
            pages.push({ id: '', title, kind: 'chart-insight', variant: 'wide-chart', ...attribution,
              chart: { type: block.chartType === 'line' ? 'line' : 'bar', unit: block.series[0].unit || sourceNote,
                categories: categories.map(item => item.name), series: series.map(item => ({ ...item, values: item.values.map(value => value!) })) },
              insights: [{ heading: tr('统计口径', 'Reporting scope'), body: sourceNote }] });
          }
        } else if (block.kind === 'paragraph' || block.kind === 'insight') {
          pages.push({ id: '', title, kind: 'freeform', variant: 'two-column-story', ...attribution,
            sections: [{ heading: tr('研究摘要', 'Research finding'), body: block.kind === 'paragraph' ? block.text : [block.claim, block.basis, ...block.limitations].join(' · ') }] });
        }
      }
    }
    return pages;
  };
  // Review content carries per-read UUIDs. Its business version and the projected
  // page content stay stable until the underlying evidence or selection changes.
  const hashProjection = (pages: PitchSlide[]) => digest(Buffer.from(JSON.stringify([reviewed.version, reviewed.fingerprint, pages])));
  const displayed = projectPages(sourceNote, attribution);
  const legacySourceNote = [sourceNote, reviewed.period].filter(Boolean).join(' · ');
  result.fingerprint = hashProjection(projectPages(legacySourceNote));
  // Short-lived receipts used the attribution-bearing projection before it was separated.
  result.compatibleFingerprint = hashProjection(displayed);
  result.pages = displayed.map((page, index) => ({ ...page, id: `handoff-reference-${index + 1}` }));
  return result;
}
