// Route contracts plus actual identity helper; DB permissions/concurrency are tested in PostgreSQL.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
const mocks = vi.hoisted(() => ({ config: vi.fn(), rpc: vi.fn(), getUser: vi.fn(), maybeSingle: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ getSystemConfig: mocks.config }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: mocks.getUser }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }) }), rpc: mocks.rpc }) }));
import { GET, POST } from './route';
import * as expiryRoute from '@/src/app/api/lease-transactions/expiry/route';
import { chinaToday } from '@/src/lib/leaseExpiry/contracts';
const body = { source_kind:'history',source_id:'11111111-1111-4111-8111-111111111111',expected_revision:0,source_fingerprint:'a'.repeat(32),request_id:'22222222-2222-4222-8222-222222222222',status:'pending',notes:'',evidence_reference:'' };
const request = (method='GET',input: unknown=body,headers: Record<string,string>={}) => new Request('http://localhost/api/intelligence/lease-expiry',{method,headers:{Authorization:'Bearer synthetic',...headers},...(method==='POST'?{body:JSON.stringify(input)}:{})});
beforeEach(() => {
  mocks.config.mockResolvedValue(structuredClone(DEFAULT_SYSTEM_CONFIG));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://synthetic.invalid');vi.stubEnv('SUPABASE_SECRET_KEY','synthetic');
  mocks.rpc.mockReset().mockResolvedValue({data:{items:[],total:0},error:null}); mocks.getUser.mockReset().mockResolvedValue({data:{user:{id:'verified-actor'}},error:null}); mocks.maybeSingle.mockReset().mockResolvedValue({data:{role:'admin'},error:null});
});
describe('F6 route authorization and validation',()=>{
  it('keeps the leasing read endpoint admin-only, uncached and without a write handler', async () => {
    expect('POST' in expiryRoute).toBe(false);
    const read = () => expiryRoute.GET(new Request('http://localhost/api/lease-transactions/expiry?page=2&scope=window', { headers: { Authorization: 'Bearer synthetic' } }));
    mocks.maybeSingle.mockResolvedValue({ data: { role: 'viewer' } });
    expect((await read()).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.maybeSingle.mockResolvedValue({ data: { role: 'admin' } });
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
    mocks.maybeSingle.mockResolvedValue({data:{role:'editor'}});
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
  it('denies anonymous, viewer and simulated access before data reads',async()=>{
    expect((await GET(request('GET',null,{Authorization:''}))).status).toBe(401);
    mocks.maybeSingle.mockResolvedValue({data:{role:'viewer'}});expect((await GET(request())).status).toBe(403);
    mocks.maybeSingle.mockResolvedValue({data:{role:'admin',user_id:'simulated'}});expect((await POST(request('POST',body,{'x-colliers-impersonate-user':'simulated'}))).status).toBe(403);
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
    mocks.maybeSingle.mockResolvedValue({ data: { role: 'editor' } });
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
