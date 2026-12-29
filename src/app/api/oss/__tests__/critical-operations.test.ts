import { beforeEach,expect,it,vi } from 'vitest';
const f = vi.hoisted(() => ({
  role:'admin', impersonating:false, expired:false, audit:'ok', manifest:'ok',
  head:vi.fn(),put:vi.fn(),remove:vi.fn(),copy:vi.fn(),complete:vi.fn(),list:vi.fn(),deleteMulti:vi.fn(),
  queryFail:false, claimFail:false,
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
    if (!f.receipts.some(item => item.id === row.id)) f.receipts.push({state:'pending',created_at:new Date(Date.now()).toISOString(),...row});
  }
  return {error:null};
}
vi.mock('ali-oss',()=>({default:class{options={bucket:'fixture',region:'fixture'};head=f.head;put=f.put;delete=f.remove;copy=f.copy;list=f.list;deleteMulti=f.deleteMulti;}}));
vi.mock('@/src/lib/server/impersonationAuth',()=>({resolveEffectiveRequestIdentity:async()=>f.expired
  ? {response:Response.json({error:'登录已失效'},{status:401})}
  : {identity:{caller:{id:'verified'},effectiveRole:f.role,isImpersonating:f.impersonating}}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({from:(table:string)=>{
  const business = table === 'oss_operation_claims';
  const rows = business ? f.manifests : f.receipts;
  let ids: string[] | undefined;
  const conditions: [string, unknown][] = [];
  let patch: Record<string,unknown> | undefined;
  let cursor = '', filter = '', limit = 250;
  return {
    insert(value:Record<string,unknown>|Record<string,unknown>[]) {
      if (!business) return persist(value);
      return {abortSignal: async () => {
        if (f.claimFail) return {error:{code:'offline'}};
        for (const row of Array.isArray(value) ? value : [value]) {
          rows.push({state:'pending',created_at:new Date(Date.now()).toISOString(),...row});
        }
        return {error:null};
      }};
    },
    upsert:persist,
    in(_key:string,values:string[]){ids=values;return this;},
    async abortSignal(){
      if (patch && ids) for (const row of rows) if (ids.includes(String(row.id)) && row.state==='pending') Object.assign(row,patch);
      return {error:null};
    },
    select(){return this;},
    eq(key:string, value:unknown){f.filters.push([key,value]);conditions.push([key,value]);return this;},
    is(key:string, value:unknown){return this.eq(key,value);},
    update(value:Record<string,unknown>){ patch=value;return this; },
    async maybeSingle(){
      if (!business && f.audit === 'stalled') return new Promise(() => {});
      const row = rows.find(item => conditions.every(([key,value]) => {
        if (key.startsWith('details->>')) {
          const field = (item.details as Record<string,unknown>)[key.slice('details->>'.length)];
          return (field == null ? null : String(field)) === value;
        }
        return item[key] === value;
      }));
      if (patch && row) Object.assign(row,patch);
      return {data:row ? structuredClone(row) : null,error:null};
    },
    or(value:string) { filter=value;return this; },
    order(){return this;},
    limit(value:number){limit=value;return this;},
    gt(key:string,id:string){ f.filters.push([key,'gt',id]);cursor=id;return this; },
    then(resolve:(result:unknown)=>void) {
      const since = filter.match(/created_at\.gte\.([^,]+)/)?.[1] ?? '';
      const data = rows.filter(row => {
        const details = row.details as Record<string,unknown>;
        return (!cursor || String(row.id)>cursor) && (row.state === 'pending' || !row.state) && (!row.created_at || String(row.created_at) >= since
          || (filter.includes('upload_lease_until.gt.0') && Number(details.upload_lease_until) > 0)
          || (filter.includes('upload_expires_at.gt.0') && details.upload_lease_until == null && Number(details.upload_expires_at) > 0));
      });
      data.sort((a,b)=>String(a.id).localeCompare(String(b.id)));
      resolve({ data:structuredClone(data.slice(0,limit)), count:data.length, error:f.queryFail ? {message:'offline'} : null });
    },
  };
},rpc:async (name:string,args:Record<string,unknown>) => {
  if (name === 'audit_complete_operation') return f.complete(name,args);
  if (f.manifest === 'missing') return {error:{code:'PGRST202'}};
  if (f.manifest === 'forbidden') return {error:{code:'42501'}};
  if (f.manifest === 'stalled') return new Promise(() => {});
  if (f.manifest === 'throws') throw new Error('offline');
  if (name === 'oss_upload_prepare_v1') {
    const files = args.p_files as Record<string,unknown>[];
    for (const file of files) f.manifests.push({
      id:file.id, actor_id:args.p_actor, target_id:file.target_id, state:'pending', action_type:'OSS_UPLOAD', created_at:new Date(Date.now()).toISOString(),
      details:{expected_bytes:file.expected_bytes,reservation:file.reservation,upload_expires_at:file.upload_expires_at,...(file.version_evidence ? {version_evidence:1} : {})},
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
 vi.clearAllMocks();Object.assign(f,{role:'admin',impersonating:false,expired:false,audit:'ok',manifest:'ok',queryFail:false,claimFail:false,receipts:[],filters:[],manifests:[],tasks:[]});
 for(const [key,value]of Object.entries({NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'synthetic',NEW_OSS_AK:'synthetic',NEW_OSS_SK:'synthetic'}))vi.stubEnv(key,value);
 f.list.mockReset().mockResolvedValue({objects:[]});f.copy.mockReset().mockResolvedValue({});f.deleteMulti.mockReset();
 f.complete.mockReset().mockImplementation(async (_, args) => {
   const row = f.receipts.find(item => item.id === args.p_id);
   if (row) row.state = args.p_state;
   return {data:true,error:null};
 });
 f.put.mockResolvedValue({});f.remove.mockReset().mockResolvedValue({});
 f.head.mockReset().mockResolvedValue({res:{headers:{'x-oss-version-id':'source-rev','content-length':'8','last-modified':new Date().toUTCString(),etag:'synthetic-version'}}});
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
 f.head.mockRejectedValueOnce(missing);
 const result=await (await POST(request('prepare-upload',{files:[{file_name:'research/a.pdf',size:8}]}))).json();
 expect(result.status).toBe('success');
 expect(f.manifests).toMatchObject([{actor_id:'verified',target_id:'research/a.pdf',details:{expected_bytes:8}}]);
 expect(f.receipts).toHaveLength(0);
 await drain();
 expect(f.receipts).toEqual([expect.objectContaining({actor_id:'verified',action_type:'OSS_UPLOAD',target_id:'research/a.pdf'})]);
 const policy=JSON.parse(Buffer.from(result.files[0].policy,'base64').toString());
 expect(policy.conditions).toContainEqual(['eq','$key','research/a.pdf']);expect(policy.conditions).toContainEqual(['content-length-range',1,8]);
 expect(JSON.stringify(f.receipts)).not.toMatch(/signature|synthetic/);
 expect(f.receipts[0].details).toMatchObject({ version_evidence: 1 });
 expect(policy.conditions).toContainEqual(['eq', '$x-oss-forbid-overwrite', 'true']);
 expect(policy.conditions).toContainEqual(['eq', '$x-oss-meta-operation-id', f.receipts[0].id]);
});
it('never permits a new policy without overwrite protection or a matching operation id', async () => {
 const files = [{ file_name: 'a.pdf', size: 8 }];
 expect((await POST(request('prepare-upload', { version_evidence: 0, files }))).status).toBe(400);
 expect(f.receipts).toHaveLength(0);
 f.head.mockRejectedValueOnce(missing);
 const result = await (await POST(request('prepare-upload', { files }))).json();
 const id = result.files[0].operation_id;
 expect(f.manifests[0]).toMatchObject({id,state:'pending'});
 expect(await (await POST(request('confirm-upload', { operation_id: id }))).json()).toMatchObject({ code: 'OTHER_VERSION' });
 expect(f.complete).not.toHaveBeenCalled();
});
it('preserves old pending receipts, checks object metadata and keeps durable evidence on outage',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 f.receipts=[{id,actor_id:'verified',action_type:'OSS_UPLOAD',target_id:'a.pdf',state:'pending',created_at:new Date().toISOString(),details:{expected_bytes:8}}];
 f.head.mockResolvedValueOnce({res:{headers:{'content-length':'7','last-modified':new Date().toUTCString()}}});
 expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(409);expect(f.complete).not.toHaveBeenCalled();
 const response=await POST(request('confirm-upload',{operation_id:id}));expect(response.status).toBe(200);
 expect(f.complete).not.toHaveBeenCalled();
 await drain();
 expect(f.complete).toHaveBeenCalledWith('audit_complete_operation',expect.objectContaining({p_id:id,p_state:'success',p_details:expect.objectContaining({verified_bytes:8,etag:'synthetic-version'})}));
 expect(f.filters).toContainEqual(['actor_id','verified']);
 f.list.mockReset().mockResolvedValue({objects:[]});f.copy.mockReset().mockResolvedValue({});f.deleteMulti.mockReset();
 // Simulate an independent pending receipt whose final audit call fails.
 f.receipts[0].state='pending';
 f.complete.mockResolvedValueOnce({error:{code:'offline'}});expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({status:'success',audit_pending:true});
 await drain();
 expect(f.complete).toHaveBeenCalledTimes(2);
});

it('binds a retryable upload to one object version, distinguishes missing objects and refuses a different receipt', async () => {
  f.head.mockRejectedValueOnce(missing);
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

function uploadedVersion(id: string) {
  f.head.mockResolvedValueOnce({res:{headers:{'content-length':'8', 'last-modified':new Date().toUTCString(), 'x-oss-meta-operation-id':id}}});
}

it.each(['failed','throws','stalled','completion stalled','completion throws'])(
  'ordinary mutations return immediately, without replay when receipts are %s', async fault => {
    f.audit = fault;
    if (fault === 'completion stalled') f.complete.mockImplementation(() => new Promise(() => {}));
    if (fault === 'completion throws') f.complete.mockRejectedValue(new Error('offline'));
    fakeBucket({ 'a.pdf':'source' });
    expect((await POST(request('create-folder',{folder:'a/'}))).status).toBe(200);
    expect((await POST(request('move',{oldKey:'a.pdf',newKey:'b.pdf'}))).status).toBe(200);
    expect((await POST(request('delete&file=b.pdf'))).status).toBe(200);
    const upload = await (await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).json();
    expect(upload.status).toBe('success');
    const confirmation = {operation_id:upload.files[0].operation_id};
    f.head.mockClear();
    uploadedVersion(confirmation.operation_id);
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
  f.head.mockRejectedValueOnce(missing);
  const result = await (await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).json();
  const id = result.files[0].operation_id;
  f.head.mockClear();
  uploadedVersion(id);
  expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(200);
  await drain(true);
  expect(f.receipts).toHaveLength(1);
  expect(f.receipts[0]).toMatchObject({id,actor_id:'verified',target_id:'a.pdf'});
  expect(f.complete).toHaveBeenCalledOnce();
});

it('supports a pre-migration permit and confirms it after the manifest upgrade', async () => {
  f.manifest = 'missing';
  f.head.mockRejectedValueOnce(missing);
  const result = await (await POST(request('prepare-upload',{files:[{file_name:'old.pdf',size:8}]}))).json();
  const id = result.files[0].operation_id;
  f.head.mockClear();
  uploadedVersion(id);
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
    f.head.mockRejectedValueOnce(missing);
    const result = await (await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).json();
    const id = result.files[0].operation_id;
    f.head.mockClear();
    uploadedVersion(id);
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
  fakeBucket({ 'a.pdf':'source' });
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

const move = (oldKey = '资料/旧.pdf', newKey = '报告/新.pdf') => POST(request('move', { oldKey, newKey }));
const missing = { status: 404, code: 'NoSuchKey' };

it('does not send a storage mutation if a business path claim cannot be recorded', async () => {
  f.claimFail = true;
  expect((await move()).status).toBe(503);
  expect(f.head).not.toHaveBeenCalled();
  expect(f.copy).not.toHaveBeenCalled();
});

it('checks the destination before copying, and never deletes the source on a collision or unavailable check', async () => {
  expect((await move()).status).toBe(409);
  expect(f.head).toHaveBeenCalledWith('报告/新.pdf');
  f.head.mockRejectedValueOnce({ status: 503 });
  expect((await move()).status).toBe(503);
  f.head.mockRejectedValueOnce({ status: 404, code: 'NoSuchBucket' });
  expect((await move()).status).toBe(503);
  expect(f.copy).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
});

it('protects the gap between destination check and copy from a concurrent upload', async () => {
  f.head.mockRejectedValueOnce(missing);
  f.copy.mockRejectedValueOnce({ status: 409, code: 'FileAlreadyExists' });
  const conflict = await move();
  expect(conflict.status).toBe(409);
  expect((await conflict.json()).message).toContain('同名');
  expect(f.copy).toHaveBeenCalledWith('报告/新.pdf', '资料/旧.pdf', { versionId: 'source-rev', headers: { 'x-oss-forbid-overwrite': 'true' } });
  expect(f.remove).not.toHaveBeenCalled();
  const versions = fakeBucket({ '资料/旧.pdf':'v1' });
  expect((await move()).status).toBe(200);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith('资料/旧.pdf',{versionId:'v1',headers:{}});
  expect([...versions.keys()]).toEqual(['报告/新.pdf']);
});

function fakeBucket(seed: Record<string,string>) {
  const versions = new Map(Object.entries(seed));
  f.head.mockImplementation(async key => {
    if (!versions.has(key)) throw missing;
    return {res:{headers:{'x-oss-version-id':versions.get(key)}}};
  });
  f.copy.mockImplementation(async (key, source, options) => {
    if (versions.has(key)) throw {status:409};
    if (versions.get(source) !== options.versionId) throw {status:412};
    versions.set(key,'copied-'+options.versionId);
    return {res:{status:200,headers:{'x-oss-copy-source-version-id':options.versionId,'x-oss-version-id':versions.get(key)}}};
  });
  f.remove.mockImplementation(async (key, options) => {
    if (options?.versionId === versions.get(key)) versions.delete(key);
  });
  return versions;
}

it.each(['null','', 'NULL'])('fails closed when an unversioned source has no ETag or size (%s)', async id => {
  fakeBucket({ '资料/旧.pdf':id });
  expect((await move()).status).toBe(409);
  expect(f.copy).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
});

const upload = (key: string) => POST(request('prepare-upload', { files: [{file_name:key,size:8}] }));
const oldPath = '资料/旧.pdf';
const newPath = '报告/新.pdf';

function unversionedBucket(versionId?: string) {
  const files = new Map<string,Record<string,string>>([[oldPath, {
    etag:'"original"', 'content-length':'8', ...(versionId === undefined ? {} : {'x-oss-version-id':versionId}),
  }]]);
  f.head.mockImplementation(async key => {
    if (!files.has(key)) throw missing;
    return {res:{headers:{...files.get(key)}}};
  });
  f.copy.mockImplementation(async (key, source) => {
    files.set(key,{...files.get(source)});
    return {res:{status:200,headers:{}},data:{etag:'"original"'}};
  });
  f.remove.mockImplementation(async key => { files.delete(key); });
  return files;
}

it.each([undefined, '', 'null', 'NULL'])('moves old objects without an immutable version (%s) only after both HEAD checks', async version => {
  const files = unversionedBucket(version);
  const result = await move();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ stats:{ total:1,copied:1,deleted:1,failed:0 } });
  expect(f.copy).toHaveBeenCalledWith(newPath,oldPath,{headers:{
    'x-oss-forbid-overwrite':'true','x-oss-copy-source-if-match':'"original"',
  }});
  expect(f.head.mock.calls.map(([path])=>path)).toEqual([newPath,oldPath,newPath,oldPath,oldPath]);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith(oldPath);
  expect([...files.keys()]).toEqual([newPath]);
});

it.each([[oldPath,'etag','changed'],[oldPath,'content-length','9'],[oldPath,'x-oss-version-id','replacement'],
  [newPath,'etag','modified'],[newPath,'content-length','10']])('preserves the source if %s changes %s',async (path,field,value)=>{
  const files = unversionedBucket('null');
  const copy = f.copy.getMockImplementation()!;
  f.copy.mockImplementationOnce(async (...args) => {
    const result = await copy(...args);
    files.get(path)![field] = value;
    return result;
  });
  const result = await move();
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({ message:expect.stringContaining('刷新'), stats:{copied:1,deleted:0,failed:1} });
  expect(files.has(oldPath)).toBe(true);
  expect(f.remove).not.toHaveBeenCalled();
});

it.each(['x-oss-version-id','x-oss-copy-source-version-id'])('counts an acknowledged copy with malformed %s and keeps the source', async field => {
  const versions = fakeBucket({ [oldPath]:'source' });
  const copy = f.copy.getMockImplementation()!;
  f.copy.mockImplementationOnce(async (...args) => {
    const result = await copy(...args);
    result.res.headers[field] = 'bad version';
    return result;
  });
  const result = await move();
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({ message:expect.stringContaining('刷新目录'), stats:{copied:1,deleted:0,failed:1} });
  expect(versions.has(newPath)).toBe(true);
  expect(f.remove).not.toHaveBeenCalled();
});

it('deletes only the null version when a legacy source becomes a versioned copy', async () => {
  const files = unversionedBucket('null');
  f.copy.mockImplementationOnce(async (key, source) => {
    files.set(key,{...files.get(source),'x-oss-version-id':'immutable'});
    return { res:{status:200,headers:{'x-oss-copy-source-version-id':'null','x-oss-version-id':'immutable'}} };
  });
  f.remove.mockImplementationOnce(async (key, options) => {
    files.set(key,{'x-oss-version-id':'replacement'});
    if (!options?.versionId) files.delete(key);
  });
  const result = await move();
  expect(result.status).toBe(409);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith(oldPath, {versionId:'null', headers:{}});
  expect(files.get(oldPath)?.['x-oss-version-id']).toBe('replacement');
  expect(await result.json()).toMatchObject({stats:{copied:1,deleted:0,failed:1}});
});

it('stops deleting when a slow move nears the shared reservation deadline', async () => {
  const files = unversionedBucket();
  const copy = f.copy.getMockImplementation()!;
  const now = Date.now();
  const clock = vi.spyOn(Date,'now').mockReturnValue(now);
  try {
    f.copy.mockImplementationOnce(async (...args) => {
      clock.mockReturnValue(now+14*60_000);
      return copy(...args);
    });
    const result = await move();
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({message:expect.stringContaining('超时'),stats:{copied:1,deleted:0}});
    expect(files.has(oldPath)).toBe(true);
    expect(f.remove).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); }
});

it('fails closed on an unavailable target HEAD and leaves no upload reservation behind', async () => {
  f.head.mockRejectedValueOnce({status:503}).mockRejectedValueOnce(missing);
  expect((await upload(newPath)).status).toBe(503);
  expect(f.manifests[0].state).toBe('failed');
  expect((await upload(newPath)).status).toBe(200);
});

it('counts copied files even if an acknowledged version cannot be verified, without deleting any originals', async () => {
  const versions = fakeBucket({ '甲/一':'a','甲/二':'b' });
  f.list.mockResolvedValueOnce({objects:[]}).mockResolvedValueOnce({objects:[{name:'甲/一'},{name:'甲/二'}]});
  f.copy.mockImplementationOnce(async key => {
    versions.set(key,'unverified');
    return {res:{status:200,headers:{}}};
  });
  const result = await move('甲/','乙/');
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({ message:expect.stringContaining('刷新目录'), stats:{total:2,copied:2,deleted:0,failed:1} });
  expect(f.remove).not.toHaveBeenCalled();
});

it('keeps all old directory entries on an uncertain copy and counts only the confirmed copy', async () => {
  const files = unversionedBucket();
  files.set('资料/二.pdf',{etag:'original','content-length':'8'});
  f.list.mockResolvedValueOnce({objects:[]}).mockResolvedValueOnce({objects:[{name:oldPath},{name:'资料/二.pdf'}]});
  f.copy.mockRejectedValueOnce({status:503});
  const result = await move('资料/','报告/');
  expect(result.status).toBe(500);
  expect(await result.json()).toMatchObject({ message:expect.stringContaining('刷新目录'), stats:{total:2,copied:1,deleted:0,failed:1} });
  expect(f.remove).not.toHaveBeenCalled();
});

it('rejects an occupied target before issuing any upload policy or issuing a copy', async () => {
  const response = await upload(newPath);
  expect(response.status).toBe(409);
  expect(await response.json()).not.toHaveProperty('files');
  expect(f.manifests[0].state).toBe('failed');
  expect(f.copy).not.toHaveBeenCalled();
  f.queryFail=true;
  f.head.mockClear();
  expect((await move()).status).toBe(503);
  expect((await upload(oldPath)).status).toBe(503);
  expect(f.head).not.toHaveBeenCalled();
});

it('holds source, destination and their parent directories while a move is copying and releases on failure',async () => {
  unversionedBucket();
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  f.copy.mockImplementationOnce(async () => { entered.resolve(); await resume.promise; throw {status:503}; });
  const first=move();
  await entered.promise;
  try {
    expect((await move('另一份.pdf',newPath)).status).toBe(409);
    expect((await upload(newPath)).status).toBe(409);
    expect((await upload(oldPath)).status).toBe(409);
    expect((await move('资料/','其他/')).status).toBe(409);
    expect((await POST(request('delete&file='+encodeURIComponent('报告/')))).status).toBe(409);
    expect(f.copy).toHaveBeenCalledTimes(1);
  } finally { resume.resolve(); }
  expect((await first).status).toBe(500);
  expect((await move()).status).toBe(200);
});

it('covers direct uploads between signing and confirmation, across workers and folder renames',async()=>{
  fakeBucket({ [oldPath]:'source' });
  expect((await upload(newPath)).status).toBe(200);
  expect((await upload(newPath)).status).toBe(409);
  expect((await move()).status).toBe(409);
  expect((await move('资料/','报告/')).status).toBe(409);
  expect((await upload('报告/不同文件.pdf')).status).toBe(200);
  expect(f.copy).not.toHaveBeenCalled();
  Object.assign(f.manifests[0].details as object, { upload_expires_at:Date.now()-1 });
  expect((await move()).status).toBe(409); // A transfer may have begun just before expiry.
  Object.assign(f.manifests[0].details as object, { upload_expires_at:Date.now()-3*60_000 });
  expect((await move()).status).toBe(200);
});

const lease = (id: unknown, action = 'renew-upload') => POST(request(action, {operation_id:id}));
it('keeps a slow direct upload reserved across workers past 12 minutes and the 15-minute receipt window', async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date,'now').mockReturnValue(now);
  try {
    fakeBucket({[oldPath]:'original'});
    const permit = await (await upload(newPath)).json();
    const id = permit.files[0].operation_id;
    const created = f.manifests[0].created_at;
    const tick = (minutes:number) => clock.mockReturnValue(now + minutes*60_000);
    for (const minute of [4,8,12,16,20]) {
      tick(minute);
      const renewal = await lease(id);
      expect(renewal.status).toBe(200);
      expect(await renewal.json()).toMatchObject({server_now:Date.now(),transfer_until:Date.now()+10*60_000});
      if (minute >= 12) {
        tick(minute+1);
        expect((await move()).status).toBe(409);
        expect((await move('资料/','报告/')).status).toBe(409);
        expect((await upload(newPath)).status).toBe(409);
      }
    }
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.manifests[0]).toMatchObject({created_at:created,details:{upload_expires_at:permit.expires_at}});
    expect(f.complete).not.toHaveBeenCalledWith('audit_complete_operation',expect.objectContaining({p_id:id}));
    // A legacy cancel or a stale unused notification must not free an in-flight claim.
    expect((await lease(id,'release-upload')).status).toBe(200);
    await POST(request('release-upload',{operation_id:id,unused:true}));
    tick(31);
    expect((await move()).status).toBe(409);
    expect(f.copy).not.toHaveBeenCalled();
    tick(33);
    expect((await move()).status).toBe(200);
    expect((await lease(id)).status).toBe(409);
  } finally {clock.mockRestore();}
});

it('releases an explicitly unused queue slot, but protects a cancelled transfer until a delayed object is checked', async()=>{
  const objects = fakeBucket({[oldPath]:'source'});
  const now = Date.now();
  using clock = vi.spyOn(Date,'now').mockReturnValue(now);
  const queued = (await (await upload(newPath)).json()).files[0].operation_id;
  expect((await POST(request('renew-upload',{operation_id:queued,unused:true}))).status).toBe(200);
  expect((await POST(request('release-upload',{operation_id:queued,unused:true}))).status).toBe(200);
  expect((await lease(queued)).status).toBe(409);
  const sent = (await (await upload(newPath)).json()).files[0].operation_id;
  expect((await lease(sent,'release-upload')).status).toBe(200);
  f.head.mockClear();
  expect((await move()).status).toBe(409);
  clock.mockReturnValue(now+11*60_000);
  expect((await move()).status).toBe(409);
  expect(f.head).not.toHaveBeenCalled();
  objects.set(newPath,'late-object');
  clock.mockReturnValue(now+13*60_000);
  const result = await move();
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({message:expect.stringContaining('刷新')});
  expect(f.head).toHaveBeenCalledExactlyOnceWith(newPath);
  expect(f.copy).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
  expect(objects.get(newPath)).toBe('late-object');
});

it('does not renew, release or grant storage rights for an unrelated actor or a completed receipt',async()=>{
  fakeBucket({});
  const id = (await (await upload(newPath)).json()).files[0].operation_id;
  expect((await lease('invalid')).status).toBe(400);
  const row=f.manifests[0];
  row.actor_id='another';
  for(const action of ['renew-upload','release-upload']) expect((await lease(id,action)).status).toBe(404);
  row.actor_id='verified';
  f.impersonating=true;
  expect((await lease(id)).status).toBe(403);
  f.impersonating=false;
  row.state='success';
  expect((await lease(id)).status).toBe(409);
  expect(row.details).not.toHaveProperty('upload_lease_until');
});

it('rechecks storage before rejecting an expired renewal and cannot resurrect a released path',async()=>{
  fakeBucket({[oldPath]:'source'});
  const id = (await (await upload(newPath)).json()).files[0].operation_id;
  using clock = vi.spyOn(Date,'now');
  clock.mockReturnValue(Date.now()+13*60_000);
  f.head.mockClear();
  expect((await lease(id)).status).toBe(409);
  expect(f.head).toHaveBeenCalledExactlyOnceWith(newPath);
  expect(f.manifests[0].details).toMatchObject({upload_lease_until:0});
  expect((await lease(id)).status).toBe(409);
  expect((await move()).status).toBe(200);
});

it('checks an expired upload before a source move and refuses a late object, an uncertain HEAD or a late heartbeat',async()=>{
  const versions = fakeBucket({});
  const id = (await (await upload(oldPath)).json()).files[0].operation_id;
  const now = Date.now();
  const clock = vi.spyOn(Date,'now').mockReturnValue(now + 4*60_000);
  try {
    expect((await lease(id)).status).toBe(200);
    clock.mockReturnValue(now + 32*60_000);
    f.head.mockClear().mockRejectedValueOnce({status:503});
    expect((await move()).status).toBe(503);
    expect(f.head).toHaveBeenCalledExactlyOnceWith(oldPath);
    versions.set(oldPath,'newly-arrived');
    const conflict = await move();
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({message:expect.stringContaining('刷新')});
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.remove).not.toHaveBeenCalled();
    expect((await lease(id)).status).toBe(409);
    expect((await move()).status).toBe(200);
  } finally {clock.mockRestore();}
});

it('checks an orphaned upload with HEAD and does not drop a concurrently extended lease',async()=>{
  fakeBucket({[oldPath]:'original'});
  const id = (await (await upload(newPath)).json()).files[0].operation_id;
  const now = Date.now();
  const clock = vi.spyOn(Date,'now').mockReturnValue(now + 18*60_000);
  try {
    f.head.mockImplementationOnce(async () => {
      Object.assign(f.manifests[0].details as object,{upload_lease_until:Date.now()+600_000});
      throw missing;
    });
    expect((await move()).status).toBe(409);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.manifests[0].details).toMatchObject({upload_lease_until:Date.now()+600_000});
    clock.mockReturnValue(now+40*60_000);
    f.head.mockClear();
    expect((await move()).status).toBe(200);
    expect(f.head.mock.calls.slice(0,2)).toEqual([[newPath],[newPath]]);
    expect((await lease(id)).status).toBe(409);
  } finally {clock.mockRestore();}
});

it('checks later pages of live leases without blocking unrelated paths on old receipts',async()=>{
  fakeBucket({[oldPath]:'source'});
  for(let i=0;i<260;i++) f.manifests.push({
    id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,action_type:'OSS_UPLOAD',state:'pending',
    target_id:`其他/${i}`,details:{upload_expires_at:Date.now()-60*60_000},
  });
  f.manifests.push({id:'ffffffff-ffff-4fff-8fff-ffffffffffff',action_type:'OSS_UPLOAD',state:'pending',
    target_id:newPath,details:{upload_expires_at:Date.now()+60_000}});
  expect((await move()).status).toBe(409);
  expect(f.filters).toContainEqual(['id','gt',expect.any(String)]);
  expect(f.head).not.toHaveBeenCalled();
  expect((await upload('其他/安全.pdf')).status).toBe(200);
});

it('blocks an upload into a pending directory move on a different worker even before the first object exists',async()=>{
  fakeBucket({});
  f.manifests.push({target_id:'旧/',details:{reservation:'other',targetPath:'新/'},state:'pending'});
  expect((await upload('新/子目录/楼书.pdf')).status).toBe(409);
  expect((await upload('旧/楼书.pdf')).status).toBe(409);
  expect(f.head).not.toHaveBeenCalled();
  expect((await upload('新报告/楼书.pdf')).status).toBe(200);
});

it('a concurrent same-name upload between HEAD and DELETE cannot be selected for deletion', async () => {
  const versions = fakeBucket({ '资料/旧.pdf':'copied-source' });
  f.remove.mockImplementationOnce(async (key,options) => {
    versions.set(key,'new-source');
    if (!options.versionId || options.versionId === versions.get(key)) versions.delete(key);
  });
  const response = await move();
  expect(response.status).toBe(409);
  expect(versions.get('资料/旧.pdf')).toBe('new-source');
  expect(f.remove).toHaveBeenCalledWith('资料/旧.pdf',expect.objectContaining({versionId:'copied-source'}));
  expect(await response.json()).toMatchObject({ stats:{ copied:1,failed:1 } });
});

it('preserves a replaced child and never deletes a newly created directory marker', async () => {
  const versions = fakeBucket({ '旧/甲':'one', '旧/乙':'two' });
  f.list.mockResolvedValueOnce({objects:[]}).mockResolvedValueOnce({objects:[{name:'旧/甲'},{name:'旧/乙'}]});
  const copy = f.copy.getMockImplementation()!;
  f.copy.mockImplementation(async (...args) => {
    const result = await copy(...args);
    if (args[1] === '旧/乙') { versions.set('旧/甲','replacement');versions.set('旧/','new-marker'); }
    return result;
  });
  expect((await move('旧/','新/')).status).toBe(409);
  expect([...versions.entries()]).toEqual([['旧/甲','replacement'],['新/甲','copied-one'],['新/乙','copied-two'],['旧/','new-marker']]);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith('旧/乙',expect.objectContaining({versionId:'two'}));
});

it('reports a concurrent addition at the old prefix without adopting it into the move', async () => {
  fakeBucket({ '旧/甲':'one' });
  f.list.mockResolvedValueOnce({objects:[]}).mockResolvedValueOnce({objects:[{name:'旧/甲'}]})
    .mockResolvedValueOnce({objects:[{name:'旧/补充文件'}]});
  expect((await move('旧/','新/')).status).toBe(409);
  expect(f.remove).toHaveBeenCalledExactlyOnceWith('旧/甲',expect.objectContaining({versionId:'one'}));
  expect(f.list).toHaveBeenLastCalledWith({prefix:'旧/', 'max-keys':1}, {});
});

it('copies a real directory marker by version, then removes only that version', async () => {
  fakeBucket({ '旧/':'marker','旧/甲':'one' });
  f.list.mockResolvedValueOnce({objects:[]}).mockResolvedValueOnce({objects:[{name:'旧/'},{name:'旧/甲'}]});
  expect((await move('旧/','新/')).status).toBe(200);
  expect(f.copy).toHaveBeenCalledWith('新/','旧/',expect.objectContaining({versionId:'marker'}));
  expect(f.remove).toHaveBeenLastCalledWith('旧/',expect.objectContaining({versionId:'marker'}));
});

it('does not mutate any object when a directory member lacks both a version and an ETag', async () => {
  fakeBucket({ '旧/':'marker','旧/甲':'one','旧/乙':'null' });
  f.list.mockResolvedValueOnce({objects:[]}).mockResolvedValueOnce({objects:[{name:'旧/甲'},{name:'旧/乙'}]});
  expect((await move('旧/','新/')).status).toBe(409);
  expect(f.copy).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
});

it('does not merge a folder with an existing prefix, even when that prefix has no marker', async () => {
  f.list.mockResolvedValueOnce({ objects: [{ name: '目标/已有.pdf' }] });
  expect((await move('来源/', '目标/')).status).toBe(409);
  expect(f.list).toHaveBeenCalledWith({ prefix: '目标/', 'max-keys': 1 }, {});
  expect(f.put).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
});

it.each([['来源/', '来源/子目录/'], ['来源/', '来源/'], ['来源.pdf', '来源.pdf'], ['原.pdf', '../目标.pdf'], ['原.pdf', '/目标.pdf']])(
  'rejects a self-move or an invalid target before mutating %s to %s',
  async (source, target) => {
    expect((await move(source, target)).status).toBe(400);
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
    expect(f.remove).not.toHaveBeenCalled();
  },
);

it('counts only confirmed children on a partial folder deletion and retains the parent', async () => {
  f.list.mockResolvedValueOnce({ objects: [{ name: '报告/' }, { name: '报告/A.pdf' }, { name: '报告/B.pdf' }] });
  f.deleteMulti.mockResolvedValueOnce({ deleted: [{ Key: '报告/A.pdf' }] });
  const response = await POST(request('delete&file=' + encodeURIComponent('报告/')));
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ status: 'error', stats: { total: 2, success: 1, failed: 1 } });
  expect(f.remove).not.toHaveBeenCalled();
});

it.each([Array.from({ length: 101 }, (_, index) => ({ file_name: index + '.pdf', size: 1 })),
  [{ file_name: '大文件.pdf', size: 104857601 }], [{ file_name: '空文件.pdf', size: 0 }]].map(files => ({ files })))(
  'rejects invalid batches before issuing upload receipts', async body => {
    expect((await POST(request('prepare-upload', body))).status).toBe(400);
    expect(f.manifests).toEqual([]);
  },
);
