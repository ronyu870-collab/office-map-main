import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchDraftStore, type PitchDraftContent } from '../draft-store';
import { createPitchDraftCloud, type PitchDraftCloud } from '../draft-cloud';
import { createPitchPreset } from '../sample-deck';
import type { PersistedRefineTurn } from '../refine-history';

const owner = 'owner';
const organizationId = 'org-a';
const brief: PitchDraftContent = { id: 'draft-01', title: '初稿', scenario: 'site-selection', step: 'brief', prompt: '分析办公选址' };

function fakeCloud() {
  const rows = new Map<string, NonNullable<Awaited<ReturnType<PitchDraftCloud['read']>>>>();
  const receipts = new Map<string, Awaited<ReturnType<PitchDraftCloud['write']>>>();
  const cloud = {
    list: vi.fn<PitchDraftCloud['list']>(async () => ({ organizationId, items: [...rows.values()] })),
    read: vi.fn<PitchDraftCloud['read']>(async id => rows.get(id) ?? null),
    write: vi.fn<PitchDraftCloud['write']>(async ({ id, revision, operationId, draft }) => {
      const existing = receipts.get(operationId);
      if (existing) return existing;
      if ((rows.get(id)?.revision ?? 0) !== revision) return 'conflict';
      const info = { id, revision: revision + 1 };
      if (draft) rows.set(id, { draft_id: id, revision: info.revision, updated_at: new Date().toISOString(), payload: draft });
      else rows.delete(id);
      receipts.set(operationId, info);
      return info;
    }),
  };
  return { cloud, rows };
}

function useBrowser(factory = new IDBFactory()) {
  vi.stubGlobal('indexedDB', factory);
  return factory;
}
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); useBrowser(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('本地即时可读，后台联网后可在另一个浏览器恢复大纲、成稿和多轮精修', async () => {
  const { cloud, rows } = fakeCloud();
  const pending = Promise.withResolvers<Awaited<ReturnType<PitchDraftCloud['list']>>>();
  cloud.list.mockImplementationOnce(() => pending.promise);
  const { plan, deck } = createPitchPreset('law-firm');
  const turns: PersistedRefineTurn[] = [
    { instruction: '调整管理层汇报重点', summary: '强化行动建议', scope: 'deck', slideId: 'cover', affectedPages: 2 },
    { instruction: '保留租期假设', summary: '恢复租期口径', scope: 'slide', slideId: 'assumptions', affectedPages: 1, undone: true },
  ];
  const first = createPitchDraftStore(owner, cloud, true);
  await first.saveDraft({ ...brief, step: 'deck', deck, plan, refineHistory: turns });
  expect((await first.loadDraft(brief.id))?.refineHistory).toEqual(turns);
  expect(rows.size).toBe(0);
  const synced = first.syncCloud();
  pending.resolve({ organizationId, items: [] });
  await synced;
  expect(rows.get(brief.id)?.revision).toBe(1);

  useBrowser();
  const other = createPitchDraftStore(owner, cloud, true);
  expect((await other.restoreDrafts()).drafts).toEqual([]);
  expect((await other.syncCloud())?.drafts[0]).toMatchObject(JSON.parse(JSON.stringify({ id: brief.id, deck, plan, refineHistory: turns })));
  expect((await other.loadDraft(brief.id))?.deck?.slides.length).toBe(deck.slides.length);
  expect(cloud.write).toHaveBeenCalledTimes(1);
});

it('权限降级清理待重试的旧叠楼副本，不复用原写入编号或外发原文', async () => {
  const { cloud } = fakeCloud();
  const { deck, plan } = createPitchPreset('law-firm');
  const admin = createPitchDraftStore(owner, cloud, true);
  await admin.syncCloud();
  cloud.write.mockRejectedValueOnce(new Error('offline'));
  await admin.saveDraft({ ...brief, step: 'deck', deck, plan });
  await admin.pushPendingCloud();
  expect(JSON.stringify(cloud.write.mock.calls)).toContain('stacking-plan');
  cloud.write.mockClear();
  const editor = createPitchDraftStore(owner, cloud, false);
  const restored = await editor.restoreDrafts();
  expect(JSON.stringify(restored)).not.toContain('stacking-plan');
  expect(restored.cloudStatus?.conflicts).toContain(brief.id);
  await editor.syncCloud();
  await createPitchDraftStore(owner, cloud, true).syncCloud();
  expect(cloud.write).not.toHaveBeenCalled();
});

it('网络丢失后重放同一个操作编号，并继续提交尚未同步的新编辑', async () => {
  const { cloud, rows } = fakeCloud();
  const write = cloud.write.getMockImplementation()!;
  cloud.write.mockImplementationOnce(async input => {
    await write(input);
    throw new Error('lost response');
  });
  const store = createPitchDraftStore(owner, cloud);
  await store.syncCloud();
  await store.saveDraft(brief);
  await vi.waitFor(() => expect(rows.get(brief.id)?.revision).toBe(1));
  const reopen = createPitchDraftStore(owner, cloud);
  await reopen.restoreDrafts();
  await reopen.saveDraft({ ...brief, title: '续写' });
  await reopen.syncCloud();
  const [first, replay, later] = cloud.write.mock.calls.map(([value]) => value);
  expect(replay).toEqual(first);
  expect(later).toMatchObject({ revision: 1, draft: { title: '续写' } });
  expect(later.operationId).not.toBe(first.operationId);
  expect(rows.get(brief.id)?.payload.title).toBe('续写');
});

it('云端回执超时和列表故障时继续报告待同步，并用同一操作重试', async () => {
  const { cloud, rows } = fakeCloud();
  const store = createPitchDraftStore(owner, cloud);
  await store.syncCloud();
  cloud.write.mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
  await store.saveDraft(brief);
  expect((await store.pushPendingCloud())?.pending).toEqual([brief.id]);
  expect((await store.loadDraft(brief.id))?.title).toBe(brief.title);
  expect(rows.has(brief.id)).toBe(false);
  cloud.list.mockRejectedValueOnce(new Error('503'));
  expect((await store.syncCloud())?.pending).toEqual([brief.id]);
  expect(cloud.write).toHaveBeenCalledTimes(1);
  expect((await store.retryCloudDraft(brief.id))?.pending).toEqual([]);
  expect(cloud.write.mock.calls[1]).toEqual(cloud.write.mock.calls[0]);
  expect(rows.get(brief.id)?.revision).toBe(1);
});

it('草稿详情只将有效的空回执视为不存在，超时和 503 可重试', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ organizationId, items: [] }))
    .mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ organizationId, item: null }));
  vi.stubGlobal('fetch', request);
  const store = createPitchDraftStore(owner, createPitchDraftCloud(owner, async () => ({})));
  await store.syncCloud();
  expect(await store.lookupDraft(brief.id)).toEqual({ status: 'unavailable' });
  expect(await store.lookupDraft(brief.id)).toEqual({ status: 'unavailable' });
  expect(await store.lookupDraft(brief.id)).toEqual({ status: 'missing' });
});

it('两个浏览器的同版编辑不合并覆盖，保留本地副本并允许复制成新云草稿', async () => {
  const { cloud, rows } = fakeCloud();
  const firstBrowser = useBrowser();
  const first = createPitchDraftStore(owner, cloud);
  await first.saveDraft(brief);
  await first.syncCloud();
  const secondBrowser = useBrowser();
  const second = createPitchDraftStore(owner, cloud);
  await second.syncCloud();
  const fromSecond = (await second.loadDraft(brief.id))!;
  await second.saveDraft({ ...fromSecond, title: '另一端提交' });
  await second.syncCloud();

  useBrowser(firstBrowser);
  await first.saveDraft({ ...brief, title: '本地未同步编辑' });
  const conflict = await first.syncCloud();
  expect(conflict?.conflicts).toEqual([brief.id]);
  expect(conflict?.drafts[0].title).toBe('本地未同步编辑');
  expect(rows.get(brief.id)?.payload.title).toBe('另一端提交');
  const copy = await first.duplicateDraft(brief.id);
  await first.syncCloud();
  expect(rows.get(copy!.id)?.payload.title).toBe('本地未同步编辑（副本）');
  await first.deleteDraft(brief.id);
  expect((await first.syncCloud())?.drafts.find(draft => draft.id === brief.id)?.title).toBe('另一端提交');

  useBrowser(secondBrowser);
  expect((await second.syncCloud())?.drafts.map(draft => draft.id)).toEqual(expect.arrayContaining([brief.id, copy?.id]));
});

it('后台恢复较新云版本后，旧画布保存不能基于较新的版本号覆盖另一端', async () => {
  const { cloud, rows } = fakeCloud();
  const store = createPitchDraftStore(owner, cloud);
  await store.saveDraft(brief);
  await store.syncCloud();
  const open = (await store.loadDraft(brief.id))!;
  await cloud.write({ id: brief.id, revision: 1, organizationId, operationId: crypto.randomUUID(),
    draft: { ...open, title: '另一端版本' } });
  expect((await store.syncCloud())?.drafts[0].title).toBe('另一端版本');
  await store.saveDraft({ ...open, title: '旧画布的本地编辑' });
  expect((await store.syncCloud())?.conflicts).toEqual([brief.id]);
  expect(rows.get(brief.id)?.payload.title).toBe('另一端版本');
  expect((await store.loadDraft(brief.id))?.title).toBe('旧画布的本地编辑');
});

it('同步删除后清理另一浏览器的未编辑缓存，组织改变后本地草稿不上传', async () => {
  const { cloud, rows } = fakeCloud();
  const firstBrowser = useBrowser();
  const first = createPitchDraftStore(owner, cloud);
  await first.saveDraft(brief);
  await first.syncCloud();
  const secondBrowser = useBrowser();
  const second = createPitchDraftStore(owner, cloud);
  await second.syncCloud();

  useBrowser(firstBrowser);
  const list = cloud.list.getMockImplementation()!;
  cloud.list.mockResolvedValue({ organizationId: 'org-b', items: [] });
  expect((await first.syncCloud())?.localOnly).toEqual([brief.id]);
  expect(rows.get(brief.id)?.revision).toBe(1);
  await first.saveDraft({ ...brief, title: '保留在设备上的编辑' });
  await first.saveDraft({ ...brief, id: 'new-scope-draft', title: '新组织的草稿' });
  await first.pushPendingCloud();
  expect(rows.get(brief.id)?.payload.title).toBe('初稿');
  expect(cloud.write).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-scope-draft', organizationId: 'org-b' }));
  rows.delete('new-scope-draft');
  cloud.list.mockImplementation(list);
  await first.syncCloud();
  await first.deleteDraft(brief.id);
  await first.syncCloud();
  expect(rows.has(brief.id)).toBe(false);

  useBrowser(secondBrowser);
  expect((await second.syncCloud())?.drafts).toEqual([]);
});

it('已确认拒绝的版本保持本地，新编辑可同步且直接重试使用新操作编号', async () => {
  const { cloud, rows } = fakeCloud();
  const store = createPitchDraftStore(owner, cloud);
  await store.syncCloud();
  cloud.write.mockResolvedValueOnce('rejected');
  await store.saveDraft(brief);
  expect((await store.pushPendingCloud())?.rejections).toEqual([brief.id]);
  expect((await store.loadDraft(brief.id))?.title).toBe(brief.title);
  await store.syncCloud();
  expect(cloud.write).toHaveBeenCalledTimes(1);
  await store.saveDraft({ ...brief, title: '缩短后重新同步' });
  expect((await store.pushPendingCloud())?.rejections).toEqual([]);
  const [first, newer] = cloud.write.mock.calls.map(([op]) => op);
  expect(newer.operationId).not.toBe(first.operationId);
  expect(newer.revision).toBe(0);
  expect(rows.get(brief.id)?.payload.title).toBe('缩短后重新同步');
  cloud.write.mockResolvedValueOnce('rejected');
  await store.saveDraft({ ...brief, title: '重试同步同一编辑' });
  expect((await store.pushPendingCloud())?.rejections).toEqual([brief.id]);
  expect((await store.retryCloudDraft(brief.id))?.rejections).toEqual([]);
  expect(rows.get(brief.id)?.payload.title).toBe('重试同步同一编辑');
});

it('云请求带账号绑定与私有传输，拒绝无法核实的版本回执', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ id: brief.id, revision: 5 })));
  vi.stubGlobal('fetch', request);
  const client = createPitchDraftCloud(owner, async () => ({ Authorization: 'Bearer test' }));
  await expect(client.write({ id: brief.id, organizationId, operationId: crypto.randomUUID(), revision: 2 })).rejects.toThrow();
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('/api/intelligence/pitch/v2/drafts');
  expect(init).toMatchObject({ method: 'PATCH', cache: 'no-store' });
  expect(JSON.parse(String(init?.body))).toMatchObject({ action: 'archive', revision: 2 });
  expect(new Headers(init?.headers).get('x-pitch-draft-owner')).toBe(owner);
});

it('恢复最近草稿之外的云链接，并保留问答选项和自由补充', async () => {
  const { cloud, rows } = fakeCloud();
  const interview = {
    round: 1 as const, notices: [], askedQuestionIds: ['decision'],
    questions: [{ id: 'decision', prompt: '评审会先确定哪项安排？', dynamic: true as const,
      options: [{ id: 'scope', label: '先定范围' }, { id: 'timing', label: '先定时间' }] }],
    answers: [{ questionId: 'decision', optionIds: ['scope'], text: '分开讨论租续约和搬迁安排' }],
  };
  for (let index = 0; index < 22; index++) {
    const id = 'cloud-draft-' + index;
    const updatedAt = Date.now() - index * 1_000;
    rows.set(id, { draft_id: id, revision: 1, updated_at: new Date(updatedAt).toISOString(),
      payload: { ...brief, id, updatedAt, slideCount: 0, mode: 'guided', step: 'interview', interview } });
  }
  const store = createPitchDraftStore(owner, cloud);
  expect((await store.syncCloud())?.drafts).toHaveLength(20);
  expect(await store.loadDraft('cloud-draft-21')).toMatchObject({ interview, step: 'interview' });
  expect(await store.listDrafts()).toHaveLength(20);
  expect(cloud.write).not.toHaveBeenCalled();
});

it('同步期间列表版本变化后，拒绝从旧列表删除更新过的草稿', async () => {
  const { cloud, rows } = fakeCloud();
  const store = createPitchDraftStore(owner, cloud);
  const first = await store.saveDraft(brief);
  await store.pushPendingCloud();
  rows.set(brief.id, { draft_id: brief.id, revision: 2, updated_at: new Date(first.updatedAt).toISOString(),
    payload: { ...first, title: '另一端更新' } });
  const current = await store.syncCloud();
  expect(current?.drafts[0]).toMatchObject({ updatedAt: first.updatedAt + 1, title: '另一端更新' });
  await expect(store.deleteDraft(brief.id, first.updatedAt)).rejects.toThrow('草稿已更新');
  expect((await store.loadDraft(brief.id))?.title).toBe('另一端更新');
});

it.each([[401, 'expired'], [403, 'denied'], [503, 'unavailable']] as const)('云端列表返回 %s 时保留本地修改并区分错误', async (status, failure) => {
  const request = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', request);
  const store = createPitchDraftStore(owner, createPitchDraftCloud(owner, async () => ({})));
  await store.saveDraft(brief);
  expect(await store.syncCloud()).toMatchObject({ failure, pending: [brief.id], confirmed: [] });
  expect((await store.loadDraft(brief.id))?.title).toBe(brief.title);
  expect(request).toHaveBeenCalledTimes(1);
});

it('登录绑定失效后暂停整个同步队列，重登后用原操作编号续传本机草稿', async () => {
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const request = vi.fn(() => { started.resolve(); return response.promise; });
  vi.stubGlobal('fetch', request);
  const { cloud, rows } = fakeCloud();
  const api = createPitchDraftCloud(owner, async () => ({}));
  cloud.write.mockImplementationOnce(api.write);
  const store = createPitchDraftStore(owner, cloud);
  await store.saveDraft(brief);
  const syncing = store.syncCloud();
  await started.promise;
  await store.saveDraft({ ...brief, id: 'draft-02' });
  response.resolve(Response.json({ code: 'LOGIN_REVOKED' }, { status: 403 }));
  const result = await syncing;
  expect(result).toMatchObject({ failure: 'revoked', confirmed: [], rejections: [], conflicts: [] });
  expect(result?.pending.sort()).toEqual([brief.id, 'draft-02']);
  expect(request).toHaveBeenCalledTimes(1);
  expect(cloud.write).toHaveBeenCalledTimes(1);
  const reopened = createPitchDraftStore(owner, cloud);
  expect((await reopened.restoreDrafts()).drafts).toHaveLength(2);
  expect((await reopened.syncCloud())?.pending).toEqual([]);
  const attempts = cloud.write.mock.calls.filter(([input]) => input.id === brief.id);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(rows.size).toBe(2);
  expect(rows.get(brief.id)?.payload.prompt).toBe(brief.prompt);
});

it('列表、详情及删除只在明确收到登录撤销码时提示重登', async () => {
  const request = vi.fn(async () => Response.json({ code: 'LOGIN_REVOKED' }, { status: 403 }));
  vi.stubGlobal('fetch', request);
  const api = createPitchDraftCloud(owner, async () => ({}));
  for (const run of [() => api.list(), () => api.read(brief.id, organizationId),
    () => api.write({ organizationId, id: brief.id, operationId: crypto.randomUUID(), revision: 1 })]) {
    await expect(run()).rejects.toMatchObject({ status: 403, code: 'LOGIN_REVOKED' });
  }
  request.mockResolvedValueOnce(Response.json({ code: 'PITCH_IMPERSONATION' }, { status: 403 }));
  expect((await createPitchDraftStore(owner, api).syncCloud())?.failure).toBe('denied');
});

it.each([[400, 'invalid'], [413, 'size'], [422, 'quota']] as const)('写入返回 %s 保留草稿级拒绝原因且未修改不重发', async (status, reason) => {
  const { cloud } = fakeCloud();
  const request = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', request);
  cloud.write.mockImplementation(createPitchDraftCloud(owner, async () => ({})).write);
  const store = createPitchDraftStore(owner, cloud);
  await store.saveDraft(brief);
  for (let i = 0; i < 2; i++) expect(await store.syncCloud()).toMatchObject({ rejections: [brief.id], reasons: { [brief.id]: reason } });
  expect(request).toHaveBeenCalledTimes(1);
});

it('超过容量时优先留住正在上传、有冲突和离线未发出的全部内容', async () => {
  const { cloud } = fakeCloud();
  const store=createPitchDraftStore(owner,cloud,true);
  await store.syncCloud();
  await store.saveDraft({ ...brief, id:'uploading',pendingOriginalIds:[crypto.randomUUID()] });
  await store.pushPendingCloud();
  cloud.write.mockResolvedValueOnce('conflict');
  await store.saveDraft({ ...brief,id:'collision' });
  await store.pushPendingCloud();
  cloud.write.mockRejectedValue(new Error('offline'));
  for(let i=0;i<25;i++) await store.saveDraft({ ...brief,id:'pending-'+i });
  await store.pushPendingCloud();
  const restored = await createPitchDraftStore(owner,cloud,true).syncCloud();
  expect(restored?.drafts).toHaveLength(27);
  expect(restored?.conflicts).toContain('collision');
  expect(restored?.drafts.find(row=>row.id==='uploading')?.pendingOriginalIds).toHaveLength(1);
  expect(restored?.pending).toHaveLength(25);
  expect(restored?.uploads).toContain('uploading');
  expect(restored?.confirmed).not.toContain('uploading');
});

it('标签中断仅留下临时记录，其他标签先完成云同步也应保留中断版本', async () => {
  const { cloud, rows } = fakeCloud();
  const first = createPitchDraftStore(owner, cloud);
  await first.saveDraft(brief);
  await first.syncCloud();
  const second = createPitchDraftStore(owner, cloud);
  await second.loadDraft(brief.id);
  await first.loadDraft(brief.id);
  expect(first.stageRecovery({ ...brief, title: '休眠前未落盘' })).toBeDefined();
  await second.saveDraft({ ...brief, title: '其他标签已同步' });
  await second.pushPendingCloud();
  expect(rows.get(brief.id)?.payload.title).toBe('其他标签已同步');
  const reopening = createPitchDraftStore(owner, cloud);
  const result = await reopening.restoreDrafts();
  expect(result.archivedInput).toBe(true);
  expect(result.cloudStatus?.conflicts).toEqual([]);
  const archive = await reopening.listLocalArchives();
  expect(archive.map(row => row.draft.title)).toContain('休眠前未落盘');
  expect((await reopening.loadDraft(brief.id))?.title).toBe('其他标签已同步');
  expect(rows.get(brief.id)?.payload.title).toBe('其他标签已同步');
  await reopening.restoreDrafts();
  expect(await reopening.listLocalArchives()).toHaveLength(1);
  const copy = await reopening.recoverLocalArchive(brief.id, archive[0].archivedAt);
  expect(copy?.id).not.toBe(brief.id);
  expect(copy?.title).toBe('休眠前未落盘');
  await reopening.syncCloud();
  expect(rows.get(copy!.id)?.payload.title).toBe('休眠前未落盘');
  expect(rows.get(brief.id)?.payload.title).toBe('其他标签已同步');
});

it.each(['first', 'list', 'archived', 'read', 'write', 'restore'])(
  '草稿 %s 阶段挂起时，授权与响应正文使用同一截止时间', async stage => {
    vi.useFakeTimers();
    try {
      const stuck = () => new Promise<never>(() => {});
      const transport = vi.fn().mockResolvedValue({ ok: true, status: 200, json: stuck });
      vi.stubGlobal('fetch', transport);
      const cloud = createPitchDraftCloud(owner, stage === 'first' ? stuck : async () => ({}));
      const mutation = { id: brief.id, organizationId, revision: 1, operationId: crypto.randomUUID() };
      const request = stage === 'archived' ? cloud.archived!() : stage === 'read' ? cloud.read(brief.id, organizationId)
        : stage === 'write' ? cloud.write(mutation) : stage === 'restore' ? cloud.restore!(mutation) : cloud.list();
      const failed = expect(request).rejects.toMatchObject({ name: 'TimeoutError' });
      await vi.advanceTimersByTimeAsync(15_000);
      await failed;
      expect(transport.mock.calls.length).toBe(stage === 'first' ? 0 : 1);
    } finally { vi.useRealTimers(); }
  });

it('旧索引坏行不隐藏可用草稿，不误将漏列的本地工作归档', async () => {
  const { cloud } = fakeCloud();
  const store = createPitchDraftStore(owner, cloud);
  await store.saveDraft(brief);
  await store.pushPendingCloud();
  const valid = { draft_id: 'sibling', revision: 2, updated_at: new Date().toISOString() };
  const data = { organizationId, items: [{ draft_id: brief.id, revision: 'bad' }, valid, valid, null] };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(data)));
  const partial = await createPitchDraftCloud(owner, async () => ({})).list();
  expect(partial).toEqual({ organizationId, items: [valid], partial: true });
  cloud.list.mockResolvedValue(partial);
  await store.syncCloud();
  expect((await store.loadDraft(brief.id))?.prompt).toBe(brief.prompt);
});

it('旧草稿缺少展示元数据仍可恢复，正文编号不匹配仍拒绝', async () => {
  const updated_at = new Date().toISOString();
  const item = { draft_id: brief.id, revision: 1, updated_at, payload: { id: brief.id, prompt: brief.prompt, scenario: brief.scenario } };
  const transport = vi.fn().mockResolvedValueOnce(Response.json({ organizationId, item }))
    .mockResolvedValueOnce(Response.json({ organizationId, item: { ...item, payload: { ...item.payload, id: 'other' } } }));
  vi.stubGlobal('fetch', transport);
  const client = createPitchDraftCloud(owner, async () => ({}));
  expect(await client.read(brief.id, organizationId)).toMatchObject({ payload: {
    id: brief.id, step: 'brief', prompt: brief.prompt, updatedAt: Date.parse(updated_at), slideCount: 0,
  } });
  await expect(client.read(brief.id, organizationId)).rejects.toThrow();
});

it('损坏的旧操作不能变为归档，其他草稿的在途操作号不被重置', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const { cloud } = fakeCloud();
  const valid = { ...brief, id: 'good', slideCount: 0, updatedAt: 3 };
  const operationId = crypto.randomUUID();
  const invalid = { ...brief, updatedAt: 1, slideCount: 0 };
  localStorage.setItem('colliers-pitch-drafts:' + owner, JSON.stringify({
    drafts: [valid, invalid], active: invalid.id, revision: 3, organizationId,
    cloud: {
      [':' + valid.id]: { revision: 0, operation: { id: operationId, draft: valid } },
      [':' + invalid.id]: { revision: 1, operation: { id: crypto.randomUUID() } },
      ':broken': { operation: 'not-a-draft' },
    },
  }));
  const store = createPitchDraftStore(owner, cloud);
  expect((await store.restoreDrafts()).recovered).toBe(true);
  const result = await store.syncCloud();
  expect(result?.conflicts).toEqual([invalid.id]);
  expect(cloud.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: valid.id, operationId }));
  expect((await store.loadDraft(invalid.id))?.prompt).toBe(invalid.prompt);
});

it('旧组织信息损坏时不向当前团队上传或归档原稿，新稿仍可保存', async () => {
  const { cloud } = fakeCloud();
  vi.stubGlobal('indexedDB', undefined);
  localStorage.setItem('colliers-pitch-drafts:' + owner, JSON.stringify({
    organizationId: null, drafts: [brief], active: brief.id, revision: -1,
    cloud: { [':' + brief.id]: { revision: 1, deleted: true, operation: { id: crypto.randomUUID() } } },
  }));
  const store = createPitchDraftStore(owner, cloud);
  expect((await store.restoreDrafts()).drafts[0]).toMatchObject(brief);
  expect((await store.syncCloud())?.conflicts).toEqual([brief.id]);
  expect(cloud.write).not.toHaveBeenCalled();
  await store.saveDraft({ ...brief, id: 'new' });
  await store.pushPendingCloud();
  expect(cloud.write.mock.calls.map(([input]) => input.id)).toEqual(['new']);
});

it('只读模拟停用旧编辑器的自动保存、恢复与云端同步，保留管理员原有草稿', async () => {
  const { cloud } = fakeCloud();
  const store = createPitchDraftStore(owner, cloud);
  const disk = 'colliers-pitch-drafts:' + owner;
  const idb = vi.spyOn(indexedDB, 'open');
  localStorage.setItem(disk, '本机草稿');
  sessionStorage.setItem(disk + ':pending', '恢复日志');
  sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'employee', sessionId: 'sim' }));
  try {
    expect(store.stageRecovery(brief)).toBeUndefined();
    store.clearRecovery({ raw: '恢复日志' });
    for (const run of [
      store.restoreDrafts, () => store.saveDraft(brief), () => store.deleteDraft(brief.id),
      () => store.lookupDraft(brief.id), () => store.duplicateDraft(brief.id),
      () => store.setActiveDraftId(brief.id), () => store.retryCloudDraft(brief.id),
    ]) await expect(run()).rejects.toThrow('PITCH_IMPERSONATION');
    await store.syncCloud();
    await store.pushPendingCloud();
    expect(idb).not.toHaveBeenCalled();
    expect(localStorage.getItem(disk)).toBe('本机草稿');
    expect(sessionStorage.getItem(disk + ':pending')).toBe('恢复日志');
    for (const fn of Object.values(cloud)) expect(fn).not.toHaveBeenCalled();
  } finally { sessionStorage.removeItem('__impersonation_state'); }
});

it('原编辑器等待身份时切入模拟，禁止把排队的云端删除发给服务端', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  const client = createPitchDraftCloud(owner, async () => {
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'employee', sessionId: 'sim' }));
    return { Authorization: 'fixture' };
  });
  try {
    await expect(client.write({ organizationId, id: brief.id, operationId: crypto.randomUUID(), revision: 1 }))
      .rejects.toMatchObject({ status: 403 });
    expect(send).not.toHaveBeenCalled();
  } finally { sessionStorage.removeItem('__impersonation_state'); }
});
