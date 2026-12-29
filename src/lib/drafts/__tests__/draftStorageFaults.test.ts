import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { draftIdentity, draftKey } from '../identity';
import { coordinateDraft } from '../crossTab';
import { IndexedDraftStore, DRAFT_DATABASE } from '../localStore';
import { pendingOperation } from '../outbox';
import { draftTransaction, openDraftStorage } from '../indexedDb';

const first = draftIdentity(crypto.randomUUID(), 'update', 'quarter:one');
const second = draftIdentity(first.owner_id, 'update', 'quarter:two');

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(['blocked', 'noEvent'])('IndexedDB 打开 %s 会终止等待并关闭迟到连接', async failure => {
  vi.useFakeTimers();
  const close = vi.fn();
  const request = { result: { close } } as unknown as IDBOpenDBRequest;
  const result = expect(openDraftStorage(request)).rejects.toThrow('DRAFT_STORAGE_BLOCKED');
  if (failure === 'blocked') request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent);
  else await vi.advanceTimersByTimeAsync(800);
  await result;
  request.onsuccess?.(new Event('success'));
  expect(close).toHaveBeenCalledOnce();
});

it('没有结束事件的 IndexedDB 事务会被中止，不再阻塞后续输入', async () => {
  vi.useFakeTimers();
  const abort = vi.fn();
  const result = expect(draftTransaction({ abort } as unknown as IDBTransaction, () => {})).rejects.toThrow('DRAFT_STORAGE_TIMEOUT');
  await vi.advanceTimersByTimeAsync(2000);
  await result;
  expect(abort).toHaveBeenCalledOnce();
});

it('批量恢复跳过异常旧行，不改坏该行，其他待同步项仍可继续', async () => {
  const store = new IndexedDraftStore();
  await store.mutate(second, record => record.queue.push(pendingOperation({ notes: '可恢复' }, 'tab', 0, 100)));
  const db = await openDraftStorage(indexedDB.open(DRAFT_DATABASE, 2));
  const legacy = { key: draftKey(first), identity: first, updatedAt: 1, cloud: null, queue: [null] };
  const tx = db.transaction('workspace', 'readwrite');
  await draftTransaction<void>(tx, (resolve, reject) => {
    tx.objectStore('workspace').put(legacy);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  expect(await store.pending(first.owner_id)).toEqual([second]);
  const update = vi.fn();
  await expect(store.mutate(first, update)).rejects.toThrow('DRAFT_STORAGE_INVALID');
  expect(update).not.toHaveBeenCalled();
  const original = db.transaction('workspace', 'readonly');
  const value = await draftTransaction(original, (resolve, reject) => {
    const read = original.objectStore('workspace').get(draftKey(first));
    original.oncomplete = () => resolve(read.result);
    original.onabort = () => reject(original.error);
  });
  expect(value).toEqual(legacy);
  db.close();
});

it('广播频道构造、发消息或关闭失败不能破坏编辑窗口', () => {
  const fail = () => { throw new DOMException('blocked', 'SecurityError'); };
  vi.stubGlobal('BroadcastChannel', class { constructor() { fail(); } });
  expect(coordinateDraft(first, vi.fn())).toBeNull();
  vi.stubGlobal('BroadcastChannel', class { postMessage = fail; close = fail; });
  const channel = coordinateDraft(first, vi.fn())!;
  expect(() => channel.notify()).not.toThrow();
  expect(() => channel.close()).not.toThrow();
});

it('升级对象仓时配额同步报错，拒绝本次打开并回滚升级，不冒泡到页面', async () => {
  const abort = vi.fn();
  const error = new DOMException('full', 'QuotaExceededError');
  const request = {
    result: { objectStoreNames: { contains: () => false }, createObjectStore: () => { throw error; } },
    transaction: { abort },
  } as unknown as IDBOpenDBRequest;
  vi.stubGlobal('indexedDB', { open: () => request });
  const pending = expect(new IndexedDraftStore().read(first)).rejects.toBe(error);
  expect(() => request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)).not.toThrow();
  await pending;
  expect(abort).toHaveBeenCalledOnce();
});
