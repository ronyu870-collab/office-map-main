import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPitchDraftStore, MAX_PITCH_DRAFTS, type PitchDraftContent } from '../draft-store';
import { createPitchPreset, createSampleSiteSelectionDeck } from '../sample-deck';

const content = { id: 'brief', title: '北京办公室选址', scenario: 'site-selection', step: 'brief', prompt: '对比正大中心与望京浦项中心' } satisfies PitchDraftContent;

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('提案草稿', () => {
  it('刷新后恢复脱敏的精修记录，异常记录不影响原草稿', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const store = createPitchDraftStore('refine-history');
    await store.saveDraft({ ...content, refineHistory: [{ instruction: '补充时间为 5 月，联系人是张三，138.1234.5678，邮箱 user@example.com',
      summary: '更新了日期，联系人为李四，由张三确认', scope: 'slide', slideId: 'schedule', affectedPages: 1 }] });
    const key = 'colliers-pitch-drafts:refine-history';
    const saved = localStorage.getItem(key)!;
    expect(saved).not.toMatch(/张三|李四|138\.1234\.5678|user@example.com/);
    const reopened = createPitchDraftStore('refine-history');
    expect((await reopened.loadDraft(content.id))?.refineHistory).toMatchObject([{
      instruction: expect.stringContaining('补充时间为 5 月'), affectedPages: 1,
    }]);
    const snapshot = JSON.parse(saved);
    snapshot.drafts[0].refineHistory[0].instruction = '按管理层口吻，联系人是王五，139.1234.5678';
    localStorage.setItem(key, JSON.stringify(snapshot));
    const restoredHistory = (await createPitchDraftStore('refine-history').loadDraft(content.id))?.refineHistory;
    expect(restoredHistory?.[0].instruction).toContain('按管理层口吻');
    expect(JSON.stringify(restoredHistory)).not.toMatch(/王五|139\.1234\.5678/);
    snapshot.drafts[0].refineHistory = 'invalid';
    localStorage.setItem(key, JSON.stringify(snapshot));
    expect(await createPitchDraftStore('refine-history').loadDraft(content.id)).toMatchObject(content);
  });

  it.each(['indexedDB', 'localStorage'])('管理员降为编辑后清理 %s 和会话恢复副本，保留同一草稿的普通页', async backend => {
    vi.stubGlobal('indexedDB', backend === 'indexedDB' ? new IDBFactory() : undefined);
    const admin = () => createPitchDraftStore('former-admin', undefined, true);
    const { plan, deck } = createPitchPreset('law-firm');
    const buildingId = crypto.randomUUID();
    const handoff = { source: { kind: 'stacking-plan' as const, buildingId, selection: {} } };
    const source = { ...plan, handoff, handoffFingerprint: 'c'.repeat(64), slides: [plan.slides[0],
      { id: 'floor-page', kind: 'stacking-plan' as const, variant: 'vertical', title: '楼层明细', purpose: '楼层状态', buildingId }] };
    const floor = { id: 'floor-page', kind: 'stacking-plan' as const, variant: 'vertical' as const,
      title: '楼层明细', specs: [], floors: [{ label: '私有楼层A', area: 9527, status: 'leased' as const }],
      stackingReference: { id: crypto.randomUUID(), kind: 'stacking-plan' as const, buildingIds: [buildingId], version: 1,
        versionHash: 'a'.repeat(64), contentHash: 'b'.repeat(64),
        origin: { type: 'stacking-snapshot' as const, buildingId, selection: { towerIds: [crypto.randomUUID()] } } } };
    const restricted = { ...content, step: 'deck' as const, handoff, pinnedBuildingIds: [buildingId],
      plan: source, generatedFrom: source, activeSlideId: floor.id, deck: { ...deck, sourceReceipt: '签名来源',
        handoffFingerprint: source.handoffFingerprint, slides: [deck.slides[0], floor,
          { ...floor, id: 'unpinned', stackingReference: undefined },
          { id: 'other', kind: 'freeform' as const, variant: 'open-story' as const, title: '详情',
            sections: [{ heading: '单元', body: '私有楼层B' }], sourceNote: '楼层销控来源快照' }] } };
    const original = admin();
    await original.saveDraft(restricted);
    await original.saveDraft({ ...restricted, id: 'inactive' });
    expect(JSON.stringify((await admin().restoreDrafts()).drafts)).toContain('私有楼层A');
    original.stageRecovery({ ...restricted, title: '最后一次编辑' });
    const restored = await createPitchDraftStore('former-admin', undefined, false).restoreDrafts();
    expect(restored.drafts).toHaveLength(2);
    expect(restored.drafts[0]).toMatchObject({ title: '最后一次编辑', step: 'deck', slideCount: 1, activeSlideId: deck.slides[0].id });
    expect(sessionStorage.length).toBe(0);
    for (const drafts of [restored.drafts, (await admin().restoreDrafts()).drafts]) {
      expect(JSON.stringify(drafts)).not.toMatch(/楼层明细|私有楼层|9527|stacking-plan|stackingReference|签名来源|handoffFingerprint/);
      for (const draft of drafts) expect(draft.deck?.slides).toEqual([deck.slides[0]]);
    }
  });

  it('通过 IndexedDB 重开同账号草稿，隔离账号，复制和删除独立生效', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const first = createPitchDraftStore('user-1', undefined, true);
    const second = createPitchDraftStore('user-2');
    const deck = createSampleSiteSelectionDeck();
    deck.slides[0].title = '';
    deck.slides[0].locked = true;
    await first.saveDraft({ ...content, deck });
    await second.saveDraft({ ...content, prompt: '另一账号的独立需求' });
    const reopened = createPitchDraftStore('user-1', undefined, true);
    expect(await reopened.getActiveDraftId()).toBe(content.id);
    expect((await reopened.loadDraft(content.id))?.deck?.slides[0].title).toBe('');
    expect((await reopened.loadDraft(content.id))?.deck?.slides[0].locked).toBe(true);
    expect(await second.loadDraft(content.id)).toMatchObject({ prompt: '另一账号的独立需求' });
    const copied = await reopened.duplicateDraft(content.id);
    expect(copied).toMatchObject({ title: '北京办公室选址（副本）', deck: { title: '北京办公室选址（副本）' }, slideCount: 19 });
    expect(copied?.id).not.toBe(content.id);
    expect(await reopened.getActiveDraftId()).toBe(content.id);
    await reopened.deleteDraft(content.id);
    expect(await reopened.getActiveDraftId()).toBeNull();
    expect((await reopened.listDrafts()).map(item => item.id)).toEqual([copied?.id]);
    expect(await second.getActiveDraftId()).toBe(content.id);
  });

  it('IndexedDB 不可用时降级，跳过损坏记录并保留全部尚未同步的草稿', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const store = createPitchDraftStore('fallback');
    for (let index = 0; index < MAX_PITCH_DRAFTS + 2; index++) await store.saveDraft({ ...content, id: `draft-${index}` });
    expect(await store.listDrafts()).toHaveLength(MAX_PITCH_DRAFTS + 2);
    expect((await createPitchDraftStore('fallback').loadDraft('draft-0'))?.id).toBe('draft-0');
    await store.deleteDraft('draft-0');
    const [archive] = await store.listLocalArchives();
    expect(archive.draft.id).toBe('draft-0');
    expect((await store.recoverLocalArchive('draft-0', archive.archivedAt))?.prompt).toBe(content.prompt);
    const key = 'colliers-pitch-drafts:fallback';
    const snapshot = JSON.parse(localStorage.getItem(key)!);
    snapshot.drafts.push({ id: 'damaged', step: 'deck', deck: 'bad' });
    localStorage.setItem(key, JSON.stringify(snapshot));
    expect(await createPitchDraftStore('fallback').loadDraft('damaged')).toBeUndefined();
    vi.stubGlobal('indexedDB', new IDBFactory());
    expect(await createPitchDraftStore('fallback').getActiveDraftId()).toBe('draft-21');
  });

  it('恢复尚未完成保存的最新编辑，并在持久保存后清理恢复记录', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const store = createPitchDraftStore('pending-edits');
    await store.saveDraft(content);
    const oldJournal = store.stageRecovery({ ...content, title: '较早编辑' })!;
    const latestJournal = store.stageRecovery({ ...content, title: '最新编辑' })!;
    expect(latestJournal).not.toBe(oldJournal);
    store.clearRecovery(oldJournal);

    const otherAccount = await createPitchDraftStore('other-account').restoreDrafts();
    expect(otherAccount.drafts).toHaveLength(0);
    const storeAfterReload = createPitchDraftStore('pending-edits');
    expect((await storeAfterReload.restoreDrafts()).drafts).toMatchObject([{ title: '最新编辑' }]);
    expect(sessionStorage.length).toBe(0);
    expect((await createPitchDraftStore('pending-edits').restoreDrafts()).drafts).toMatchObject([{ title: '最新编辑' }]);
  });

  it('按编辑先后恢复草稿，即使较早的编辑较晚才提交', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    const store = createPitchDraftStore('out-of-order');
    await store.saveDraft(content);
    const first = { ...content, title: '先编辑，后提交' };
    const firstRecovery = store.stageRecovery(first);
    store.stageRecovery({ ...content, title: '刷新前的最后一次编辑' });
    now.mockReturnValue(500);
    await store.saveDraft(first, firstRecovery);

    expect((await createPitchDraftStore('out-of-order').restoreDrafts()).drafts)
      .toMatchObject([{ title: '刷新前的最后一次编辑' }]);
  });

  it('不通过恢复记录复活在其他标签页删除的草稿', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const store = createPitchDraftStore('delete-wins');
    await store.saveDraft(content);
    store.stageRecovery({ ...content, title: '已删除草稿的编辑' });
    await createPitchDraftStore('delete-wins').deleteDraft(content.id);
    expect((await createPitchDraftStore('delete-wins').restoreDrafts()).drafts).toHaveLength(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('双存储故障时保留内存草稿，IndexedDB 恢复后写回全部草稿', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('无法使用', 'SecurityError'); } });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('已满', 'QuotaExceededError'); });
    const store = createPitchDraftStore('recover');
    await store.saveDraft(content);
    expect(store.hasSessionOnlyDrafts()).toBe(true);
    expect(await store.getActiveDraftId()).toBe(content.id);

    vi.stubGlobal('indexedDB', new IDBFactory());
    expect(await store.loadDraft(content.id)).toMatchObject(content);
    await store.saveDraft({ ...content, id: 'another' });
    expect(store.hasSessionOnlyDrafts()).toBe(false);
    expect((await createPitchDraftStore('recover').listDrafts()).map(draft => draft.id)).toEqual(['another', content.id]);
  });
});

it('后台校验乱序返回不会覆盖最后一次输入，后台不可用时也能写入恢复记录', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const { preparePitchJournal } = await import('../draft-store');
  const store = createPitchDraftStore('worker-order');
  const first = Promise.withResolvers<void>();
  const old = store.stageEdit({ ...content, title: '早先输入' }, async input => {
    await first.promise;
    return preparePitchJournal(input);
  });
  const latest = await store.stageEdit({ ...content, title: '最后编辑' }, async input => preparePitchJournal(input));
  expect(latest).toBeDefined();
  first.resolve();
  expect(await old).toBeUndefined();
  const recovered = createPitchDraftStore('worker-order');
  const saved = await recovered.restoreDrafts();
  expect(saved.drafts[0].title).toBe('最后编辑');
  expect(recovered.stageEdit({ ...content, title: '重新输入' }, () => undefined)).toBeDefined();
  expect((await createPitchDraftStore('worker-order').restoreDrafts()).drafts[0].title).toBe('重新输入');
});


it('同一修订号的两个离线标签各自保存，两份修改都能找回', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const a = createPitchDraftStore('two-tabs');
  const b = createPitchDraftStore('two-tabs');
  await a.saveDraft(content);
  await b.loadDraft(content.id);
  await a.saveDraft({ ...content, prompt: '甲的修改' });
  await b.saveDraft({ ...content, prompt: '乙的修改' });
  const reader = createPitchDraftStore('two-tabs');
  expect((await reader.loadDraft(content.id))?.prompt).toBe('乙的修改');
  const [other] = await reader.listLocalArchives();
  expect(other.draft.prompt).toBe('甲的修改');
  const restored = await reader.recoverLocalArchive(other.draft.id, other.archivedAt);
  expect(restored?.prompt).toBe('甲的修改');
  expect(restored?.id).not.toBe(content.id);
});

it('复制和从本机归档恢复保留原件出处并重新标为待同步', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = createPitchDraftStore('copy-files');
  const originalIds = [crypto.randomUUID()];
  await store.saveDraft({ ...content, originalIds, pendingOriginalIds: originalIds });
  const copy = await store.duplicateDraft(content.id);
  expect(copy).toMatchObject({ originalIds, originalSourceId: content.id, pendingOriginalIds: originalIds });
  await store.deleteDraft(copy!.id);
  const [archived] = await store.listLocalArchives();
  expect(await store.recoverLocalArchive(copy!.id, archived.archivedAt)).toMatchObject({
    originalIds, originalSourceId: content.id, pendingOriginalIds: originalIds,
  });
});


it('其他标签修改别的草稿后，仍找回尚未落盘的新稿', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const a = createPitchDraftStore('new-tab');
  const b = createPitchDraftStore('new-tab');
  a.stageRecovery({ ...content, prompt: '未失焦的输入' });
  await b.saveDraft({ ...content, id: 'elsewhere' });
  const result = await createPitchDraftStore('new-tab').restoreDrafts();
  expect(result.drafts).toHaveLength(2);
  expect(result.drafts.find(item => item.id === content.id)?.prompt).toBe('未失焦的输入');
});

it('长段落含敏感标记时，保留上个可用版本且不会写入紧急恢复区', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = createPitchDraftStore('private-note');
  await store.saveDraft(content);
  const changed = { ...content, prompt: '前文'.repeat(200) + '验证码：示例' };
  expect(store.stageRecovery(changed)).toBeUndefined();
  await expect(store.saveDraft(changed)).rejects.toThrow('DRAFT_SENSITIVE_INPUT');
  expect((await store.loadDraft(content.id))?.prompt).toBe(content.prompt);
  expect(sessionStorage.length).toBe(0);
});

it('本机仅剩已归档草稿，单条损坏不影响其他归档记录和后续重开', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const store = createPitchDraftStore('isolated-archive');
  await store.saveDraft(content);
  await store.deleteDraft(content.id);
  const key = 'colliers-pitch-drafts:isolated-archive';
  const row = JSON.parse(localStorage.getItem(key)!);
  row.localArchives.push({ draft: {}, archivedAt: -1 });
  localStorage.setItem(key, JSON.stringify(row));
  const again = createPitchDraftStore('isolated-archive');
  expect((await again.restoreDrafts()).recovered).toBe(true);
  const [ok] = await createPitchDraftStore('isolated-archive').listLocalArchives();
  expect(ok.draft.prompt).toBe(content.prompt);
});

it('旧的个人缓存及会话恢复区缺少展示字段时仍能读取用户需求', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const key = 'colliers-pitch-drafts:legacy';
  const previous = { id: content.id, prompt: content.prompt, scenario: content.scenario };
  localStorage.setItem(key, JSON.stringify({ drafts: [previous], active: previous.id }));
  const current = createPitchDraftStore('legacy');
  const available = await current.restoreDrafts();
  expect(available.drafts[0]).toMatchObject({ ...previous, slideCount: 0, updatedAt: 0, step: 'brief' });
  const pending = { ...previous, id: 'staged', prompt: '关闭页面前最后一次输入' };
  sessionStorage.setItem(key + ':pending', JSON.stringify({ base: 0, draft: pending }));
  const recovered = await current.restoreDrafts();
  expect(recovered.drafts).toHaveLength(2);
  expect(recovered.drafts[0]).toMatchObject({ ...pending, step: 'brief' });
});

it('IndexedDB 一直不回调时切换到内存，恢复后保留最新输入和此前草稿', async () => {
  vi.useFakeTimers();
  try {
    const open = vi.fn(() => ({}));
    vi.stubGlobal('indexedDB', { open });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const store = createPitchDraftStore('delayed');
    const ready = store.restoreDrafts();
    await vi.advanceTimersByTimeAsync(800);
    await ready;
    await store.saveDraft(content);
    await store.saveDraft({ ...content, prompt: '最新' });
    expect(open).toHaveBeenCalledOnce();
    expect(store.hasSessionOnlyDrafts()).toBe(true);
    vi.useRealTimers();
    vi.stubGlobal('indexedDB', new IDBFactory());
    await store.saveDraft({ ...content, id: 'another' });
    const next = createPitchDraftStore('delayed');
    expect((await next.loadDraft(content.id))?.prompt).toBe('最新');
    expect((await next.listDrafts()).map(item => item.id)).toEqual(['another', content.id]);
  } finally { vi.useRealTimers(); }
});

it('Pitch 首次建库配额异常不冒泡，仍能保存并重开草稿', async () => {
  const abort = vi.fn();
  const request = {
    result: { createObjectStore: () => { throw new DOMException('full', 'QuotaExceededError'); } },
    transaction: { abort },
  } as unknown as IDBOpenDBRequest;
  vi.stubGlobal('indexedDB', { open: () => request });
  const pending = createPitchDraftStore('upgrade').saveDraft(content);
  expect(() => request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)).not.toThrow();
  await pending;
  expect(abort).toHaveBeenCalledOnce();
  vi.stubGlobal('indexedDB', undefined);
  expect(await createPitchDraftStore('upgrade').loadDraft(content.id)).toMatchObject(content);
});

it.each([{revision:'old'}, {revision:-1}, {organizationId:null}])('旧账号头 %o 损坏，保留唯一可用稿件', async header => {
  const key = 'colliers-pitch-drafts:cached';
  const old = { id: content.id, prompt: content.prompt, scenario: content.scenario };
  localStorage.setItem(key, JSON.stringify({ ...header, drafts:[old], active:old.id }));
  vi.stubGlobal('indexedDB', new IDBFactory());
  const recovered = await createPitchDraftStore('cached').restoreDrafts();
  expect(recovered.drafts[0]).toMatchObject(old);
  expect(recovered.recovered).toBe(true);
  vi.stubGlobal('indexedDB', undefined);
  expect(await createPitchDraftStore('cached').loadDraft(old.id)).toMatchObject(old);
});

it.each([{}, { revision:0 }])('恢复空白 IndexedDB 后仍能打开无时钟的旧缓存 %o', async header => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const old = { id:content.id, prompt:content.prompt, scenario:content.scenario };
  localStorage.setItem('colliers-pitch-drafts:zero', JSON.stringify({ ...header, drafts:[old], active:old.id }));
  const store = createPitchDraftStore('zero');
  expect((await store.restoreDrafts()).drafts[0]).toMatchObject(old);
  await store.saveDraft({ ...content, prompt:'继续编辑' });
  expect(await createPitchDraftStore('zero').loadDraft(old.id)).toMatchObject({ prompt:'继续编辑' });
});

it.each(['相同编号', '不同编号', '备用存储时钟较早', '同一时刻'] as const)(
  '两端分别离线编辑过，重新打开后保留独立副本且恢复后不再重复归档 · %s', async mode => {
    const idb = new IDBFactory();
    vi.stubGlobal('indexedDB', idb);
    const time = vi.spyOn(Date, 'now').mockReturnValue(200);
    const owner = 'split-' + mode;
    await createPitchDraftStore(owner).saveDraft({ ...content, prompt:'上次离线编辑' });
    vi.stubGlobal('indexedDB', undefined);
    time.mockReturnValue(mode === '备用存储时钟较早' ? 100 : mode === '同一时刻' ? 200 : 300);
    const second = { ...content, id:mode === '不同编号' ? 'other' : content.id, prompt:'本次离线编辑' };
    await createPitchDraftStore(owner).saveDraft(second);
    vi.stubGlobal('indexedDB', idb);
    time.mockReturnValue(400);
    const store = createPitchDraftStore(owner);
    expect((await store.restoreDrafts()).archivedInput).toBe(true);
    await store.saveDraft({ ...content, id:'third', prompt:'下次又新建' });
    const fresh = createPitchDraftStore(owner);
    const active = await fresh.listDrafts();
    const history = await fresh.listLocalArchives();
    expect(history).toHaveLength(1);
    const prompts = [...active, ...history.map(item => item.draft)].map(item => item.prompt);
    expect(prompts.sort()).toEqual(['上次离线编辑', '本次离线编辑', '下次又新建'].sort());
    const [{ draft, archivedAt }] = history;
    const copy = await fresh.recoverLocalArchive(draft.id, archivedAt);
    expect(copy?.id).not.toBe(draft.id);
    expect(copy?.prompt).toBe(draft.prompt);
    expect(await createPitchDraftStore(owner).listLocalArchives()).toEqual([]);
  });

it.each(['同一编号', '另一份草稿', '其他窗口后写', '其他窗口同一时刻写'] as const)(
  '磁盘和备用存储同时故障，恢复时保留内存和另一窗口的未同步输入 · %s', async mode => {
    const owner = 'memory-' + mode;
    const idb = new IDBFactory();
    const time = vi.spyOn(Date, 'now').mockReturnValue(100);
    const writeElsewhere = async () => {
      vi.stubGlobal('indexedDB', idb);
      await createPitchDraftStore(owner).saveDraft({ ...content, prompt:'另一窗口离线稿' });
    };
    const peerAfter = mode.startsWith('其他窗口');
    if (!peerAfter) await writeElsewhere();
    time.mockReturnValue(200);
    vi.stubGlobal('indexedDB', undefined);
    const failing = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full','QuotaExceededError'); });
    const current = createPitchDraftStore(owner);
    await current.saveDraft({ ...content, id:mode === '同一编号' ? content.id : 'memory', prompt:'内存唯一稿' });
    expect(current.hasSessionOnlyDrafts()).toBe(true);
    failing.mockRestore();
    if (mode === '其他窗口后写') time.mockReturnValue(300);
    if (peerAfter) await writeElsewhere();
    vi.stubGlobal('indexedDB', idb);
    time.mockReturnValue(400);
    if (peerAfter) {
      await current.restoreDrafts();
      expect(current.hasSessionOnlyDrafts()).toBe(false);
    }
    await current.saveDraft({ ...content, id:'third', prompt:'恢复后新输入' });
    const final = createPitchDraftStore(owner);
    const history = await final.listLocalArchives();
    expect(history).toHaveLength(1);
    const all = [...await final.listDrafts(), ...history.map(row => row.draft)].map(row => row.prompt);
    expect(all.sort()).toEqual(['另一窗口离线稿', '内存唯一稿', '恢复后新输入'].sort());
  });
