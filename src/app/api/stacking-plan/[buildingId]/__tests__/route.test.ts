// @vitest-environment node
// Exercise the server's real Request/FormData/File implementation, not jsdom's.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Blob as NodeBlob } from 'node:buffer';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  managementClient: vi.fn(),
  resolveIdentity: vi.fn(),
  sessionGuard: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc: mocks.read }) }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('@/src/lib/server/impersonationAuth', () => ({
  IMPERSONATION_REQUEST_HEADER: 'x-colliers-impersonate-user',
  resolveEffectiveRequestIdentity: mocks.resolveIdentity,
}));
vi.mock('@/src/lib/intelligence/adminSession', () => ({
  createAdminSessionGuard: mocks.sessionGuard,
}));

vi.mock('@/src/app/api/admin/managementAccess', () => ({ managementClient: mocks.managementClient }));

import { GET, PATCH, POST } from '../route';

const actorFilter = vi.fn();
const ID = '9ee3e3ff-4845-41a1-a78f-390c11b1917a';
const SPACE = '11111111-1111-4111-8111-111111111111';
const req = (method = 'GET', body?: unknown, headers?: Record<string, string>) =>
  new NextRequest(`http://localhost/api/stacking-plan/${ID}`, {
    method, headers: { Authorization: 'Bearer testing', 'Content-Type': 'application/json', ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const params = { params: Promise.resolve({ buildingId: ID }) };
// Keep real multipart HTTP bytes so the native server parser is exercised.
const pngMultipartRequest = (bytes: Uint8Array) => {
  const boundary = 'colliers-stacking-test-boundary';
  const prefix = Buffer.from(
    '--' + boundary + '\r\n'
    + 'Content-Disposition: form-data; name="source_id"\r\n\r\nsrc\r\n'
    + '--' + boundary + '\r\n'
    + 'Content-Disposition: form-data; name="file"; filename="source.png"\r\n'
    + 'Content-Type: image/png\r\n\r\n',
  );
  const suffix = Buffer.from('\r\n--' + boundary + '--\r\n');
  return new NextRequest('http://localhost/api/stacking-plan/' + ID, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer testing',
      'Content-Type': 'multipart/form-data; boundary=' + boundary,
    },
    body: new Uint8Array(Buffer.concat([prefix, Buffer.from(bytes), suffix])),
  });
};
const identity = (role: string, impersonating = false) => ({
  identity: { caller: { id: 'tester' }, callerRole: role, effectiveRole: role, isImpersonating: impersonating },
});

describe('Stacking Plan identity and read/write boundary', () => {
  const guard = vi.fn(async () => undefined);
  const source = { id: 'src', source_as_of: null, review_state: 'pending_source_date',
    evidence_storage_path: null, evidence_sha256: null, evidence_filename: null, evidence_mime: null };
  const sourceRecord = { eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: source, error: null })) })) };
  const sources = { select: vi.fn((selection: string) =>
    selection.startsWith('id,building_id')
      ? { eq: vi.fn(() => ({ abortSignal: vi.fn(async () => ({ data: [source], error: null })) })) }
      : { eq: vi.fn(() => sourceRecord) }
  ) };
  const towers = { select: vi.fn(() => ({ eq: vi.fn(() => ({ order: vi.fn(() => ({ abortSignal: vi.fn(async () => ({ data: [], error: null })) })) })) })) };
  const buildings = { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: { id: ID, name: '霄云路33号' }, error: null })) })) })) };
  const insert = vi.fn(async () => ({ error: null }));
  const exportsTable = { insert };
  const rpc = vi.fn<(name: string) => Promise<{ data: unknown; error: null }>>();
  const upload = vi.fn(async () => ({ data: { path: 'private' }, error: null }));
  const download = vi.fn(async () => ({ data: new NodeBlob(['test']), error: null }));
  const getBucket = vi.fn(async () => ({ data: { public: false }, error: null }));
  const createBucket = vi.fn(async () => ({ data: { name: 'stacking-plan-evidence' }, error: null }));
  const storage = { getBucket, createBucket, from: vi.fn(() => ({ upload, download })) };
  const metric = vi.fn(async () => ({
    data: { record_year: 2026, record_quarter: 3, vacant_area: '123.5', vacancy_rate: 0.152 },
    error: null,
  }));
  const db = { storage, from: vi.fn((table: string) => {
    if (table === 'buildings') return buildings;
    if (table === 'stacking_plan_sources') return sources;
    if (table === 'stacking_plan_towers') return towers;
    if (table === 'audit_operation_receipts') return exportsTable;
    if (table === 'stacking_plan_export_events') {
      const history:Record<string,unknown>={};
      for(const method of ['select','eq','order','limit','lt','abortSignal'])history[method]=()=>history;
      history.in = (...args: unknown[]) => { actorFilter(...args); return history; };
      history.then=(resolve:(value:unknown)=>unknown)=>resolve({data:Array.from({length:51},(_,i)=>({id:100-i,building_id:ID,actor_id:'tester',export_format:'xlsx',recorded_at:'2026-11-21T00:00:00Z'})),error:null});return history;
    }
    throw new Error('Unexpected table ' + table);
  }), rpc: vi.fn((name: string, ...args: unknown[]) => name === 'stacking_plan_quarterly_reference_v1'
    ? { abortSignal: metric } : Reflect.apply(rpc, undefined, [name, ...args])) };

  beforeEach(() => {
    vi.clearAllMocks();rpc.mockImplementation(async(name)=>name==='audit_complete_operation'?{data:true,error:null}:{data:{id:SPACE,revision:2,notes:'更新'},error:null});
    insert.mockResolvedValue({error:null});
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SECRET_KEY = 'test-service-secret';
    mocks.createClient.mockReturnValue(db);
    mocks.sessionGuard.mockResolvedValue(guard);
    mocks.managementClient.mockResolvedValue({ rpc });
    mocks.resolveIdentity.mockResolvedValue(identity('admin'));
  });

  it.each(['viewer', 'editor', 'unknown'])('rejects %s before reading privileged tables', async role => {
    mocks.resolveIdentity.mockResolvedValue(identity(role));
    const response = await GET(req(), params);
    expect(response.status).toBe(403);
    expect(db.from).not.toHaveBeenCalled();
  });

  const target = '11111111-1111-4111-8111-111111111111';
  const sid = '22222222-2222-4222-8222-222222222222';
  const headers = { 'x-colliers-impersonate-user': target, 'x-colliers-impersonate-session': sid };
  const simulate = (role = 'admin') => {
    mocks.resolveIdentity.mockResolvedValue({ identity: { ...identity('admin', true).identity,
      effectiveRole: role, effectiveUserId: target, impersonationSessionId: sid } });
    mocks.read.mockReturnValue({ abortSignal: async () => ({ data: {
      target_user_id: target, role, can_read_history: role === 'admin', candidates: [],
    } }) });
  };

  it('separates authorized simulated plan reading from evidence, receipts, exports and editing', async () => {
    simulate();
    const response = await GET(req('GET', undefined, headers), params);
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ read_only: true, building: { name: '霄云路33号' }, sources: [{ id: 'src' }] });
    expect(payload.sources[0]).not.toHaveProperty('evidence_storage_path');
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.read).toHaveBeenCalledWith('impersonation_business_read_v1', { p_view: 'stacking_plan', p_query: null });
    for (const query of ['original=src', 'export_history=1']) {
      const original = new NextRequest('http://localhost/api/stacking-plan/' + ID + '?' + query,
        { headers: { Authorization: 'Bearer testing', ...headers } });
      expect((await GET(original, params)).status).toBe(403);
    }
    expect((await POST(req('POST', { action: 'export', format: 'xlsx' }, headers), params)).status).toBe(403);
    expect((await PATCH(req('PATCH', { patch: { notes: '只读' } }, headers), params)).status).toBe(403);
    expect(mocks.managementClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(storage.from).not.toHaveBeenCalled();
  });

  it('does not lend the real operator’s access to an editor or retain it when a read is revoked', async () => {
    simulate('editor');
    expect((await GET(req('GET', undefined, headers), params)).status).toBe(403);
    expect(db.from).not.toHaveBeenCalled();
    simulate();
    mocks.read.mockReturnValueOnce({ abortSignal: async () => ({ data: {
      target_user_id: target, role: 'admin', can_read_history: true, candidates: [],
    } }) }).mockReturnValueOnce({ abortSignal: async () => ({ error: { code: '42501' } }) });
    const response = await GET(req('GET', undefined, headers), params);
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('霄云路');
  });

  it('rejects unbound impersonation even if caller and target say admin', async () => {
    mocks.resolveIdentity.mockResolvedValue(identity('admin', true));
    expect((await GET(req(), params)).status).toBe(403);
    expect((await POST(req('POST', { action: 'export', format: 'xlsx' }), params)).status).toBe(403);
    expect(insert).not.toHaveBeenCalled();
  });

  it('rejects the impersonation header even when identity resolution reports admin', async () => {
    expect((await GET(req('GET', undefined, { 'x-colliers-impersonate-user': 'another-user' }), params)).status).toBe(403);
  });

  it('keeps the unconfirmed source date in its authorized read response', async () => {
    const response = await GET(req(), params);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const payload = await response.json();
    expect(payload.sources[0].source_as_of).toBeNull();
    expect(payload.towers).toEqual([]);
    expect(payload.quarterly_reference).toEqual({ quarter: '2026Q3', vacant_area: 123.5, vacancy_rate: 0.152 });
    expect(db.rpc).toHaveBeenCalledWith('stacking_plan_quarterly_reference_v1', { p_building_id: ID });
    expect(metric).toHaveBeenCalledWith(expect.anything());
    expect(guard).toHaveBeenCalled();
  });

  it('keeps the date-confirmed unverified source visible until the additive evidence migration is deployed', async () => {
    sources.select.mockImplementationOnce((() => ({
      eq: vi.fn(() => ({ abortSignal: vi.fn(async () => ({ data: null, error: { code: '42703', message: 'column does not exist' } })) })),
    })) as never);
    const response = await GET(req(),params);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.sources[0].source_as_of).toBeNull();
    expect(result.sources[0].evidence_storage_path).toBeNull();
    expect(result.basis).toBe('source_snapshot_unverified');
    expect(result.evidence_storage_ready).toBe(false);
    expect(sources.select).toHaveBeenCalledTimes(2);
  });

  it('withholds an already read snapshot when manage is revoked', async () => {
    mocks.managementClient.mockResolvedValueOnce({ rpc }).mockResolvedValueOnce(null);
    const result = await GET(req(), params);
    expect(result.status).toBe(403);
    expect(await result.text()).not.toContain('quarterly_reference');
  });

  it('requires canonical management permission for initialization', async () => {
    mocks.managementClient.mockResolvedValue(null);
    const payload = { action: 'create_tower', tower: '东座', start: 1, end: 5, skip: [4], floorArea: 350 };
    expect((await POST(req('POST', payload), params)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('validates tower ranges and submits one authenticated atomic write', async () => {
    const payload = { action: 'create_tower', tower: '东座', start: 1, end: 5, skip: [4], floorArea: 350 };
    expect((await POST(req('POST', { ...payload, skip: [6] }), params)).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
    expect((await POST(req('POST', payload), params)).status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('stacking_plan_initialize_v1', { p_building_id: ID, p_request: payload });
  });

  it('does not pass malformed imported rows to the write RPC', async () => {
    expect((await POST(req('POST', { action: 'import_units', rows: [{ area: 0 }] }), params)).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects non-whitelisted patches before RPC', async () => {
    const response = await PATCH(req('PATCH', {
      space_id: SPACE, expected_revision: 1, patch: { verification_status: 'verified' },
    }), params);
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('writes a checked admin draft with the expected version and returns the revised row', async () => {
    const response = await PATCH(req('PATCH', {
      space_id: SPACE, expected_revision: 1, patch: { notes: '更新' },
    }), params);
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('stacking_plan_space_save', expect.objectContaining({
      p_space_id: SPACE, p_building_id: ID, p_expected_revision: 1,
    }));
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it('rejects non-admin evidence uploads before accessing private Storage', async () => {
    mocks.resolveIdentity.mockResolvedValue(identity('viewer'));
    const response = await POST(req('POST', { action: 'source_evidence' }), params);
    expect(response.status).toBe(403);
    expect(getBucket).not.toHaveBeenCalled();
  });

  it('rejects missing evidence and invalid original download requests without touching storage', async () => {
    const form = new FormData();
    form.set('source_id','src');
    const request = new NextRequest('http://localhost/api/stacking-plan/' + ID, {
      method:'POST',headers:{Authorization:'Bearer testing'},body:form,
    });
    expect((await POST(request,params)).status).toBe(400);
    const downloadRequest = new NextRequest('http://localhost/api/stacking-plan/' + ID + '?original=src', {
      headers:{Authorization:'Bearer testing'},
    });
    expect((await GET(downloadRequest,params)).status).toBe(404);
    expect(download).not.toHaveBeenCalled();
  });

  it('returns original bytes only after a reliable receipt and withholds them on audit outage',async()=>{
    const original={...source,evidence_storage_path:'private/original.png',evidence_mime:'image/png',evidence_sha256:'a'.repeat(64)};
    const sourceLookup=()=>({eq:()=>({maybeSingle:async()=>({data:original,error:null})})});
    const request=()=>new NextRequest('http://localhost/api/stacking-plan/'+ID+'?original=src',{headers:{Authorization:'Bearer testing'}});
    sources.select.mockReturnValueOnce({eq:sourceLookup} as never);
    let response=await GET(request(),params);expect(response.status).toBe(200);expect(await response.text()).toBe('test');
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({action_type:'STACKING_PLAN_ORIGINAL_DOWNLOAD',target_id:'src',details:expect.objectContaining({phase:'download_requested',source_sha256:'a'.repeat(64)})}));
    sources.select.mockReturnValueOnce({eq:sourceLookup} as never);
    rpc.mockResolvedValueOnce({data:false,error:null} as never);
    response=await GET(request(),params);expect(response.status).toBe(503);expect(await response.text()).not.toBe('test');
  });

  it('accepts a valid administrator original file and binds it to the source with an audited RPC', async () => {
    const pngSignature = new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0]);
    const request = pngMultipartRequest(pngSignature);
    const result = await POST(request,params);
    expect(result.status, JSON.stringify(await result.clone().json())).toBe(200);
    expect(getBucket).toHaveBeenCalledWith('stacking-plan-evidence');
    expect(upload).toHaveBeenCalledWith(
      expect.stringContaining(ID + '/src/'),
      expect.anything(),
      expect.objectContaining({ contentType:'image/png',upsert:false }),
    );
    expect(rpc).toHaveBeenCalledWith('stacking_plan_source_attach', expect.objectContaining({
      p_building_id: ID, p_source_id:'src', p_actor:'tester',
      p_mime:'image/png', p_size:12,
    }));
    expect(guard).toHaveBeenCalledTimes(3);
  });

  it('recovers a repeated content-addressed upload only when the stored bytes match', async () => {
    const originalBytes = new Uint8Array([137,80,78,71,13,10,26,10,20,21,22,23]);
    upload.mockResolvedValueOnce({ data:null, error:{ code:'ResourceAlreadyExists',message:'already exists' } } as never);
    download.mockResolvedValueOnce({ data:new NodeBlob([originalBytes]), error:null });
    const request = pngMultipartRequest(originalBytes);
    const response = await POST(request,params);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect(download).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('stacking_plan_source_attach',expect.objectContaining({
      p_size:originalBytes.length,
    }));
  });

  it('rejects a conflicting existing object rather than accepting untrusted bytes', async () => {
    const originalBytes = new Uint8Array([137,80,78,71,13,10,26,10,20,21,22,23]);
    upload.mockResolvedValueOnce({ data:null, error:{code:'ResourceAlreadyExists',message:'exists'} } as never);
    download.mockResolvedValueOnce({ data:new NodeBlob(['mismatch']), error:null });
    const request = pngMultipartRequest(originalBytes);
    const response = await POST(request,params);
    expect(response.status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('checks export authorization and records only a valid explicit export intent', async () => {
    expect((await POST(req('POST', { action: 'export', format: 'pdf' }), params)).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
    expect((await POST(req('POST', { action: 'export', format: 'xlsx' }), params)).status).toBe(200);
    expect(insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({actor_id:'tester',action_type:'STACKING_PLAN_EXPORT',target_id:ID,details:expect.objectContaining({format:'xlsx',phase:'export_requested'})}));
  });
  it('offers a bounded in-place historical export query only through the existing administrator boundary',async()=>{
    const historyRequest=(suffix = '')=>new NextRequest('http://localhost/api/stacking-plan/'+ID+'?export_history=1'+suffix,{headers:{Authorization:'Bearer testing'}});
    expect((await GET(historyRequest('&actor_id=' + ID), params)).status).toBe(200);
    expect(actorFilter).toHaveBeenCalledExactlyOnceWith('actor_id', [ID]);
    expect((await GET(historyRequest('&actor_id=' + ID + '&actor_id=bad'), params)).status).toBe(400);
    const response=await GET(historyRequest(),params);expect(response.status).toBe(200);const body=await response.json();expect(body.records).toHaveLength(50);expect(body.has_next).toBe(true);expect(insert).not.toHaveBeenCalled();
    mocks.resolveIdentity.mockResolvedValue(identity('viewer'));expect((await GET(historyRequest(),params)).status).toBe(403);
  });

});
