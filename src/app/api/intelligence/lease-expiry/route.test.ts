// Route contracts plus actual identity helper; DB permissions/concurrency are tested in PostgreSQL.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
const mocks = vi.hoisted(() => ({ config: vi.fn(), configClient: vi.fn(), rpc: vi.fn(), getUser: vi.fn(), maybeSingle: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ getSystemConfig: mocks.config, configClient: mocks.configClient }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: mocks.getUser }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }) }), rpc: mocks.rpc }) }));
import { GET, POST } from './route';
import * as expiryRoute from '@/src/app/api/lease-transactions/expiry/route';
import { chinaToday } from '@/src/lib/leaseExpiry/contracts';
const body = { source_kind:'history',source_id:'11111111-1111-4111-8111-111111111111',expected_revision:0,source_fingerprint:'a'.repeat(32),request_id:'22222222-2222-4222-8222-222222222222',status:'pending',notes:'',evidence_reference:'' };
const request = (method='GET',input: unknown=body,headers: Record<string,string>={}) => new Request('http://localhost/api/intelligence/lease-expiry',{method,headers:{Authorization:'Bearer synthetic',...headers},...(method==='POST'?{body:JSON.stringify(input)}:{})});
beforeEach(() => {
  mocks.config.mockResolvedValue(structuredClone(DEFAULT_SYSTEM_CONFIG));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://synthetic.invalid');vi.stubEnv('SUPABASE_SECRET_KEY','synthetic');
  mocks.rpc.mockReset().mockResolvedValue({data:{items:[],total:0},error:null}); mocks.getUser.mockReset().mockResolvedValue({data:{user:{id:'verified-actor'}},error:null}); mocks.maybeSingle.mockReset().mockResolvedValue({data:{role:'admin',session_id:'active'},error:null});
});
describe('F6 route authorization and validation',()=>{
  it('keeps the leasing read endpoint admin-only, uncached and without a write handler', async () => {
    expect('POST' in expiryRoute).toBe(false);
    const read = () => expiryRoute.GET(new Request('http://localhost/api/lease-transactions/expiry?page=2&scope=window', { headers: { Authorization: 'Bearer synthetic' } }));
    mocks.maybeSingle.mockResolvedValue({ data: { session_id: 'active', role: 'viewer' } });
    expect((await read()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.maybeSingle.mockResolvedValue({ data: { session_id: 'active', role: 'admin' } });
    const result = await read();
    expect(result.status).toBe(200);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.rpc).toHaveBeenCalledWith('lease_expiry_context_list', expect.objectContaining({ p_actor: 'verified-actor', p_page: 2, p_source_kind: 'live' }));
    mocks.rpc.mockResolvedValue({ error: { code: '42501', message: 'private' } });
    expect((await read()).status).toBe(403);
  });
  it('uses the module flag for denial and fails closed with missing server configuration', async () => {
    const config = structuredClone(DEFAULT_SYSTEM_CONFIG);
    config.module_flags.lease_expiry = 'off';
    mocks.config.mockResolvedValue(config);
    expect((await GET(request())).status).toBe(403);
    expect((await POST(request('POST'))).status).toBe(403);
    vi.stubEnv('SUPABASE_SECRET_KEY', undefined);
    expect((await GET(request())).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('restricts enabled editors to live items and fails closed on a stale mixed RPC response', async () => {
    mocks.maybeSingle.mockResolvedValue({data:{session_id: 'active', role:'editor'}});
    expect((await GET(request())).status).toBe(403);
    const config = structuredClone(DEFAULT_SYSTEM_CONFIG);
    config.module_flags.lease_expiry = 'role_based';
    mocks.config.mockResolvedValue(config);
    expect((await POST(request('POST'))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await POST(request('POST',{...body,source_kind:'live'}))).status).toBe(200);
    mocks.rpc.mockResolvedValue({data:{items:[{source_kind:'history'}]},error:null});
    expect((await GET(request())).status).toBe(403);
    expect((await expiryRoute.GET(request())).status).toBe(403);
    config.role_ai_policy.editor.business_write = false;
    expect((await POST(request('POST',{...body,source_kind:'live'}))).status).toBe(403);
  });
  it('denies anonymous, viewer and unbound simulated access before data reads',async()=>{
    expect((await GET(request('GET',null,{Authorization:''}))).status).toBe(401);
    mocks.maybeSingle.mockResolvedValue({data:{session_id: 'active', role:'viewer'}});expect((await GET(request())).status).toBe(403);
    mocks.maybeSingle.mockResolvedValue({data:{session_id: 'active', role:'admin',user_id:'simulated'}});expect((await POST(request('POST',body,{'x-colliers-impersonate-user':'simulated'}))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('derives actor from verified token and disables caching',async()=>{
    const result=await POST(request('POST'));expect(result.status).toBe(200);expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.rpc).toHaveBeenCalledWith('lease_expiry_review_save',expect.objectContaining({p_actor:'verified-actor',p_request_id:body.request_id,p_source_kind:'history'}));
  });
  it('passes explicit live identity without accepting a client actor',async()=>{
    expect((await POST(request('POST',{...body,source_kind:'live'}))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('lease_expiry_review_save',expect.objectContaining({p_actor:'verified-actor',p_source_kind:'live',p_source_id:body.source_id}));
  });
  it('rejects forged actor, confirmed expiry, invalid fields and malformed JSON',async()=>{
    for(const input of [{...body,source_kind:undefined},{...body,source_kind:'unknown'},{...body,actor_id:'someone'},{...body,status:'verified'},{...body,status:'source_conflict'},{...body,notes:'a'.repeat(4001)}]) expect((await POST(request('POST',input))).status).toBe(400);
    expect((await POST(new Request('http://localhost',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:'{'}))).status).toBe(400);expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('maps permission revocation and concurrency errors without returning database details',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'42501',message:'secret data'}});expect((await GET(request())).status).toBe(403);
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'F6_REVISION_CONFLICT'}});expect((await POST(request('POST'))).status).toBe(409);
    mocks.rpc.mockResolvedValue({error:{code:'XX000',message:'secret data'}});const result=await GET(request());expect(result.status).toBe(503);expect(await result.text()).not.toContain('secret data');
  });
  it('uses China business date and validates paging',async()=>{
    expect(chinaToday(new Date('2026-11-10T16:00:00Z'))).toBe('2026-11-11');
    expect((await GET(new Request('http://localhost?scope=all&page=0',{headers:{Authorization:'Bearer synthetic'}}))).status).toBe(400);
  });
});

describe('session-scoped simulation of the expiry routes', () => {
  const employee = '99999999-9999-4999-8999-999999999999';
  const sid = '22222222-2222-4222-8222-222222222222';
  const headers = { Authorization: 'Bearer synthetic', 'x-colliers-impersonate-user': employee, 'x-colliers-impersonate-session': sid };
  const scope = { target_user_id: employee, role: 'editor', can_read_history: false, candidates: [] };
  const row = { source_kind: 'live', review: { status: 'missing_info' }, assigned_name: '合成顾问' };
  const allowed = vi.fn();
  const jwtRead = vi.fn();
  const get = (path: string) => new Request('http://localhost/api/' + path, { headers });
  beforeEach(() => {
    allowed.mockReset().mockResolvedValue({ data: scope });
    mocks.maybeSingle.mockImplementation(async () => {
      const caller = mocks.maybeSingle.mock.calls.length % 2 === 1;
      return { data: caller ? { role: 'admin', session_id: 'active' } : { user_id: employee, role: 'editor' } };
    });
    mocks.maybeSingle.mockClear();
    jwtRead.mockReset().mockImplementation((name: string) => ({
      abortSignal: async () => {
        if (name === 'impersonation_target_v1') return { data: employee };
        if (name === 'impersonation_business_read_v1') return allowed();
        if (name === 'impersonation_lease_expiry_v1') return { data: { items: [row], can_assign: true } };
        throw new Error('unexpected simulated RPC');
      },
    }));
    mocks.configClient.mockReset().mockReturnValue({ rpc: jwtRead });
  });
  it('uses the verified employee and paged read RPC, never a service-role actor override', async () => {
    const response = await expiryRoute.GET(get('lease-transactions/expiry?assignedTo=' + employee + '&page=3'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [row], can_assign: false });
    expect(jwtRead).toHaveBeenCalledWith('impersonation_lease_expiry_v1', {
      p_view: 'timeline', p_source_kind: 'live', p_page: 3, p_assignee: employee,
    });
    const reviews = await GET(get('intelligence/lease-expiry?scope=saved&query=海帆'));
    expect((await reviews.json()).items).toEqual([row]);
    expect(jwtRead).toHaveBeenCalledWith('impersonation_lease_expiry_v1', {
      p_view: 'reviews', p_source_kind: 'live', p_page: 1, p_scope: 'saved', p_query: '海帆',
    });
    for (const [token, sent] of mocks.configClient.mock.calls) {
      expect(token).toBe('synthetic');
      expect(sent.get('x-colliers-impersonate-user')).toBe(employee);
      expect(sent.get('x-colliers-impersonate-session')).toBe(sid);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('denies a write, an export and history before reading any list', async () => {
    expect((await expiryRoute.GET(get('lease-transactions/expiry?format=xlsx'))).status).toBe(403);
    expect((await GET(get('intelligence/lease-expiry?source=history'))).status).toBe(403);
    expect((await POST(request('POST', body, headers))).status).toBe(403);
    expect(jwtRead.mock.calls.some(([name]) => name === 'impersonation_lease_expiry_v1')).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([{ target_user_id: 'another' }, { role: 'viewer' }, { can_read_history: true }])('rejects stale or inflated scope %o', async mismatch => {
    allowed.mockResolvedValueOnce({ data: { ...scope, ...mismatch } });
    expect((await GET(get('intelligence/lease-expiry'))).status).toBe(403);
    expect(jwtRead.mock.calls.some(([name]) => name === 'impersonation_lease_expiry_v1')).toBe(false);
  });
  it('withholds records on a mid-read switch or expired projection', async () => {
    allowed.mockResolvedValueOnce({ data: scope }).mockResolvedValueOnce({ error: { code: '42501' } });
    const response = await GET(get('intelligence/lease-expiry'));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(row.assigned_name);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('assignment and scoped exports', () => {
  const assignee = '88888888-8888-4888-8888-888888888888';
  const item = {
    source_kind: 'history', source_id: body.source_id, expected_revision: 0,
    source_fingerprint: body.source_fingerprint, request_id: body.request_id,
  };
  const read = (query: string) => expiryRoute.GET(new Request('http://localhost/api/lease-transactions/expiry?' + query, {
    headers: { Authorization: 'Bearer synthetic' },
  }));

  it('forwards an atomic batch with actor and source validated, preserving review saves', async () => {
    const assignment = { action: 'assign', assigned_to: assignee, items: [item] };
    expect((await POST(request('POST', { ...assignment, items: [item, item] }))).status).toBe(400);
    expect((await POST(request('POST', { ...assignment, actor_id: item.source_id }))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await POST(request('POST', assignment))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('lease_expiry_review_save', {
      p_actor: 'verified-actor', p_assignments: [item], p_assigned_to: assignee,
    });
    expect((await POST(request('POST', { ...body, assigned_to: null }))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenLastCalledWith('lease_expiry_review_save',
      expect.objectContaining({ p_assigned_to: null, p_update_assignment: true }));
  });

  it('forwards a validated assignee to the DB before paging', async () => {
    expect((await read('assignedTo=anything')).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await read('assignedTo=' + assignee + '&page=2')).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('lease_expiry_context_list', expect.objectContaining({
      p_assignee: assignee, p_page: 2,
    }));
  });

  it('rejects mixed and unauthorized historical results before exporting', async () => {
    mocks.rpc.mockResolvedValue({ data: { items: [{ source_kind: 'history', source: { company: '归档租户' } }], total: 1 } });
    for (const query of ['', 'format=xlsx']) {
      const denied = await read(query);
      expect(denied.status).toBe(403);
      expect(await denied.text()).not.toContain('归档租户');
    }
    expect((await read('record_source=all')).status).toBe(400);
    expect((await read('record_source=history')).status).toBe(200);
    const config = structuredClone(DEFAULT_SYSTEM_CONFIG);
    config.module_flags.lease_expiry = 'role_based';
    mocks.config.mockResolvedValue(config);
    mocks.maybeSingle.mockResolvedValue({ data: { session_id: 'active', role: 'editor' } });
    mocks.rpc.mockClear();
    expect((await read('source=history&format=xlsx')).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns real Excel bytes using the same filter across all pages', async () => {
    const items = Array.from({ length: 27 }, (_, index) => ({
      source_kind: 'live', source: { building: '京北大厦', company: index === 26 ? '末页租户' : '租户' + index },
      proxy_start: '2027-01-01', proxy_end: '2027-03-31',
    }));
    mocks.rpc.mockResolvedValue({ data: { items, total: 27, as_of: '2026-12-15', window_end: '2027-06-15' }, error: null });
    const result = await read('format=xlsx&page=7&assignedTo=unassigned');
    expect(result.status).toBe(200);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(result.headers.get('Content-Type')).toContain('spreadsheetml.sheet');
    expect(result.headers.get('Content-Disposition')).toContain('.xlsx');
    const bytes = new Uint8Array(await result.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([80, 75, 3, 4]);
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file('xl/sharedStrings.xml')?.async('string')).toContain('末页租户');
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const xml = new DOMParser().parseFromString(sheet, 'application/xml');
    expect(xml.querySelector('c[r="B33"] v')?.textContent).toBe('27');
    expect(mocks.rpc).toHaveBeenCalledWith('lease_expiry_context_list', expect.objectContaining({
      p_export: true, p_assignee: 'unassigned', p_page: 1, p_source_kind: 'live',
    }));
  });
});
