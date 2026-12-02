import 'server-only';
import { createHash } from 'node:crypto';
import type { input as SchemaInput } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { businessPlanSchema, type BusinessPlan } from '../../intelligence/business/protocol';
import { buildBusinessResult, loadBusinessSnapshot } from '../../intelligence/business/research';
import { leasePlanSchema } from '../../intelligence/lease/protocol';
import { authorizeLeasePlan, buildLeaseResult, loadLeaseSnapshot } from '../../intelligence/lease/research';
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
import { assessPeriodCoverage, latestFormalQuarter } from '../semantics';

/** Supply the server RPC client and the original authenticated request. */
export type BusinessQueryContext = Readonly<{ client: SupabaseClient; request: Request }>;
export type { QueryPlan, QueryResult, BusinessPlan, Quarter, NumericField };
export type LeaseQuery = SchemaInput<typeof leasePlanSchema>;
export type ProjectQuery = SchemaInput<typeof businessPlanSchema>;
type Scope = QueryPlan['scope'];
type QueryDelivery = Readonly<{ result: QueryResult; evidence: EvidencePackage }>;

function evidenceValue(value: unknown): EvidenceValue {
  // Query results use JSON transport with optional object properties. Retain exact
  // fractions alongside numeric values, and fail on non-finite numbers.
  return JSON.parse(JSON.stringify(value, (_key, child: unknown) => {
    if (typeof child === 'number' && !Number.isFinite(child)) throw new Error('EVIDENCE_INVALID_VALUE');
    return child;
  })) as EvidenceValue;
}

function accessPolicy(identity: VerifiedQueryIdentity,
  policy: Pick<EvidenceAccessPolicy, 'policyVersion' | 'permissionRevision' | 'exportAllowedAtRead' | 'classification'>): EvidenceAccessPolicy {
  return {
    actorId: identity.actorId, effectiveUserId: identity.effectiveUserId, sessionId: identity.sessionId, ...policy,
    externalModel: policy.classification === 'restricted' ? 'prohibited' : 'requires_disclosure_check',
  };
}

function delivery(result: QueryResult, policy: EvidenceAccessPolicy, interpretation: {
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
export async function queryMarket(context: BusinessQueryContext, input: QueryPlan): Promise<QueryDelivery> {
  const { client, request } = context, { signal } = request;
  const proposed = parseQueryPlan(input);
  const identity = await verifyQueryIdentity(request, client);
  const authority = await loadDataAuthority(client, identity, signal);
  const { plan, deniedFields } = restrictRankProjection(proposed, authority);
  authorizeScopedPlan(plan, authority);
  const snapshots = await readQuerySnapshots(client, identity, authority, plan, signal);
  const result = executeQueryPlan(plan, snapshots);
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
  const identity = await verifyQueryIdentity(request, client);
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
  const identity = await verifyQueryIdentity(request, client);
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
    scope: evidenceValue(plan.scope), quality: evidenceValue({ sampledFields: coverage.fields, availabilityTruncated: availability.truncated }),
    accessPolicy: accessPolicy(identity, { policyVersion: authority.policyVersion, permissionRevision: authority.permissionRevision,
      exportAllowedAtRead: authority.grants.includes('export:internal'), classification: 'internal' }),
  })]);
  return { coverage, assessment, evidence };
}

/** Dossiers, published submarket material, future-supply records and stacking-plan floor/unit snapshots. */
export async function queryProject(context: BusinessQueryContext, input: ProjectQuery): Promise<QueryDelivery> {
  const { client, request } = context, { signal } = request;
  const plan = businessPlanSchema.parse(input);
  const identity = await verifyQueryIdentity(request, client);
  const snapshot = await loadBusinessSnapshot(client, identity, signal, plan);
  const result = buildBusinessResult(snapshot, plan);
  return delivery(result, accessPolicy(identity, { policyVersion: snapshot.version, permissionRevision: snapshot.permission_revision,
    exportAllowedAtRead: snapshot.export, classification: plan.tool === 'query_stacking_plan' ? 'restricted' : 'confidential' }),
  { sourceType: snapshot.version, observedAt: null, period: 'period' in plan ? plan.period ?? null : null, metric: plan.tool });
}

export async function queryTransactions(context: BusinessQueryContext, input: LeaseQuery) {
  const { client, request } = context, { signal } = request;
  const plan = leasePlanSchema.parse(input);
  const identity = await verifyQueryIdentity(request, client);
  const snapshot = await loadLeaseSnapshot(client, identity, signal);
  authorizeLeasePlan(plan, snapshot);
  if (plan.industry?.toUpperCase() === 'TMT') {
    return { kind: 'clarification', reason: 'ambiguous_industry', explicitFilter: { industries: ['TMT'] } } as const;
  }
  const result = buildLeaseResult(snapshot, plan);
  return { kind: 'result', ...delivery(result, accessPolicy(identity, {
    policyVersion: snapshot.version, permissionRevision: snapshot.permission_revision,
    exportAllowedAtRead: snapshot.export, classification: 'restricted',
  }), { sourceType: snapshot.version, observedAt: null, period: { from: plan.from, to: plan.to },
    metric: plan.mode === 'details' ? 'transaction_detail' : 'transaction_area_and_record_count' }) } as const;
}
