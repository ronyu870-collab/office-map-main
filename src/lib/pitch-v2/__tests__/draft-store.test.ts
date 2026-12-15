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

  it('IndexedDB 不可用时降级，跳过损坏记录并只保留最近 20 份', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const store = createPitchDraftStore('fallback');
    for (let index = 0; index < MAX_PITCH_DRAFTS + 2; index++) await store.saveDraft({ ...content, id: `draft-${index}` });
    expect(await store.listDrafts()).toHaveLength(MAX_PITCH_DRAFTS);
    expect(await store.loadDraft('draft-0')).toBeUndefined();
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
