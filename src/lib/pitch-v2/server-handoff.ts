import 'server-only';
import { digest } from '@/src/lib/pitch/data/store';
import type { PitchContext } from '@/src/lib/pitch/data/store';
import { reviewHandoff } from '@/src/lib/pitch/workspace/handoff';
import { getWorkspace } from '@/src/lib/pitch/workspace/workflow';
import type { PlanPitchRequest } from './outline-types';
import type { PitchSlide } from './types';
import { pitchCopy, type PitchLanguage } from './locale';

export type HandoffRequest = Pick<PlanPitchRequest, 'handoff' | 'projectId' | 'language'>;

export interface ResolvedPitchHandoff {
  buildingIds: string[];
  brief?: string;
  period?: string;
  periods?: Record<string, string>;
  pages: PitchSlide[];
  fingerprint?: string;
  language?: PitchLanguage;
}

function groups<T>(items: readonly T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

export async function resolvePitchHandoff(ctx: PitchContext, input: HandoffRequest): Promise<ResolvedPitchHandoff> {
  const { handoff, projectId } = input;
  const caseId = handoff?.caseProject ?? projectId;
  const project = caseId ? await getWorkspace(ctx, caseId) : undefined;
  const context = project?.workspace.context;
  const brief = [project?.project.title, context?.client, context?.business, context?.notes].filter(Boolean).join(' · ');
  const source = handoff?.source;
  const language = input.language ?? handoff?.language ?? context?.language;
  const period = handoff?.period || context?.period || undefined;
  const base = { buildingIds: context?.buildingIds ?? [], brief, language, period, pages: [] };
  if (!source || source.kind === 'ai-evidence') return base;
  if (source.kind === 'stacking-plan') return { ...base, buildingIds: [source.buildingId] };
  const comparison = source.kind === 'buildings' ? source.comparison : undefined;
  const periods = comparison && source.kind === 'buildings' ? Object.fromEntries(source.buildingIds.flatMap((id, i) =>
    comparison.periods[i] ? [[id, comparison.periods[i]!]] : [])) : undefined;
  const reviewed = await reviewHandoff(ctx, { action: 'review_handoff', handoff: {
    source, projectId: caseId, period: handoff?.period, language: language === 'en' ? 'en' : 'zh',
  } });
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
