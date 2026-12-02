import * as XLSX from 'xlsx';
import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptAuditContent } from '../auditCrypto';
import { queryReplySchema } from '@/src/services/trustedQueryClient';
import type { AuditKeys } from '../auditStore';
import type { Quarter } from '../contracts';
import questions from '@/scripts/verification/fixtures/ai-consultant-questions.json';

const identityState = vi.hoisted(() => ({
  actorId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', effectiveUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', modelConfigured: false, modelIntent: null as unknown,
}));
vi.mock('../serverAuthority', async importOriginal => ({
  ...await importOriginal<typeof import('../serverAuthority')>(),
  verifyQueryIdentity: vi.fn(async () => ({ actorId: identityState.actorId, effectiveUserId: identityState.effectiveUserId,
    sessionId: identityState.sessionId, expiresAt: Date.now() + 60000 })),
}));
vi.mock('../modelIntent', async importOriginal => ({
  ...await importOriginal<typeof import('../modelIntent')>(),
  semanticModelConfigured: () => identityState.modelConfigured,
  understandWithModel: vi.fn(async () => ({ intent: identityState.modelIntent, usage: { model: 'synthetic-intent', inputTokens: 30, outputTokens: 40, calls: 1 } })),
}));
import { handleAgentSubmission } from '../../agent/agentHttp';
import { buildResultArtifact } from '../artifacts';
import { handleQuerySubmission } from '../http';
import { understandWithModel } from '../modelIntent';

const keys: AuditKeys = { keyId: 'semantic-http-fixture', encryptionKey: new Uint8Array(32).fill(31), digestKey: new Uint8Array(32).fill(32) };
type RpcArgs = Record<string, unknown>;
type Event = { request_id: string; event_id: string; sequence: number; kind: string; cipher: unknown; payload_digest: string };
type Stream = { actor: string; effective: string; digest: string; state: string; events: Event[] };
type Submission = { idempotencyKey: string; question: string; conversation: { id: string; parentRequestId?: string } };
const quarters: Quarter[] = [{ year: 2025, quarter: 4 }, { year: 2026, quarter: 1 }, { year: 2026, quarter: 2 }, { year: 2026, quarter: 3 }];
const quarterKey = (p: Quarter) => `${p.year}Q${p.quarter}`;

/** An in-memory RPC contract fixture, not a database/auth/RLS integration claim.
 * The HTTP router, audit encryption/store, context decoder, planner, snapshot
 * normalization, executor, deterministic calculations and delivery sealing are real. */
function harness() {
  const streams = new Map<string, Stream>();
  const config = { revision: 'a'.repeat(64), enabled: true, allSubmarkets: true, submarkets: ['CBD', '金融街'],
    fields: ['height', 'floors', 'parking', 'totalArea', 'vacantArea', 'netEffectiveRent'],
    failRpc: null as string | null, failKind: null as string | null, modelBudget: true, available: [...quarters],
    buildings: [
      { id: '10000000-0000-4000-8000-000000000001', name: 'CBD合成楼宇', submarket: 'CBD', rent: 100 },
      { id: '10000000-0000-4000-8000-000000000002', name: '金融街合成楼宇', submarket: '金融街', rent: 200 },
    ] as Array<{ id: string; name: string; submarket: string; rent: number; vacant?: number; grade?: string; longitude?: number; latitude?: number;
      periods?: Quarter[]; height?: number | null }>,
    projects: {} as Record<string, string[]>, exportAllowed: false, profileAllowed: false,
    availableByFields: {} as Record<string, Quarter[]>, availableByMarket: {} as Record<string, Quarter[]>,
    afterAppend: null as ((kind: string) => void) | null, afterContextRead: null as (() => void) | null };
  const result = (data: unknown) => ({ data, error: null });
  const failure = (code = 'XX000', message = 'synthetic service failure') => ({ data: null, error: { code, message } });
  function receipt(event: Event, replayed = false) { return result({ event_id: event.event_id, sequence: event.sequence, event_hash: 'b'.repeat(64), replayed }); }
  function append(args: RpcArgs, kind: string, stream: Stream) {
    const event: Event = { request_id: args.p_request_id as string, event_id: args.p_event_id as string,
      sequence: stream.events.length + 1, kind, cipher: args.p_cipher, payload_digest: args.p_payload_digest as string };
    stream.events.push(event);
    if (['received', 'running', 'succeeded', 'denied', 'failed', 'cancelled'].includes(kind)) stream.state = kind;
    config.afterAppend?.(kind);
    return receipt(event);
  }
  const rpc = vi.fn((rawName: string, args: RpcArgs) => ({ abortSignal: async (signal: AbortSignal) => {
    if (rawName.endsWith('_operational_v2')) return failure('PGRST202', `Could not find function ${rawName}`);
    const name=rawName.replace(/_operational$/, '');
    if(name==='ai_control_runtime')return {data:null,error:{code:'PGRST202',message:'Could not find ai_control_runtime'}};
    signal.throwIfAborted();
    if (name === config.failRpc || (name === 'ai_query_audit_append' && args.p_kind === config.failKind)) return failure();
    if (name === 'ai_query_record_intake' || name === 'ai_query_record_ingress') return result({});
    if (name === 'ai_query_audit_receive') {
      const id = args.p_request_id as string, old = streams.get(id);
      if (old) return old.digest === args.p_payload_digest ? receipt(old.events[0], true) : failure('22023', 'audit idempotency conflict');
      const stream: Stream = { actor: args.p_actor as string, effective: args.p_effective as string, digest: args.p_payload_digest as string, state: 'received', events: [] };
      streams.set(id, stream); return append(args, 'received', stream);
    }
    if (name === 'ai_query_audit_append') {
      const stream = streams.get(args.p_request_id as string);
      return stream ? append(args, args.p_kind as string, stream) : failure();
    }
    if (name === 'ai_query_authority') return config.enabled ? result({ allowed: true, access_policy: 'admin-only/1',
      actor_id: args.p_actor, effective_user_id: args.p_effective, session_id: args.p_session,
      policy_version: 'synthetic-policy/1', permission_revision: config.revision,
      capabilities: ['query:catalog', 'query:quarter', 'query:brochure', ...(config.exportAllowed ? ['export:internal'] : [])], fields: config.fields,
      all_submarkets: config.allSubmarkets, submarkets: config.submarkets, all_buildings: true, building_ids: [],
    }) : result({ allowed: false });
    if (name === 'ai_query_context_read') {
      const stream = streams.get(args.p_request_id as string);
      if (!config.enabled || !stream || stream.actor !== args.p_actor || stream.effective !== args.p_effective) return result({ allowed: false });
      const read = result({ allowed: true, state: stream.state, permission_revision: config.revision,
        events: stream.events.filter(event => ['received', 'running', 'tool_finished', 'denied'].includes(event.kind)) });
      config.afterContextRead?.();
      return read;
    }
    if (name === 'ai_query_result_read') {
      const stream = streams.get(args.p_request_id as string);
      if (!stream || stream.actor !== args.p_actor || stream.effective !== args.p_effective) return result({ allowed: false });
      return result({ allowed: true, state: stream.state, permission_revision: config.revision,
        head_sequence: stream.events.length, head_hash: 'b'.repeat(64), events: args.p_action === 'status' ? [] : stream.events });
    }
    if (name === 'ai_query_result_sources_allowed') return result({ allowed: true,
      permission_revision: config.revision, source_policy: 'catalog-dimensions/1' });
    if (name === 'ai_query_history') return result({ allowed: true });
    if (name === 'ai_business_research_snapshot') {
      const plan = args.p_plan as { tool: string; buildingIds?: string[] };
      if (!config.profileAllowed) return result({ allowed: false });
      if (plan.tool === 'capabilities') return result({ allowed: true, modules: ['profile'], profileFields: ['address'], submissions: false, export: false });
      return result({ allowed: true, version: 'business-research/1', permission_revision: config.revision, export: false,
        records: config.buildings.filter(row => plan.buildingIds?.includes(row.id)).map(row => ({
          id: row.id, buildingId: row.id, name: row.name, data: [{
            table: 'buildings', id: row.id, version: 'c'.repeat(64), recordedAt: null, asOf: null, period: null, values: { name: row.name },
          }, {
            table: 'building_brochure_data', id: row.id + '/brochure', version: 'e'.repeat(64),
            recordedAt: '2026-10-01T00:00:00Z', asOf: null, period: null, values: { address: '合成路88号' },
          }],
        })) });
    }
    if (name === 'ai_query_available_periods') {
      const markets = args.p_submarkets as string[] | null, ids = args.p_building_ids as string[] | null;
      const candidates = config.buildings.filter(row => (!ids || ids.includes(row.id)) && (!markets || markets.includes(row.submarket)));
      const byCandidate = candidates.some(row => row.periods) ? config.available.filter(period => candidates.some(row =>
        !row.periods || row.periods.some(available => quarterKey(available) === quarterKey(period)))) : config.available;
      return result({ version: 'authorized-periods/1', permission_revision: config.revision,
        read_at: '2026-11-15T10:00:00Z', inventory_time: 'current_catalog', fields: args.p_fields, truncated: false,
        periods: config.availableByMarket[markets?.join(',') ?? ''] ?? config.availableByFields[(args.p_fields as string[]).join(',')] ?? byCandidate });
    }
    if (name === 'ai_query_quarterly_coverage') {
      const year = args.p_year as number, quarter = args.p_quarter as number;
      const pending = year === 2026 && quarter === 3;
      const count = pending ? 2 : 0;
      return result({
        version: 'quarterly-source-coverage/1', permission_revision: config.revision, year, quarter,
        fields: args.p_fields, read_at: '2026-11-20T00:00:00Z', database_snapshot: 'fixture-snapshot',
        catalog_buildings: 2,
        formal: { source: 'building_metrics', rows: 0, buildings: 0, valid_buildings: 0,
          unlocked_rows: 0, draft_rows: 0, incomplete_lock_evidence: 0, locked_draft_conflicts: 0,
          duplicate_metric_rows: 0 },
        submitted: { source: 'quarterly_submissions', rows: pending ? 3 : 0, buildings: count,
          latest_rows: count, superseded_rows: pending ? 1 : 0, latest_field_complete: count,
          zero_area_latest: 0, missing_rent_latest: 0, submitted_outside_calendar_quarter: 0 },
        overlap: { buildings: 0, conflicting_values: 0 },
      });
    }
    if (name === 'ai_query_model_budget') return result({ allowed: config.modelBudget });
    if (name === 'ai_query_snapshot_read') {
      const fields = args.p_fields as string[], periods = args.p_periods as Quarter[];
      const markets = args.p_submarkets as string[] | null;
      const ids = args.p_building_ids as string[] | null;
      const quarterFields = fields.filter(field => ['netEffectiveRent', 'vacantArea', 'totalArea'].includes(field));
      const brochureFields = fields.filter(field => !quarterFields.includes(field));
      const rows = config.buildings.filter(row => (!markets || markets.includes(row.submarket)) && (!ids || ids.includes(row.id))).map(row => ({
        id: row.id, name: row.name, submarket: row.submarket, grade: row.grade ?? 'A', is_active: true, tracking_scope: 'tracked', version: 'c'.repeat(64),
        metrics: quarterFields.length ? periods.filter(p => (row.periods ?? config.available).some(value => quarterKey(value) === quarterKey(p))).map(p => ({
          id: `${row.id}/${quarterKey(p)}`, year: p.year, quarter: p.quarter, version: 'd'.repeat(64), recorded_at: '2026-10-01T00:00:00Z',
          values: Object.fromEntries(quarterFields.map(field => [field, String(field === 'netEffectiveRent' ? row.rent + p.quarter : field === 'vacantArea' ? row.vacant ?? 1000 : 10000)])),
        })) : [],
        brochures: brochureFields.length ? [{ id: `${row.id}/brochure`, version: 'e'.repeat(64), recorded_at: null,
          values: Object.fromEntries(brochureFields.map(field => [field, field === 'height' && row.height === null ? null : String(field === 'height' ? row.height ?? 100 : 100)])) }] : [],
      }));
      return result({ snapshot_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', database_snapshot: 'synthetic-consistent-snapshot', read_at: '2026-11-15T10:00:00Z',
        expected_count: rows.length, complete: true, fields, periods, inventory_time: 'current_catalog', brochure_selection: 'all_unresolved_record_candidates', rows });
    }
    throw new Error(`Unexpected fixture RPC ${name}`);
  } }));
  const from = (table: string) => {
    let included: string[] = [];
    const builder = {
      select: () => builder, eq: () => builder, is: () => builder, or: () => builder, limit: () => builder,
      in: (column: string, values: string[]) => { if (column === 'id' || column === 'alias_name') included = values; return builder; },
      abortSignal: async () => result(table === 'buildings' ? config.buildings.filter(row => included.includes(row.id)).map(row => ({
        id: row.id, former_names: [], location_lng: row.longitude, location_lat: row.latitude,
      })) : included.flatMap(value => (config.projects[value] ?? []).map(building_id => ({ building_id })))),
    };
    return builder;
  };
  const invokeModel = vi.fn(async () => { throw new Error('synthetic model should not run'); });
  const dependencies = { client: { rpc, from } as unknown as SupabaseClient, enabled: true, keys, invokeModel };
  const submitAgent = async (body: Record<string, unknown>) => {
    const response = await handleAgentSubmission(new Request('https://synthetic.invalid/api/intelligence/query/agent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-session' }, body: JSON.stringify(body),
    }), dependencies);
    return { status: response.status, body: await response.json() };
  };
  const submit = async (body: Submission | Record<string, unknown>, headers: Record<string, string> = {}) => {
    const response = await handleQuerySubmission(new Request('https://synthetic.invalid/api/intelligence/query', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-session', ...headers }, body: JSON.stringify(body) }), dependencies);
    const wire = new Uint8Array(await response.arrayBuffer());
    const decodedBytes = response.headers.get('content-encoding') === 'gzip' ? gunzipSync(wire) : wire;
    return { status: response.status, headers: response.headers, body: JSON.parse(new TextDecoder().decode(decodedBytes)), wire, decodedBytes };
  };
  const calls = (name: string) => rpc.mock.calls.filter(([rpcName]) => rpcName.replace(/_operational$/, '') === name);
  const decoded = (requestId: string, kind: string) => {
    const stream = streams.get(requestId)!;
    return stream.events.filter(event => event.kind === kind).map(event => JSON.parse(decryptAuditContent(event.cipher,
      { requestId, eventId: event.event_id, actorId: stream.actor, effectiveUserId: stream.effective }, new Map([[keys.keyId, keys.encryptionKey]]))).content as Record<string, unknown>);
  };
  return { submit, submitAgent, invokeModel, config, calls, decoded, streams, rpc };
}
const input = (question: string, conversationId: string = randomUUID(), parentRequestId?: string): Submission => ({ idempotencyKey: randomUUID(), question,
  conversation: { id: conversationId, ...(parentRequestId ? { parentRequestId } : {}) } });

beforeEach(() => {
  identityState.actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; identityState.effectiveUserId = identityState.actorId;
  identityState.sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; identityState.modelConfigured = false; identityState.modelIntent = null;
  vi.mocked(understandWithModel).mockClear();
});

describe('P1 actual semantic HTTP and encrypted-context integration', () => {
  it('compresses a large authorized response without changing the decoded delivery digest or source evidence', async () => {
    const h = harness();
    const response = await h.submit(input('CBD、金融街净有效租金、空置率和季度总面积2025Q4至2026Q3按子市场和等级趋势各期样本'), { 'Accept-Encoding': 'gzip' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.wire.byteLength).toBeLessThan(response.decodedBytes.byteLength / 4);
    expect(response.headers.get('x-query-body-sha256')).toBe(createHash('sha256').update(response.decodedBytes).digest('hex'));
    expect(response.headers.get('x-query-delivery-token')).toBeTruthy();
    expect(response.body.result.parameters.executedPlan.operation).toBe('cross_trend');
    expect(response.body.result.sources.length).toBeGreaterThan(0);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    expect(h.decoded(response.body.requestId, 'succeeded')).toHaveLength(1);
  });

  it('rejects client-supplied cross-trend axes before a fact read and records the denied request', async () => {
    const h = harness();
    const result = await h.submit({ idempotencyKey: randomUUID(), question: '合成交叉趋势执行回归', plan: {
      operation: 'cross_trend', metric: 'rent', metrics: ['rent', 'vacancy', 'totalArea'],
      scope: { inventory: 'tracked', submarkets: ['CBD', '金融街'] },
      start: quarters[2], end: quarters[3], mode: 'per_period', rowGroups: [{ value: 'ungranted' }],
    } });
    expect(result.status).toBe(403);
    expect(result.body.status).toBe('denied'); expect(result.body).not.toHaveProperty('result');
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    expect(understandWithModel).not.toHaveBeenCalled();
    expect(h.decoded(result.body.requestId, 'received')).toHaveLength(1);
    expect(h.decoded(result.body.requestId, 'denied')).toMatchObject([{ reason: 'authorization_or_plan_rejected' }]);
    for (const kind of ['running', 'tool_started', 'tool_finished', 'response_generated', 'succeeded'])
      expect(h.decoded(result.body.requestId, kind)).toHaveLength(0);
  });

  it('multi-metric latest resolves independent valid-period intersection, executes once and replays its original receipt', async () => {
    const h = harness();
    // No building has every metric at once in this metadata contract fixture;
    // each metric does have valid independent observations in Q3.
    h.config.availableByFields = {
      'netEffectiveRent,totalArea,vacantArea': [],
      'netEffectiveRent,totalArea': [quarters[2], quarters[3]],
      'totalArea,vacantArea': [quarters[3]],
    };
    const question = input('比较最新季度CBD、金融街净有效租金和空置率');
    const first = await h.submit(question);
    expect(first.status).toBe(200);
    expect(first.body.result.parameters.executedPlan).toMatchObject({ metrics: ['rent', 'vacancy'], period: quarters[3], operation: 'group_aggregate' });
    expect(first.body.result.parameters.availablePeriods).toMatchObject({ availabilityMethod: 'intersection_of_independently_valid_metric_periods', periods: [quarters[3]] });
    expect(first.body.result.parameters.interpretation.periodBasis).toContain('不强制跨指标共同样本');
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    expect(h.calls('ai_query_snapshot_read')[0][1].p_fields).toEqual(['netEffectiveRent', 'totalArea', 'vacantArea']);
    expect(h.calls('ai_query_available_periods')).toHaveLength(4);
    h.config.availableByFields = {};
    h.config.available.push({ year: 2026, quarter: 4 });
    const replay = await h.submit(question);
    expect(replay.status).toBe(202);
    expect(replay.body.requestId).toBe(first.body.requestId);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    expect(h.calls('ai_query_available_periods')).toHaveLength(4);
    expect(understandWithModel).not.toHaveBeenCalled();
  });
  it('uses the latest common formal quarter even if one market has newer data', async () => {
    const h = harness();
    h.config.availableByMarket = { CBD: [quarters[2], quarters[3]], 金融街: [quarters[2]] };
    const response = await h.submit(input('比较最新季度CBD、金融街净有效租金'));
    expect(response.status).toBe(200);
    expect(response.body.result.parameters.executedPlan).toMatchObject({ period: quarters[2] });
    expect(response.body.result.parameters.interpretation.periodBasis).toContain('各子市场都有有效样本');
    expect(h.calls('ai_query_available_periods').map(([, args]) => args.p_submarkets)).toEqual([['CBD'], ['金融街']]);
  });

  it('multi-metric period lookup refuses an ungranted secondary field before any metadata or snapshot read', async () => {
    const h = harness(); h.config.fields = ['totalArea', 'netEffectiveRent'];
    const denied = await h.submit(input('最新季度CBD净有效租金和空置率'));
    expect(denied.status).toBe(403);
    expect(denied.body).not.toHaveProperty('result');
    expect(h.calls('ai_query_available_periods')).toHaveLength(0);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
  });
  it('multi-metric latest with no common period clarifies instead of discarding a metric or inventing values', async () => {
    const h = harness(); h.config.availableByFields = { 'netEffectiveRent,totalArea': [quarters[2]], 'totalArea,vacantArea': [quarters[3]] };
    const answer = await h.submit(input('最新季度CBD净有效租金和空置率'));
    expect(answer.status).toBe(422);
    expect(answer.body).not.toHaveProperty('result');
    expect(JSON.stringify(answer.body)).toContain('共同季度');
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
  });
  it('T01-T03 executes the four-turn CBD/financial-street comparison and data-anchored four-quarter trend', async () => {
    const h = harness(), conversation = randomUUID();
    const first = await h.submit(input('2026 年第三季度 CBD 的净有效租金是多少？', conversation));
    expect(first.status).toBe(200); expect(first.body.result.table.rows[0].cells.value.value.numeric).toBe(103);
    const second = await h.submit(input('金融街呢？', conversation, first.body.requestId));
    expect(second.status).toBe(200); expect(second.body.result.parameters.executedPlan).toMatchObject({ metric: 'rent', period: { year: 2026, quarter: 3 }, scope: { submarkets: ['金融街'] } });
    expect(second.body.result.table.rows[0].cells.value.value.numeric).toBe(203);
    const third = await h.submit(input('把这两个地区对比一下。', conversation, second.body.requestId));
    expect(third.status).toBe(200); expect(third.body.result.parameters.executedPlan.operation).toBe('group_aggregate');
    expect(third.body.result.table.rows).toHaveLength(2);
    const fourth = await h.submit(input('再看看过去四个季度的变化。', conversation, third.body.requestId));
    expect(fourth.status).toBe(200); expect(fourth.body.result.parameters.executedPlan).toMatchObject({ operation: 'group_trend',
      start: { year: 2025, quarter: 4 }, end: { year: 2026, quarter: 3 }, metric: 'rent', scope: { submarkets: ['CBD', '金融街'] } });
    expect(fourth.body.result.parameters.researchAnalysis.series).toHaveLength(2);
    for (const series of fourth.body.result.parameters.researchAnalysis.series) expect(series.overall.difference.exact).toEqual({ numerator: '-1', denominator: '1' });
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(4); expect(h.calls('ai_query_context_read')).toHaveLength(3);
    expect(understandWithModel).not.toHaveBeenCalled();
    expect(h.decoded(first.body.requestId, 'received')[0]).toMatchObject({ submittedText: '2026 年第三季度 CBD 的净有效租金是多少？', sessionId: identityState.sessionId, metadata: { conversation: { id: conversation } } });
    expect(h.decoded(fourth.body.requestId, 'tool_finished')[0]).toMatchObject({ plan: fourth.body.result.parameters.executedPlan });
    expect(fourth.headers.get('cache-control')).toBe('private, no-store'); expect(fourth.headers.get('x-query-delivery-token')).toBeTruthy();
  });

  it.each(['conversation', 'session', 'actor', 'effective', 'permission', 'fields', 'scope', 'missing'] as const)('T11 rejects a parent outside the current %s boundary before reading data', async boundary => {
    const h = harness(), question = input('2026Q3 CBD净有效租金'); const first = await h.submit(question); expect(first.status).toBe(200);
    let conversation = question.conversation.id, parent = first.body.requestId;
    if (boundary === 'conversation') conversation = randomUUID();
    if (boundary === 'session') identityState.sessionId = '99999999-9999-4999-8999-999999999999';
    if (boundary === 'actor') { identityState.actorId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; identityState.effectiveUserId = identityState.actorId; }
    if (boundary === 'effective') identityState.effectiveUserId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    if (boundary === 'permission') h.config.revision = 'f'.repeat(64);
    if (boundary === 'fields') h.config.fields = ['height'];
    if (boundary === 'scope') { h.config.allSubmarkets = false; h.config.submarkets = ['金融街']; }
    if (boundary === 'missing') parent = randomUUID();
    const periodsBefore = h.calls('ai_query_available_periods').length;
    const next = await h.submit(input('金融街呢', conversation, parent));
    expect(next.status).toBe(403); expect(next.body).not.toHaveProperty('result');
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1); expect(h.calls('ai_query_available_periods')).toHaveLength(periodsBefore);
    expect(understandWithModel).not.toHaveBeenCalled();
  });

  it('T13 retries the original key without another availability, model or snapshot read', async () => {
    const h = harness(), question = input('最新季度 CBD净有效租金');
    const first = await h.submit(question); expect(first.status).toBe(200);
    h.config.available.push({ year: 2026, quarter: 4 });
    const retry = await h.submit(question);
    expect(retry.status).toBe(202); expect(retry.body.requestId).toBe(first.body.requestId);
    expect(h.calls('ai_query_available_periods')).toHaveLength(1); expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    expect(h.decoded(first.body.requestId, 'running')).toHaveLength(1); expect(h.decoded(first.body.requestId, 'tool_finished')).toHaveLength(1);
    expect(understandWithModel).not.toHaveBeenCalled();
    const changed = await h.submit({ ...question, question: '金融街呢' }); expect(changed.status).toBe(409);
    expect(changed.body.requestId).not.toBe(first.body.requestId); expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
  });

  it('coalesces two concurrent submissions under the durable receipt before semantic preparation', async () => {
    const h = harness(), question = input('最新季度 CBD净有效租金');
    const results = await Promise.all([h.submit(question), h.submit(question)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 202]);
    expect(results[0].body.requestId).toBe(results[1].body.requestId);
    expect(h.calls('ai_query_available_periods')).toHaveLength(1); expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
  });

  it.each([
    { question: '查询净有效租金', reason: 'scope_required' },
    { question: 'CBD最贵的楼是哪栋？', reason: 'metric_required' },
    { question: 'CBD租赁成交情况', reason: 'unsupported' },
  ])('delivers $question over the actual 422 HTTP path and satisfies the browser response schema', async ({ question, reason }) => {
    const h = harness();
    const response = await h.submit(input(question));
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ status: 'clarification', code: 'conditions_required', reason, message: expect.any(String) });
    expect(queryReplySchema.parse(response.body)).toMatchObject({ status: 'clarification', reason });
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    expect(understandWithModel).not.toHaveBeenCalled();
  });
  it('defaults a clear conversational metric query to the latest authorized formal quarter', async () => {
    const h = harness();
    const response = await h.submit(input('CBD净有效租金'));
    expect(response.status).toBe(200);
    expect(response.body.result.parameters.executedPlan).toMatchObject({ period: quarters[3], metric: 'rent' });
    expect(understandWithModel).not.toHaveBeenCalled();
  });

  it('keeps a normal authorized factual query compatible with the same browser schema', async () => {
    const h = harness();
    const response = await h.submit(input('2026Q3 CBD净有效租金'));
    expect(response.status).toBe(200);
    expect(queryReplySchema.parse(response.body)).toMatchObject({ status: 'ready', requestId: response.body.requestId });
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    expect(understandWithModel).not.toHaveBeenCalled();
  });
  it('reports a DeepSeek provider failure separately from incomplete conditions, with no business read', async () => {
    const h = harness(); identityState.modelConfigured = true;
    vi.mocked(understandWithModel).mockRejectedValueOnce(new Error('MODEL_PROVIDER_UNAVAILABLE'));
    const response = await h.submit(input('2026Q3CBD净有效租金水平怎么样'));
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ status: 'clarification', reason: 'unrecognized' });
    expect(response.body.message).toContain('暂时没能确认');
    expect(queryReplySchema.parse(response.body).status).toBe('clarification');
    expect(understandWithModel).toHaveBeenCalledOnce();
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    expect(h.decoded(response.body.requestId, 'accounting')).toMatchObject([{ status: 'unavailable_or_invalid', attempts: 1 }]);
  });
  it('replays an audited clarification and carries each short answer through to a factual result', async () => {
    const h = harness(), question = input('CBD 最贵的楼是哪栋？');
    const first = await h.submit(question); expect(first.status).toBe(422);
    expect(first.body.options.map((option: { label: string }) => option.label)).toContain('净有效租金');
    const retry = await h.submit(question); expect(retry.status).toBe(422); expect(retry.body.options).toEqual(first.body.options);
    expect(h.calls('ai_query_available_periods')).toHaveLength(0); expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    const second = await h.submit(input('净有效租金', question.conversation.id, first.body.requestId)); expect(second.status).toBe(422);
    const third = await h.submit(input('最新季度', question.conversation.id, second.body.requestId));
    expect(third.status).toBe(200); expect(third.body.result.parameters.executedPlan).toMatchObject({ operation: 'rank', field: 'netEffectiveRent', period: { year: 2026, quarter: 3 }, scope: { submarkets: ['CBD'] } });
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
  });

  it('T11 refuses old available-quarter clarification when authorization narrows after preparation but catalog access remains', async () => {
    const h = harness(), initial = input('CBD最贵的楼是哪栋？');
    const metric = await h.submit(initial); expect(metric.status).toBe(422);
    h.config.afterAppend = kind => {
      if (kind !== 'denied') return;
      h.config.revision = 'f'.repeat(64); h.config.allSubmarkets = false; h.config.submarkets = ['金融街'];
    };
    const response = await h.submit(input('就按净有效租金', initial.conversation.id, metric.body.requestId));
    expect(response.status).toBe(403);
    expect(response.body).not.toHaveProperty('options'); expect(response.body).not.toHaveProperty('result');
    expect(response.headers.get('x-query-delivery-token')).toBeNull();
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    expect(h.calls('ai_query_available_periods')).toHaveLength(1);
    const denied = h.decoded(response.body.requestId, 'denied')[0];
    expect(denied.response).toMatchObject({ options: [expect.objectContaining({ label: '最新季度（2026Q3）' })] });
    expect(h.decoded(response.body.requestId, 'correction')).toContainEqual(expect.objectContaining({ delivery: 'not_sent', reason: 'authorization_changed_before_clarification' }));
    expect(h.decoded(response.body.requestId, 'delivery_receipt')).toHaveLength(0);
  });

  it('T11 also blocks clarification replay when its authorization changes after encrypted context read', async () => {
    const h = harness(), initial = input('CBD最贵的楼是哪栋？');
    const metric = await h.submit(initial); expect(metric.status).toBe(422);
    const question = input('就按净有效租金', initial.conversation.id, metric.body.requestId);
    const first = await h.submit(question); expect(first.status).toBe(422);
    expect(first.body.options[0].label).toBe('最新季度（2026Q3）');
    const deliveries = h.decoded(first.body.requestId, 'delivery_receipt').length;
    h.config.afterContextRead = () => {
      h.config.revision = 'f'.repeat(64); h.config.allSubmarkets = false; h.config.submarkets = ['金融街'];
    };
    const retry = await h.submit(question);
    expect(retry.status).toBe(403); expect(retry.body.requestId).toBe(first.body.requestId);
    expect(retry.body).not.toHaveProperty('options'); expect(retry.headers.get('x-query-delivery-token')).toBeNull();
    expect(h.decoded(first.body.requestId, 'delivery_receipt')).toHaveLength(deliveries);
    expect(h.decoded(first.body.requestId, 'correction')).toContainEqual(expect.objectContaining({ delivery: 'not_sent', reason: 'authorization_changed_before_clarification' }));
    expect(h.calls('ai_query_available_periods')).toHaveLength(1); expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
  });

  it('T14 executes the precise suggestion plan recovered from its authorized parent', async () => {
    const h = harness(), question = input('2026Q3 CBD净有效租金');
    const first = await h.submit(question); expect(first.status).toBe(200);
    const suggestion = first.body.result.parameters.suggestions.find((item: { id: string }) => item.id === 'same_period_vacancy');
    expect(suggestion).toBeDefined(); expect(suggestion).not.toHaveProperty('plan');
    const next = await h.submit(input(suggestion.question, question.conversation.id, first.body.requestId));
    expect(next.status).toBe(200); expect(next.body.result.parameters.executedPlan).toMatchObject({ operation: 'aggregate', metric: 'vacancy', period: { year: 2026, quarter: 3 }, scope: { submarkets: ['CBD'] } });
    expect(next.body.result.table.rows[0].cells.value.value.exact).toEqual({ numerator: '1', denominator: '10' });
    expect(h.calls('ai_query_snapshot_read')[1][1].p_fields).toEqual(['totalArea', 'vacantArea']);
  });

  it('AI5 Q3 explicitly distinguishes zero formal samples from unverified submitted buildings', async () => {
    const h = harness(); h.config.available = [quarters[2]];
    const answer = await h.submit(input('2026Q3 CBD净有效租金'));
    expect(answer.status).toBe(200);
    expect(answer.body.result.parameters.quarterlyCoverage).toMatchObject([{
      year: 2026, quarter: 3, formal: { valid_buildings: 0 },
      submitted: { rows: 3, buildings: 2, superseded_rows: 1 },
    }]);
    expect(answer.body.result.limitations.join('')).toContain('季度提交');
    expect(answer.body.result.limitations.join('')).toContain('最近正式有效季度为 2026Q2');
    expect(h.calls('ai_query_quarterly_coverage')).toHaveLength(1);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
  });

  it('T10 preserves an unavailable explicit quarter and returns no invented number', async () => {
    const h = harness(), result = await h.submit(input('2027Q2 CBD净有效租金'));
    expect(result.status).toBe(200); expect(result.body.result.parameters.executedPlan.period).toEqual({ year: 2027, quarter: 2 });
    expect(result.body.result.parameters.interpretation.unavailablePeriods).toEqual([{ year: 2027, quarter: 2 }]);
    expect(result.body.result.table.rows[0].cells.value).toMatchObject({ kind: 'unknown', reason: 'no_valid_sample' });
    expect(result.body.result.parameters.researchAnalysis.series[0].periods[0]).toMatchObject({ value: null, usedCount: 0 });
  });

  it.each(['ai_query_record_intake', 'ai_query_audit_receive', 'running', 'tool_finished'])('never reads business records if the %s audit boundary fails', async boundary => {
    const h = harness();
    if (boundary.startsWith('ai_query_')) h.config.failRpc = boundary; else h.config.failKind = boundary;
    const result = await h.submit(input('2026Q3 CBD净有效租金'));
    expect(result.status).toBe(503); expect(result.body).not.toHaveProperty('result'); expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    if (boundary !== 'tool_finished') expect(h.calls('ai_query_available_periods')).toHaveLength(0);
    expect(understandWithModel).not.toHaveBeenCalled();
  });

  it('T15 safely rejects an illegal model candidate and replays the recorded clarification without charging a second call', async () => {
    const h = harness(); identityState.modelConfigured = true;
    identityState.modelIntent = { version: 'colliers-semantic-intent/1', operation: 'aggregate', metric: 'rent', submarkets: ['CBD'],
      time: { kind: 'explicit', periods: [{ year: 2026, quarter: 3 }] }, unresolvedConditions: [], sql: 'select * from auth.users' };
    const question = input('2026Q3CBD净有效租金水平怎么样');
    const result = await h.submit(question);
    expect(result.status).toBe(422); expect(result.body).not.toHaveProperty('result'); expect(understandWithModel).toHaveBeenCalledOnce();
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    const retry = await h.submit(question); expect(retry.status).toBe(422); expect(understandWithModel).toHaveBeenCalledOnce();
    expect(h.calls('ai_query_model_budget')).toHaveLength(1);
    expect(h.decoded(result.body.requestId, 'accounting')).toHaveLength(1);
  });

  it('fails closed when the model accounting write fails before releasing any execution or result', async () => {
    const h = harness(); identityState.modelConfigured = true; h.config.failKind = 'accounting';
    identityState.modelIntent = { version: 'colliers-semantic-intent/1', operation: 'aggregate', metric: 'rent', submarkets: ['CBD'],
      time: { kind: 'explicit', periods: [{ year: 2026, quarter: 3 }] }, unresolvedConditions: [] };
    const result = await h.submit(input('2026Q3CBD净有效租金水平怎么样'));
    expect(result.status).toBe(503); expect(result.body).not.toHaveProperty('result'); expect(understandWithModel).toHaveBeenCalledOnce();
    expect(h.calls('ai_query_audit_append').filter(([, args]) => args.p_kind === 'accounting')).toHaveLength(1);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    expect(h.decoded(result.body.requestId, 'response_generated')).toHaveLength(0);
  });

  it('does not invoke the semantic provider when its cross-instance budget denies the request', async () => {
    const h = harness(); identityState.modelConfigured = true; h.config.modelBudget = false;
    const result = await h.submit(input('2026Q3CBD净有效租金水平怎么样'));
    expect(result.status).toBe(422); expect(result.body.message).toContain('再补充一个明确的查询条件');
    expect(understandWithModel).not.toHaveBeenCalled(); expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
  });

  it('refuses a tampered ciphertext and cannot reinterpret the prior question from client-supplied conditions', async () => {
    const h = harness(), question = input('2026Q3 CBD净有效租金'); const first = await h.submit(question); expect(first.status).toBe(200);
    const stream = h.streams.get(first.body.requestId)!, event = stream.events[0];
    event.cipher = { ...(event.cipher as Record<string, unknown>), tag: '0'.repeat(32) };
    const result = await h.submit(input('金融街呢', question.conversation.id, first.body.requestId));
    expect(result.status).toBe(503); expect(result.body).not.toHaveProperty('result'); expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    const forged = await h.submit({ ...input('金融街呢'), conversation: { id: question.conversation.id, parentRequestId: first.body.requestId, context: { metric: 'rent' } } });
    expect(forged.status).toBe(403); expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
  });
});

describe('experience 2.0 P0 audited assistance', () => {
  it.each(['你好', '你是谁', '你能做什么', '谢谢'])('answers %s without reading facts or calling a model', async question => {
    const h = harness(); identityState.modelConfigured = true;
    const body = input(question); const response = await h.submit(body);
    expect(response.status).toBe(200);
    expect(queryReplySchema.parse(response.body)).toMatchObject({ status: 'clarification', reason: 'assistant_help', message: expect.any(String), conversation: body.conversation });
    expect(response.headers.get('x-query-delivery-token')).toBeTruthy();
    expect(h.decoded(response.body.requestId, 'received')).toHaveLength(1);
    expect(h.decoded(response.body.requestId, 'denied')).toHaveLength(1);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    expect(h.calls('ai_query_available_periods')).toHaveLength(0);
    expect(understandWithModel).not.toHaveBeenCalled();
    const replay = await h.submit(body);
    expect(replay.body.message).toBe(response.body.message);
    expect(h.decoded(response.body.requestId, 'received')).toHaveLength(1);
  });
  it('preserves the authorized context across a greeting and a factual follow-up', async () => {
    const h = harness(), id = randomUUID();
    const first = await h.submit(input('2026Q3 CBD净有效租金', id));
    const greeting = await h.submit(input('你好', id, first.body.requestId));
    expect(greeting.status).toBe(200);
    const next = await h.submit(input('金融街呢', id, greeting.body.requestId));
    expect(next.status).toBe(200);
    expect(next.body.result.parameters.executedPlan.scope.submarkets).toEqual(['金融街']);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(2);
  });
  it('still denies help when the current query grant is unavailable', async () => {
    const h = harness(); h.config.enabled = false;
    const response = await h.submit(input('你好'));
    expect(response.status).toBe(403);
    expect(response.body.reason).not.toBe('assistant_help');
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
  });
});

describe('Phase 2 HTTP plans, source binding and encrypted follow-ups', () => {
  it('Q3 and Q4 compare at the last successful quarter and preserve all metrics through a failed turn', async () => {
    const h = harness(), conversation = randomUUID();
    h.config.buildings.push({ id: randomUUID(), name: 'CBD乙级合成楼', submarket: 'CBD', grade: 'B', rent: 300 });
    const first = await h.submitAgent(input('2026Q2 CBD净有效租金和空置率', conversation));
    expect(first.body).toMatchObject({ status: 'ready' });
    h.config.failRpc = 'ai_query_available_periods';
    const failed = await h.submitAgent(input('CBD最新正式季度净有效租金', conversation, first.body.requestId));
    expect(failed.body.status).toBe('unavailable');
    expect(failed.body).not.toHaveProperty('result');
    h.config.failRpc = null;
    const compared = await h.submitAgent(input('把金融街和 CBD 放在一起比一下', conversation, failed.body.requestId));
    expect(compared.body.result.parameters.executedPlan).toMatchObject({ operation: 'group_aggregate', groupBy: 'submarket',
      period: { year: 2026, quarter: 2 }, scope: { submarkets: ['金融街', 'CBD'] }, metrics: ['rent', 'vacancy'] });
    expect(compared.body.answerSelection.results).toHaveLength(1);
    const grade = await h.submitAgent(input('只看甲级呢？', conversation, compared.body.requestId));
    expect(grade.body.result.parameters.executedPlan).toMatchObject({ operation: 'group_aggregate',
      scope: { submarkets: ['金融街', 'CBD'] }, metrics: ['rent', 'vacancy'], filter: { field: 'grade', operator: 'eq', value: 'A' } });
    expect(h.invokeModel).not.toHaveBeenCalled();
  });

  it.each(['quick', 'professional', 'deep'])('Q8 and Q9 compile the same authorized chart and periods in %s mode', async mode => {
    const h = harness();
    h.config.modelBudget = false;
    h.config.buildings.push({ id: randomUUID(), name: '另一个CBD楼', submarket: 'CBD', rent: 180 });
    const trend = await h.submitAgent({ ...input('CBD 最近四个季度净有效租金趋势，画个折线图'), mode });
    expect(trend.body).toMatchObject({ status: 'ready', agent: { executionRoute: 'deterministic_query', modelCalls: 0 },
      result: { parameters: { executedPlan: { operation: 'trend', start: { year: 2025, quarter: 4 }, end: { year: 2026, quarter: 3 } },
        agentChart: { request: { kind: 'time_series' } } } } });
    const rank = await h.submitAgent({ ...input('CBD 最新正式季度净有效租金排名前五的楼有哪些，画个柱状图'), mode });
    expect(rank.body).toMatchObject({ status: 'ready', agent: { executionRoute: 'deterministic_query', modelCalls: 0 },
      result: { parameters: { executedPlan: { operation: 'rank', limit: 5, period: { year: 2026, quarter: 3 } },
        agentChart: { request: { kind: 'bar' } } } } });
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(2);
    expect(h.calls('ai_query_model_budget')).toHaveLength(0);
    expect(h.invokeModel).not.toHaveBeenCalled();
  });

  it('chooses the real common formal quarter for an explicit latest comparison', async () => {
    const h = harness();
    h.config.availableByMarket['金融街'] = quarters.slice(0, -1);
    const out = await h.submitAgent(input('CBD和金融街最新正式季度净有效租金对比'));
    expect(out.body.result.parameters.executedPlan).toMatchObject({ operation: 'group_aggregate', period: { year: 2026, quarter: 2 } });
    expect(h.calls('ai_query_available_periods').map(([, args]) => args.p_submarkets)).toEqual([['CBD'], ['金融街']]);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(1);
    expect(h.invokeModel).not.toHaveBeenCalled();
  });

  it('Q6 and Q7 use the checked building UUID for profiles and same-building rent and height', async () => {
    const h = harness();
    const hanwei = randomUUID(), hanweiOther = randomUUID(), guomao = randomUUID(), guomaoOther = randomUUID();
    h.config.buildings.push({ id: hanwei, name: '汉威大厦', submarket: 'CBD', rent: 120 },
      { id: hanweiOther, name: '汉威大厦', submarket: '金融街', rent: 150 },
      { id: guomao, name: '国贸大厦B座三期', submarket: 'CBD', rent: 187 },
      { id: guomaoOther, name: '国贸大厦A座', submarket: 'CBD', rent: 108 });
    h.config.projects['国贸'] = [guomao, guomaoOther];
    for (const [question, wanted] of [['介绍汉威大厦', hanwei], ['查一下国贸最新的租金和高度', guomao]]) {
      const conversation = randomUUID();
      const first = await h.submitAgent(input(question, conversation));
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      const option = first.body.options.find((x: { id: string }) => x.id === `building:${wanted}`);
      expect(option.label).toContain('CBD');
      const denied = await h.submitAgent({ ...input(option.question, conversation, first.body.requestId), candidateId: `building:${randomUUID()}` });
      expect(denied.status).toBe(403);
      const selected = await h.submitAgent({ ...input(option.question, conversation, first.body.requestId), candidateId: option.id });
      expect(selected.body).toMatchObject({ status: 'ready', result: { table: { rows: [
        { entityId: wanted, cells: { height: { value: { numeric: 100 } }, netEffectiveRent: { value: { numeric: wanted === guomao ? 190 : 123 } } } },
      ] } } });
      const sources = selected.body.result.sources as { entityId: string; table: string; period: Quarter | null }[];
      expect(sources.every(source => source.entityId === wanted)).toBe(true);
      expect(sources).toEqual(expect.arrayContaining([
        expect.objectContaining({ table: 'building_brochure_data', period: null }),
        expect.objectContaining({ table: 'building_metrics', period: { year: 2026, quarter: 3 } }),
      ]));
    }
    const unique = await h.submitAgent(input('查一下国贸大厦B座三期最新的租金和高度'));
    expect(unique.body.result.table.rows[0].entityId).toBe(guomao);
    expect(h.invokeModel).not.toHaveBeenCalled();
  });

  it('Q10 and Q11 bind the original five-place list across a follow-up and export only the selected name', async () => {
    const h = harness(), conversation = randomUUID();
    h.config.exportAllowed = true;
    h.config.buildings = Array.from({ length: 83 }, (_, index) => ({ id: randomUUID(), submarket: 'CBD',
      name: ['中信大厦', '国贸大厦 B 座三期'][index] ?? `合成楼宇${index}`, rent: 450 - index * 4 }));
    const raw = await h.submitAgent(input('CBD 最新正式季度净有效租金排名前五的楼有哪些，画个柱状图', conversation));
    expect(raw.body.status).toBe('ready');
    const comparison = await h.submitAgent(input('对比排名前两栋', conversation, raw.body.requestId));
    expect(comparison.body.status).toBe('ready');
    const result = comparison.body.result;
    expect(result.table.rows.map((row: { cells: { name: { value: string } } }) => row.cells.name.value)).toEqual(['中信大厦', '国贸大厦 B 座三期']);
    expect(result.table.rows[1].cells.differenceFromFirst.value.exact).toEqual({ numerator: '4', denominator: '1' });
    expect(result.parameters.rankingSourceResultId).toBe(raw.body.result.resultId);
    expect(result.parameters).not.toHaveProperty('agentChart');
    expect(comparison.body.answerSelection.results).toHaveLength(1);
    expect(comparison.body.agent.workset.map((item: { resultId: string }) => item.resultId)).toEqual([result.resultId]);
    expect(JSON.stringify(comparison.body)).not.toContain('合成楼宇82');
    const output = await h.submitAgent(input('只导出排第一那栋楼的名称', conversation, comparison.body.requestId));
    expect(output.body).toMatchObject({ status: 'ready', result: { parameters: { agentExport: { format: 'xlsx', exportedRows: 1 },
      rankingSourceResultId: raw.body.result.resultId }, table: { columns: [{ key: 'name' }], rows: [{ cells: { name: { value: '中信大厦' } } }] } } });
    expect(output.body.result.sources).toHaveLength(1);
    const file = await buildResultArtifact(output.body.result, { requestId: output.body.requestId, resultId: output.body.result.resultId, action: 'export', format: 'xlsx' });
    if (file.type !== 'download') throw new Error('Expected XLSX bytes');
    const workbook = XLSX.read(file.bytes, { type: 'array' });
    expect(XLSX.utils.sheet_to_json(workbook.Sheets['数据'], { header: 1 })).toEqual([['楼宇'], ['中信大厦']]);
    expect(JSON.stringify(XLSX.utils.sheet_to_json(workbook.Sheets['来源'], { header: 1 }))).not.toContain('国贸大厦');
    expect(h.invokeModel).not.toHaveBeenCalled();
  });

  it.each(['只导出排第一那栋楼的名称', '导出第1名楼宇名称为Excel'])('Q11 preserves the archived tie clarification for %s', async question => {
    const h = harness(), conversation = randomUUID();
    h.config.exportAllowed = true;
    h.config.buildings = ['并列甲楼', '并列乙楼'].map(name => ({ id: randomUUID(), submarket: 'CBD', name, rent: 192 }));
    const rank = await h.submitAgent(input('CBD最新正式季度净有效租金排名前五', conversation));
    const ask = await h.submitAgent(input(question, conversation, rank.body.requestId));
    expect(ask.body.options).toHaveLength(2);
    expect(ask.body).not.toHaveProperty('result');
    expect(ask.body.message).toBe('该名次有并列楼宇，请选择要导出的一栋。');
    expect(ask.body.agent.unresolvedFailures).toEqual([]);
    expect(h.decoded(ask.body.requestId, 'response_generated')[0].result).toMatchObject({ text: ask.body.message });
    expect(h.decoded(ask.body.requestId, 'tool_finished')).toContainEqual(expect.objectContaining({
      semanticContext: expect.objectContaining({ pending: expect.objectContaining({ clarification: expect.objectContaining({ options: ask.body.options }) }) }),
    }));
    const option = ask.body.options[1];
    const selected = await h.submitAgent({ ...input(option.question, conversation, ask.body.requestId), candidateId: option.id });
    expect(selected.body.result.table.rows[0].cells.name.value).toBe(option.label);
    expect(selected.body.result.table.rows).toHaveLength(1);
  });

  it('Q13 confirms only the missing budget unit and intersects authorized rent, A grade and straight-line metro', async () => {
    const h = harness(), conversation = randomUUID();
    h.config.profileAllowed = true;
    const station = (await import('@/public/data/beijing_map_data.json')).default.subways[0].stations[0].center;
    h.config.buildings = [
      { id: randomUUID(), name: '获权匹配楼', submarket: '金融街', grade: 'A', rent: 199, longitude: station[0], latitude: station[1] },
      { id: randomUUID(), name: '超预算楼', submarket: 'CBD', grade: 'A', rent: 380, longitude: station[0], latitude: station[1] },
      { id: randomUUID(), name: '乙级楼', submarket: 'CBD', grade: 'B', rent: 170, longitude: station[0], latitude: station[1] },
      { id: randomUUID(), name: '超距离楼', submarket: 'CBD', grade: 'A', rent: 170, longitude: 1, latitude: 1 },
    ];
    const clarification = await h.submitAgent(input('预算 250 以内，CBD 或金融街，靠近地铁，面积 2000 平左右，要甲级写字楼', conversation));
    expect(clarification.body.options).toHaveLength(1);
    expect(clarification.body.message).toMatch(/预算.*每平方米每月/);
    expect(h.calls('ai_query_snapshot_read')).toHaveLength(0);
    const result = await h.submitAgent(input(clarification.body.options[0].question, conversation, clarification.body.requestId));
    expect(result.body.status, JSON.stringify(result.body)).toBe('ready');
    expect(result.body.result.table.rows.map((row: { cells: { name: { value: string } } }) => row.cells.name.value)).toEqual(['获权匹配楼']);
    expect(result.body.result.table.rows[0].cells.metroStraightLine.value.numeric).toBe(0);
    expect(result.body.answerSelection.results[1].result.table.rows[0].cells.address.value).toBe('合成路88号');
    expect(result.body.answerSelection.notice).toMatch(/连续可租面积/);
    expect(result.body.answerSelection.notice).toMatch(/直线距离.*步行路线待核验/);
    expect(h.invokeModel).not.toHaveBeenCalled();
  });
});

it.each([false, true])('chooses the latest quarter inside the metro shortlist unless a quarter is explicit (%s)', async explicit => {
  const h = harness();
  const station = (await import('@/public/data/beijing_map_data.json')).default.subways[0].stations[0].center;
  const candidate = { id: randomUUID(), name: '近站获权楼宇', submarket: 'CBD', rent: 180,
    longitude: station[0], latitude: station[1], periods: [quarters[1], quarters[2]] };
  h.config.buildings = [candidate, { id: randomUUID(), name: '站外最新楼宇', submarket: 'CBD', rent: 150,
    longitude: 1, latitude: 1, periods: [quarters[3]] }];
  const reply = await h.submitAgent(input(`${explicit ? '2026Q1 ' : ''}CBD 靠近地铁，预算250元/㎡/月以内，面积2000平，要甲级写字楼`));
  expect(reply.body.status, JSON.stringify(reply.body)).toBe('ready');
  expect(reply.body.result.parameters.executedPlan).toMatchObject({ period: quarters[explicit ? 1 : 2], scope: { buildingIds: [candidate.id] } });
  expect(reply.body.result.table.rows.map((row: { entityId: string }) => row.entityId)).toEqual([candidate.id]);
  const periodReads = h.calls('ai_query_available_periods');
  expect(periodReads.map(([, args]) => args.p_building_ids)).toEqual(explicit ? [] : [[candidate.id]]);
});

it('uses the explicit 500 m walking cap even when the same request says near a station', async () => {
  const h = harness();
  const lines = (await import('@/public/data/beijing_map_data.json')).default.subways;
  const [longitude, latitude] = lines.flatMap(line => line.stations).sort((a, b) => a.center[0] - b.center[0])[0].center;
  const near = { id: randomUUID(), name: '步行待核近站楼', submarket: 'CBD', rent: 190, longitude, latitude };
  h.config.buildings = [near, { ...near, id: randomUUID(), name: '超过500米候选楼', longitude: longitude - 0.007 }];
  const query = 'CBD 靠近地铁，预算250元/㎡/月以内，面积2000平，要甲级写字楼';
  const defaultRadius = await h.submitAgent(input(query));
  expect(defaultRadius.body.result.table.rows).toHaveLength(2);
  const limited = await h.submitAgent(input(`${query}，步行不超过500米`));
  expect(limited.body.status, JSON.stringify(limited.body)).toBe('ready');
  expect(limited.body.result.table.rows.map((row: { entityId: string }) => row.entityId)).toEqual([near.id]);
  expect(limited.body.result.parameters.siteSelection).toMatchObject({ metroRadiusMeters: 500, walkMeters: 500 });
  expect(limited.body.answerSelection.notice).toMatch(/步行上限为 500 米.*500 米直线距离初筛.*步行路线待核验/);
});

it('keeps the latest rated market in a rolling chart and leaves the other market unknown for that quarter', async () => {
  const h = harness();
  h.config.buildings[1].periods = quarters.slice(0, -1);
  const reply = await h.submitAgent(input('CBD 和金融街最近四季度净有效租金趋势，画个折线图'));
  expect(reply.body.status, JSON.stringify(reply.body)).toBe('ready');
  expect(reply.body.result.parameters.executedPlan).toMatchObject({ operation: 'group_trend', groupBy: 'submarket', start: quarters[0], end: quarters[3] });
  expect(reply.body.result.parameters.agentChart.request.kind).toBe('grouped_time_series');
  const byMarket = (market: string) => reply.body.result.table.rows.filter((row: { cells: { name: { value: string } } }) => row.cells.name.value === market);
  expect(byMarket('CBD').map((row: { cells: { value: { kind: string } } }) => row.cells.value.kind)).toEqual(['number', 'number', 'number', 'number']);
  expect(byMarket('金融街').map((row: { cells: { value: { kind: string } } }) => row.cells.value.kind)).toEqual(['number', 'number', 'number', 'unknown']);
  expect(h.calls('ai_query_available_periods').map(([, args]) => args.p_submarkets)).toEqual([['CBD', '金融街']]);
});

it.each(['最新正式季度净有效租金', '建筑高度'])('marks the absent building metric %s as partial while delivering its companion', async missing => {
  const h = harness(), id = randomUUID();
  const rentAbsent = missing === '最新正式季度净有效租金';
  h.config.buildings = [{ id, name: '国贸大厦B座三期', submarket: 'CBD', rent: 300,
    ...(rentAbsent ? { periods: [] } : { height: null }) }];
  const reply = await h.submitAgent(input('查一下国贸大厦B座三期最新的租金和高度'));
  expect(reply.body.status, JSON.stringify(reply.body)).toBe('ready');
  expect(reply.body.agent.executionStatus).toBe('partial');
  expect(reply.body.answerSelection.status).toBe('partial');
  expect(reply.body.message).toContain(`缺少有效的${missing}`);
  expect(reply.body.result.table.rows[0]).toMatchObject({ entityId: id, cells: { [rentAbsent ? 'height' : 'netEffectiveRent']: { kind: 'number' } } });
  expect(h.decoded(reply.body.requestId, 'response_generated')[0].result).toMatchObject({ status: 'partial', notice: reply.body.answerSelection.notice });
});

it('runs the original consultant questions in order through the authenticated-handler contract', async () => {
  const h = harness(), conversation = randomUUID();
  h.config.profileAllowed = h.config.exportAllowed = true;
  h.config.modelBudget = false;
  const station = (await import('@/public/data/beijing_map_data.json')).default.subways[0].stations[0].center;
  const buildings = Array.from({ length: 83 }, (_, i) => ({ id: randomUUID(), submarket: 'CBD',
    name: ['中信大厦', '国贸大厦B座三期', '国贸大厦A座', '汉威大厦'][i] ?? `合成CBD楼${i}`, rent: [406, 366, 300, 200][i] ?? 180 - i,
    vacant: 1632, grade: i === 82 ? 'B' : 'A', ...(i === 3 ? { longitude: station[0], latitude: station[1] } : {}) }));
  const finance = { id: randomUUID(), name: '合成金融街楼', submarket: '金融街', rent: 305, vacant: 815, grade: 'A' };
  const otherHanwei = { id: randomUUID(), name: '汉威国际', submarket: '丰台科技园', rent: 100 };
  h.config.buildings = [...buildings, finance, otherHanwei];
  h.config.projects = { 汉威: [buildings[3].id, otherHanwei.id], 国贸: [buildings[1].id, buildings[2].id] };
  let parent: string | undefined;
  const ask = async (question: string, extra: { candidateId?: string; mode?: string } = {}) => {
    const reply = await h.submitAgent({ ...input(question, conversation, parent), ...extra });
    expect(reply.status, `${question} ${JSON.stringify(reply.body)}`).toBe(200);
    expect(reply.body.message).not.toMatch(/部分步骤未取得|综合结论尚未完成|任务尚未全部完成/);
    expect(reply.body.agent.modelCalls).toBe(0);
    parent = reply.body.requestId;
    return reply.body;
  };
  const q1 = await ask(questions.Q1);
  expect(q1.message).toMatch(/^2026Q3 CBD 净有效租金为 [\d.]+ 元\/㎡\/月，空置率为 16\.32%。$/);
  const q2 = await ask(questions.Q2);
  expect(q2.message).toBe('2026Q3 金融街 净有效租金为 308 元/㎡/月，空置率为 8.15%。');
  const q3 = await ask(questions.Q3);
  expect(q3.result.table.rows).toHaveLength(2);
  const q4 = await ask(questions.Q4);
  expect(q4.result.parameters.executedPlan.filter.value).toBe('A');
  const q5 = await ask(questions.Q5);
  expect(q5.result.resultId).toBe(q4.result.resultId);
  expect(q5.message).toMatch(/金融街和CBD.*甲级.*净有效租金.*高 158\.7 元\/㎡\/月.*空置率.*低 8\.17 个百分点/);
  expect(q5.message).toMatch(/有效样本.*同一批楼宇[\s\S]*预算优先时可先查CBD.*连续可租面积/);
  const choose = async (question: string, buildingId: string, label: RegExp) => {
    const clarification = await ask(question);
    expect(clarification.options).toHaveLength(2);
    const option = clarification.options.find(({ id }: { id: string }) => id === `building:${buildingId}`);
    expect(option.label).toMatch(label);
    const selected = await ask(option.question, { candidateId: option.id });
    expect(selected.result.table.rows.map((row: { entityId: string }) => row.entityId)).toEqual([buildingId]);
    expect(selected.result.table.rows[0].cells).toMatchObject({ height: { kind: 'number' }, netEffectiveRent: { kind: 'number' } });
    return selected;
  };
  await choose(questions.Q6, buildings[3].id, /汉威大厦.*CBD/);
  const q7 = await choose(questions.Q7, buildings[1].id, /国贸大厦B座三期/);
  expect(q7.result.sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ entityId: buildings[1].id, table: 'building_metrics', period: { year: 2026, quarter: 3 } }),
    expect.objectContaining({ entityId: buildings[1].id, table: 'building_brochure_data', period: null }),
  ]));
  const checkModes = async (question: string, kind: string) => {
    const anchor = parent;
    const quick = await ask(question, { mode: 'quick' });
    parent = anchor;
    const deep = await ask(question, { mode: 'deep' });
    expect(quick.result.parameters.agentChart.request.kind).toBe(kind);
    expect(deep.result.parameters.agentChart.request).toEqual(quick.result.parameters.agentChart.request);
    expect(deep.result.table).toEqual(quick.result.table);
    expect(deep.result.sources).toEqual(quick.result.sources);
    return deep;
  };
  const q8 = await checkModes(questions.Q8, 'time_series');
  expect(q8.result.table.rows).toHaveLength(4);
  const q9 = await checkModes(questions.Q9, 'bar');
  expect(q9.result.table.rows).toHaveLength(5);
  const q10 = await ask(questions.Q10);
  expect(q10.result.table.rows.map((row: { entityId: string }) => row.entityId)).toEqual([buildings[0].id, buildings[1].id]);
  expect(q10.result.table.rows[1].cells.differenceFromFirst.value.numeric).toBe(40);
  expect(q10.result.parameters).not.toHaveProperty('agentChart');
  expect(q10.answerSelection.results).toHaveLength(1);
  expect(JSON.stringify(q10)).not.toContain('合成CBD楼82');
  const q11 = await ask(questions.Q11);
  expect(q11.result.parameters.rankingSourceResultId).toBe(q9.result.resultId);
  const file = await buildResultArtifact(q11.result, { requestId: q11.requestId, resultId: q11.result.resultId, action: 'export', format: 'xlsx' });
  if (file.type !== 'download') throw new Error('Expected the single-name XLSX');
  const workbook = XLSX.read(file.bytes, { type: 'array' });
  expect(XLSX.utils.sheet_to_json(workbook.Sheets['数据'], { header: 1 })).toEqual([['楼宇'], ['中信大厦']]);
  const q13 = await ask(questions.Q13, { mode: 'deep' });
  expect(q13.options).toHaveLength(1);
  const selected = await ask(q13.options[0].question, { mode: 'deep' });
  expect(selected.result.table.rows.map((row: { entityId: string }) => row.entityId)).toEqual([buildings[3].id]);
  expect(selected.answerSelection.notice).toMatch(/直线距离.*步行路线待核验/);
  expect(selected.answerSelection.notice).toContain('连续可租面积');
  expect(h.invokeModel).not.toHaveBeenCalled();
});

it('states which verified result is being interpreted when the comparison turn fails', async () => {
  const h = harness(), conversation = randomUUID();
  h.config.modelBudget = false;
  const market = await h.submitAgent(input(questions.Q1, conversation));
  expect(market.body.result.parameters.executedPlan.scope.submarkets).toEqual(['CBD']);
  h.config.failKind = 'response_generated';
  const failure = await h.submitAgent(input(questions.Q3, conversation, market.body.requestId));
  expect(failure.status).toBe(503);
  h.config.failKind = null;
  const explanation = await h.submitAgent(input(questions.Q5, conversation, failure.body.requestId));
  expect(explanation.body.result.resultId).toBe(market.body.result.resultId);
  expect(explanation.body.message).toMatch(/^以下解读最近一份已核验的结果。\s+2026Q3 CBD/);
  expect(explanation.body.message).not.toContain('金融街');
  const noContext = await h.submitAgent(input(questions.Q5));
  expect(noContext.body.message).toContain('你想解读哪项数据');
  expect(noContext.body.result).toBeUndefined();
});
