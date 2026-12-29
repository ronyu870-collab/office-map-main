import { permissionFixture } from '@/src/lib/permissions/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { companyAssessmentPolicy } from '../companyAi';
import { GET, POST } from '../route';

const identity = vi.hoisted(() => vi.fn());
const defer = vi.hoisted(() => vi.fn());
const outcomeDelivery = vi.hoisted(() => vi.fn());
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: (task: () => Promise<void>) =>
  task.name === 'recordAuditOutcome' ? outcomeDelivery(task) : defer(task) }));
vi.mock('@/src/lib/server/impersonationAuth', () => ({ resolveEffectiveRequestIdentity: identity, IMPERSONATION_REQUEST_HEADER: 'x-colliers-impersonate-user' }));
const actorId = '00000000-0000-4000-8000-000000000001';
const sessionId = '00000000-0000-4000-8000-000000000002';
const token = 'x.' + Buffer.from(JSON.stringify({ sub: actorId, session_id: sessionId, exp: 4102444800 })).toString('base64url') + '.x';
const authHeaders = { authorization: 'Bearer ' + token };
let sessionAllowed = true;
let runtime = permissionFixture();

const name = 'A.B_(测试)*%';
const rows = [
  ...Array.from({ length: 7 }, (_, i) => ({
    company: name, suspected_company_fullname: null, record_source: 'live',
    read_id: `live:${i + 1}`, transaction_period_start: `2026-10-0${i + 1}`,
    new_building: '演示楼宇', effective_rent: 123.45,
  })),
  { company: ` ${name.toLowerCase()} `, record_source: 'history', read_id: 'history:1', transaction_period_start: '2026-10-10' },
  { company: `${name} 分公司`, record_source: 'live', read_id: 'live:branch', transaction_period_start: '2026-10-20' },
  { company: '演示企业', suspected_company_fullname: '演示实业有限公司', record_source: 'live', read_id: 'live:demo', transaction_period_start: '2026-07-01' },
  { company: '归档专属', record_source: 'history', read_id: 'history:private', transaction_period_start: '2025-01-01' },
  { company: '日期未填', record_source: 'live', read_id: 'live:unknown', transaction_period_start: null },
  { company: '演示集团有限责任公司', record_source: 'live', read_id: 'live:similar', transaction_period_start: '2026-06-01' },
  { company: '样本证券股份有限公司', record_source: 'live', read_id: 'live:securities', transaction_period_start: '2026-06-01' },
  { company: '样本银行股份有限公司', record_source: 'live', read_id: 'live:bank', transaction_period_start: '2026-08-01' },
  { company: '样本投资有限公司', record_source: 'history', read_id: 'history:investment', transaction_period_start: '2026-07-01' },
];

const postgrest = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/unified_permission_context')) return Response.json(sessionAllowed ? runtime : null);
  if (url.pathname.endsWith('/ai_control_runtime')) return Response.json({
    permission_context: runtime, allowed: true, version: null, revision: sessionId, paused: false,
    disabledProviders: [], disabledModels: [], config: null, models: null,
  });
  expect(url.pathname).toBe('/rest/v1/lease_transactions_read_v1');
  const params = url.searchParams;
  const fields = params.get('select')!.split(',');
  const source = params.get('record_source')?.slice(3);
  const matches = (column: 'company' | 'suspected_company_fullname') => {
    const filter = params.get(column);
    if (!filter) return () => true;
    expect(filter).toMatch(/^imatch\./);
    const regex = new RegExp(filter.slice(7).replaceAll('[[:space:]]', '\\s'), 'i');
    return (row: typeof rows[number]) => regex.test(row[column] ?? '');
  };
  const data = rows
    .filter((row) => !source || row.record_source === source)
    .filter(matches('company')).filter(matches('suspected_company_fullname'))
    .filter((row) => !params.has('transaction_period_start') || row.transaction_period_start != null)
    .sort((a, b) => params.get('order')?.startsWith('transaction_period_start.desc')
      ? String(b.transaction_period_start).localeCompare(String(a.transaction_period_start))
      : a.company.localeCompare(b.company))
    .slice(0, params.has('limit') ? Number(params.get('limit')) : undefined)
    .map((row) => Object.fromEntries(Object.entries(row).filter(([field]) => fields.includes(field))));
  return Response.json(data);
});

function setRole(effectiveRole: string, isImpersonating = false) {
  runtime = permissionFixture(effectiveRole as 'viewer' | 'editor' | 'admin');
  identity.mockResolvedValue({ identity: { effectiveRole, callerRole: effectiveRole, caller: { id: actorId }, effectiveUserId: actorId, isImpersonating } });
}
function get(mode: string, company: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ company_lookup: mode, company, ...extra });
  return GET(new NextRequest(`https://synthetic.invalid/api/lease-transactions/read?${params}`, { headers: authHeaders }));
}
async function read(mode: string, company: string) {
  const response = await get(mode, company);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  return response.json();
}
function assess(company: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ company_lookup: 'assess', ...extra });
  return POST(new NextRequest(`https://synthetic.invalid/api/lease-transactions/read?${params}`, {
    method: 'POST', headers: authHeaders, body: JSON.stringify({ company }),
  }));
}

function startAi(mode: 'shadow' | 'hints') {
  vi.stubEnv('LEASE_COMPANY_AI_MODE', mode);
  vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-provider');
  vi.stubEnv('DEEPSEEK_API_BASE_URL', 'https://api.deepseek.com');
  vi.stubEnv('DEEPSEEK_CHAT_MODEL', 'deepseek-flash');
  vi.stubEnv('AI_QUERY_AUDIT_KEY_ID', 'synthetic');
  vi.stubEnv('AI_QUERY_AUDIT_ENCRYPTION_KEY', 'a'.repeat(64));
  vi.stubEnv('AI_QUERY_AUDIT_DIGEST_KEY', 'b'.repeat(64));
}

beforeEach(() => {
  postgrest.mockClear();
  sessionAllowed = true;
  defer.mockReset();
  outcomeDelivery.mockReset();
  vi.stubGlobal('fetch', postgrest);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic');
  vi.stubEnv('LEASE_COMPANY_AI_MODE', 'off');
  setRole('admin');
});

describe('optional background company assessments on the same authorized route', () => {
  it('isolates cache keys by actual provider, model and active control version', () => {
    const target = { provider: 'deepseek', modelId: 'deepseek-flash' };
    const original = companyAssessmentPolicy(target, null);
    expect(new Set([original, companyAssessmentPolicy({ ...target, provider: 'openai' }, null),
      companyAssessmentPolicy({ ...target, modelId: 'other' }, null), companyAssessmentPolicy(target, sessionId),
      companyAssessmentPolicy(target, actorId)]).size).toBe(5);
  });
  it('refuses editor AI assessment even when the legacy provider switch is enabled', async () => {
    startAi('shadow');
    setRole('editor');
    expect((await assess('样本')).status).toBe(403);
    expect(defer).not.toHaveBeenCalled();
    expect(postgrest.mock.calls.every(([url]) => String(url).endsWith('/unified_permission_context'))).toBe(true);
  });
  it('allows enabled editors but blocks paused company assessments', async () => {
    startAi('shadow');
    setRole('editor');
    runtime = permissionFixture('editor', true);
    runtime.config.module_flags.company_lookup = 'role_based';
    expect((await assess('样本')).status).toBe(202);
    runtime.aiPaused = true;
    expect((await assess('样本')).status).toBe(403);
    expect(defer).toHaveBeenCalledOnce();
  });
  it.each(['viewer', 'editor'])('keeps ordinary lookup but withholds AI hints and opt-in for %s', async role => {
    startAi('hints'); setRole(role);
    const found = await read('suggestions', '样本');
    expect(found.canAssessSimilar).toBeUndefined();
    expect(found.suggestions).toHaveLength(2);
    expect(found.suggestions.every((row: { relation?: string }) => row.relation === undefined)).toBe(true);
    expect(postgrest.mock.calls.every(([url]) => !String(url).includes('lease_company_ai_hints'))).toBe(true);
  });

  it('checks the captured session again before a deferred task reads candidates', async () => {
    startAi('shadow');
    expect((await assess('样本')).status).toBe(202);
    sessionAllowed = false; postgrest.mockClear();
    await defer.mock.calls[0][0]();
    expect(postgrest).toHaveBeenCalledTimes(1);
    expect(String(postgrest.mock.calls[0][0])).toContain('/unified_permission_context');
  });

  it('discards AI hints when the session is revoked during their read', async () => {
    startAi('hints');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/lease_company_ai_hints_v1')) {
        sessionAllowed = false;
        return Response.json([{ company: '仅AI提示公司', relation: 'same_company' }]);
      }
      return postgrest(input);
    }));
    const response = await get('suggestions', '样本');
    expect(response.status).toBe(403);
    expect(await response.text()).not.toMatch(/仅AI提示公司|样本银行/);
  });

  it.each(['', actorId])('refuses an explicit simulation header even if it targets self (%s)', async target => {
    startAi('shadow');
    const response = await POST(new NextRequest('https://synthetic.invalid/api/lease-transactions/read?company_lookup=assess', {
      method: 'POST', headers: { ...authHeaders, 'x-colliers-impersonate-user': target }, body: JSON.stringify({ company: '样本' }),
    }));
    expect(response.status).toBe(403); expect(defer).not.toHaveBeenCalled();
    expect(outcomeDelivery).toHaveBeenCalledOnce();
  });

  it('does no AI work when off and accepts only valid non-impersonated admin requests', async () => {
    expect((await assess('样本')).status).toBe(204);
    startAi('shadow');
    identity.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 401 }) });
    expect((await assess('样本')).status).toBe(401);
    setRole('viewer');
    expect((await assess('样本')).status).toBe(403);
    setRole('editor', true);
    expect((await assess('样本')).status).toBe(403);
    setRole('editor');
    expect((await assess('样本', { record_source: 'history' })).status).toBe(403);
    setRole('admin');
    expect((await assess('https://private.invalid')).status).toBe(400);
    expect(defer).not.toHaveBeenCalled();
    expect(postgrest.mock.calls.every(([url]) => String(url).endsWith('/unified_permission_context'))).toBe(true);
  });

  it.each(['success', 'malformed', 'timeout', 'paused', 'provider', 'model', 'budget'])(
    'applies live governance to deferred company matching (%s)', async scenario => {
      startAi('shadow');
      const events: string[] = [];
      let sent: unknown;
      const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const name = url.pathname.split('/').at(-1);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (name === 'ai_query_authority') return Response.json({
          allowed: true, access_policy: 'unified-role/1', permission_context: runtime,
          actor_id: actorId, effective_user_id: actorId, session_id: sessionId, policy_version: 'test',
          permission_revision: 'd'.repeat(64), capabilities: ['query:catalog'], fields: [],
          all_submarkets: true, all_buildings: true, building_ids: [], submarkets: [],
        });
        if (name === 'ai_control_runtime') return Response.json({
          permission_context: runtime, allowed: true, version: null, revision: sessionId, paused: scenario === 'paused',
          disabledProviders: scenario === 'provider' ? ['deepseek'] : [],
          disabledModels: scenario === 'model' ? ['deepseek-flash'] : [], config: null, models: null,
        });
        if (name === 'lease_company_ai_claim_v1' || name === 'lease_company_ai_complete_v1') {
          expect(body.p_policy).toBe(companyAssessmentPolicy({ provider: 'deepseek', modelId: 'deepseek-flash' }, null));
        }
        if (name === 'lease_company_ai_claim_v1') return Response.json([{ assessment_id: 1, name_a: '样夲证券', name_b: '样本证券股份有限公司' }]);
        if (name?.startsWith('ai_query_audit_')) {
          events.push(body.p_kind ?? 'received');
          return Response.json({ event_id: body.p_event_id, sequence: 1, event_hash: 'e'.repeat(64), replayed: false });
        }
        if (name === 'ai_model_budget') {
          events.push(body.p_input.usageStatus ?? body.p_action);
          return Response.json({ allowed: scenario !== 'budget' });
        }
        if (url.hostname === 'api.deepseek.com') {
          events.push('send');
          sent = JSON.parse(body.messages.at(-1).content);
          if (scenario === 'timeout') throw new Error('synthetic timeout');
          const content = scenario === 'malformed' ? '{"results":[]}' :
            '{"results":[{"pair":1,"relation":"same_company","strength":"strong"}]}';
          return Response.json({ id: 'test', model: 'deepseek-flash', created: 1, object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 } });
        }
        if (name === 'lease_company_ai_complete_v1') {
          events.push(body.p_results[0].relation === null ? 'mark_failed' : 'save');
          return new Response(null, { status: 204 });
        }
        return postgrest(input);
      });
      vi.stubGlobal('fetch', transport);
      expect((await assess('样夲证券')).status).toBe(202);
      expect(events).toEqual([]);
      await defer.mock.calls[0][0]();
      if (['paused', 'provider', 'model'].includes(scenario)) {
        expect(events).toEqual([]);
        expect(transport.mock.calls.some(([url]) => String(url).includes('ai_control_runtime'))).toBe(true);
      } else if (scenario === 'budget') {
        expect(events).toEqual(['received', 'running', 'reserve', 'mark_failed', 'failed']);
      } else {
        expect(sent).toEqual([{ pair: 1, name_a: '样夲证券', name_b: '样本证券股份有限公司' }]);
        expect(events).toEqual(['received', 'running', 'reserve', 'send',
          scenario === 'timeout' ? 'unknown_reserved' : 'provider_reported',
          ...(scenario === 'success' ? ['save', 'succeeded'] : ['mark_failed', 'failed'])]);
      }
    });

  it('labels vetted candidates only for admin in hints mode and keeps history exact for the selected company', async () => {
    setRole('admin');
    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/lease_company_ai_hints_v1')) {
        expect(url.searchParams.get('p_source')).toBe('live');
        expect(url.searchParams.get('p_policy')).toBe(companyAssessmentPolicy({ provider: 'deepseek', modelId: 'deepseek-flash' }, null));
        return Response.json([
          { company: '样本证券股份有限公司', relation: 'same_company' },
          { company: '样本银行股份有限公司', relation: 'related_company' },
        ]);
      }
      return postgrest(input);
    });
    vi.stubGlobal('fetch', fakeFetch);
    startAi('shadow');
    const shadow = await read('suggestions', '样本');
    expect(shadow.suggestions).toHaveLength(2);
    expect(shadow.suggestions.every((option: { relation?: string }) => option.relation === undefined)).toBe(true);
    expect(fakeFetch.mock.calls.every(([url]) => !String(url).includes('lease_company_ai_hints_v1'))).toBe(true);
    startAi('hints');
    expect(await read('suggestions', '样本')).toEqual({
      suggestions: [
        { company: '样本证券股份有限公司', relation: 'same_company' },
        { company: '样本银行股份有限公司', relation: 'related_company' },
      ], hasRecentDeals: false, canAssessSimilar: true,
    });
    expect((await read('recent', '样本证券股份有限公司')).records.map((row: { read_id: string }) => row.read_id)).toEqual(['live:securities']);
    expect(defer).not.toHaveBeenCalled();
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('company lookup on the authorized lease read route', () => {
  it('ranks and deduplicates company suggestions, but does not assert identity from a suspected full name', async () => {
    expect(await read('suggestions', `  ${name}  `)).toEqual({
      suggestions: [{ company: name }, { company: `${name} 分公司` }],
      hasRecentDeals: true,
    });
    expect(await read('suggestions', '实业有限')).toEqual({
      suggestions: [{ company: '演示企业', matchedFullName: '演示实业有限公司' }],
      hasRecentDeals: false,
    });
    expect(await read('recent', '演示实业有限公司')).toEqual({ records: [] });
    expect(await read('suggestions', '日期未填')).toEqual({ suggestions: [{ company: '日期未填' }], hasRecentDeals: false });
  });

  it('offers similar names as a clue and does not include them in an exact history lookup', async () => {
    setRole('editor');
    expect(await read('suggestions', '演示集团有限公司')).toEqual({
      suggestions: [{ company: '演示集团有限责任公司', nameSimilarity: true }],
      hasRecentDeals: false,
    });
    const getHistory = (company: string, extra: Record<string, string> = {}) => GET(new NextRequest(
      `https://synthetic.invalid/api/lease-transactions/read?${new URLSearchParams({ company_exact: company, include_count: '0', ...extra })}`, { headers: authHeaders },
    ));
    const sameName = await getHistory(name);
    expect(sameName.status).toBe(200);
    expect((await sameName.json()).records.map((row: { read_id: string }) => row.read_id)).toEqual(
      Array.from({ length: 7 }, (_, index) => `live:${index + 1}`),
    );
    expect((await (await getHistory('演示集团有限公司')).json()).records).toEqual([]);
    expect((await getHistory(name, { record_source: 'history' })).status).toBe(403);
    setRole('admin');
    expect((await (await getHistory(name, { record_source: 'history' })).json()).records[0].read_id).toBe('history:1');
  });

  it('returns up to five dated exact matches, newest first, with literal punctuation and minimal fields', async () => {
    setRole('editor');
    const { records } = await read('recent', name);
    expect(records.map((row: { read_id: string }) => row.read_id)).toEqual(['live:7', 'live:6', 'live:5', 'live:4', 'live:3']);
    expect(records[0]).toEqual({ read_id: 'live:7', record_source: 'live', new_building: '演示楼宇', effective_rent: 123.45 });
  });

  it.each(['editor', 'viewer'])('never exposes archive names or existence for effective role %s', async (role) => {
    setRole(role);
    expect(await read('suggestions', '归档专属')).toEqual({ suggestions: [], hasRecentDeals: false });
    expect(await read('recent', '归档专属')).toEqual({ records: [] });
    postgrest.mockClear();
    expect((await get('suggestions', '归档专属', { record_source: 'history' })).status).toBe(403);
    expect(postgrest).not.toHaveBeenCalled();
    setRole('admin');
    expect((await read('suggestions', '归档专属')).hasRecentDeals).toBe(false);
    expect((await (await get('recent', '归档专属', { record_source: 'history' })).json()).records[0].record_source).toBe('history');
  });

  it('rejects anonymous, unknown roles and malformed queries before any data read', async () => {
    identity.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 401 }) });
    expect((await get('suggestions', name)).status).toBe(401);
    setRole('unknown');
    expect((await get('recent', name)).status).toBe(403);
    setRole('admin');
    expect((await get('recent', 'x'.repeat(201))).status).toBe(400);
    expect((await get('suggestions', '  ')).status).toBe(400);
    expect((await get('invalid', name)).status).toBe(400);
    expect(postgrest.mock.calls.every(([url]) => String(url).endsWith('/unified_permission_context'))).toBe(true);
  });
});

it('denies business reads before querying even when the role and JWT are still valid', async () => {
  setRole('editor');
  runtime.config.role_ai_policy.editor.business_read = false;
  expect((await get('recent', name)).status).toBe(403);
  expect(postgrest.mock.calls.every(([url]) => String(url).endsWith('/unified_permission_context'))).toBe(true);
});
