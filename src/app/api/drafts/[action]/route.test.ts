/** @vitest-environment node */
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';
import { DRAFT_ACTIONS, DRAFT_BODY_LIMIT } from '@/src/lib/drafts/registry';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), result: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({
  configClient: () => ({ rpc: mocks.rpc }),
}));
const scope = { owner_id: '40000000-0000-4000-8000-000000000001', organization_id:'colliers-china', module:'update' };
const identity = { ...scope, draft_id:'quarter:demo' };
const op = { ...identity, operation_id:'40000000-0000-4000-8000-000000000002' };
const write = { ...op,expected_version:1 };
const input = { ...write, patch:{name:'示例楼宇'} };
function post(action:string, data:unknown, headers:Record<string,string> = {}) {
  mocks.rpc.mockReturnValue({abortSignal:mocks.result});
  return POST(new Request('http://localhost/api/drafts/'+action,{ method:'POST',
    headers: { 'content-type':'application/json',authorization:'Bearer synthetic',...headers },body:JSON.stringify(data) }),
  {params:Promise.resolve({action})});
}
afterEach(()=>{vi.resetAllMocks();});

it('dispatches only the fourteen reviewed RPCs to the user-scoped client', async()=>{
  mocks.result.mockResolvedValue({data:{ok:true}});
  const samples:Record<keyof typeof DRAFT_ACTIONS,unknown>={
    center:{owner_id:scope.owner_id,status:'active',conflicts:true,limit:31},
    restart:input,get:identity,list:scope,save:input,'save-batch':{items:[input]},versions:identity,restore:{...write,version:1},
    archive:write,'resolve-conflict':{...write,conflict_id:op.operation_id,resolution:'local'},
    'submission-status':op,'file-prepare':{...op,name:'合同.pdf',size:23,media_type:'application/pdf'},
    'file-complete':{...op,file_id:op.operation_id},'authorize-restore':{...write,version:1,admin_id:op.operation_id},
  };
  for(const action of Object.keys(samples) as (keyof typeof DRAFT_ACTIONS)[]){
    const response=await post(action,samples[action]);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mocks.rpc).toHaveBeenLastCalledWith(DRAFT_ACTIONS[action],{p_input:samples[action]});
  }
  expect((await post('draft_record_submission',input)).status).toBe(404);
  expect((await post('constructor',input)).status).toBe(404);
  expect(mocks.rpc).toHaveBeenCalledTimes(14);
});

it('rejects cross-site writes, anonymous requests, simulation, oversized streams and unknown fields',async()=>{
  expect((await post('save',input,{origin:'https://other.invalid'})).status).toBe(403);
  expect((await post('save',input,{authorization:''})).status).toBe(401);
  expect((await post('save',input,{'x-colliers-impersonate-user':'demo'})).status).toBe(403);
  expect((await post('get',identity,{'x-colliers-impersonate-session':'demo'})).status).toBe(403);
  expect((await post('save',input,{'x-colliers-impersonate-session':''})).status).toBe(403);
  expect((await post('save',{...input,patch:{message:'字'.repeat(DRAFT_BODY_LIMIT/3+1)}})).status).toBe(413);
  expect((await post('save',{...input,as_admin:true})).status).toBe(400);
  expect((await post('save',{...input,expected_version:-1})).status).toBe(400);
  expect((await post('save',{...input,module:'unreviewed'})).status).toBe(400);
  expect((await post('save',{...input,draft_id:'../other'})).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('filters sensitive nested and batch values before RPC dispatch and never echoes a database exception',async()=>{
  mocks.result.mockResolvedValueOnce({ data:{error:'DRAFT_FORBIDDEN'} });
  const patch={ label:'保留',deep:[{share_password:'s',finalAuthorizationChecked:true,oneTimeCode:'s',apiKey:'s',amount:2}] };
  expect((await post('draft_save_batch',{items:[{...input,patch}]})).status).toBe(403);
  expect(mocks.rpc.mock.calls[0][1].p_input.items[0].patch).toEqual({label:'保留',deep:[{amount:2}]});
  mocks.result.mockResolvedValueOnce({ data:{error:'DRAFT_OPERATION_MISMATCH'} });
  expect((await post('save',input)).status).toBe(409);
  mocks.result.mockRejectedValueOnce(new Error('private body'));
  const failed=await post('save',input);
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({error:'DRAFT_UNAVAILABLE'});
});

it('服务端 RPC 永不返回时只报告草稿服务故障且中止请求', async () => {
  vi.useFakeTimers();
  try {
    const started = Promise.withResolvers<void>();
    mocks.result.mockImplementation(() => { started.resolve(); return new Promise(() => {}); });
    const pending = post('save', input);
    await started.promise;
    await vi.advanceTimersByTimeAsync(8000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'DRAFT_UNAVAILABLE' });
    expect(mocks.result.mock.calls[0][0].aborted).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});
