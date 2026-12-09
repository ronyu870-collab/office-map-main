import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPitchDraftStore, MAX_PITCH_DRAFTS, type PitchDraftContent } from '../draft-store';
import { createSampleSiteSelectionDeck } from '../sample-deck';

const content = { id: 'brief', title: '北京办公室选址', scenario: 'site-selection', step: 'brief', prompt: '对比正大中心与望京浦项中心' } satisfies PitchDraftContent;

beforeEach(() => localStorage.clear());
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

  it('通过 IndexedDB 重开同账号草稿，隔离账号，复制和删除独立生效', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const first = createPitchDraftStore('user-1');
    const second = createPitchDraftStore('user-2');
    const deck = createSampleSiteSelectionDeck();
    deck.slides[0].title = '';
    await first.saveDraft({ ...content, deck });
    await second.saveDraft({ ...content, prompt: '另一账号的独立需求' });
    const reopened = createPitchDraftStore('user-1');
    expect(await reopened.getActiveDraftId()).toBe(content.id);
    expect((await reopened.loadDraft(content.id))?.deck?.slides[0].title).toBe('');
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
