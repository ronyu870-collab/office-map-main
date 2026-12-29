import { beforeEach,expect,it,vi } from 'vitest';
const f = vi.hoisted(() => ({
  role:'admin', impersonating:false, expired:false, audit:'ok', manifest:'ok',
  head:vi.fn(),put:vi.fn(),remove:vi.fn(),copy:vi.fn(),complete:vi.fn(),
  receipts:[] as Record<string,unknown>[],filters:[] as unknown[][],
  tasks:[] as Array<() => Promise<void>>, manifests:[] as Record<string,unknown>[],
}));
vi.mock('next/server', async original => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<void>) => f.tasks.push(task),
}));
async function drain(reverse = false) {
  const tasks = f.tasks.splice(0);
  for (const task of reverse ? tasks.reverse() : tasks) await task();
}
async function persist(value: Record<string,unknown>|Record<string,unknown>[]) {
  if (f.audit === 'stalled') return new Promise(() => {});
  if (f.audit === 'throws') throw new Error('offline');
  if (f.audit === 'failed') return {error:{code:'offline'}};
  for (const row of Array.isArray(value) ? value : [value]) {
    if (!f.receipts.some(item => item.id === row.id)) f.receipts.push(row);
  }
  return {error:null};
}
vi.mock('ali-oss',()=>({default:class{options={bucket:'fixture',region:'fixture'};head=f.head;put=f.put;delete=f.remove;copy=f.copy;}}));
vi.mock('@/src/lib/server/impersonationAuth',()=>({resolveEffectiveRequestIdentity:async()=>f.expired
  ? {response:Response.json({error:'登录已失效'},{status:401})}
  : {identity:{caller:{id:'verified'},effectiveRole:f.role,isImpersonating:f.impersonating}}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({from:()=>({
 insert:persist, upsert:persist,
 select(){return this;},eq(...args:unknown[]){f.filters.push(args);return this;},
 maybeSingle:async()=>f.audit === 'stalled' ? new Promise(() => {}) : {data:f.receipts[0],error:null},
}),rpc:async (name:string,args:Record<string,unknown>) => {
  if (name === 'audit_complete_operation') return f.complete(name,args);
  if (f.manifest === 'missing') return {error:{code:'PGRST202'}};
  if (f.manifest === 'forbidden') return {error:{code:'42501'}};
  if (f.manifest === 'stalled') return new Promise(() => {});
  if (f.manifest === 'throws') throw new Error('offline');
  if (name === 'oss_upload_prepare_v1') {
    const files = args.p_files as Record<string,unknown>[];
    for (const file of files) f.manifests.push({
      id:file.id, actor_id:args.p_actor, target_id:file.target_id, state:'pending', created_at:new Date().toISOString(),
      details:{expected_bytes:file.expected_bytes,...(file.version_evidence ? {version_evidence:1} : {})},
    });
    return {data:f.manifest === 'incomplete' ? 0 : files.length,error:null};
  }
  if (name !== 'oss_upload_lookup_v1') throw new Error('Unexpected manifest call');
  const row = f.manifests.find(item => item.id === args.p_id);
  if (args.p_confirm && row) {
    if (f.manifest === 'mismatch') return {data:{...row,state:'success',actor_id:'other'},error:null};
    row.state = 'success';
  }
  return {data:row ?? null,error:null};
}})}));
import { POST } from '../route';
const request=(action:string,body:unknown={})=>new Request('http://localhost/api/oss?action='+action,{method:'POST',headers:{authorization:'Bearer synthetic'},body:JSON.stringify(body)});
beforeEach(()=>{
 vi.clearAllMocks();Object.assign(f,{role:'admin',impersonating:false,expired:false,audit:'ok',manifest:'ok',receipts:[],filters:[],manifests:[],tasks:[]});
 for(const [key,value]of Object.entries({NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'synthetic',NEW_OSS_AK:'synthetic',NEW_OSS_SK:'synthetic'}))vi.stubEnv(key,value);
 f.complete.mockResolvedValue({data:true,error:null});f.put.mockResolvedValue({});f.remove.mockResolvedValue({});
 f.head.mockResolvedValue({res:{headers:{'content-length':'8','last-modified':new Date().toUTCString(),etag:'synthetic-version'}}});
});
it.each(['viewer', 'editor', 'super_admin'])('denies OSS writes by %s before creating receipts', async role => {
 f.role = role;
 expect((await POST(request('create-folder', {folder:'a/'}))).status).toBe(403);
 expect(f.receipts).toHaveLength(0);
 expect(f.put).not.toHaveBeenCalled();
});
it('blocks impersonation before any OSS effect, and never signs without a business manifest',async()=>{
 f.impersonating=true;
 expect((await POST(request('create-folder',{folder:'a/'}))).status).toBe(403);
 expect((await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).status).toBe(403);
 expect(f.manifests).toHaveLength(0);
 expect(f.put).not.toHaveBeenCalled();
 f.impersonating=false;f.audit='failed';f.manifest='missing';
 expect((await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).status).toBe(503);
});
it('persists actor-bound upload intents and signs only the exact manifest keys',async()=>{
 const result=await (await POST(request('prepare-upload',{files:[{file_name:'research/a.pdf',size:8}]}))).json();
 expect(result.status).toBe('success');
 expect(f.manifests).toMatchObject([{actor_id:'verified',target_id:'research/a.pdf',details:{expected_bytes:8}}]);
 expect(f.receipts).toHaveLength(0);
 await drain();
 expect(f.receipts).toEqual([expect.objectContaining({actor_id:'verified',action_type:'OSS_UPLOAD',target_id:'research/a.pdf'})]);
 const policy=JSON.parse(Buffer.from(result.files[0].policy,'base64').toString());
 expect(policy.conditions).toContainEqual(['eq','$key','research/a.pdf']);expect(policy.conditions).toContainEqual(['content-length-range',1,8]);
 expect(JSON.stringify(f.receipts)).not.toMatch(/signature|synthetic/);
});
it('confirms object metadata before completing an upload and leaves a durable pending outcome on outage',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 f.receipts=[{id,actor_id:'verified',action_type:'OSS_UPLOAD',target_id:'a.pdf',state:'pending',created_at:new Date().toISOString(),details:{expected_bytes:8}}];
 f.head.mockResolvedValueOnce({res:{headers:{'content-length':'7','last-modified':new Date().toUTCString()}}});
 expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(409);expect(f.complete).not.toHaveBeenCalled();
 const response=await POST(request('confirm-upload',{operation_id:id}));expect(response.status).toBe(200);
 expect(f.complete).not.toHaveBeenCalled();
 await drain();
 expect(f.complete).toHaveBeenCalledWith('audit_complete_operation',expect.objectContaining({p_id:id,p_state:'success',p_details:expect.objectContaining({verified_bytes:8,etag:'synthetic-version'})}));
 expect(f.filters).toContainEqual(['actor_id','verified']);
 f.complete.mockResolvedValueOnce({error:{code:'offline'}});expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({status:'success',audit_pending:true});
 await drain();
 expect(f.complete).toHaveBeenCalledTimes(2);
});

it('binds a retryable upload to one object version, distinguishes missing objects and refuses a different receipt', async () => {
  const result = await (await POST(request('prepare-upload', {version_evidence:1,files:[{file_name:'one.pdf',size:8}]}))).json();
  const id = result.files[0].operation_id;
  const policy = JSON.parse(Buffer.from(result.files[0].policy,'base64').toString());
  expect(policy.conditions).toContainEqual(['eq','$x-oss-meta-operation-id',id]);
  expect(policy.conditions).toContainEqual(['eq','$x-oss-forbid-overwrite','true']);
  expect(f.manifests[0]).toMatchObject({state:'pending',details:{version_evidence:1}});
  f.head.mockRejectedValueOnce(Object.assign(new Error(),{status:404}));
  expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({code:'OBJECT_ABSENT'});
  const headers = {'content-length':'8','last-modified':new Date().toUTCString(),'x-oss-meta-operation-id':'other'};
  f.head.mockResolvedValueOnce({res:{headers}});
  expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({code:'OTHER_VERSION'});
  expect(f.complete).not.toHaveBeenCalled();
  f.head.mockResolvedValueOnce({res:{headers:{...headers,'x-oss-meta-operation-id':id}}});
  expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(200);
});

it.each(['failed','throws','stalled','completion stalled','completion throws'])(
  'ordinary mutations return immediately, without replay when receipts are %s', async fault => {
    f.audit = fault;
    if (fault === 'completion stalled') f.complete.mockImplementation(() => new Promise(() => {}));
    if (fault === 'completion throws') f.complete.mockRejectedValue(new Error('offline'));
    expect((await POST(request('create-folder',{folder:'a/'}))).status).toBe(200);
    expect((await POST(request('move',{oldKey:'a.pdf',newKey:'b.pdf'}))).status).toBe(200);
    expect((await POST(request('delete&file=b.pdf'))).status).toBe(200);
    const upload = await (await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).json();
    expect(upload.status).toBe('success');
    const confirmation = {operation_id:upload.files[0].operation_id};
    expect((await POST(request('confirm-upload',confirmation))).status).toBe(200);
    expect(f.manifests[0]).toMatchObject({state:'success'});
    expect((await POST(request('confirm-upload',confirmation))).status).toBe(200);
    expect(f.head).toHaveBeenCalledOnce();
    expect(f.receipts).toHaveLength(0);
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.tasks).toHaveLength(5);
    vi.useFakeTimers();
    try {
      const work = drain();
      await vi.advanceTimersByTimeAsync(15000);
      await work;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
    expect(f.put).toHaveBeenCalledOnce();
    expect(f.copy).toHaveBeenCalledOnce();
    expect(f.remove).toHaveBeenCalledTimes(2);
  });

it('an out-of-order upload completion recreates only one audit receipt for the same object', async () => {
  const result = await (await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).json();
  const id = result.files[0].operation_id;
  expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(200);
  await drain(true);
  expect(f.receipts).toHaveLength(1);
  expect(f.receipts[0]).toMatchObject({id,actor_id:'verified',target_id:'a.pdf'});
  expect(f.complete).toHaveBeenCalledOnce();
});

it('supports a pre-migration permit and confirms it after the manifest upgrade', async () => {
  f.manifest = 'missing';
  const result = await (await POST(request('prepare-upload',{files:[{file_name:'old.pdf',size:8}]}))).json();
  const id = result.files[0].operation_id;
  expect(f.manifests).toHaveLength(0);
  expect(f.receipts).toHaveLength(1);
  Object.assign(f.receipts[0], {state:'pending',created_at:new Date().toISOString()});
  f.manifest = 'ok';
  expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(200);
  expect(f.head).toHaveBeenCalledWith('old.pdf');
  await drain();
  expect(f.complete).toHaveBeenCalledOnce();
});

it.each(['forbidden','incomplete','throws'])('never falls back to legacy signing on a %s manifest', async fault => {
  f.manifest = fault;
  const response = await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}));
  expect(response.status).toBe(fault === 'forbidden' ? 403 : 503);
  expect(await response.json()).not.toHaveProperty('files');
  expect(f.receipts).toHaveLength(0);
  expect(f.tasks.map(task => task.name)).toEqual(['recordAuditOutcome']);
});

it.each(['wrong actor','invalid date','wrong id','mismatch','forbidden','stalled','legacy stalled'])(
  'rejects an unverified result without reporting upload success (%s)', async fault => {
    const result = await (await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).json();
    const id = result.files[0].operation_id;
    if (fault === 'wrong actor') f.manifests[0].actor_id = 'other';
    if (fault === 'invalid date') f.manifests[0].created_at = 'broken';
    if (fault === 'wrong id') f.manifests[0].id = 'other';
    if (fault === 'legacy stalled') { f.manifests = []; f.audit = 'stalled'; }
    f.manifest = fault;
    vi.useFakeTimers();
    try {
      const work = POST(request('confirm-upload',{operation_id:id}));
      await vi.advanceTimersByTimeAsync(3000);
      const response = await work;
      expect(response.status).toBe(fault === 'forbidden' ? 403 : fault.startsWith('wrong') ? 404 : 409);
      expect(await response.json()).toMatchObject({status:'error'});
      if (fault !== 'mismatch') expect(f.head).not.toHaveBeenCalled();
      expect(f.complete).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

it('preserves a real partial move and its copy/delete counts even with unavailable audit', async () => {
  f.audit = 'throws';
  f.remove.mockRejectedValueOnce(new Error('cannot delete'));
  const response = await POST(request('move',{oldKey:'a.pdf',newKey:'b.pdf'}));
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({status:'error',stats:{copied:1,deleted:0,failed:1}});
  await drain();
  expect(f.copy).toHaveBeenCalledOnce();
  expect(f.remove).toHaveBeenCalledOnce();
});

it.each([
  ['viewer',false,false,403], ['editor',false,false,403],
  ['admin',true,false,403], ['admin',false,true,401],
] as const)('audit outage preserves all OSS write denials for %s, simulated=%s, expired=%s',
  async (role, impersonating, expired, status) => {
    Object.assign(f,{role,impersonating,expired,audit:'stalled'});
    for (const work of [
      request('create-folder',{folder:'a/'}),
      request('move',{oldKey:'a.pdf',newKey:'b.pdf'}),
      request('delete&file=b.pdf'),
      request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}),
      request('prepare-upload',{version_evidence:1,files:[{file_name:'a.pdf',size:8}]}),
      request('confirm-upload',{operation_id:crypto.randomUUID()}),
    ]) {
      expect((await POST(work)).status).toBe(status);
    }
    expect(f.receipts).toHaveLength(0);
    expect(f.manifests).toHaveLength(0);
    expect(f.filters).toHaveLength(0);
    for (const effect of [f.put,f.copy,f.remove,f.head,f.complete]) expect(effect).not.toHaveBeenCalled();
  });
