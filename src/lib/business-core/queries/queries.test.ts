// @vitest-environment node
import { permissionFixture } from '@/src/lib/permissions/testing';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { queryMarket, queryPeriodCoverage, queryProject, queryTransactions } from './index';
import { verifyEvidence } from '../evidence';
import { syntheticQ3 } from '../semantics/coverage.fixture';

vi.mock('server-only', () => ({}));

const buildingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const revision = 'a'.repeat(64);
const q2 = { year: 2026, quarter: 2 };
const q3 = { year: 2026, quarter: 3 };
const readAt = '2026-11-20T00:00:00Z';
const scope = { inventory: 'tracked', submarkets: ['CBD'] } as const;
const marketScope = { ...scope, submarkets: [...scope.submarkets] };
const authority = {
  allowed: true, access_policy: 'unified-role/1', permission_context: permissionFixture(), actor_id: buildingId, effective_user_id: buildingId,
  session_id: sessionId, policy_version: 'market-test', permission_revision: revision,
  capabilities: ['query:catalog', 'query:brochure', 'query:quarter', 'export:internal'], fields: ['height', 'netEffectiveRent', 'totalArea'],
  all_submarkets: false, submarkets: ['CBD'], all_buildings: false, building_ids: [buildingId],
};
const raw = {
  snapshot_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', database_snapshot: '1:2:', read_at: readAt,
  expected_count: 1, complete: true, periods: [], fields: ['height'], inventory_time: 'current_catalog',
  brochure_selection: 'all_unresolved_record_candidates',
  rows: [{ id: buildingId, name: '合成楼宇', submarket: 'CBD', grade: 'A', is_active: true, tracking_scope: 'tracked', version: revision,
    metrics: [], brochures: [{ id: 'source-1', version: revision, recorded_at: null, values: { height: '210.125' } }],
  }],
};

function context(responses: Record<string, unknown> = {}, header?: [string, string]) {
  const claims = Buffer.from(JSON.stringify({ sub: buildingId, session_id: sessionId, exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
  const headers = new Headers({ authorization: 'Bearer e30.' + claims + '.signature' });
  if (header) headers.set(...header);
  const rpc = vi.fn((name: string) => ({
    abortSignal: async () => ({ data: responses[name] ?? (name === 'ai_query_authority' ? authority : raw), error: null }),
  }));
  const client = {
    rpc, auth: { getUser: async () => ({ data: { user: { id: buildingId } }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin', session_id: sessionId }, error: null }) }) }) }),
  } as unknown as SupabaseClient;
  return { client, request: new Request('https://example.test', { headers }), rpc };
}

describe('shared authoritative query facade', () => {
  const rank = { operation: 'rank', field: 'height', projection: ['parking'], limit: 1, direction: 'desc', period: null, scope: marketScope } as const;

  it('uses the authenticated RPC scope and wraps a numeric result without widening optional fields', async () => {
    const env = context();
    const { result, evidence } = await queryMarket(env, { ...rank, projection: [...rank.projection] });
    expect(env.rpc.mock.calls.map(([name]) => name)).toEqual(['ai_query_authority', 'ai_query_snapshot_read', 'ai_query_authority']);
    expect(result.table.rows[0].cells.height).toMatchObject({ value: { numeric: 210.125 } });
    expect(result.table.rows[0].cells).not.toHaveProperty('parking');
    expect(evidence.evidence[0]).toMatchObject({ sourceVersion: result.dataVersion, unit: 'm',
      observedAt: readAt, accessPolicy: { actorId: buildingId, sessionId, permissionRevision: revision, exportAllowedAtRead: true } });
    expect(verifyEvidence(evidence.evidence[0])).toBe(true);
  });

  it('rejects impersonation and out-of-scope and denied reads before reading a snapshot', async () => {
    const impersonated = context({}, ['x-colliers-impersonate-user', buildingId]);
    await expect(queryMarket(impersonated, { ...rank, projection: ['parking'] })).rejects.toThrow();
    expect(impersonated.rpc).not.toHaveBeenCalled();
    const env = context();
    await expect(queryMarket(env, { ...rank, projection: ['parking'], scope: { ...marketScope, submarkets: ['金融街'] } }))
      .rejects.toThrow('QUERY_DENIED');
    expect(env.rpc.mock.calls.map(([name]) => name)).toEqual(['ai_query_authority']);
    const denied = context({ ai_query_authority: { allowed: false } });
    await expect(queryMarket(denied, { ...rank, projection: ['parking'] })).rejects.toThrow('QUERY_DENIED');
    expect(denied.rpc).toHaveBeenCalledTimes(1);
  });

  it('uses formal availability, retains incomplete-quarter source metadata and preserves evidence integrity', async () => {
    const env = context({
      ai_query_quarterly_coverage: { ...syntheticQ3, formal: { ...syntheticQ3.formal, valid_buildings: 0 } },
      ai_query_available_periods: { version: 'authorized-periods/1', permission_revision: revision,
        read_at: readAt, inventory_time: 'current_catalog', fields: syntheticQ3.fields, truncated: false, periods: [q2] },
    });
    const result = await queryPeriodCoverage(env, { scope: marketScope, period: q3, fields: syntheticQ3.fields });
    expect(result.assessment).toMatchObject({ formalStatus: 'no_formal_sample', latestFormal: q2, reference: { buildings: 36 } });
    expect(verifyEvidence(result.evidence.evidence[0])).toBe(true);
  });

  it('keeps project and lease policy revisions, non-exportability and model disclosure controls', async () => {
    const env = context({
      ai_business_research_snapshot: { allowed: true, version: 'business-research/1', permission_revision: revision, export: false, records: [] },
      ai_lease_research_snapshot: { allowed: true, version: 'lease-research/1', permission_revision: revision,
        export: false, details: false, financials: false, sources: ['live'], minGroupSize: 3, rows: [], links: [] },
    });
    const project = await queryProject(env, { tool: 'query_stacking_plan', buildingIds: [buildingId] });
    const lease = { source: 'live', from: '2026-01-01', to: '2026-07-01' } as const;
    const transactions = await queryTransactions(env, lease);
    const expected = { classification: 'restricted', externalModel: 'prohibited', exportAllowedAtRead: false, permissionRevision: revision };
    expect(project.evidence.accessPolicies[0]).toMatchObject(expected);
    expect(transactions).toMatchObject({ kind: 'result', evidence: { accessPolicies: [expected] } });
    await expect(queryTransactions(env, { ...lease, mode: 'details' })).rejects.toThrow('QUERY_DENIED');
    await expect(queryTransactions(env, { ...lease, industry: 'TMT' })).resolves.toMatchObject({ kind: 'clarification' });
  });
});
