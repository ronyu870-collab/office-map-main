import { beforeEach,expect,it,vi } from 'vitest';
const f=vi.hoisted(()=>({role:'admin',impersonating:false,intentFail:false,head:vi.fn(),put:vi.fn(),remove:vi.fn(),list:vi.fn(),copy:vi.fn(),deleteMulti:vi.fn(),complete:vi.fn(),receipts:[] as Record<string,unknown>[],filters:[] as unknown[][]}));
vi.mock('ali-oss',()=>({default:class{options={bucket:'fixture',region:'fixture'};head=f.head;put=f.put;delete=f.remove;list=f.list;copy=f.copy;deleteMulti=f.deleteMulti;}}));
vi.mock('@/src/lib/server/impersonationAuth',()=>({resolveEffectiveRequestIdentity:async()=>({identity:{caller:{id:'verified'},effectiveRole:f.role,isImpersonating:f.impersonating}})}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({from:()=>({
 insert:async(value:Record<string,unknown>|Record<string,unknown>[])=>{f.receipts.push(...(Array.isArray(value)?value:[value]));return {error:f.intentFail?{code:'offline'}:null};},
 select(){return this;},eq(...args:unknown[]){f.filters.push(args);return this;},maybeSingle:async()=>({data:f.receipts[0],error:null}),
}),rpc:f.complete})}));
import { POST } from '../route';
const request=(action:string,body:unknown={})=>new Request('http://localhost/api/oss?action='+action,{method:'POST',headers:{authorization:'Bearer synthetic'},body:JSON.stringify(body)});
beforeEach(()=>{
 vi.clearAllMocks();Object.assign(f,{role:'admin',impersonating:false,intentFail:false,receipts:[],filters:[]});
 for(const [key,value]of Object.entries({NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'synthetic',NEW_OSS_AK:'synthetic',NEW_OSS_SK:'synthetic'}))vi.stubEnv(key,value);
 f.list.mockReset().mockResolvedValue({objects:[]});f.copy.mockReset().mockResolvedValue({});f.deleteMulti.mockReset();
 f.complete.mockResolvedValue({data:true,error:null});f.put.mockResolvedValue({});f.remove.mockResolvedValue({});
 f.head.mockReset().mockResolvedValue({res:{headers:{'x-oss-version-id':'source-rev','content-length':'8','last-modified':new Date().toUTCString(),etag:'synthetic-version'}}});
});
it.each(['viewer', 'editor', 'super_admin'])('denies OSS writes by %s before creating receipts', async role => {
 f.role = role;
 expect((await POST(request('create-folder', {folder:'a/'}))).status).toBe(403);
 expect(f.receipts).toHaveLength(0);
 expect(f.put).not.toHaveBeenCalled();
});
it('blocks impersonation and failed durable receipts before OSS side effects',async()=>{
 f.role='admin';f.impersonating=true;expect((await POST(request('create-folder',{folder:'a/'}))).status).toBe(403);
 f.impersonating=false;f.intentFail=true;expect((await POST(request('create-folder',{folder:'a/'}))).status).toBe(503);expect(f.put).not.toHaveBeenCalled();
 expect((await POST(request('prepare-upload',{files:[{file_name:'a.pdf',size:8}]}))).status).toBe(503);
});
it('persists actor-bound upload intents and signs only the exact manifest keys',async()=>{
 const result=await (await POST(request('prepare-upload',{files:[{file_name:'research/a.pdf',size:8}]}))).json();
 expect(result.status).toBe('success');expect(f.receipts).toEqual([expect.objectContaining({actor_id:'verified',action_type:'OSS_UPLOAD',target_id:'research/a.pdf'})]);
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
 const result = await (await POST(request('prepare-upload', { files }))).json();
 const id = result.files[0].operation_id;
 Object.assign(f.receipts[0], { created_at: new Date().toISOString(), state: 'pending' });
 expect(await (await POST(request('confirm-upload', { operation_id: id }))).json()).toMatchObject({ code: 'OTHER_VERSION' });
 expect(f.complete).not.toHaveBeenCalled();
});
it('preserves old pending receipts, checks object metadata and keeps durable evidence on outage',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 f.receipts=[{id,actor_id:'verified',action_type:'OSS_UPLOAD',target_id:'a.pdf',state:'pending',created_at:new Date().toISOString(),details:{expected_bytes:8}}];
 f.head.mockResolvedValueOnce({res:{headers:{'content-length':'7','last-modified':new Date().toUTCString()}}});
 expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(409);expect(f.complete).not.toHaveBeenCalled();
 const response=await POST(request('confirm-upload',{operation_id:id}));expect(response.status).toBe(200);
 expect(f.complete).toHaveBeenCalledWith('audit_complete_operation',expect.objectContaining({p_id:id,p_state:'success',p_details:expect.objectContaining({verified_bytes:8,etag:'synthetic-version'})}));
 expect(f.filters).toContainEqual(['actor_id','verified']);
 f.list.mockReset().mockResolvedValue({objects:[]});f.copy.mockReset().mockResolvedValue({});f.deleteMulti.mockReset();
 f.complete.mockResolvedValueOnce({error:{code:'offline'}});expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({status:'success',audit_pending:true});
});

it('binds a retryable upload to one object version, distinguishes missing objects and refuses a different receipt', async () => {
  const result = await (await POST(request('prepare-upload', {version_evidence:1,files:[{file_name:'one.pdf',size:8}]}))).json();
  const id = result.files[0].operation_id;
  const policy = JSON.parse(Buffer.from(result.files[0].policy,'base64').toString());
  expect(policy.conditions).toContainEqual(['eq','$x-oss-meta-operation-id',id]);
  expect(policy.conditions).toContainEqual(['eq','$x-oss-forbid-overwrite','true']);
  Object.assign(f.receipts[0], {state:'pending',created_at:new Date().toISOString()});
  f.head.mockRejectedValueOnce(Object.assign(new Error(),{status:404}));
  expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({code:'OBJECT_ABSENT'});
  const headers = {'content-length':'8','last-modified':new Date().toUTCString(),'x-oss-meta-operation-id':'other'};
  f.head.mockResolvedValueOnce({res:{headers}});
  expect(await (await POST(request('confirm-upload',{operation_id:id}))).json()).toMatchObject({code:'OTHER_VERSION'});
  expect(f.complete).not.toHaveBeenCalled();
  f.head.mockResolvedValueOnce({res:{headers:{...headers,'x-oss-meta-operation-id':id}}});
  expect((await POST(request('confirm-upload',{operation_id:id}))).status).toBe(200);
});

const move = (oldKey = '资料/旧.pdf', newKey = '报告/新.pdf') => POST(request('move', { oldKey, newKey }));
const missing = { status: 404, code: 'NoSuchKey' };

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

it.each(['null','', 'NULL'])('fails closed for an unversioned source (%s)', async id => {
  fakeBucket({ '资料/旧.pdf':id });
  expect((await move()).status).toBe(409);
  expect(f.copy).not.toHaveBeenCalled();
  expect(f.remove).not.toHaveBeenCalled();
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

it('does not mutate any object when one directory member lacks an immutable version', async () => {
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
    expect(f.receipts).toEqual([]);
  },
);
