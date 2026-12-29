import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DraftSyncEngine } from '../syncEngine';
import { draftIdentity } from '../identity';
import { IndexedDraftStore } from '../localStore';
import { conflictCopies, mergeDraft } from '../conflictResolver';
import { enqueue, pendingOperation, readyAt, retryDelay } from '../outbox';
import { DraftError } from '../api';
import type { DraftIdentity, DraftOperation, DraftRequest, DraftSave, DraftWriteResult } from '../types';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const key = draftIdentity(owner, 'update', 'quarter:2026-Q4');
const child = draftIdentity(owner, 'lease-submission', 'lease:03');
const foreign = draftIdentity(other, 'update', key.draft_id);
const savedAt = '2026-12-28T02:35:10.123Z';
const engines: DraftSyncEngine[] = [];
let store: IndexedDraftStore;
let connected = true;

function receipt(input: DraftSave): DraftWriteResult {
  const { expected_version, operation_id, patch, ...identity } = input;
  const id = '55555555-5555-4555-8555-555555555555';
  return { id, operation_id, previous_version:expected_version, saved_at: savedAt, version: expected_version + 1, status: 'active',
    draft: { ...identity, id, version: expected_version+1, data: patch, updated_at: savedAt, conflict_count: 0,
      status: 'active', conflicts: [], files: [] } };
}
function server(save: (input: DraftSave) => unknown = receipt) {
  return vi.fn(async (action: string, input: DraftSave) => action === 'get' ? { draft: null } : save(input));
}
function create(request: ReturnType<typeof server>, identity: DraftIdentity = key, now?: () => number) {
  const engine = new DraftSyncEngine(identity, { store, online: () => connected, request: request as unknown as DraftRequest, now });
  engines.push(engine);
  return engine;
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  store = new IndexedDraftStore();
  connected = true;
});
afterEach(() => {
  engines.splice(0).forEach(engine => engine.stop());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('commits the local patch immediately, coalesces incremental edits and requires a matching cloud receipt', async () => {
  const request = server();
  const editor = create(request);
  expect(request).not.toHaveBeenCalled();
  await editor.start();
  const write = editor.update({ room: { asking: 70, token: 'synthetic' } });
  expect(editor.snapshot().data).toEqual({ room: { asking: 70 } });
  expect(editor.snapshot().savedAt).toBeUndefined();
  await write;
  await editor.update({ room: { vacant: 24 }, label: '东' });
  const record = await store.read(key);
  expect(record.queue).toHaveLength(1);
  expect(record.queue[0].patch).toEqual({ room: { asking: 70, vacant: 24 }, label: '东' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(editor.snapshot().phase).toBe('local');
  await editor.flush();
  expect(editor.snapshot()).toMatchObject({ phase:'saved', pending:0, savedAt, cloud:{ version:1 } });
  expect((await store.read(key)).queue).toHaveLength(0);
  await editor.update({ room: { asking: 99 } });
  expect(editor.snapshot().savedAt).toBeUndefined();
  expect((await store.read(key)).queue[0]).toMatchObject({ expected_version:1,patch:{room:{asking:99}} });
});

it('caps trailing debounce at five seconds; retry delay is exponential and bounded', () => {
  const entry: DraftOperation = pendingOperation({ a:1 }, 'tab', 0, 1000);
  expect(readyAt(entry,false)).toBe(1800);
  entry.editedAt=5900;
  expect(readyAt(entry,false)).toBe(6000);
  expect([1,2,3,20].map(retryDelay)).toEqual([1000,2000,4000,60000]);
});

it('persists offline, keeps accounts separate and resumes only this owner on a later editor mount', async () => {
  connected=false;
  const request=server();
  const old=create(request);
  await old.start();
  await old.update({ amount:16 });
  expect(old.snapshot().phase).toBe('offline');
  old.stop();
  expect(old.snapshot().data).toEqual({});
  await expect(old.update({ leak:1 })).rejects.toThrow('DRAFT_ACCOUNT_CHANGED');
  const another=create(request,foreign);
  await another.start({ resumeAccount:true });
  expect(another.snapshot().data).toEqual({});
  await another.update({ amount:71 });
  another.stop();
  expect(request).not.toHaveBeenCalled();
  connected=true;
  const resumed=create(request,child);
  await resumed.start({ resumeAccount:true });
  await vi.waitFor(async () => expect(await store.pending(owner)).toEqual([]));
  expect(await store.pending(other)).toEqual([foreign]);
  expect(request.mock.calls.filter(([action])=>action==='save').map(([,body])=>body.owner_id)).toEqual([owner]);
});

it('sends only one request across tabs and retains edits made during the in-flight save', async () => {
  let resolve!: (receipt: DraftWriteResult) => void;
  const stalled = new Promise<DraftWriteResult>(done => { resolve=done; });
  const request=server(()=>stalled);
  const a=create(request), b=create(request);
  await a.start();
  await b.start();
  await a.update({ title:'第一版' });
  const pending=a.flush();
  await vi.waitFor(()=>expect(request.mock.calls.filter(([kind])=>kind==='save')).toHaveLength(1));
  await b.update({ other:'第二个标签页' });
  await a.update({ title:'第二版' });
  await b.flush();
  expect(request.mock.calls.filter(([kind])=>kind==='save')).toHaveLength(1);
  const record=await store.read(key);
  expect(record.queue).toHaveLength(3);
  expect(record.queue[0].patch).toEqual({title:'第一版'});
  resolve(receipt(request.mock.calls.find(([kind])=>kind==='save')![1]));
  await pending;
  const retained=await store.read(key);
  expect(retained.queue.map(entry=>entry.expected_version)).toEqual([0,1]);
  expect(a.snapshot().data).toEqual({title:'第二版',other:'第二个标签页'});
  expect(a.snapshot().savedAt).toBeUndefined();
});

it('retries the same immutable operation after an ambiguous response and appends new edits separately', async () => {
  let attempts=0;
  const request=server(input=>{ if(++attempts===1) throw new TypeError('offline'); return receipt(input); });
  const editor=create(request);
  await editor.start();
  await editor.update({ a:1 });
  await editor.flush();
  expect(editor.snapshot().phase).toBe('retrying');
  const first=(await store.read(key)).queue[0];
  await editor.update({ a:2 });
  const pending=(await store.read(key)).queue;
  expect(pending).toHaveLength(2);
  expect(pending[0]).toEqual(first);
  await editor.retry();
  expect(request.mock.calls[1][1]).toEqual(request.mock.calls[2][1]);
  expect((await store.read(key)).queue[0].expected_version).toBe(1);
  await editor.flush();
  expect(editor.snapshot().phase).toBe('saved');
});

it('does not discard a pending operation on a mismatched receipt or authorization failure', async () => {
  let allowed=true;
  const request=server(input=>{
    if(!allowed) throw new DraftError('DRAFT_FORBIDDEN',403);
    return { ...receipt(input),operation_id:crypto.randomUUID() };
  });
  const editor=create(request);
  await editor.start();
  await editor.update({ a:1 }); await editor.flush();
  expect(editor.snapshot()).toMatchObject({ phase:'retrying', pending:1 });
  allowed=false;
  await editor.retry();
  expect(editor.snapshot()).toMatchObject({ phase:'blocked', pending:1 });
  expect((await store.read(key)).queue).toHaveLength(1);
});

it('offers a sanitized local export on quota failure and recovers the pending patch after retry', async () => {
  const request=server();
  const editor=create(request);
  await editor.start();
  vi.spyOn(store,'mutate').mockRejectedValueOnce(new DOMException('Full','QuotaExceededError'));
  await editor.update({ message:'保留', sharePassword:'synthetic', nested:{finalConsent:true, value:1} });
  expect(editor.snapshot().phase).toBe('quota');
  expect(JSON.parse(editor.exportLocal()).data).toEqual({message:'保留', nested:{value:1}});
  expect(editor.exportLocal()).not.toContain('synthetic');
  await editor.retry();
  expect(editor.snapshot()).toMatchObject({phase:'saved',pending:0});
});

it('retains both copies on a cloud conflict and keeps the authoritative independent fields',async()=>{
  const request=server(input=>{
    const saved=receipt(input);
    saved.draft.data={ nested:{area:19,other:8} };
    saved.draft.conflict_count=1;
    saved.draft.conflicts=[{ id:crypto.randomUUID(),path:['nested','area'],base_version:0,cloud_version:1,
      local_value:20,cloud_value:19,cloud_present:true,created_at:savedAt }];
    return saved;
  });
  const engine=create(request);
  await engine.start();
  await engine.update({ nested:{area:20} }); await engine.flush();
  const state=engine.snapshot();
  expect(state.phase).toBe('conflict');
  expect(state.savedAt).toBeUndefined();
  expect(conflictCopies(state.cloud!.conflicts[0], state.data)).toEqual({local:20,cloud:19,current:19});
  expect(mergeDraft(state.data,{nested:{area:null}})).toEqual({nested:{other:8,area:null}});
});

it('uses keepalive on pagehide and online wakes an offline edit', async () => {
  connected=false;
  const request=server();
  const editor=create(request);
  await editor.start();
  await editor.update({ text:'先离线' });
  connected=true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(()=>expect(editor.snapshot().phase).toBe('saved'));
  await editor.update({ text:'离开' });
  window.dispatchEvent(new Event('pagehide'));
  await vi.waitFor(()=>expect(request).toHaveBeenCalledWith('save',expect.objectContaining({patch:{text:'离开'}}),expect.objectContaining({keepalive:true})));
});

it('does not impose a count or age cap on unacknowledged offline changes', async () => {
  await store.mutate(key, record=>{
    for(let i=0;i<1510;i++)enqueue(record,pendingOperation({n:i},String(i),0,1));
  });
  expect((await store.read(key)).queue).toHaveLength(1510);
});

it('does not rebase a queued edit when another tab produced the same first value and changed another field',async()=>{
  let finish!: (saved: DraftWriteResult) => void;
  const response=new Promise<DraftWriteResult>(resolve=>{finish=resolve;});
  const request=server(()=>response);
  const engine=create(request);
  await engine.start();
  await engine.update({title:'同一标题'});
  const pending=engine.flush();
  await vi.waitFor(()=>expect(request.mock.calls[1]?.[0]).toBe('save'));
  await engine.update({rent:160});
  const saved=receipt(request.mock.calls[1][1]);
  saved.previous_version=saved.version; // no-op, another writer owns the increment
  saved.draft.data.rent=200;
  finish(saved);
  await pending;
  const record=await store.read(key);
  expect(record.cloud?.data.rent).toBe(200);
  expect(record.queue[0].expected_version).toBe(0);
});

it('does not coalesce a parent clear followed by a nested replacement that must remove old siblings',async()=>{
  connected=false;
  const engine=create(server());
  await engine.start();
  await engine.update({ room:{ subarea:null } });
  await engine.update({ room:{ subarea:{a:3} } });
  const entries=(await store.read(key)).queue;
  expect(entries).toHaveLength(2);
  expect(entries.reduce((value,entry)=>mergeDraft(value,entry.patch),{room:{subarea:{a:1,b:2}}} as Record<string,unknown>))
    .toEqual({room:{subarea:{a:3}}});
});

it('serializes archive with edits, restore, and other archive commands', async () => {
  const request = server(input => {
    const response = receipt({ ...input, patch: { rent: 120 } });
    if (input.expected_version === 1) response.status = response.draft.status = 'archived';
    return response;
  });
  const editor = create(request);
  await editor.start();
  await editor.update({ rent: 120 });
  await editor.flush();
  const archive = editor.archive();
  await expect(editor.update({ rent: 180 })).rejects.toThrow('DRAFT_OPERATION_IN_PROGRESS');
  await expect(editor.archive()).rejects.toThrow('DRAFT_SYNC_REQUIRED');
  await archive;
  expect(editor.snapshot().phase).toBe('archived');
  await expect(editor.update({ rent: 180 })).rejects.toThrow('DRAFT_ARCHIVED');
  expect((await store.read(key)).queue).toEqual([]);
  await editor.restore(1);
  await editor.update({ rent: 156 });
  expect(editor.snapshot().data).toEqual({ rent: 156 });
});

it('keeps pending edits and their original base across a remote archive and an explicit restore',async()=>{
  const request = server();
  const editor = create(request);
  await editor.start();
  await editor.update({ rent: 120 });
  await editor.flush();
  const previous = editor.snapshot().cloud!;
  const archived = { ...previous, version: 2, status: 'archived' };
  request.mockImplementationOnce(async () => { throw new DraftError('DRAFT_ARCHIVED',409); })
    .mockImplementationOnce(async () => ({ draft: archived }));
  await editor.update({ rent: 145 });
  await editor.flush();
  expect(editor.snapshot()).toMatchObject({ phase:'blocked', error:'DRAFT_ARCHIVED', pending:1,
    cloud:{status:'archived'}, data:{rent:145} });
  request.mockImplementationOnce(async (_action, input) => receipt({ ...input, patch: previous.data }));
  await editor.restore(1);
  expect(editor.snapshot().cloud?.status).toBe('active');
  expect((await store.read(key)).queue[0]).toMatchObject({expected_version:1,patch:{rent:145}});
  await editor.flush();
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({expected_version:1,patch:{rent:145}});
});

it('resumes an interrupted queue after another tab restores the archived draft', async () => {
  let wake: () => void = () => {};
  vi.stubGlobal('BroadcastChannel', class {
    set onmessage(callback: (event: { data: string }) => void) { wake = () => callback({ data: 'changed' }); }
    postMessage() {}
    close() {}
  });
  const request = server();
  const editor = create(request);
  await editor.start();
  await editor.update({ rent: 130 });
  await editor.flush();
  const previous = editor.snapshot().cloud!;
  request.mockImplementationOnce(async () => { throw new DraftError('DRAFT_ARCHIVED', 409); })
    .mockImplementationOnce(async () => ({ draft: { ...previous, version: 2, status: 'archived' } }));
  await editor.update({ rent: 135 });
  await editor.flush();
  expect(editor.snapshot().phase).toBe('blocked');
  await store.mutate(key, record => {
    record.cloud = { ...previous, version: 3 };
    record.queue[0].retryAt = 0;
  });
  request.mockImplementationOnce(async (_action, input) => receipt({ ...input, expected_version: 3 }));
  wake();
  await vi.waitFor(() => expect(editor.snapshot()).toMatchObject({ phase: 'saved', pending: 0, data: { rent: 135 } }));
  expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ expected_version: 1, patch: { rent: 135 } });
});

it('超限明确拒绝后保留原文，跨标签重新打开并缩短内容会自动恢复同步', async () => {
  const request = server();
  const editor = create(request);
  await editor.start();
  const long = '季度资料'.repeat(176000);
  await editor.update({ form: { raw: long, notes: '保留' } });
  request.mockRejectedValueOnce(new DraftError('DRAFT_SIZE_LIMIT', 413));
  await editor.flush();
  expect(editor.snapshot()).toMatchObject({ phase: 'blocked', error: 'DRAFT_SIZE_LIMIT', pending: 1 });
  const before = (await store.read(key)).queue[0];
  expect(before.patch.form).toMatchObject({ raw: long, notes: '保留' });
  editor.stop();
  const restored = create(request);
  await restored.start();
  expect(restored.snapshot().phase).toBe('blocked');
  await restored.update({ form: { raw: '已缩短' } });
  await restored.flush();
  expect(request.mock.calls.at(-1)?.[1].operation_id).not.toEqual(before.operation_id);
  expect(restored.snapshot()).toMatchObject({
    phase: 'saved', pending: 0, data: { form: { raw: '已缩短', notes: '保留' } },
  });
});

it.each(['before', 'after'])('跨标签在 413 %s 修改同字段，原稿独立导出、不串账号也不再上云', async timing => {
  const request = server();
  const first = create(request), second = create(request);
  await first.start();
  await second.start();
  await first.update({ form: { raw: '超限的完整原文', notes: '共用', password: 'synthetic' } });
  let started!: () => void;
  const sending = new Promise<void>(resolve => { started = resolve; });
  let reject!: (error: DraftError) => void;
  request.mockImplementationOnce(async () => new Promise<never>((_, fail) => {
    reject = fail;
    started();
  }));
  const write = first.flush();
  await sending;
  if (timing === 'before') await second.update({ form: { raw: '另一个标签' } });
  reject(new DraftError('DRAFT_SIZE_LIMIT', 413));
  await write;
  if (timing === 'after') await second.update({ form: { raw: '另一个标签' } });
  const queued = await store.read(key);
  expect(queued.oversizedCopies).toHaveLength(1);
  expect(JSON.stringify(queued)).not.toContain('超限的完整原文');
  await expect(store.oversized(foreign, queued.oversizedCopies!)).rejects.toThrow('DRAFT_COPY_NOT_FOUND');
  first.stop();
  second.stop();
  const restored = create(request);
  await restored.start();
  expect(restored.snapshot()).toMatchObject({ phase: 'saved', pending: 0, oversizedCount: 1,
    data: { form: { raw: '另一个标签', notes: '共用' } } });
  const config = JSON.parse(await restored.exportOversized());
  expect(config.copies[0].data).toEqual({ form: { raw: '超限的完整原文', notes: '共用' } });
  expect(JSON.stringify(request.mock.calls.at(-1))).not.toContain('超限的完整原文');
  expect(await store.pending(owner)).toEqual([]);
  expect(await store.pending(owner, false, true)).toEqual([key]);
  expect(await store.pending(other, false, true)).toEqual([]);
  const pending = restored.exportOversized();
  restored.stop();
  await expect(pending).rejects.toThrow('DRAFT_ACCOUNT_CHANGED');
});

it('同一轮离线编辑中误清空正文和公告栏，先保留最后的非空内容再顺序补传', async () => {
  connected = false;
  const request = server();
  const editor = create(request);
  await editor.start();
  await editor.update({ form: { slots: ['草稿', ''], notes: '更新中' } });
  await editor.update({ form: { slots: ['本机最后一版', ''], notes: '最后一个字' } });
  await editor.update({ form: { slots: ['', ''], notes: '' } });
  expect(request).not.toHaveBeenCalled();
  expect((await store.read(key)).queue).toHaveLength(2);
  editor.stop();
  connected = true;
  const reopened = create(request);
  await reopened.start();
  await reopened.flush();
  const writes = request.mock.calls.filter(([action]) => action === 'save');
  expect(writes).toHaveLength(2);
  expect(writes[0][1]).toMatchObject({ expected_version: 0, patch: { form: { slots: ['本机最后一版', ''], notes: '最后一个字' } } });
  expect(writes[1][1]).toMatchObject({ expected_version: 1, patch: { form: { slots: ['', ''], notes: '' } } });
  expect(reopened.snapshot().pending).toBe(0);
});

it('输入后立即卸载，不等防抖或网络，重开仍能读回最后一个字', async () => {
  connected = false;
  const request = server();
  const first = create(request);
  await first.start();
  const writing = first.update({ text: '现场核对后补' });
  first.stop();
  await writing;
  const next = create(request);
  await next.start();
  expect(next.snapshot()).toMatchObject({ data: { text: '现场核对后补' }, phase: 'offline', pending: 1 });
  expect(request).not.toHaveBeenCalled();
});

it('切后台时保活请求中断，回收页面后重开沿用原操作号', async () => {
  let interrupted = true;
  const request = server(input => {
    if (interrupted) throw new DraftError('DRAFT_UNAVAILABLE', 503);
    return receipt(input);
  });
  const first = create(request);
  await first.start();
  await first.update({ notes: '后台保留' });
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(first.snapshot().phase).toBe('retrying'));
  expect(request).toHaveBeenCalledWith('save', expect.anything(), expect.objectContaining({ keepalive: true }));
  first.stop();
  visibility.mockReturnValue('visible');
  interrupted = false;
  const recovered = create(request);
  await recovered.start();
  expect(recovered.snapshot()).toMatchObject({ phase: 'saved', pending: 0, data: { notes: '后台保留' } });
  const attempts = request.mock.calls.filter(([action]) => action === 'save').map(([, data]) => data);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});

it('登录过期时保留队列，换账号不能发送，原账号重新登录只续传原操作', async () => {
  let expired = true;
  const request = server(input => {
    if (expired) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
    return receipt(input);
  });
  const editor = create(request);
  await editor.start();
  await editor.update({ notes: '本人编辑' });
  await editor.flush();
  expect(editor.snapshot()).toMatchObject({ phase: 'blocked', error: 'DRAFT_ACCOUNT_CHANGED', pending: 1 });
  const [queued] = (await store.read(key)).queue;
  editor.stop();
  expired = false;
  const otherEditor = create(request, foreign);
  await otherEditor.start({ resumeAccount: true });
  expect(otherEditor.snapshot().data).toEqual({});
  expect(await store.pending(owner)).toEqual([key]);
  expect(await store.pending(other)).toEqual([]);
  otherEditor.stop();
  const resumed = create(request);
  await resumed.start({ resumeAccount: true });
  expect(resumed.snapshot()).toMatchObject({ phase: 'saved', pending: 0, data: { notes: '本人编辑' } });
  const writes = request.mock.calls.filter(([action]) => action === 'save');
  expect(writes).toHaveLength(2);
  for (const [, data] of writes) expect(data).toMatchObject({ owner_id: owner, operation_id: queued.operation_id });
  expect(await store.pending(owner)).toEqual([]);
});

it('集中填报 24 份表单 1200 次输入，按草稿合并且不会逐键发送', async () => {
  const request = server();
  const editors = Array.from({ length: 24 }, (_, i) =>
    create(request, draftIdentity(owner, 'update', 'quarter:batch-' + i), () => 1_000));
  await Promise.all(editors.map(editor => editor.start()));
  expect(request.mock.calls.filter(([action]) => action === 'get')).toHaveLength(editors.length);
  await Promise.all(editors.flatMap((editor, index) => Array.from({ length: 50 }, (_, n) =>
    editor.update({ rows: { [index]: { value: n } } }))));
  expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(0);
  expect(editors.every(editor => editor.snapshot().pending === 1)).toBe(true);
  await Promise.all(editors.map(editor => editor.flush()));
  const sent = request.mock.calls.filter(([action]) => action === 'save').map(([, input]) => input);
  expect(sent).toHaveLength(editors.length);
  expect(new Set(sent.map(row => row.operation_id))).toHaveLength(editors.length);
  editors.forEach((editor, index) => expect(editor.snapshot()).toMatchObject({
    pending: 0, phase: 'saved', data: { rows: { [index]: { value: 49 } } },
  }));
});

function trackChannels() {
  const open = new Set<string>();
  const created: string[] = [];
  vi.stubGlobal('BroadcastChannel', class {
    constructor(readonly name: string) { created.push(name); open.add(name); }
    postMessage() {}
    close() { open.delete(this.name); }
  });
  return { open, created };
}

it('同账号多个编辑器共享一次恢复扫描，后台传完立即释放通道，最后一页关闭释放浏览器监听', async () => {
  const channels = trackChannels();
  const add = vi.spyOn(window, 'addEventListener');
  const remove = vi.spyOn(window, 'removeEventListener');
  const pending = vi.spyOn(store, 'pending');
  const request = server();
  const queued = Array.from({ length: 5 }, (_, i) => draftIdentity(owner, 'update', 'queued-' + i));
  for (const identity of [...queued, foreign]) {
    await store.mutate(identity, (record, preserve) => enqueue(record, pendingOperation({ rent: 2 }, 'old', 0, 0), preserve));
  }
  const editors = [create(request), create(request, child)];
  await Promise.all(editors.map(editor => editor.start({ resumeAccount: true })));
  await vi.waitFor(() => {
    expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(5);
    expect(channels.open.size).toBe(2);
  });
  expect(channels.created).toHaveLength(7);
  expect((await store.read(foreign)).queue).toHaveLength(1);
  expect(pending).toHaveBeenCalledExactlyOnceWith(owner);
  for (const event of ['online', 'offline', 'pageshow', 'pagehide']) {
    expect(add.mock.calls.filter(([type]) => type === event)).toHaveLength(1);
  }
  editors[0].stop();
  expect(channels.open.size).toBe(1);
  expect(remove.mock.calls.filter(([type]) => type === 'online')).toHaveLength(0);
  editors[1].stop();
  expect(channels.open.size).toBe(0);
  for (const event of ['online', 'offline', 'pageshow', 'pagehide']) {
    expect(remove.mock.calls.filter(([type]) => type === event)).toHaveLength(1);
  }
});

it('后台补传期间打开同一份草稿复用实例，关闭发起扫描的编辑器不中断其余编辑器', async () => {
  const channels = trackChannels();
  let finish!: (result: DraftWriteResult) => void;
  const request = server(() => new Promise<DraftWriteResult>(resolve => { finish = resolve; }));
  const options = { store, request: request as unknown as DraftRequest };
  await store.mutate(key, (record, preserve) => enqueue(record, pendingOperation({ text: '待传' }, 'old', 0, 0), preserve));
  const first = create(request, child);
  await first.start({ resumeAccount: true });
  await vi.waitFor(() => expect(request.mock.calls.some(([action]) => action === 'save')).toBe(true));
  const tab = DraftSyncEngine.acquire(key, options);
  const mirror = DraftSyncEngine.acquire(key, options);
  engines.push(tab.engine);
  expect(mirror.engine).toBe(tab.engine);
  expect(tab.engine.snapshot().phase).toBe('syncing');
  first.stop();
  tab.release();
  expect(channels.created).toHaveLength(2);
  const writes = request.mock.calls.filter(([action]) => action === 'save');
  expect(writes).toHaveLength(1);
  finish(receipt(writes[0][1]));
  await vi.waitFor(() => expect(mirror.engine.snapshot()).toMatchObject({ phase: 'saved', pending: 0, data: { text: '待传' } }));
  expect(channels.open.size).toBe(1);
  mirror.release();
  expect(channels.open.size).toBe(0);
  expect((await store.read(key)).queue).toHaveLength(0);
});

it('原账号编辑器关闭后迟到的扫描不会启动同步，重开可重新扫描', async () => {
  let resolve!: (ids: DraftIdentity[]) => void;
  const scans = vi.spyOn(store, 'pending').mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const request = server();
  const channels = trackChannels();
  const first = create(request);
  await first.start({ resumeAccount: true });
  first.stop();
  resolve([child]);
  await Promise.resolve();
  expect(channels.created).toHaveLength(1);
  const next = create(request);
  await next.start({ resumeAccount: true });
  expect(scans).toHaveBeenCalledTimes(2);
  expect(channels.created).toHaveLength(2);
});

it.each(['offline', 'lost reply'])('同账号另一编辑器还在，原编辑器关闭后仍能补传并释放通道（%s）', async mode => {
  const channels = trackChannels();
  const scans = vi.spyOn(store, 'pending');
  let fail = mode === 'lost reply';
  const request = server(input => {
    if (fail) throw new DraftError('DRAFT_UNAVAILABLE', 503);
    return receipt(input);
  });
  const config = { store, request: request as unknown as DraftRequest, online: () => connected };
  const a = DraftSyncEngine.acquire(key, config);
  const b = DraftSyncEngine.acquire(child, config);
  engines.push(a.engine, b.engine);
  await vi.waitFor(() => expect(a.engine.snapshot().checkedEmpty && b.engine.snapshot().checkedEmpty).toBe(true));
  connected = mode !== 'offline';
  await a.engine.update({ text: '关闭时仍未确认' });
  a.release();
  if (fail) await vi.waitFor(() => expect(a.engine.snapshot().phase).toBe('retrying'));
  const [queued] = (await store.read(key)).queue;
  expect(channels.open.size).toBe(2);
  connected = true;
  fail = false;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(channels.open.size).toBe(1));
  expect((await store.read(key)).queue).toHaveLength(0);
  const saves = request.mock.calls.filter(([action]) => action === 'save');
  expect(saves).toHaveLength(mode === 'offline' ? 1 : 2);
  for (const [, input] of saves) expect(input.operation_id).toBe(queued.operation_id);
  expect(scans).toHaveBeenCalledExactlyOnceWith(owner);
  b.release();
  expect(channels.open.size).toBe(0);
});

it.each(['archived', 'stale'])('已提交的草稿断网关闭后只补归档，处理回执后释放后台实例（%s）', async outcome => {
  const channels = trackChannels();
  const request = server(input => {
    const result = receipt({ ...input, patch: { text: '已提交' } });
    if (input.expected_version === 1) {
      if (outcome === 'stale') throw new DraftError('DRAFT_VERSION_CHANGED', 409);
      result.status = result.draft.status = 'archived';
    }
    return result;
  });
  const config = { store, request: request as unknown as DraftRequest, online: () => connected };
  const a = DraftSyncEngine.acquire(key, config);
  const b = DraftSyncEngine.acquire(child, config);
  engines.push(a.engine, b.engine);
  await vi.waitFor(() => expect(a.engine.snapshot().checkedEmpty && b.engine.snapshot().checkedEmpty).toBe(true));
  await a.engine.update({ text: '已提交' });
  const saved = await a.engine.sync();
  connected = false;
  await a.engine.finish(saved!);
  const intent = (await store.read(key)).archive!;
  expect(intent.version).toBe(1);
  a.release();
  expect(channels.open.size).toBe(2);
  connected = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(channels.open.size).toBe(1));
  expect((await store.read(key)).archive).toBeUndefined();
  expect(request.mock.calls.filter(([action]) => action === 'archive')).toEqual([
    ['archive', expect.objectContaining({ expected_version: 1, operation_id: intent.operation_id })],
  ]);
  expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(1);
  b.release();
  expect(channels.open.size).toBe(0);
});

it('联网、回前台和页面显示重叠时，同一草稿只补一次归档', async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const request = server(async input => {
    const result = receipt({ ...input, patch: { text: '已提交' } });
    if (input.expected_version === 1) {
      await wait;
      result.status = result.draft.status = 'archived';
    }
    return result;
  });
  const editor = create(request);
  await editor.start();
  await editor.update({ text: '已提交' });
  const saved = await editor.sync();
  connected = false;
  await editor.finish(saved!);
  connected = true;
  window.dispatchEvent(new Event('online'));
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pageshow'));
  const archives = () => request.mock.calls.filter(([action]) => action === 'archive');
  expect(archives()).toHaveLength(1);
  release();
  await vi.waitFor(async () => expect((await store.read(key)).archive).toBeUndefined());
  expect(archives()).toHaveLength(1);
});

it('本机归档意图首次写失败，恢复存储、联网和页面显示重叠仍只发一个归档请求', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const request = server(async input => {
    const result = receipt({ ...input, patch: { text: '正式提交' } });
    if (input.expected_version === 1) {
      started.resolve();
      await release.promise;
      result.status = result.draft.status = 'archived';
    }
    return result;
  });
  const editor = create(request);
  await editor.start();
  await editor.update({ text: '正式提交' });
  const saved = (await editor.sync())!;
  vi.spyOn(store, 'mutate').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
  const finish = editor.finish(saved);
  await started.promise;
  expect(editor.snapshot().phase).toBe('quota');
  const regular = editor.retry();
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('pageshow'));
  const duplicate = editor.finish(saved);
  const archives = () => request.mock.calls.filter(([action]) => action === 'archive');
  await vi.waitFor(async () => expect((await store.read(key)).archive?.operation_id).toBe(archives()[0][1].operation_id));
  expect(archives()).toHaveLength(1);
  release.resolve();
  await Promise.all([finish, regular, duplicate]);
  const local = await store.read(key);
  expect(local.archive).toBeUndefined();
  expect(local.cloud?.status).toBe('archived');
  expect(archives()).toHaveLength(1);
});

it('归档回执到达时配额依然不足，之后只向本机补录回执', async () => {
  const request = server(input => {
    const result = receipt({ ...input, patch: { text: '原文' } });
    if (input.expected_version === 1) result.status = result.draft.status = 'archived';
    return result;
  });
  const editor = create(request);
  await editor.start();
  await editor.update({ text: '原文' });
  const saved = (await editor.sync())!;
  const writes = vi.spyOn(store, 'mutate').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
  await editor.finish(saved);
  writes.mockRestore();
  await editor.retry();
  expect((await store.read(key)).cloud?.status).toBe('archived');
  expect(request.mock.calls.filter(([action]) => action === 'archive')).toHaveLength(1);
});

it('同版本不同草稿、失效版本和内存新输入均不能触发兜底归档', async () => {
  const request = server();
  const editor = create(request);
  await editor.start();
  await editor.update({ text: '已提交' });
  const saved = (await editor.sync())!;
  vi.spyOn(store, 'mutate').mockRejectedValue(new Error('unavailable'));
  await editor.finish({ id: crypto.randomUUID(), version: saved.version });
  await editor.finish({ id: saved.id, version: saved.version + 1 });
  await editor.update({ text: '刚刚输入' });
  await editor.finish(saved);
  expect(editor.snapshot().data).toEqual({ text: '刚刚输入' });
  expect(request.mock.calls.filter(([action]) => action === 'archive')).toHaveLength(0);
});

it('归档响应失败晚于新输入时，保留已排队的输入且取消过时的重试', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const request = server(async input => {
    if (input.expected_version === 1) {
      started.resolve();
      await release.promise;
      throw new DraftError('DRAFT_UNAVAILABLE', 500);
    }
    return receipt(input);
  });
  const editor = create(request);
  await editor.start();
  await editor.update({ text: '旧值' });
  const finish = editor.finish((await editor.sync())!);
  await started.promise;
  await editor.update({ text: '新值' });
  release.resolve();
  await finish;
  expect(editor.snapshot()).toMatchObject({ data: { text: '新值' }, pending: 1 });
  expect((await store.read(key)).archive).toBeUndefined();
});

it('关闭后立即重开同一编辑器也共用未完成的归档，接续已核实的回执', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const request = server(async input => {
    const result = receipt({ ...input, patch: { text: '已提交' } });
    if (input.expected_version === 1) {
      started.resolve();
      await release.promise;
      result.status = result.draft.status = 'archived';
    }
    return result;
  });
  const old = create(request);
  await old.start();
  await old.update({ text: '已提交' });
  const finishing = old.finish((await old.sync())!);
  await started.promise;
  old.stop();
  const reopened = create(request);
  const opening = reopened.start();
  await vi.waitFor(() => expect(reopened.snapshot().ready).toBe(true));
  release.resolve();
  await Promise.all([finishing, opening]);
  expect(request.mock.calls.filter(([action]) => action === 'archive')).toHaveLength(1);
  expect(reopened.snapshot().cloud?.status).toBe('archived');
});

it('异常远期租约或重试时间不会永久锁住输入或造成毫秒级定时循环', async () => {
  const badTime = Date.now() + 900_000_000_000;
  const op = pendingOperation({ notes:'旧内容' }, 'tab', 0, badTime);
  op.lease = { owner:'tab', until:badTime };
  op.attempts = 1;
  op.retryAt = badTime;
  await store.mutate(key, record => {
    record.queue.push(op);
    record.command = { id:crypto.randomUUID(), until:badTime };
    record.updatedAt = badTime;
  });
  const request = server();
  const editor = create(request);
  const timer = vi.spyOn(globalThis, 'setTimeout');
  await editor.start();
  await editor.flush();
  expect(timer.mock.calls.every(([, delay]) => (delay ?? 0) <= 2_147_483_647)).toBe(true);
  expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(1);
  expect(editor.snapshot()).toMatchObject({ pending:0, data:{notes:'旧内容'} });
  expect(() => editor.assertSubmittable()).not.toThrow();
});

it('云端确认了冲突后立即遇到写入配额错误，不得忽略冲突继续提交', async () => {
  const request = server(input => {
    const saved = receipt(input);
    saved.draft.conflict_count = 1;
    saved.draft.conflicts = [{ id:crypto.randomUUID(),path:['notes'],base_version:0,cloud_version:1,
      local_value:'输入',cloud_value:'另一设备',cloud_present:true,created_at:savedAt }];
    vi.spyOn(store, 'mutate').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    return saved;
  });
  const editor = create(request);
  await editor.start();
  await editor.update({notes:'输入'});
  await editor.flush();
  expect(editor.snapshot()).toMatchObject({phase:'quota',data:{notes:'输入'}});
  expect(() => editor.assertSubmittable()).toThrow('冲突');
});

it('正式提交加入尚未到发送时间的后台检查时，立即发出第二次校对内容', async () => {
  const request = server();
  const editor = create(request, key, () => 100);
  await editor.start();
  await editor.update({ form:{ source:'导入表', analysis:null } });
  await editor.flush();
  await editor.update({ form:{ analysis:{ rows:19 }, corrections:{ rent:1 } } });
  const gate = Promise.withResolvers<void>();
  const mutate = store.mutate.bind(store);
  vi.spyOn(store, 'mutate').mockImplementationOnce(async (id, change) => {
    await gate.promise;
    return mutate(id, change);
  });
  const flush = vi.spyOn(editor,'flush');
  const background = editor.flush(false);
  const submit = editor.sync();
  await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2));
  gate.resolve();
  await background;
  expect(await submit).toMatchObject({ version:2, data:{ form:{ analysis:{ rows:19 }, corrections:{ rent:1 } } } });
  expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(2);
  expect(editor.snapshot().pending).toBe(0);
});

it.each([500, 403, 409])('正式提交加入已实际发送的请求时，%i 不立即重复请求也不丢队列', async status => {
  let now = 100;
  const gate = Promise.withResolvers<void>();
  const request = server(async () => {
    await gate.promise;
    throw new DraftError('DRAFT_REJECTED', status);
  });
  const editor = create(request, key, () => now);
  await editor.start();
  await editor.update({ form:{ analysis:{ rows:21 } } });
  now += 900;
  const flush = vi.spyOn(editor,'flush');
  const background = editor.flush(false);
  await vi.waitFor(() => expect(editor.snapshot().phase).toBe('syncing'));
  const submit = editor.sync();
  await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2));
  gate.resolve();
  await expect(submit).rejects.toThrow(status === 500 ? '同步草稿' : '冲突');
  await background;
  expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(1);
  expect((await store.read(key)).queue[0].attempts).toBe(1);
});

it('同页另一编辑器或另一个窗口不能沿用首版回执证明后续输入来自自己', async () => {
  const editor = create(server(), key, () => 100);
  const writer = Symbol(), otherWriter = Symbol();
  await editor.start();
  await editor.update({ form:{ source:'总表', analysis:null } }, { writer });
  await editor.update({ form:{ analysis:{ rows:2 } } }, { writer });
  await editor.flush(true);
  expect(editor.ownsPendingBase(writer, 0)).toBe(true);
  expect(editor.ownsPendingBase(otherWriter, 0)).toBe(false);
  await editor.update({ form:{ notes:'独立校对' } }, { writer:otherWriter });
  expect(editor.ownsPendingBase(writer, 0)).toBe(false);
  expect(editor.ownsPendingBase(otherWriter, 0)).toBe(false);
});

it('加入未认领的自动检查时不抢另一窗口的保存租约', async () => {
  const request = server();
  const editor = create(request, key, () => 100);
  await editor.start();
  await editor.update({ form:{ source:'总表' } });
  await store.mutate(key, record => { record.queue[0].lease = { owner:'peer', until:850 }; });
  const checking = editor.flush(false);
  await expect(editor.sync()).rejects.toThrow('冲突');
  await checking;
  expect(request.mock.calls.filter(([action]) => action === 'save')).toHaveLength(0);
  expect((await store.read(key)).queue[0].lease?.owner).toBe('peer');
});
