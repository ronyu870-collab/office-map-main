import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import {
  businessIdentity, canonicalBusinessSubmarket, delivery, loadDataAuthority, mayReadBusinessEvidence,
  projectResultRows, queryMarket, queryProject, type BusinessQueryContext, type DataAuthority,
  type EvidenceAccessPolicy, type QueryResult, type Quarter,
} from '@/src/lib/business-core';
import { MAP_SUBMARKETS, MAP_SUBMARKETS_SECONDARY } from '@/src/app/map/model/mapDomain';
import { readSubmarketProfileRow } from '@/src/app/map/model/submarketProfile';
import { publicBriefReviewErrors, visibleSubmarketProfile } from '@/src/app/map/model/submarketPublication';
import { loadBusinessSnapshot } from '@/src/lib/intelligence/business/research';
import type { SourceRef } from '@/src/lib/business-core/queries/contracts';
import type { z } from 'zod';
import { resultBarChart } from './barChart';
import { toolSchemas } from './schemas';

type ResultTable = QueryResult['table'];
type EditorialRow = {
  id: string;
  values: Record<string, string>;
  source: Pick<SourceRef, 'table' | 'recordId' | 'recordVersion' | 'recordedAt' | 'businessAsOf' | 'period' | 'verification'>
    & Partial<Pick<SourceRef, 'original'>>;
};

export const readDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function deliverEditorialResult(
  name: string, input: object, columns: ResultTable['columns'], entries: EditorialRow[], policy: EvidenceAccessPolicy,
  limitations: string[], period: Quarter | string | null = null,
) {
  const sources: SourceRef[] = [];
  const rows = entries.map(({ id, values, source }) => ({
    entityId: id,
    cells: Object.fromEntries(columns.map(({ key }) => {
      const value = values[key];
      if (!value) return [key, { kind: 'unknown' as const, state: 'missing' as const, reason: 'editorial_field_missing', sourceIds: [] }];
      const { original = null } = source;
      const ref = { ...source, id: readDigest([source.table, source.recordId, source.recordVersion, id, key, value, ...(original ? [original] : [])]),
        entityId: id, field: key, rawValue: value, unit: 'text', original };
      sources.push(ref);
      return [key, { kind: 'text' as const, value, sourceIds: [ref.id] }];
    })),
  }));
  const result: QueryResult = {
    resultId: randomUUID(), snapshotId: randomUUID(), createdAt: new Date().toISOString(),
    dataVersion: readDigest(entries), scopeFingerprint: readDigest([name, input, policy.permissionRevision]),
    registryVersion: 'colliers-ai-editorial/1', operation: 'list', analysis: null, parameters: { ...input, period },
    table: { id: name, columns, rows }, sources, limitations,
  };
  return delivery(result, policy, { sourceType: name, observedAt: null, period, metric: name });
}

export async function requireCatalog(context: BusinessQueryContext) {
  const actor = await businessIdentity(context);
  const authority = await loadDataAuthority(context.client, actor, context.request.signal);
  if (actor.actorId !== actor.effectiveUserId || !authority.grants.includes('query:catalog')) throw new Error('QUERY_DENIED');
  return { actor, authority };
}

const standardMarkets = [...MAP_SUBMARKETS, ...MAP_SUBMARKETS_SECONDARY];

function marketBatches(authority: DataAuthority, names?: string[]) {
  const markets = names ? [...new Set(names.map(canonicalBusinessSubmarket))]
    : authority.allSubmarkets ? standardMarkets : [...new Set(authority.submarkets)];
  // The shared research RPC admits at most eight markets per snapshot.
  return Array.from({ length: Math.ceil(markets.length / 8) }, (_, index) => markets.slice(index * 8, index * 8 + 8));
}

function commonResearchPolicy(policies: readonly EvidenceAccessPolicy[]) {
  const first = policies[0];
  if (!first || policies.some(policy => policy.permissionRevision !== first.permissionRevision
    || policy.policyVersion !== first.policyVersion || policy.exportAllowedAtRead !== first.exportAllowedAtRead)) throw new Error('QUERY_DENIED');
  return first;
}

export async function readFutureSupply(context: BusinessQueryContext, input: z.infer<typeof toolSchemas.query_future_supply>) {
  const { authority } = await requireCatalog(context);
  const { source = 'catalog', period, limit = 30 } = input;
  if (source === 'submitted_quarter' && !period) throw new Error('PERIOD_REQUIRED');
  const batches = marketBatches(authority, input.submarkets);
  const deliveries = await Promise.all(batches.map(submarkets =>
    queryProject(context, { tool: 'query_future_supply', submarkets, source, period })));
  const policy = commonResearchPolicy(deliveries.map(read => read.evidence.evidence[0].accessPolicy));
  await mayReadBusinessEvidence(context, authority.permissionRevision);
  const first = deliveries[0].result;
  const areaKey = source === 'catalog' ? 'catalogArea' : 'submittedArea';
  // Preserve legacy entityId ordering for table rows & slice(0, limit) so archived receipts remain export-compatible on refreshReceipt.
  const rows = [...new Map(deliveries.flatMap(({ result }) => result.table.rows.map(row => [row.entityId, row] as const))).values()]
    .sort((a, b) => a.entityId.localeCompare(b.entityId));
  const combined = projectResultRows({
    ...first, dataVersion: readDigest(deliveries.map(read => read.result.dataVersion)),
    scopeFingerprint: readDigest(deliveries.map(read => read.result.scopeFingerprint)),
    sources: deliveries.flatMap(read => read.result.sources),
    parameters: { ...first.parameters, scope: { ...input, source }, businessBindings: deliveries.flatMap(read => read.result.parameters.businessBindings ?? []) },
    limitations: [...first.limitations, ...(rows.length > limit ? [`共匹配 ${rows.length} 个项目，显示前 ${limit} 个。`] : [])],
  }, rows.slice(0, limit));
  const launchOrder = (row: QueryResult['table']['rows'][number]) => {
    const yearRaw = row.cells.launchYear?.kind === 'text' ? row.cells.launchYear.value : '';
    const yearMatch = yearRaw.match(/\d{4}/);
    const year = yearMatch ? Number(yearMatch[0]) : 9999;
    const periodRaw = (row.cells.launchQuarter?.kind === 'text' ? row.cells.launchQuarter.value : '').trim().toUpperCase();
    // Preserve half-year precision: Q1 < Q2 < H1 < Q3 < Q4 < H2 < unknown (never conflate H2 with Q2).
    const periodRank = /^Q1\b|1季度|一季度/.test(periodRaw) ? 1
      : /^Q2\b|2季度|二季度/.test(periodRaw) ? 2
      : /^H1\b|上半年/.test(periodRaw) ? 3
      : /^Q3\b|3季度|三季度/.test(periodRaw) ? 4
      : /^Q4\b|4季度|四季度/.test(periodRaw) ? 5
      : /^H2\b|下半年/.test(periodRaw) ? 6
      : 9;
    return year * 10 + periodRank;
  };
  const areaOrder = (row: QueryResult['table']['rows'][number]) => {
    const cell = row.cells[areaKey] ?? row.cells.catalogArea;
    return cell?.kind === 'number' ? cell.value.numeric : -1;
  };
  const chartRows = [...combined.table.rows].sort(
    (a, b) => launchOrder(a) - launchOrder(b) || areaOrder(b) - areaOrder(a) || a.entityId.localeCompare(b.entityId),
  );
  const chart = resultBarChart(
    { ...combined, table: { ...combined.table, rows: chartRows } },
    combined.table.columns.some(column => column.key === areaKey) ? areaKey : 'catalogArea',
    'horizontal',
    source === 'catalog' ? '未来供应项目体量（目录口径）' : '未来供应项目体量（季度填报）',
  );
  return {
    ...delivery(combined, policy, { sourceType: 'business-research/1', observedAt: null, period: period ?? null, metric: 'query_future_supply' }),
    ...(chart && { chart }),
  };
}

const profileColumns = [
  ['name', '子市场'], ['positioning', '市场定位'], ['features', '区域与产业特征'],
  ['transport', '交通与配套'], ['observations', '核心研究观点'], ['projects', '代表楼宇'],
].map(([key, label]) => ({ key, label, unit: null }));

const join = (...parts: (string | undefined)[]) => [...new Set(parts.map(text => text?.trim()).filter(Boolean))].join('\n');
const titled = (items: readonly { title: string; body: string }[]) => items.map(item => `${item.title}：${item.body}`);

function profileCopy(profile: ReturnType<typeof readSubmarketProfileRow>, names: ReadonlyMap<string, string>, summary: boolean) {
  const { research } = profile;
  const max = summary ? 2 : 6;
  const guide = research?.version === 2 ? research.guide : undefined;
  const facts = research?.version === 1 ? research.facts.map(fact => ({
    ...fact,
    body: join(fact.body, fact.lines?.join('、'), fact.measure && [fact.measure.value, fact.measure.unit].join(' ')) + (fact.status === 'planned' ? '（规划）' : ''),
  })) : [];
  const views = research?.version === 2 ? research.highlights : research?.observations.map(view => ({
    title: view.title, body: `${view.body}（${view.asOf}，${view.scope}）`,
  })) ?? [];
  return {
    name: profile.submarket,
    positioning: research?.positioning || profile.headline,
    features: join(research?.version === 2 ? research.summary : profile.overview,
      guide?.industry.summary || profile.industries, !summary ? guide?.location.boundary : undefined,
      guide?.industry.industries.join('、'), ...titled(facts.filter(fact => fact.kind !== 'transit').slice(0, max)),
      ...(!summary && !research ? profile.policies.slice(0, max).map(policy => `${policy.title}（${policy.asOf}）：${policy.summary} ${policy.applicability}`) : [])),
    transport: join(guide?.location.metroLines.join('、'), guide?.location.stations.join('、'),
      guide?.location.commute || profile.transport, guide?.amenities.summary,
      ...titled(facts.filter(fact => fact.kind === 'transit').slice(0, max))),
    observations: join(...titled(views.slice(0, max)), ...(!views.length
      ? profile.insights.slice(0, max).map(insight => `${insight.title}（${insight.asOf}）：${insight.body}`) : [])),
    projects: join(...(research?.projects ?? []).filter(project => names.has(project.buildingId)).slice(0, max)
      .map(project => `${names.get(project.buildingId)}（${project.role}）：${project.reason}`)),
  };
}

export async function readSubmarketProfiles(context: BusinessQueryContext, submarkets?: string[]) {
  const { actor, authority } = await requireCatalog(context);
  const { client, request: { signal } } = context;
  const read = (markets: string[]) => loadBusinessSnapshot(client, actor, signal, { tool: 'query_submarket_profile', submarkets: markets });
  const readDefault = async (markets: string[]): Promise<Awaited<ReturnType<typeof read>>[]> => {
    try {
      return [await read(markets)];
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Error) || error.message !== 'QUERY_DENIED') throw error;
      // The business module rejects mixed-grant batches. Recover only allowed markets for the default scope.
      return markets.length === 1 ? [] : (await Promise.all(markets.map(market => readDefault([market])))).flat();
    }
  };
  const batches = marketBatches(authority, submarkets);
  const snapshots = submarkets ? await Promise.all(batches.map(read)) : (await Promise.all(batches.map(readDefault))).flat();
  const policy = commonResearchPolicy(snapshots.map(snapshot => ({
    actorId: actor.actorId, effectiveUserId: actor.effectiveUserId, sessionId: actor.sessionId,
    policyVersion: snapshot.version, permissionRevision: snapshot.permission_revision, exportAllowedAtRead: snapshot.export,
    classification: 'confidential', externalModel: 'requires_disclosure_check',
  })));
  const ids = snapshots.flatMap(snapshot => snapshot.records.map(record => record.id));
  const profiles = ids.length ? await client.from('map_submarket_profiles')
    .select('submarket,headline,overview,industries,transport,demographics,policies,insights,research,updated_at,is_published')
    .in('submarket', ids).order('submarket').abortSignal(signal) : { data: [], error: null };
  if (profiles.error) throw new Error('QUERY_READ_UNAVAILABLE');
  const parsed = (profiles.data ?? []).flatMap(row => {
    const profile = readSubmarketProfileRow(row, row.submarket);
    return row.is_published === true && publicBriefReviewErrors(profile).length === 0
      ? [{ row, profile: visibleSubmarketProfile(profile, true) }] : [];
  });
  const projectIds = [...new Set(parsed.flatMap(({ profile }) => profile.research?.projects.map(project => project.buildingId) ?? []))];
  const projectNames = new Map<string, string>();
  if (projectIds.length) {
    const { result } = await queryMarket(context, { operation: 'list', period: null, fields: [],
      scope: { inventory: 'tracked', buildingIds: projectIds } });
    for (const row of result.table.rows) {
      if (row.cells.name?.kind === 'text') projectNames.set(row.entityId, row.cells.name.value);
    }
  }
  await mayReadBusinessEvidence(context, authority.permissionRevision);
  const entries = parsed.map<EditorialRow>(({ row, profile }) => ({
    id: profile.submarket, values: profileCopy(profile, projectNames, !submarkets),
    source: { table: 'map_submarket_profiles', recordId: profile.submarket, recordVersion: readDigest(row),
      recordedAt: profile.updatedAt, businessAsOf: profile.research?.updatedOn ?? null, period: null, verification: 'database_only' },
  })).filter(({ values }) => Object.entries(values).some(([key, value]) => key !== 'name' && value));
  return deliverEditorialResult('query_submarket_profile', { submarkets }, profileColumns, entries, policy,
    ['商圈专刊用于了解区域及选址特征。文中观察及规划以各自所述时期为准。']);
}
