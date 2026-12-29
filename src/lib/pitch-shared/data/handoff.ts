import { z } from 'zod';
import { quarterKey, quarterSchema } from '@/src/lib/business-core/queries/contracts';
import { resultContent, runPitchDataAdapter } from '../../pitch/business/adapter';
import { analysisEndPeriod, readAnalysisPlan } from '../../pitch/business/analysis-source';
import { dynamicParametersSchema } from '../../pitch/business/protocol';
import { documentDataVersion } from '../business/document-version';
import { comparisonQuarterFields } from '../comparison';
import type { PitchHandoffNavigation } from '../handoff-navigation';
import { digest, pitchRpc, type PitchContext } from './store';
import { projectContextSchema, type ProjectContext } from './project-context';

type ProjectSummary = { project: { city: string; title: string }; workspace: { context: ProjectContext } };
type DataSource = Exclude<PitchHandoffNavigation['source'], { kind: 'ai-evidence' | 'stacking-plan' }>;

const projectSummarySchema = z.object({ project: z.object({ city: z.string(), title: z.string() }),
  workspace: z.object({ context: projectContextSchema }) });

export async function readHandoffProject(ctx: PitchContext, projectId: string): Promise<ProjectSummary> {
  return projectSummarySchema.parse(await pitchRpc(ctx, { action: 'workspace_get', projectId }));
}

export async function reviewDataHandoff(ctx: PitchContext,
  input: { source: DataSource; projectId?: string; language?: 'zh' | 'en'; period?: string }, current?: ProjectSummary) {
  const { source } = input;
  const comparison = source.kind === 'buildings' ? source.comparison : undefined;
  const lease = source.kind === 'lease-search' ? source : undefined;
  const research = source.kind === 'quarterly-research' ? source : undefined;
  if (research?.view?.reader === 'publication' && input.period && input.period !== research.edition.replace('Q', '-Q'))
    throw new Error('PITCH_HANDOFF_CHANGED');
  if (research && current && current.project.city !== '北京') throw new Error('QUERY_DENIED');
  const analysis = source.kind === 'analysis-result' ? await readAnalysisPlan(ctx, source.id, source.resultId) : undefined;
  const sourcedBuildings = analysis?.plan.scope.buildingIds;
  const comparableBuildings = sourcedBuildings && sourcedBuildings.length <= 20 ? sourcedBuildings : [];
  const buildingIds = source.kind === 'buildings' ? source.buildingIds : lease?.buildingIds ?? comparableBuildings;
  const submarkets = source.kind === 'submarket' ? [source.key] : lease?.submarkets ?? analysis?.plan.scope.submarkets ?? [];
  const language = input.language ?? current?.workspace.context.language ?? 'zh';
  const archivedEnd = analysis && analysisEndPeriod(analysis.plan);
  const archivedPeriod = archivedEnd && quarterKey(archivedEnd);
  if (archivedPeriod && input.period && input.period !== archivedPeriod) throw new Error('PITCH_HANDOFF_CHANGED');
  const periodKey = lease ? '' : research ? research.edition.replace('Q', '-Q')
    : archivedPeriod || input.period || comparison?.periods.filter((key): key is string => !!key).sort().at(-1) || current?.workspace.context.period;
  if (!lease && !periodKey) return { status: 'period_required' as const, buildingIds, submarkets, language };
  const period = quarterSchema.parse(lease
    ? { year: Number(lease.to.slice(0, 4)), quarter: Math.ceil(Number(lease.to.slice(5, 7)) / 3) }
    : { year: Number(periodKey!.slice(0, 4)), quarter: Number(periodKey!.at(-1)) });
  const parameters = dynamicParametersSchema.parse({
    templateId: lease
      ? (lease.view === 'transactions' ? 'lease-representatives' : 'lease-industry-distribution')
      : analysis || !buildingIds.length ? 'quarter-market-summary'
        : buildingIds.length === 1 ? 'building-profile' : 'project-comparison',
    buildingIds, submarkets, inventory: research ? 'tracked' : analysis?.plan.scope.inventory ?? 'all_authorized', period, start: period, end: period,
    ...(research ? { researchScope: 'beijing-office-grade-a', ...(research.view ? {researchView: research.view} : {}) } : {}),
    ...(comparison ? { comparison } : {}),
    fields: comparison ? comparisonQuarterFields(comparison) : lease || analysis ? [] : ['totalArea', 'vacantArea', 'netEffectiveRent'],
    chart: lease && lease.view !== 'transactions' ? 'bar' : 'table', direction: lease?.direction ?? 'asc',
    from: lease?.from ?? period.year + '-01-01', to: lease?.to ?? period.year + '-12-31',
    leaseSource: lease?.dataset ?? 'live', measure: lease?.view === 'industry-area' ? 'area' : 'count',
    ...(analysis ? { analysisResult: analysis } : {}),
  });
  const snapshot = await runPitchDataAdapter(ctx, parameters, language, false, analysis?.plan);
  if (!lease && !analysis && buildingIds.length) {
    const included = new Set(snapshot.results.flatMap(result => result.table.rows.map(row => row.entityId)));
    if (buildingIds.some(id => !included.has(id))) throw new Error('QUERY_DENIED');
  }
  const binding = { ...snapshot.binding, dataVersion: snapshot.dataVersion, dataAsOf: snapshot.dataAsOf };
  const version = parameters.researchView ? snapshot.dataVersion : documentDataVersion(snapshot.results);
  const fingerprint = digest(Buffer.from(JSON.stringify({ source, projectId: input.projectId, parameters, language, version, authority: snapshot.binding })));
  return { status: 'ready' as const, buildingIds, submarkets, period: periodKey ?? '', language, binding, version, parameters, fingerprint,
    ...(research ? { sourceCity: '北京' } : {}),
    pages: snapshot.content.map((content, index) => {
      // Review the complete authorized table, including diagnostics that belong in data sources after generation.
      const page = analysis && index === 0 && snapshot.dataAsOf
        ? resultContent(snapshot.results[0], parameters, language, snapshot.dataAsOf, 0, 'review') : content;
      return { title: page.title, blocks: page.blocks, sources: page.sources,
        ...(research?.view?.reader === 'publication' && { subtitle: page.subtitle, disclosure: page.disclosure }) };
    }),
  };
}
