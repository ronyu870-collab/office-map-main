import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QuarterlyDraftStore, InvalidDraftPayloadError, draftCacheKey, hasConfirmedDraftPeriod, unpackDraft, packDraft, recoverQuarterlyPayload, type DraftIdentity, type DraftPayload,
  type DraftStorage, type DraftTransport, type RemoteDraft,
} from './quarterlyDraftStore';

const identity: DraftIdentity = { userId: 'synthetic-user-a', year: 2026, quarter: 4, tab: 'office' };
const stamp = '2026-10-08T00:00:00.000Z';
const payload = (value: string): DraftPayload => ({ regular: { 'synthetic-building': { qQuote: value } }, future: {} });
const remote = (value: string, revision = 1): RemoteDraft => ({ payload: payload(value), revision, updatedAt: stamp, year: 2026, quarter: 4, periodConfirmed: true });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function memoryStorage() {
  const values = new Map<string, string>();
  const storage: DraftStorage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn((key: string) => { values.delete(key); }),
  };
  return { values, storage };
}
function transport() {
  return { read: vi.fn<DraftTransport['read']>().mockResolvedValue(null), save: vi.fn<DraftTransport['save']>().mockResolvedValue({ revision: 1, updatedAt: stamp }) };
}
function edit(store: QuarterlyDraftStore, value: string) { store.edit('regular', 'synthetic-building', 'qQuote', value); }
function cache(storage: DraftStorage, dirty: boolean, cachedAt: number, overrides: Record<string, unknown> = {}) {
  storage.setItem(draftCacheKey(identity), JSON.stringify({ version: 1, identity, payload: payload('cached'), revision: 1, dirty, updatedAt: stamp, cachedAt, ...overrides }));
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('QuarterlyDraftStore recovery and concurrency', () => {
  it('逐栋保存已确认版本，编辑乙楼不改变甲楼确认，兼容旧草稿和未来供应', async () => {
    const api = transport();
    const {storage} = memoryStorage();
    const store = new QuarterlyDraftStore(identity,api,storage);
    await store.load();
    store.edit('regular','甲','qQuote','300');
    store.edit('regular','乙','qQuote','200');
    await store.flush();
    expect(store.getSnapshot().payload.acknowledgedOverrideIds).toBeUndefined();
    store.acknowledgeOverride('regular','甲','甲1');
    store.edit('regular','乙','qQuote','210');
    store.acknowledgeOverride('future','丙','丙1',{qQuote:'500'});
    const current = unpackDraft(packDraft(store.getSnapshot().payload));
    expect(current.acknowledgedOverrideIds).toEqual({甲:'甲1',丙:'丙1'});
    expect(current.regular).toEqual({甲:{qQuote:'300'},乙:{qQuote:'210'}});
    expect(new QuarterlyDraftStore(identity,api,storage).getSnapshot().payload).toEqual(current);
    expect(() => unpackDraft({__acknowledgedOverrideIds__:{甲:true}})).toThrow(InvalidDraftPayloadError);
  });

  it('保存和重载保留逐字段修改来源，旧回执不清除新编辑，同步正式版本重置来源', async () => {
    const { storage } = memoryStorage();
    const api = transport();
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load();
    store.edit('regular', '甲', 'qOwner', '新业主', undefined, '原业主');
    store.edit('future', '旧分配', 'qPropMan', '原物业');
    store.edit('future', '项目', 'qPropMan', '新物业', '旧分配');
    const restored = new QuarterlyDraftStore(identity, api, storage);
    const saved = unpackDraft(packDraft(restored.getSnapshot().payload));
    expect(saved.regular.甲).toEqual({ qOwner: '新业主', __ownerBeforeEdit: '原业主' });
    expect(saved.future.项目).toEqual({ qPropMan: '新物业', __pmBeforeEdit: '' });
    expect(saved.future.旧分配).toBeUndefined();
    restored.edit('regular', '甲', 'qOwner', '再改业主');
    restored.acknowledgeMasterEdits('regular', [{ building_id: '甲', owner: '新业主', owner_edited: true }]);
    expect(restored.getSnapshot().payload.regular.甲.__ownerBeforeEdit).toBe('原业主');
    restored.acknowledgeOverride('regular', '甲', '新版', { qOwner: '历史业主', qPropMan: '历史物业' });
    expect(restored.getSnapshot().payload.regular.甲).toEqual({ qOwner: '历史业主', qPropMan: '历史物业' });
  });

  it('persists an edit synchronously, survives offline save, reload, and a new controller restart', async () => {
    const { storage } = memoryStorage();
    const api = transport();
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load();
    edit(store, 'offline edit');
    api.save.mockRejectedValue(new Error('offline'));
    api.read.mockRejectedValue(new Error('offline'));
    expect(await store.flush()).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ dirty: true, saving: false, payload: payload('offline edit'), retryCount: 1 });
    expect(store.getSnapshot().error).toBeTruthy();
    const restarted = new QuarterlyDraftStore(identity, api, storage);
    expect(restarted.getSnapshot()).toMatchObject({ dirty: true, payload: payload('offline edit') });
    await restarted.load();
    expect(restarted.getSnapshot()).toMatchObject({ loaded: false, dirty: true, payload: payload('offline edit') });
    api.read.mockResolvedValue(null);
    api.save.mockResolvedValue({ revision: 1, updatedAt: stamp });
    expect(await restarted.flush()).toBe(true);
    expect(api.save).toHaveBeenLastCalledWith(payload('offline edit'), 0);
    expect(new QuarterlyDraftStore(identity, api, storage).getSnapshot()).toMatchObject({ dirty: false, payload: payload('offline edit'), revision: 1 });
  });

  it('drains edits made during a save with the next acknowledged revision', async () => {
    const api = transport();
    api.read.mockResolvedValue(remote('base', 7));
    const first = deferred<{ revision: number; updatedAt: string }>();
    api.save.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ revision: 9, updatedAt: stamp });
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load();
    edit(store, 'first');
    const pending = store.flush();
    expect(api.save).toHaveBeenNthCalledWith(1, payload('first'), 7);
    edit(store, 'latest');
    first.resolve({ revision: 8, updatedAt: stamp });
    expect(await pending).toBe(true);
    expect(api.save).toHaveBeenNthCalledWith(2, payload('latest'), 8);
    expect(store.getSnapshot()).toMatchObject({ dirty: false, saving: false, revision: 9, payload: payload('latest') });
  });

  it('shares duplicate flushes while retaining the latest edit', async () => {
    const api = transport();
    const first = deferred<{ revision: number; updatedAt: string }>();
    api.save.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ revision: 2, updatedAt: stamp });
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load();
    edit(store, 'first');
    const a = store.flush();
    edit(store, 'second');
    const b = store.flush();
    expect(a).toBe(b);
    first.resolve({ revision: 1, updatedAt: stamp });
    expect(await b).toBe(true);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save).toHaveBeenLastCalledWith(payload('second'), 1);
  });

  it.each([
    { ...identity, userId: 'synthetic-user-b' },
    { ...identity, quarter: 3 },
    { ...identity, year: 2025 },
    { ...identity, tab: 'industrial' },
  ])('isolates cached edits from identity %j', (other) => {
    const { storage } = memoryStorage();
    const original = new QuarterlyDraftStore(identity, transport(), storage);
    edit(original, 'private');
    const separate = new QuarterlyDraftStore(other, transport(), storage);
    expect(separate.key).not.toBe(original.key);
    expect(separate.getSnapshot().payload).toEqual({ regular: {}, future: {} });
    edit(separate, 'other');
    expect(new QuarterlyDraftStore(identity, transport(), storage).getSnapshot().payload).toEqual(payload('private'));
  });

  it('does not overwrite an edit with a late initial read', async () => {
    const api = transport();
    const read = deferred<RemoteDraft | null>();
    api.read.mockReturnValue(read.promise);
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    const loading = store.load();
    edit(store, 'newer local');
    read.resolve(remote('older remote', 2));
    await loading;
    expect(store.getSnapshot()).toMatchObject({ payload: payload('newer local'), dirty: true, conflict: remote('older remote', 2) });
    expect(await store.flush()).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('discards a departed draft read without persisting it or blocking the next read', async () => {
    const api = transport();
    const stale = deferred<RemoteDraft | null>();
    const next = deferred<RemoteDraft | null>();
    api.read.mockReturnValueOnce(stale.promise).mockReturnValueOnce(next.promise);
    const { storage } = memoryStorage();
    const store = new QuarterlyDraftStore(identity, api, storage);
    const old = store.load();
    store.cancelLoad();
    const current = store.load();
    stale.resolve(remote('departed'));
    await old;
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(store.load()).toBe(current);
    next.resolve(remote('current', 2));
    await current;
    expect(store.getSnapshot()).toMatchObject({ loaded: true, payload: payload('current'), revision: 2 });
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it.each(['local', 'remote'] as const)('preserves both versions before resolving to %s', async (choice) => {
    const { storage, values } = memoryStorage();
    const api = transport();
    const store = new QuarterlyDraftStore(identity, api, storage);
    edit(store, 'local');
    api.read.mockResolvedValue(remote('server', 3));
    await store.load();
    expect(await store.resolveConflict(choice)).toBe(true);
    const backups = [...values.entries()].filter(([key]) => key.includes(':recovery:')).map(([, value]) => JSON.parse(value));
    expect(backups).toHaveLength(2);
    expect(backups.map((backup) => backup.value)).toContainEqual(payload('local'));
    expect(backups.map((backup) => backup.value)).toContainEqual(remote('server', 3));
    expect(store.getSnapshot()).toMatchObject({ payload: payload(choice === 'local' ? 'local' : 'server'), dirty: choice === 'local', revision: 3, conflict: null });
  });

  it('requires another review when the server changes during conflict resolution', async () => {
    const api = transport();
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    edit(store, 'local');
    api.read.mockResolvedValueOnce(remote('server', 3)).mockResolvedValueOnce(remote('new server', 4));
    await store.load();
    expect(await store.resolveConflict('remote')).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ payload: payload('local'), dirty: true, conflict: remote('new server', 4) });
  });

  it('preserves the newest local edit when a failed save discovers another writer', async () => {
    const api = transport(); const { storage } = memoryStorage();
    const save = deferred<{ revision: number; updatedAt: string }>();
    api.read.mockResolvedValueOnce(remote('base', 1)).mockResolvedValueOnce(remote('another writer', 2));
    api.save.mockReturnValue(save.promise);
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load(); edit(store, 'first');
    const flushing = store.flush(); edit(store, 'newest local');
    save.reject(new Error('revision conflict'));
    expect(await flushing).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ payload: payload('newest local'), dirty: true, conflict: remote('another writer', 2), revision: 1 });
    expect(new QuarterlyDraftStore(identity, api, storage).getSnapshot()).toMatchObject({ payload: payload('newest local'), dirty: true });
    expect(await store.flush()).toBe(false);
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('recovers an acknowledged commit whose response was lost without resending it', async () => {
    const api = transport();
    api.read.mockResolvedValueOnce(null).mockResolvedValueOnce(remote('saved', 1));
    api.save.mockRejectedValue(new Error('response lost'));
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'saved');
    expect(await store.flush()).toBe(true);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toMatchObject({ revision: 1, dirty: false, saving: false, error: null });
  });

  it('drains a newer edit after readback recovers a lost acknowledgement', async () => {
    const api = transport();
    const save = deferred<{ revision: number; updatedAt: string }>();
    api.read.mockResolvedValueOnce(null).mockResolvedValueOnce(remote('first', 1));
    api.save.mockReturnValueOnce(save.promise).mockResolvedValueOnce({ revision: 2, updatedAt: stamp });
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'first');
    const flushing = store.flush(); edit(store, 'latest');
    save.reject(new Error('response lost'));
    expect(await flushing).toBe(true);
    expect(api.save).toHaveBeenLastCalledWith(payload('latest'), 1);
    expect(store.getSnapshot()).toMatchObject({ revision: 2, dirty: false, payload: payload('latest') });
  });

  it.each([
    { revision: 0, updatedAt: stamp },
    { revision: 3, updatedAt: stamp },
    { revision: 1.5, updatedAt: stamp },
    { revision: 1, updatedAt: 'invalid' },
  ])('keeps work dirty for invalid save acknowledgement %j', async (ack) => {
    const api = transport(); api.save.mockResolvedValue(ack);
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'unsaved');
    expect(await store.flush()).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ dirty: true, revision: 0, payload: payload('unsaved'), saving: false });
  });

  it('quarantines a relabeled prior-quarter draft instead of treating it as current work', async () => {
    const api = transport();
    const old = { ...remote('last quarter', 6), periodConfirmed: false, updatedAt: '2026-09-01T00:00:00.000Z' };
    api.read.mockResolvedValue(old);
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ historical: old, revision: 6, dirty: false, loaded: true });
    expect(store.getSnapshot().payload).toEqual({ regular: {}, future: {} });
    edit(store, 'fresh'); api.save.mockResolvedValue({ revision: 7, updatedAt: stamp });
    expect(await store.flush()).toBe(true);
    expect(api.save).toHaveBeenCalledWith(payload('fresh'), 6);
  });

  it('removes a clean cached relabeled payload when the server proves it belongs to the prior quarter', async () => {
    const { storage } = memoryStorage();
    const oldStamp = '2026-09-01T00:00:00.000Z';
    cache(storage, false, Date.now(), { updatedAt: oldStamp });
    const api = transport();
    const old = { ...remote('cached', 1), periodConfirmed: false, updatedAt: oldStamp };
    api.read.mockResolvedValue(old);
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ historical: old, dirty: false });
    expect(store.getSnapshot().payload).toEqual({ regular: {}, future: {} });
    expect(new QuarterlyDraftStore(identity, api, storage).getSnapshot().payload).toEqual({ regular: {}, future: {} });
  });

  it('never acknowledges a failed save from a malformed readback revision', async () => {
    const api = transport();
    api.read.mockResolvedValueOnce(null).mockResolvedValueOnce(remote('unsaved', -1));
    api.save.mockRejectedValue(new Error('failed save'));
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'unsaved');
    expect(await store.flush()).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ dirty: true, revision: 0, payload: payload('unsaved') });
  });

  it('never expires unsynced work, even after a year', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(stamp));
    const { storage } = memoryStorage();
    cache(storage, true, Date.now() - 366 * 86400_000);
    expect(new QuarterlyDraftStore(identity, transport(), storage).getSnapshot()).toMatchObject({ dirty: true, payload: payload('cached') });
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('expires acknowledged copies after 30 days', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(stamp));
    const { storage } = memoryStorage(); cache(storage, false, Date.now() - 31 * 86400_000);
    expect(new QuarterlyDraftStore(identity, transport(), storage).getSnapshot().payload).toEqual({ regular: {}, future: {} });
    expect(storage.removeItem).toHaveBeenCalledWith(draftCacheKey(identity));
  });

  it('reports quota failure without discarding the in-memory edit or preventing cloud save', async () => {
    const { storage } = memoryStorage();
    vi.mocked(storage.setItem).mockImplementation(() => { throw new Error('QuotaExceededError'); });
    const store = new QuarterlyDraftStore(identity, transport(), storage);
    await store.load(); edit(store, 'keep me');
    expect(store.getSnapshot()).toMatchObject({ dirty: true, payload: payload('keep me') });
    expect(store.getSnapshot().localError).toBeTruthy();
    expect(await store.flush()).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ dirty: false, payload: payload('keep me') });
    expect(store.getSnapshot().localError).toBeTruthy();
  });

  it('refuses conflict replacement when recovery backups cannot be written', async () => {
    const { storage } = memoryStorage(); const api = transport();
    const store = new QuarterlyDraftStore(identity, api, storage); edit(store, 'local');
    api.read.mockResolvedValue(remote('server', 3)); await store.load();
    vi.mocked(storage.setItem).mockImplementation(() => { throw new Error('QuotaExceededError'); });
    expect(await store.resolveConflict('remote')).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ dirty: true, payload: payload('local'), conflict: remote('server', 3) });
    expect(store.getSnapshot().localError).toBeTruthy();
  });

  it('archives the other window shared cache before replacing it with a different local edit', () => {
    const { storage, values } = memoryStorage();
    const windowA = new QuarterlyDraftStore(identity, transport(), storage);
    const windowB = new QuarterlyDraftStore(identity, transport(), storage);
    edit(windowA, 'window A work');
    edit(windowB, 'window B work');
    expect(new QuarterlyDraftStore(identity, transport(), storage).getSnapshot().payload).toEqual(payload('window B work'));
    const archives = [...values.entries()].filter(([key]) => key.includes(':other-window:')).map(([, value]) => JSON.parse(value));
    expect(archives).toHaveLength(1);
    expect(archives[0].value).toMatchObject({ dirty: true, payload: payload('window A work') });
    expect(windowA.getSnapshot().payload).toEqual(payload('window A work'));
  });

  it('does not overwrite another window cache when quota prevents its recovery archive', () => {
    const { storage } = memoryStorage();
    const windowA = new QuarterlyDraftStore(identity, transport(), storage);
    const windowB = new QuarterlyDraftStore(identity, transport(), storage);
    edit(windowA, 'window A work');
    const existing = storage.getItem(draftCacheKey(identity));
    const setItem = storage.setItem;
    storage.setItem = vi.fn((key, value) => {
      if (key.includes(':recovery:')) throw new Error('QuotaExceededError');
      setItem(key, value);
    });
    edit(windowB, 'window B work');
    expect(storage.getItem(draftCacheKey(identity))).toBe(existing);
    expect(windowB.getSnapshot()).toMatchObject({ dirty: true, payload: payload('window B work') });
    expect(windowB.getSnapshot().localError).toBeTruthy();
    expect(storage.setItem).not.toHaveBeenCalledWith(draftCacheKey(identity), expect.any(String));
  });

  it.each([null, {}, { old: 'unknown' }, { regular: ['bad'] }, { future: {}, regular: 0 },
    { regular: { 甲: 'text' } }, { future: { 甲: false } }, { regular: {}, acknowledgedOverrideIds: [] },
    { regular: { 甲: { qRemark: { invalid: true } } } }])('拒绝损坏的恢复内容，不能当作空白或伪造行 %#', raw => {
    expect(() => recoverQuarterlyPayload(raw)).toThrow(InvalidDraftPayloadError);
  });

  it.each(['regular', 'future'] as const)('兼容旧版单侧 %s 的本机副本与云端稀疏删除标记', kind => {
    const { storage } = memoryStorage();
    const rows = { 甲: { qQuote: 0, qRemark: '保留' } };
    const full = { regular: {}, future: {}, [kind]: rows };
    cache(storage, true, Date.now(), { payload: { [kind]: rows }, updatedAt: { invalid: true } });
    expect(new QuarterlyDraftStore(identity, transport(), storage).getSnapshot()).toMatchObject({
      dirty: true, payload: full, updatedAt: null,
    });
    expect(recoverQuarterlyPayload({ [kind]: { 甲: { ...rows.甲, qOwner: null }, 乙: null },
      acknowledgedOverrideIds: { 甲: '确认', 乙: null } })).toEqual({ ...full, acknowledgedOverrideIds: { 甲: '确认' } });
  });

  it('禁用本机存储时空白编辑区仍可恢复，有输入后拒绝覆盖', async () => {
    const store = new QuarterlyDraftStore(identity, transport(), null);
    await store.load();
    expect(store.replaceFromFormal(payload('首份'))).toBe(true);
    edit(store, '最新输入');
    expect(store.replaceFromFormal(payload('后到的旧稿'))).toBe(false);
    expect(store.getSnapshot().payload).toEqual(payload('最新输入'));
  });

  it('单分类清理不能清掉其他窗口后来暂存的唯一副本', async () => {
    const { storage } = memoryStorage();
    const first = new QuarterlyDraftStore(identity, transport(), storage);
    await first.load();
    const second = new QuarterlyDraftStore(identity, transport(), storage);
    edit(second, '新输入');
    expect(first.clearAcknowledgedLocalCopy()).toBe(false);
    expect(new QuarterlyDraftStore(identity, transport(), storage).getSnapshot()).toMatchObject({
      dirty: true, payload: payload('新输入'),
    });
  });

  it.each([true, false])('存储不可用，保存回执丢失后核对重排的 JSONB，内容一致 %s', async same => {
    const api = transport();
    const store = new QuarterlyDraftStore(identity, api, null);
    await store.load();
    store.edit('regular', '甲', 'qQuote', '100');
    store.edit('regular', '甲', 'qFace', '90');
    store.acknowledgeOverride('regular', '甲', '已核对');
    api.save.mockRejectedValueOnce(new Error('回执丢失'));
    api.read.mockResolvedValueOnce({ ...remote(''), payload: {
      acknowledgedOverrideIds: { 甲: '已核对' }, future: {},
      regular: { 甲: { qFace: same ? '90' : '89', qQuote: '100' } },
    } });
    expect(await store.flush()).toBe(same);
    expect(Boolean(store.getSnapshot().conflict)).toBe(!same);
    expect(store.getSnapshot().payload.regular.甲.qFace).toBe('90');
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('does not clear unsynced work on cleanup', () => {
    const { storage } = memoryStorage(); const store = new QuarterlyDraftStore(identity, transport(), storage);
    edit(store, 'unsynced'); expect(store.clearAcknowledgedLocalCopy()).toBe(false);
    expect(storage.removeItem).not.toHaveBeenCalled();
  });
  it('requires explicit resolution when a previously acknowledged server row has been deleted', async () => {
    const { storage, values } = memoryStorage(); cache(storage, true, Date.now());
    const api = transport(); api.read.mockResolvedValue(null);
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ remoteMissing: true, dirty: true, revision: 1, payload: payload('cached') });
    expect(await store.flush()).toBe(false); expect(api.save).not.toHaveBeenCalled();
    expect(store.clearAcknowledgedLocalCopy()).toBe(false);
    expect(await store.resolveConflict('local')).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ remoteMissing: false, dirty: true, revision: 0, payload: payload('cached') });
    expect(await store.flush()).toBe(true);
    expect(api.save).toHaveBeenCalledExactlyOnceWith(payload('cached'), 0);
    const backups = [...values.entries()].filter(([key]) => key.includes(':recovery:')).map(([, value]) => JSON.parse(value).value);
    expect(backups).toContainEqual(payload('cached')); expect(backups).toContain(null);
  });

  it('keeps explicitly confirmed future-quarter input saved before calendar quarter start on reload', async () => {
    const nextIdentity = { ...identity, year: 2027, quarter: 1 };
    const earlyStamp = '2026-12-15T00:00:00.000Z';
    const { storage } = memoryStorage(); const api = transport();
    api.save.mockResolvedValue({ revision: 1, updatedAt: earlyStamp });
    const store = new QuarterlyDraftStore(nextIdentity, api, storage);
    await store.load(); edit(store, 'early new-quarter work');
    expect(await store.flush()).toBe(true);
    const confirmed = { payload: payload('early new-quarter work'), revision: 1, updatedAt: earlyStamp, year: 2027, quarter: 1, periodConfirmed: true };
    api.read.mockResolvedValue(confirmed);
    const restarted = new QuarterlyDraftStore(nextIdentity, api, storage);
    await restarted.load();
    expect(restarted.getSnapshot()).toMatchObject({ revision: 1, dirty: false, historical: null });
    expect(restarted.getSnapshot().payload).toEqual(payload('early new-quarter work'));
  });

  it('accepts only a marker matching the exact server revision and row period', () => {
    const raw = { ...packDraft(payload('marked')), __quarterly_meta__: { version: 2, year: 2026, quarter: 4, revision: 7 } };
    expect(hasConfirmedDraftPeriod(raw, 7, 2026, 4)).toBe(true);
    expect(hasConfirmedDraftPeriod(raw, 8, 2026, 4)).toBe(false); // An old client changed the row.
    expect(hasConfirmedDraftPeriod(raw, 7, 2027, 1)).toBe(false); // A rollover relabeled the row.
    expect(hasConfirmedDraftPeriod(raw, 7, 2026, 3)).toBe(false);
    expect(hasConfirmedDraftPeriod({ ...raw, __quarterly_meta__: { version: 1, year: 2026, quarter: 4, revision: 7 } }, 7, 2026, 4)).toBe(false);
    expect(hasConfirmedDraftPeriod(packDraft(payload('unmarked')), 7, 2026, 4)).toBe(false);
  });

  it('strips reserved confirmation metadata without dropping regular or future draft values', () => {
    const original = { regular: { 'synthetic-building': { qQuote: '0' } }, future: { 'synthetic-future': { qQuote: '200' } } };
    const raw = { ...packDraft(original), __quarterly_meta__: { version: 2, year: 2026, quarter: 4, revision: 7 } };
    expect(unpackDraft(raw)).toEqual(original);
    expect(packDraft(unpackDraft(raw))).not.toHaveProperty('__quarterly_meta__');
  });

  it('keeps a recently updated unconfirmed legacy draft as a visible reference instead of trusting its timestamp', async () => {
    const api = transport();
    const legacy = { ...remote('recent but unconfirmed', 3), periodConfirmed: false };
    api.read.mockResolvedValue(legacy);
    const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load();
    expect(store.getSnapshot().payload).toEqual({ regular: {}, future: {} });
    expect(store.getSnapshot()).toMatchObject({ historical: legacy, revision: 3, dirty: false });
    expect(await store.flush()).toBe(true);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('preserves one deterministic unconfirmed reference across normal edits, v2 save, and restart', async () => {
    const { storage, values } = memoryStorage(); const api = transport();
    const legacy = { ...remote('legacy reference', 3), periodConfirmed: false };
    api.read.mockResolvedValue(legacy);
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load(); await store.load();
    const referenceKey = `${draftCacheKey(identity)}:reference:2026:Q4:r3`;
    const reference = storage.getItem(referenceKey);
    expect(JSON.parse(reference!).value).toEqual(legacy);
    expect([...values.keys()].filter((key) => key.includes(':reference:'))).toEqual([referenceKey]);
    edit(store, 'new work'); api.save.mockResolvedValue({ revision: 4, updatedAt: stamp });
    expect(await store.flush()).toBe(true);
    api.read.mockResolvedValue(remote('new work', 4));
    const restarted = new QuarterlyDraftStore(identity, api, storage); await restarted.load();
    expect(restarted.getSnapshot().payload).toEqual(payload('new work'));
    expect(storage.getItem(referenceKey)).toBe(reference);
    expect([...values.keys()].filter((key) => key.includes(':reference:'))).toEqual([referenceKey]);
  });

  it('surfaces a reference archive quota warning while still allowing an acknowledged cloud save', async () => {
    const { storage } = memoryStorage(); const setItem = storage.setItem;
    storage.setItem = vi.fn((key, value) => { if (key.includes(':reference:')) throw new Error('quota'); setItem(key, value); });
    const api = transport(); api.read.mockResolvedValue({ ...remote('legacy reference', 3), periodConfirmed: false });
    const store = new QuarterlyDraftStore(identity, api, storage); await store.load();
    expect(store.getSnapshot().localError).toBeTruthy();
    expect(store.getSnapshot().historical?.payload).toEqual(payload('legacy reference'));
    edit(store, 'new work'); api.save.mockResolvedValue({ revision: 4, updatedAt: stamp });
    expect(await store.flush()).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ dirty: false, revision: 4, payload: payload('new work') });
  });

  it('loads a revision-zero legacy draft as reference, then explicitly restores and saves with revision zero', async () => {
    const { storage } = memoryStorage(); const api = transport();
    const legacy = { ...remote('legacy zero', 0), periodConfirmed: false };
    api.read.mockResolvedValue(legacy);
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ loaded: true, revision: 0, historical: legacy, error: null, dirty: false });
    expect(store.getSnapshot().payload).toEqual({ regular: {}, future: {} });
    expect(JSON.parse(storage.getItem(`${draftCacheKey(identity)}:reference:2026:Q4:r0`)!).value).toEqual(legacy);
    expect(api.save).not.toHaveBeenCalled();
    const restarted = new QuarterlyDraftStore(identity, api, storage); await restarted.load();
    expect(restarted.getSnapshot()).toMatchObject({ loaded: true, revision: 0, historical: legacy, error: null });
    expect(restarted.replaceFromFormal(legacy.payload)).toBe(true);
    expect(await restarted.flush()).toBe(true);
    expect(api.save).toHaveBeenCalledExactlyOnceWith(legacy.payload, 0);
    api.read.mockResolvedValue(remote('legacy zero', 1));
    const saved = new QuarterlyDraftStore(identity, api, storage); await saved.load();
    expect(saved.getSnapshot()).toMatchObject({ loaded: true, revision: 1, payload: legacy.payload, dirty: false, error: null });
    expect(JSON.parse(storage.getItem(`${draftCacheKey(identity)}:reference:2026:Q4:r0`)!).value).toEqual(legacy);
  });

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid remote revision %s without losing local edits', async (revision) => {
    const api = transport(); const { storage } = memoryStorage();
    api.read.mockResolvedValue({ ...remote('invalid server', revision), periodConfirmed: false });
    const store = new QuarterlyDraftStore(identity, api, storage); edit(store, 'unsynced');
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ loaded: false, dirty: true, payload: payload('unsynced') });
    expect(store.getSnapshot().error).toContain('云端草稿读取失败');
    expect(await store.flush()).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
  });

});


describe('malformed draft quarantine', () => {
  const malformed = { 'synthetic-building': null, __quarterly_meta__: { version: 2, revision: 0 } };
  it('preserves raw invalid remote JSON while allowing separate local editing and safe reload', async () => {
    const { storage } = memoryStorage(); const api = transport();
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load(); edit(store, 'local retained');
    const cached = storage.getItem(draftCacheKey(identity));
    api.read.mockRejectedValue(new InvalidDraftPayloadError(malformed));
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ loaded: false, dirty: true, quarantined: { raw: malformed }, payload: payload('local retained') });
    expect(storage.getItem(draftCacheKey(identity))).toBe(cached);
    edit(store, 'new independent edit');
    expect(store.replaceFromFormal(payload('must not restore'))).toBe(false);
    expect(await store.flush()).toBe(false);
    expect(await store.resolveConflict('remote')).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
    expect(store.getSnapshot().payload).toEqual(payload('new independent edit'));
    expect(JSON.parse(JSON.stringify(store.getSnapshot())).quarantined.raw).toEqual(malformed);
    api.read.mockResolvedValue(null); await store.load();
    expect(store.getSnapshot().quarantined).toBeUndefined();
    expect(await store.flush()).toBe(true);
    expect(api.save).toHaveBeenCalledExactlyOnceWith(payload('new independent edit'), 0);
  });
  it('quarantines malformed failed-save readback and stops subsequent retries', async () => {
    const api = transport(); const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'retained');
    api.save.mockRejectedValue(new Error('timeout'));
    api.read.mockRejectedValue(new InvalidDraftPayloadError(malformed));
    expect(await store.flush()).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ quarantined: { raw: malformed }, dirty: true, saving: false });
    expect(await store.flush()).toBe(false); expect(api.save).toHaveBeenCalledTimes(1);
  });
  it('quarantines malformed conflict rereads before adopting or restoring any version', async () => {
    const api = transport(); const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'retained'); api.read.mockResolvedValue(remote('other', 2)); await store.load();
    api.read.mockRejectedValue(new InvalidDraftPayloadError(malformed));
    expect(await store.resolveConflict('local')).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ quarantined: { raw: malformed }, payload: payload('retained') });
    expect(api.save).not.toHaveBeenCalled();
  });
  it.each([{ 'a': null }, { 'a': [] }, { 'a': { qQuote: {} } }, { __futureSupply__: { 'future': null } }, []])('rejects malformed shape %# without changing the raw object', (raw) => {
    const before = JSON.stringify(raw);
    expect(() => unpackDraft(raw)).toThrow(InvalidDraftPayloadError);
    expect(JSON.stringify(raw)).toBe(before);
  });
  it('keeps scalar zero, null fields and unconfirmed metadata intact', () => {
    const row = { qQuote: 0, qFree: '0', qRemark: null };
    expect(unpackDraft({ a: row, __quarterly_meta__: null, __futureSupply__: { future: row } })).toEqual({ regular: { a: row }, future: { future: row } });
    expect(unpackDraft(null)).toEqual({ regular: {}, future: {} });
  });
});

describe('quarantine during an in-flight save', () => {
  it.each([false, true])('keeps the first acknowledgement but never drains newer edits or clears quarantine, newerEdit=%s', async (newerEdit) => {
    const api = transport(); const { storage } = memoryStorage();
    const pending = deferred<{ revision: number; updatedAt: string }>();
    api.save.mockReturnValueOnce(pending.promise);
    const store = new QuarterlyDraftStore(identity, api, storage);
    await store.load(); edit(store, 'first submitted snapshot');
    const saving = store.flush();
    if (newerEdit) edit(store, 'newer retained edit');
    const malformed = { 'synthetic-building': null };
    api.read.mockRejectedValue(new InvalidDraftPayloadError(malformed));
    await store.load();
    pending.resolve({ revision: 1, updatedAt: stamp });
    expect(await saving).toBe(false);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toMatchObject({ revision: 1, dirty: newerEdit, saving: false, quarantined: { raw: malformed }, payload: payload(newerEdit ? 'newer retained edit' : 'first submitted snapshot') });
    expect(store.getSnapshot().error).toContain('格式异常');
    expect(store.clearAcknowledgedLocalCopy()).toBe(false);
    expect(await store.flush()).toBe(false);
    expect(api.save).toHaveBeenCalledTimes(1);
  });
});

describe('quarantine during an in-flight conflict reread', () => {
  it('does not replace edits or clear the warning when another read quarantines first', async () => {
    const api = transport(); const store = new QuarterlyDraftStore(identity, api, memoryStorage().storage);
    await store.load(); edit(store, 'retained local edit');
    api.read.mockResolvedValue(remote('conflicting remote', 2)); await store.load();
    const pending = deferred<RemoteDraft | null>(); api.read.mockReturnValueOnce(pending.promise);
    const resolving = store.resolveConflict('remote');
    const malformed = { 'synthetic-building': null };
    api.read.mockRejectedValue(new InvalidDraftPayloadError(malformed)); await store.load();
    pending.resolve(remote('conflicting remote', 2));
    expect(await resolving).toBe(false);
    expect(store.getSnapshot()).toMatchObject({ payload: payload('retained local edit'), dirty: true, quarantined: { raw: malformed } });
    expect(store.getSnapshot().error).toContain('格式异常');
    expect(api.save).not.toHaveBeenCalled();
  });
});
