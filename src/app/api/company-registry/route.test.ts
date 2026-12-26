import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { cleanCompanyName, normalizeCompanyName } from '@/src/lib/company-registry/names';
import { GET, POST } from './route';

const fixture = vi.hoisted(() => ({
  rpc: vi.fn(),
  projection: vi.fn(),
  provider: vi.fn(),
  model: vi.fn(),
  settle: vi.fn(),
  receive: vi.fn(),
  append: vi.fn(),
  control: vi.fn(),
  budgetModel: vi.fn(),
  queryDependencies: vi.fn(),
  identity: { actorId: '11111111-1111-4111-8111-111111111111', effectiveUserId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222', expiresAt: Number.MAX_SAFE_INTEGER },
}));
vi.mock('@/src/lib/server/impersonationAuth', () => ({ resolveEffectiveRequestIdentity: fixture.projection }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc: fixture.rpc }) }));
vi.mock('@/src/lib/intelligence/query/serverAuthority', () => ({
  verifyQueryIdentity: async () => fixture.identity,
  loadDataAuthority: async () => ({ permissionRevision: 'fixture' }),
}));
vi.mock('@/src/lib/intelligence/query/dependencies', () => ({ queryHttpDependencies: fixture.queryDependencies }));
vi.mock('@/src/lib/intelligence/query/auditStore', () => ({
  createRpcAuditPort: () => ({ receive: fixture.receive, append: fixture.append }),
}));
vi.mock('@/src/features/colliers-ai/server/modelControl', () => ({
  controlledSdkModel: fixture.budgetModel, readModelControl: fixture.control,
}));
vi.mock('ai', () => ({ generateText: fixture.model }));

const host = 'https://colliers.test';
const canonical = '青岩信息技术有限公司';
const taxId = '911101081234567890';
const source = Object.freeze({ company: '清水科技', suspected_company_fullname: ' 企业全称：清水科技（北京）有限公司（待核实） ' });
type StoredCompany = { historyOnly?: boolean; canonicalName: string; alias?: string; brandKeyword?: string };
let records: StoredCompany[];
let config: typeof DEFAULT_SYSTEM_CONFIG;
let role: 'viewer' | 'editor' | 'admin';
let aiPaused: boolean;
let budgetExhausted: boolean;

function call(payload?: unknown, query?: string, header?: Record<string, string>) {
  const url = host + '/api/company-registry' + (query ? '?q=' + encodeURIComponent(query) : '');
  const request = new Request(url, {
    method: payload ? 'POST' : 'GET',
    body: payload ? JSON.stringify(payload) : undefined,
    headers: { authorization: 'Bearer synthetic', origin: host, ...header },
  });
  return payload ? POST(request) : GET(request);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SUPABASE_SECRET_KEY', 'company-registry-synthetic-test-key');
  vi.stubEnv('ALIYUN_INVOICE_LOOKUP_APPCODE', 'market-synthetic-appcode');
  vi.stubEnv('ALIYUN_INVOICE_LOOKUP_URL', '');
  vi.stubEnv('COLLIERS_AI_V2_PAUSED', '');
  records = [{ canonicalName: cleanCompanyName(source.suspected_company_fullname), alias: source.company }];
  config = structuredClone(DEFAULT_SYSTEM_CONFIG);
  role = 'admin'; aiPaused = false; budgetExhausted = false;
  fixture.rpc.mockImplementation((name: string, args: Record<string, string>) => ({
    abortSignal: async () => {
      if (name === 'unified_permission_context') return {
        data: { role, active: true, aiPaused, budgetExhausted,
          config: { module_flags: config.module_flags, role_ai_policy: config.role_ai_policy } },
      };
      if (name === 'search_standard_company_registry_v1') {
        const term = normalizeCompanyName(args.p_query);
        return { data: records.filter(row => !row.historyOnly || args.p_include_history).filter(row => [row.canonicalName, row.alias, row.brandKeyword]
          .some(key => key && normalizeCompanyName(key).includes(term))).map(row => ({ canonical_name: row.canonicalName })) };
      }
      if (name === 'confirm_standard_company_registry_v1') {
        records = records.filter(row => row.canonicalName !== args.p_canonical_name);
        records.push({ canonicalName: args.p_canonical_name, alias: args.p_alias, brandKeyword: args.p_brand_keyword });
        return { data: { canonicalName: args.p_canonical_name } };
      }
      throw new Error('Unexpected RPC ' + name);
    },
  }));
  fixture.provider.mockImplementation(async () => Response.json({ code: '0', data: { detail: { items: [
    { enterpriseName: canonical, taxNo: taxId, bankNo: 'sensitive-provider-field' },
  ] } } }));
  vi.stubGlobal('fetch', fixture.provider);
  fixture.model.mockResolvedValue({ usage: { inputTokens: 81, outputTokens: 28 },
    finishReason: 'stop', text: '{"keywords":["青岩控股集团","云峰发展集团"]}' });
  fixture.budgetModel.mockReturnValue({ model: {}, providerOptions: {}, maxOutputTokens: 300, timeout: 9000, settle: fixture.settle });
  fixture.control.mockResolvedValue({ version: 'fixture' });
  fixture.queryDependencies.mockReturnValue({ keys: {} });
  fixture.receive.mockResolvedValue({ replayed: false });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('企业名称查询', () => {
  it.each(['editor', 'viewer', 'admin'] as const)('keeps archive-only names behind current management access for %s', async current => {
    role = current;
    records.push({ canonicalName: '归档专属实业有限公司', historyOnly: true });
    const response = await GET(new Request(host + '/api/company-registry?q=归档&include_history=true', {
      headers: { authorization: 'Bearer synthetic' },
    }));
    const allow = current === 'admin';
    expect((await response.json()).candidates).toEqual(allow ? [{ canonicalName: '归档专属实业有限公司' }] : []);
    expect(fixture.rpc).toHaveBeenCalledWith('search_standard_company_registry_v1', expect.objectContaining({
      p_include_history: allow,
      ...(allow && { p_actor: fixture.identity.actorId, p_session: fixture.identity.sessionId }),
    }));
  });
  it('withholds history if the operator loses management access before delivery', async () => {
    const previous = fixture.rpc.getMockImplementation()!;
    fixture.rpc.mockImplementation((name, args) => {
      if (name === 'search_standard_company_registry_v1') role = 'editor';
      return previous(name, args);
    });
    expect((await call(undefined, '清水')).status).toBe(403);
  });
  it('uses only the free registry for repeated queries and never schedules an external call', async () => {
    for (const query of ['清水', '清水科技', '清水']) {
      expect(await (await call(undefined, query)).json()).toMatchObject({
        candidates: [{ canonicalName: '清水科技(北京)有限公司' }],
      });
    }
    expect(fixture.rpc.mock.calls.filter(([name]) => name === 'search_standard_company_registry_v1')).toHaveLength(3);
    expect(fixture.provider).not.toHaveBeenCalled();
    expect(fixture.budgetModel).not.toHaveBeenCalled();
    expect(fixture.model).not.toHaveBeenCalled();
  });
  it('derives a clean name without overriding the source and only sends a paid request on explicit lookup', async () => {
    expect(await (await call(undefined, '清水')).json()).toMatchObject({
      candidates: [{ canonicalName: '清水科技(北京)有限公司' }],
    });
    expect(source.suspected_company_fullname).toBe(' 企业全称：清水科技（北京）有限公司（待核实） ');
    expect(await (await call(undefined, '青石')).json()).toMatchObject({ candidates: [], lookupEnabled: true });
    expect(fixture.provider).not.toHaveBeenCalled();

    const official = await (await call({ action: 'official_lookup', query: '青石' })).json();
    expect(official).toEqual({ configured: true, candidates: [{ canonicalName: canonical, taxId, candidateToken: expect.any(String) }] });
    const [url, options] = fixture.provider.mock.calls[0];
    expect(String(url)).toBe('https://qykptt.market.alicloudapi.com/enterprise/invoice/title?enterpriseName=%E9%9D%92%E7%9F%B3&page=1&pageSize=8');
    expect(new Headers(options.headers).get('authorization')).toBe('APPCODE market-synthetic-appcode');

    const save = { ...official.candidates[0], action: 'confirm_save', alias: '青石', source: 'aliyun_invoice' };
    expect((await call({ ...save, canonicalName: '被篡改的企业有限公司' })).status).toBe(400);
    expect((await call(save)).status).toBe(200);
    expect(fixture.rpc).toHaveBeenCalledWith('confirm_standard_company_registry_v1', expect.objectContaining({
      p_actor: fixture.identity.actorId, p_session: fixture.identity.sessionId, p_alias: '青石', p_source: 'aliyun_invoice',
    }));
    expect(await (await call(undefined, '青石')).json()).toMatchObject({ candidates: [{ canonicalName: canonical }] });
    expect(fixture.provider).toHaveBeenCalledTimes(1);
    expect(fixture.model).not.toHaveBeenCalled();
  });

  it('degrades cleanly when the Marketplace app code is absent', async () => {
    vi.stubEnv('ALIYUN_INVOICE_LOOKUP_APPCODE', '');
    const response = await call({ action: 'official_lookup', query: '清水科技' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: false, message: '官方查询暂不可用，可先从标准库选填或手动填写。' });
    expect(fixture.provider).not.toHaveBeenCalled();
  });

  it('uses the controlled model and returns search keywords only on explicit request', async () => {
    const response = await call({ action: 'brand_hints', brand: '青石品牌' });
    expect(await response.json()).toEqual({ keywords: ['青岩控股集团', '云峰发展集团'] });
    expect(fixture.budgetModel).toHaveBeenCalledWith(expect.objectContaining({ classification: 'internal', nativeJson: true, checkAuthority: expect.any(Function) }));
    expect(fixture.append).toHaveBeenCalledWith(expect.any(String), 'running', expect.any(Object));
    expect(fixture.settle).toHaveBeenCalledExactlyOnceWith({ inputTokens: 81, outputTokens: 28 });
    expect(fixture.provider).not.toHaveBeenCalled();
  });

  it('handles a paused or exhausted model and missing AI credentials without calling a provider', async () => {
    aiPaused = true;
    expect(await (await call({ action: 'brand_hints', brand: '青石品牌' })).json()).toMatchObject({ keywords: [], message: expect.stringContaining('当前不可用') });
    aiPaused = false; budgetExhausted = true;
    expect(await (await call({ action: 'brand_hints', brand: '青石品牌' })).json()).toMatchObject({ keywords: [], message: expect.stringContaining('使用额度') });
    budgetExhausted = false;
    fixture.queryDependencies.mockImplementationOnce(() => { throw new Error('QUERY_CONFIGURATION_UNAVAILABLE'); });
    expect(await (await call({ action: 'brand_hints', brand: '青石品牌' })).json()).toMatchObject({ keywords: [], message: expect.stringContaining('暂不可用') });
    expect(fixture.model).not.toHaveBeenCalled();
  });

  it('returns only the target’s internal names and verified status, with no lookup, credential or editor', async () => {
    const target = '33333333-3333-4333-8333-333333333333';
    const sid = '44444444-4444-4444-8444-444444444444';
    const headers = { 'x-colliers-impersonate-user': target, 'x-colliers-impersonate-session': sid };
    fixture.projection.mockResolvedValue({ identity: {
      isImpersonating: true, callerRole: 'admin', effectiveUserId: target, effectiveRole: 'editor', impersonationSessionId: sid,
    } });
    fixture.rpc.mockReturnValue({ abortSignal: async () => ({ data: {
      target_user_id: target, role: 'editor', can_read_history: false,
      candidates: [{ canonicalName: canonical, verified: true, taxId, candidateToken: 'ignored' }],
    } }) });
    const response = await call(undefined, '青岩', headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ candidates: [{ canonicalName: canonical, verified: true }], lookupEnabled: false });
    expect(fixture.rpc).toHaveBeenCalledWith('impersonation_business_read_v1', { p_view: 'company_registry', p_query: '青岩' });
    expect((await call(undefined, '青岩', { ...headers, 'x-colliers-impersonate-session': 'another' })).status).toBe(403);
    expect((await call(undefined, '青岩', { 'x-colliers-impersonate-session': sid })).status).toBe(403);
    for (const payload of [{ action: 'brand_hints', brand: '青岩' }, { action: 'official_lookup', query: '青岩' },
      { action: 'confirm_save', canonicalName: canonical }]) {
      expect((await call(payload, undefined, headers)).status).toBe(403);
      expect((await call(payload, undefined, { 'x-colliers-impersonate-session': sid })).status).toBe(403);
    }
    expect(fixture.rpc).toHaveBeenCalledOnce();
    expect(fixture.provider).not.toHaveBeenCalled();
    expect(fixture.model).not.toHaveBeenCalled();
    expect(fixture.budgetModel).not.toHaveBeenCalled();
  });

  it('honors the module flag, viewer write restrictions and impersonation denial', async () => {
    config.module_flags.company_lookup = 'off';
    expect(await (await call(undefined, '清水')).json()).toMatchObject({
      candidates: [{ canonicalName: '清水科技(北京)有限公司' }], lookupEnabled: false,
    });
    expect((await call({ action: 'official_lookup', query: '青石' })).status).toBe(403);
    config.module_flags.company_lookup = 'role_based';
    role = 'editor';
    expect((await call({ action: 'official_lookup', query: '青石' })).status).toBe(200);
    role = 'viewer';
    expect((await call({ action: 'confirm_save', canonicalName: canonical })).status).toBe(403);
    expect((await call({ action: 'brand_hints', brand: '青石品牌' })).status).toBe(403);
    role = 'admin';
    expect((await call({ action: 'official_lookup', query: '青石' }, undefined, { 'x-colliers-impersonate-user': 'user' })).status).toBe(403);
    expect(fixture.provider).toHaveBeenCalledTimes(1);
  });
});
