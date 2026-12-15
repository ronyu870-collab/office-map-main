import 'server-only';
import { createHash } from 'node:crypto';
import type { input as SchemaInput } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { evaluatePermission } from '@/src/lib/permissions';
import { businessPlanSchema, type BusinessPlan } from '../../intelligence/business/protocol';
import { buildBusinessResult, loadBusinessSnapshot } from '../../intelligence/business/research';
import { leasePlanSchema } from '../../intelligence/lease/protocol';
import { authorizeLeasePlan, buildLeaseResult, leaseRecordEntityId, leaseSnapshotHash, loadLeaseSnapshot } from '../../intelligence/lease/research';
import { readAvailablePeriods, readCommonMarketPeriods } from '../../intelligence/query/availablePeriods';
import { quarterSchema, type Quarter } from '../../intelligence/query/contracts';
import { executeQueryPlan } from '../../intelligence/query/executePlan';
import { parseQueryPlan, type QueryPlan } from '../../intelligence/query/plan';
import { readQuarterlyCoverage } from '../../intelligence/query/quarterlySources';
import { numericFields, type NumericField } from '../../intelligence/query/registry';
import type { QueryResult } from '../../intelligence/query/result';
import { authorizeScopedPlan, loadDataAuthority, readQuerySnapshots, restrictRankProjection, verifyQueryIdentity } from '../authority';
import type { VerifiedQueryIdentity } from '../authority';
import { createEvidence, createEvidencePackage, type EvidenceAccessPolicy, type EvidencePackage, type EvidenceValue } from '../evidence';
import { leaseCategory, readLeaseMetadata } from './leaseMetadata';
import { assessPeriodCoverage, latestFormalQuarter } from '../semantics';

/** Supply the server RPC client and the original authenticated request. */
export type BusinessQueryContext = Readonly<{ client: SupabaseClient; request: Request; actor?: VerifiedQueryIdentity; catalogBatch?: object }>;
export type { QueryPlan, QueryResult, BusinessPlan, Quarter, NumericField };
export type LeaseQuery = SchemaInput<typeof leasePlanSchema>;
export type ProjectQuery = SchemaInput<typeof businessPlanSchema>;
type Scope = QueryPlan['scope'];
export type QueryDelivery = Readonly<{ result: QueryResult; evidence: EvidencePackage }>;

export function evidenceValue(value: unknown): EvidenceValue {
  // Query results use JSON transport with optional object properties. Retain exact
  // fractions alongside numeric values, and fail on non-finite numbers.
  return JSON.parse(JSON.stringify(value, (_key, child: unknown) => {
    if (typeof child === 'number' && !Number.isFinite(child)) throw new Error('EVIDENCE_INVALID_VALUE');
    return child;
  })) as EvidenceValue;
}

export function accessPolicy(identity: VerifiedQueryIdentity,
  policy: Pick<EvidenceAccessPolicy, 'policyVersion' | 'permissionRevision' | 'exportAllowedAtRead' | 'classification'>): EvidenceAccessPolicy {
  return {
    actorId: identity.actorId, effectiveUserId: identity.effectiveUserId, sessionId: identity.sessionId,
    policyVersion: policy.policyVersion, permissionRevision: policy.permissionRevision,
    exportAllowedAtRead: policy.exportAllowedAtRead, classification: policy.classification,
    externalModel: policy.classification === 'restricted' ? 'prohibited' : 'requires_disclosure_check',
  };
}

export function delivery(result: QueryResult, policy: EvidenceAccessPolicy, interpretation: {
  sourceType: string; observedAt: string | null; period: unknown; metric: string; unit?: string | null;
}): QueryDelivery {
  const { sourceType, observedAt, period, metric, unit } = interpretation;
  const evidence = createEvidencePackage([createEvidence({
    entityIds: [...result.table.rows.map(row => row.entityId), ...result.sources.map(source => source.entityId)],
    sourceType, sourceVersion: result.dataVersion, observedAt, period: evidenceValue(period),
    metric, unit: unit ?? null,
    value: evidenceValue({ table: result.table, analysis: result.analysis, sources: result.sources }),
    scope: evidenceValue({ fingerprint: result.scopeFingerprint, parameters: result.parameters }),
    quality: evidenceValue({ registryVersion: result.registryVersion, limitations: result.limitations }),
    accessPolicy: policy,
  })]);
  return { result, evidence };
}

/** Catalog, filters, ranking and market aggregates/compare/trends share the validated plan engine. */
export async function queryMarket(context: BusinessQueryContext, input: QueryPlan, limit?: number): Promise<QueryDelivery> {
  const { client, request } = context, { signal } = request;
  const proposed = parseQueryPlan(input);
  const identity = await businessIdentity(context);
  const authority = await loadDataAuthority(client, identity, signal);
  const { plan, deniedFields } = restrictRankProjection(proposed, authority);
  authorizeScopedPlan(plan, authority);
  const snapshots = await readQuerySnapshots(client, identity, authority, plan, signal);
  const full = executeQueryPlan(plan, snapshots);
  const result = limit === undefined ? full : {
    ...projectResultRows(full, full.table.rows.slice(0, limit)),
    limitations: full.table.rows.length > limit
      ? [...full.limitations, `共匹配 ${full.table.rows.length} 行，本次交付前 ${limit} 行。`] : full.limitations,
  };
  const current = await loadDataAuthority(client, identity, signal);
  if (current.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
  const readAt = snapshots[0]?.queryScope?.readAt;
  const periods = snapshots.flatMap(snapshot => snapshot.period ? [snapshot.period] : []);
  const metric = 'metric' in plan && !plan.metrics?.length ? plan.metric
    : 'field' in plan ? plan.field : result.table.id;
  const unit = 'metric' in plan && !plan.metrics?.length
    ? plan.metric === 'vacancy' ? 'ratio' : plan.metric === 'rent' ? numericFields.netEffectiveRent.unit : numericFields.totalArea.unit
    : 'field' in plan ? numericFields[plan.field].unit : null;
  const policy = accessPolicy(identity, {
    policyVersion: authority.policyVersion, permissionRevision: authority.permissionRevision,
    exportAllowedAtRead: authority.grants.includes('export:internal'), classification: 'internal',
  });
  return delivery(deniedFields.length ? { ...result, limitations: [...result.limitations, '未获权显示字段：' + deniedFields.join('、')] } : result,
    policy, { sourceType: 'authoritative-query', observedAt: typeof readAt === 'string' ? readAt : null,
      period: periods.length === 1 ? periods[0] : periods.length ? periods : null, metric,
      unit });
}

export async function queryLatestFormalPeriods(context: BusinessQueryContext, scope: Scope, fieldGroups: NumericField[][]) {
  const { client, request } = context, { signal } = request;
  const plan = parseQueryPlan({ operation: 'list', fields: [], period: null, scope });
  const identity = await businessIdentity(context);
  const authority = await loadDataAuthority(client, identity, signal);
  authorizeScopedPlan(plan, authority);
  const availability = await readCommonMarketPeriods(client, identity, authority, plan.scope, fieldGroups, signal);
  const latestFormal = latestFormalQuarter(availability.periods);
  const value = evidenceValue(availability);
  const evidence = createEvidencePackage([createEvidence({
    entityIds: plan.scope.buildingIds ?? [], sourceType: availability.version,
    sourceVersion: createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    observedAt: availability.read_at, period: latestFormal, metric: 'latest_formal_period', value, unit: null,
    scope: evidenceValue(plan.scope), quality: evidenceValue({ truncated: availability.truncated, fields: availability.fields }),
    accessPolicy: accessPolicy(identity, { policyVersion: authority.policyVersion, permissionRevision: authority.permissionRevision,
      exportAllowedAtRead: authority.grants.includes('export:internal'), classification: 'internal' }),
  })]);
  return { availability, latestFormal, evidence };
}

export async function queryPeriodCoverage(context: BusinessQueryContext, input: Readonly<{
  scope: Scope; period: Quarter; fields: NumericField[];
}>) {
  const { client, request } = context, { signal } = request;
  const plan = parseQueryPlan({ operation: 'list', ...input, period: quarterSchema.parse(input.period) });
  const identity = await businessIdentity(context);
  const authority = await loadDataAuthority(client, identity, signal);
  authorizeScopedPlan(plan, authority);
  const [coverage, availability] = await Promise.all([
    readQuarterlyCoverage(client, identity, authority, plan.scope, input.fields, input.period, signal),
    readAvailablePeriods(client, identity, authority, plan.scope, input.fields, signal),
  ]);
  const assessment = assessPeriodCoverage(coverage, { formalPeriods: availability.periods });
  const value = evidenceValue({ coverage, assessment });
  const evidence = createEvidencePackage([createEvidence({
    entityIds: plan.scope.buildingIds ?? [], sourceType: 'quarterly-source-coverage',
    sourceVersion: createHash('sha256').update(coverage.version).update('\0').update(coverage.database_snapshot)
      .update('\0').update(JSON.stringify(value)).digest('hex'),
    observedAt: coverage.read_at, period: input.period, metric: 'formal_sample_coverage', value, unit: 'ratio',
    scope: evidenceValue(plan.scope), quality: evidenceValue({ sampledFields: coverage.fields, availabilityTruncated: availability.truncated,
      formalStatus: assessment.formalStatus, formalBuildings: assessment.formalBuildings, catalogBuildings: assessment.catalogBuildings,
      comparability: assessment.comparability }),
    accessPolicy: accessPolicy(identity, { policyVersion: authority.policyVersion, permissionRevision: authority.permissionRevision,
      exportAllowedAtRead: authority.grants.includes('export:internal'), classification: 'internal' }),
  })]);
  return { coverage, assessment, evidence };
}

/** Dossiers, published submarket material, future-supply records and stacking-plan floor/unit snapshots. */
export async function queryProject(context: BusinessQueryContext, input: ProjectQuery, project?: (result: QueryResult) => QueryResult): Promise<QueryDelivery> {
  const { client, request } = context, { signal } = request;
  const plan = businessPlanSchema.parse(input);
  const identity = await businessIdentity(context);
  const stackingAuthority = plan.tool === 'query_stacking_plan' ? await requireStackingPlanManagement({ ...context, actor: identity }) : undefined;
  const snapshot = await loadBusinessSnapshot(client, identity, signal, plan);
  if (stackingAuthority) await requireStackingPlanManagement({ ...context, actor: identity }, stackingAuthority.permissionRevision);
  const built = buildBusinessResult(snapshot, plan);
  const result = project ? project(built) : built;
  return delivery(result, accessPolicy(identity, { policyVersion: snapshot.version, permissionRevision: snapshot.permission_revision,
    exportAllowedAtRead: snapshot.export, classification: plan.tool === 'query_stacking_plan' ? 'restricted' : 'confidential' }),
  { sourceType: snapshot.version, observedAt: null, period: 'period' in plan ? plan.period ?? null : null, metric: plan.tool });
}

export async function requireStackingPlanManagement(context: BusinessQueryContext, permissionRevision?: string) {
  const identity = await businessIdentity(context);
  const authority = await loadDataAuthority(context.client, identity, context.request.signal);
  if (!authority.permissions || !evaluatePermission(authority.permissions, 'manage')
    || (permissionRevision !== undefined && permissionRevision !== authority.permissionRevision)) throw new Error('QUERY_DENIED');
  return authority;
}

export async function queryTransactions(context: BusinessQueryContext, input: LeaseQuery, options?: {
  category?: 'office' | 'business_park'; summarize?: boolean; includeRecordMetadata?: boolean; districts?: string[];
}) {
  const { client, request } = context, { signal } = request;
  const plan = leasePlanSchema.parse(input);
  const identity = await businessIdentity(context);
  const snapshot = await loadLeaseSnapshot(client, identity, signal, plan.source);
  authorizeLeasePlan(plan, snapshot);
  if (plan.industry?.toUpperCase() === 'TMT') {
    return { kind: 'clarification', reason: 'ambiguous_industry', explicitFilter: { industries: ['TMT'] } } as const;
  }
  const categories = options?.category || options?.districts
    ? await readLeaseMetadata(client, snapshot, plan, signal, false) : undefined;
  const includeRow = categories && options ? (row: typeof snapshot.rows[number]) => {
    const details = categories.get(row.id);
    return (!options.category || leaseCategory(details?.building_grade) === options.category)
      && (!options.districts || !!details?.district && options.districts.includes(details.district));
  } : undefined;
  const base = buildLeaseResult(snapshot, plan, { includeRow, summarize: options?.summarize && !options.includeRecordMetadata });
  const ids = new Set(base.table.rows.map(row => row.entityId));
  // Read identifiable fields only for the selected, ranked records.
  const metadata = options?.includeRecordMetadata ? await readLeaseMetadata(client, {
    ...snapshot, rows: snapshot.rows.filter(row => ids.has(leaseRecordEntityId(row.id))),
  }, plan, signal, true) : undefined;
  const result = metadata ? buildLeaseResult(snapshot, plan, { includeRow, summarize: options?.summarize, includeDetailSources: true, metadata }) : base;
  if (metadata || categories) {
    const current = await loadLeaseSnapshot(client, identity, signal, plan.source);
    if (leaseSnapshotHash(current) !== leaseSnapshotHash(snapshot)) throw new Error('QUERY_DENIED');
  }
  const scope = options ?? {};
  const enriched = metadata || categories ? { ...result, dataVersion: createHash('sha256').update(result.dataVersion).update(JSON.stringify(scope))
    .update(JSON.stringify([...(categories ?? [])].sort(([a], [b]) => a.localeCompare(b)))).digest('hex'),
    parameters: { ...result.parameters, v2Filters: scope },
    limitations: [...result.limitations, ...(options?.category ? ['仅纳入成交中有明确楼宇等级且可归为所选类别的记录。'] : [])] } : result;
  return { kind: 'result', ...delivery(enriched, accessPolicy(identity, {
    policyVersion: snapshot.version, permissionRevision: snapshot.permission_revision,
    exportAllowedAtRead: snapshot.export, classification: 'restricted',
  }), { sourceType: snapshot.version, observedAt: null, period: { from: plan.from, to: plan.to },
    metric: plan.mode === 'details' ? 'transaction_detail' : 'transaction_area_and_record_count' }) } as const;
}

export async function businessIdentity(context: BusinessQueryContext) {
  if (!context.actor) return verifyQueryIdentity(context.request, context.client);
  context.request.signal.throwIfAborted();
  if (context.actor.expiresAt <= Date.now()) throw new Error('QUERY_DENIED');
  return context.actor;
}

export { quarterSchema, numericFields, businessPlanSchema, leasePlanSchema };
export { profileFieldNames } from '../../intelligence/business/protocol';
export * from './catalog';

export function projectResultRows(result: QueryResult, rows: QueryResult['table']['rows']): QueryResult {
  const ids = new Set(rows.flatMap(row => Object.values(row.cells).flatMap(cell => [...cell.sourceIds])));
  return { ...result, table: { ...result.table, rows }, sources: result.sources.filter(source => ids.has(source.id)) };
}

export async function mayReadBusinessEvidence(context: BusinessQueryContext, permissionRevision: string) {
  const identity = await businessIdentity(context);
  const authority = await loadDataAuthority(context.client, identity, context.request.signal);
  if (authority.permissionRevision !== permissionRevision || !authority.grants.includes('query:catalog')) throw new Error('QUERY_DENIED');
  return authority;
}
