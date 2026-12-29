import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuarterlySubmissionAttempt, type QuarterlyBatch, type SubmissionReceipt } from './quarterlySubmissionAttempt';
import { draftCacheKey, type DraftIdentity, type DraftStorage } from './quarterlyDraftStore';

const identity: DraftIdentity = { userId: 'synthetic-user', year: 2026, quarter: 4, tab: 'GradeA' };
const batch = (quote = 100): QuarterlyBatch => ({ p_user_id: identity.userId, p_user_name: 'Synthetic Person', p_year: 2026, p_quarter: 4, p_tab: 'GradeA', p_regular_rows: [{ building_id: 'synthetic-building', asking_rent: quote }], p_future_rows: [{ future_supply_id: 'synthetic-future', asking_rent: quote }] });
const receipt: SubmissionReceipt = { regular_count: 1, future_count: 1, submitted_at: '2026-10-08T00:00:00.000Z' };
function memoryStorage() {
  const values = new Map<string, string>();
  const storage: DraftStorage = { get length() { return values.size; }, key: (index) => [...values.keys()][index] ?? null, getItem: vi.fn((key: string) => values.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { values.set(key, value); }), removeItem: vi.fn((key: string) => { values.delete(key); }) };
  return { storage, values };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('QuarterlySubmissionAttempt durable idempotency', () => {
  it('shares duplicate clicks as one in-flight request', async () => {
    const { storage } = memoryStorage(); const attempt = new QuarterlySubmissionAttempt(identity, storage);
    const pending = deferred<SubmissionReceipt>(); const send = vi.fn().mockReturnValue(pending.promise);
    const first = attempt.submit(batch(), send); const second = attempt.submit(batch(), send);
    expect(first).toBe(second); expect(send).toHaveBeenCalledTimes(1);
    pending.resolve(receipt); expect(await second).toEqual(receipt); expect(attempt.hasPending()).toBe(false);
  });

  it('retries the exact frozen payload and request ID after timeout and reload', async () => {
    const { storage } = memoryStorage(); const original = batch();
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    const send = vi.fn().mockRejectedValue(new Error('timeout'));
    await expect(attempt.submit(original, send)).rejects.toThrow('timeout');
    const [sentBatch, requestId] = send.mock.calls[0];
    original.p_regular_rows[0].asking_rent = 999;
    expect(sentBatch).toEqual(batch()); expect(attempt.hasPending()).toBe(true);
    const restarted = new QuarterlySubmissionAttempt(identity, storage);
    const retry = vi.fn().mockResolvedValue(receipt);
    expect(restarted.getPendingBatch()).toEqual(batch());
    expect(await restarted.submit(batch(500), retry)).toEqual(receipt);
    expect(retry).toHaveBeenCalledExactlyOnceWith(batch(), requestId);
  });

  it('never creates a request when verifying without an unresolved attempt', async () => {
    const { storage, values } = memoryStorage();
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    const send = vi.fn();
    await expect(attempt.submit(null, send)).rejects.toThrow('没有待核验的提交');
    expect(send).not.toHaveBeenCalled();
    expect(values.size).toBe(0);
  });

  it('uses the matching receipt if another tab verifies the pending request first', async () => {
    const { storage } = memoryStorage();
    const send = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(receipt);
    const original = new QuarterlySubmissionAttempt(identity, storage);
    await expect(original.submit(batch(), send)).rejects.toThrow('timeout');
    const otherTab = new QuarterlySubmissionAttempt(identity, storage);
    await expect(otherTab.submit(null, send)).resolves.toEqual(receipt);
    await expect(original.submit(null, send)).resolves.toEqual(receipt);
    expect(send.mock.calls).toHaveLength(2);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it.each([{ ...identity, userId: 'synthetic-other' }, { ...identity, tab: 'BP' }, { ...identity, quarter: 3 }, { ...identity, year: 2025 }])('isolates pending attempts from %j', async (other) => {
    const { storage } = memoryStorage(); const send = vi.fn().mockRejectedValue(new Error('timeout'));
    await expect(new QuarterlySubmissionAttempt(identity, storage).submit(batch(), send)).rejects.toThrow();
    const isolated = new QuarterlySubmissionAttempt(other, storage);
    expect(isolated.hasPending()).toBe(false); expect(isolated.getPendingBatch()).toBeNull();
  });

  it.each([
    { ...receipt, regular_count: 0 }, { ...receipt, future_count: 2 },
    { ...receipt, submitted_at: 'invalid' }, { ...receipt, regular_count: '1' },
  ])('requires a matching valid acknowledgement %j', async (invalid) => {
    const { storage } = memoryStorage(); const attempt = new QuarterlySubmissionAttempt(identity, storage);
    const send = vi.fn().mockResolvedValueOnce(invalid).mockResolvedValueOnce(receipt);
    await expect(attempt.submit(batch(), send)).rejects.toThrow('回执');
    expect(attempt.hasPending()).toBe(true);
    await expect(attempt.submit(batch(), send)).resolves.toEqual(receipt);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it.each(['disabled','quota','read-error'])('uses a stable in-memory request ID when storage is %s', async failure => {
    const { storage } = memoryStorage();
    if (failure === 'quota') vi.mocked(storage.setItem).mockImplementation(() => { throw new Error('quota'); });
    if (failure === 'read-error') vi.mocked(storage.getItem).mockImplementation(() => { throw new Error('blocked'); });
    const send = vi.fn().mockRejectedValueOnce(Error('timeout')).mockResolvedValue(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, failure === 'disabled' ? null : storage);
    await expect(attempt.submit(batch(), send)).rejects.toThrow('timeout');
    expect(attempt.hasPending()).toBe(true);
    await expect(attempt.submit(null, send)).resolves.toEqual(receipt);
    await expect(attempt.submit(batch(), send)).resolves.toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it.each([{}, {...receipt, submitted_at:'2026-02-31T12:00:00Z'}, {...receipt,p_user_id:'other'}, {...receipt, regular_count:2}, {...receipt, submitted_at:'bad-date'}, {...receipt, submitted_at:7}])(
    're-verifies a damaged cached receipt without issuing another ID %j',async broken => {
      const { storage } = memoryStorage();
      const key = draftCacheKey(identity) + ':submission';
      storage.setItem(key, '{');
      storage.setItem(key + ':request:bad', 'null');
      const id = crypto.randomUUID();
      storage.setItem(key + ':request:' + id, JSON.stringify({requestId:id, batch:batch(),receipt:broken}));
      const attempt = new QuarterlySubmissionAttempt(identity,storage);
      const send = vi.fn().mockResolvedValue(receipt);
      expect(attempt.hasPending()).toBe(true);
      expect(await attempt.submitWithOutcome(batch(111),send)).toEqual({receipt,reused:false});
      expect(send).toHaveBeenCalledExactlyOnceWith(batch(),id);
      expect(storage.getItem(key)).toBe('{');
    });

  it.each(['throws','denied','hangs'])('degrades safely when browser lock access %s', async failure => {
    let delayed: (()=>Promise<unknown>) | undefined;
    vi.stubGlobal('navigator',{get locks(){
      if (failure==='throws') throw new Error('blocked');
      return {request:(_key:string,callback:()=>Promise<unknown>)=>{
        if (failure==='denied') return Promise.reject(new Error('denied'));
        delayed=callback;
        return new Promise<never>(()=>{});
      }};
    }});
    const send=vi.fn().mockResolvedValue(receipt);
    expect(await new QuarterlySubmissionAttempt(identity,null).submit(batch(),send)).toEqual(receipt);
    await delayed?.();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('returns the stored receipt for identical repeats before and after reload', async () => {
    const { storage } = memoryStorage(); const send = vi.fn().mockResolvedValue(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    await attempt.submit(batch(), send);
    expect(await attempt.submit(batch(), send)).toEqual(receipt);
    expect(await new QuarterlySubmissionAttempt(identity, storage).submit(batch(), send)).toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('clearing acknowledged master edits reuses the receipt, changing the quote submits again', async () => {
    const { storage } = memoryStorage();
    const send = vi.fn().mockResolvedValue(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    const edited = batch();
    Object.assign(edited.p_regular_rows[0], { owner: '新业主', owner_edited: true });
    await attempt.submit(edited, send);
    edited.p_regular_rows[0].owner_edited = false;
    expect((await attempt.submitWithOutcome(edited, send)).reused).toBe(true);
    edited.p_regular_rows[0].asking_rent = 101;
    expect((await attempt.submitWithOutcome(edited, send)).reused).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].p_regular_rows[0].owner_edited).toBe(true);
  });

  it('finishes the unresolved old batch before allowing new edits as a new request', async () => {
    const { storage } = memoryStorage(); const send = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    await expect(attempt.submit(batch(), send)).rejects.toThrow('timeout');
    await attempt.submit(batch(200), send);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    await attempt.submit(batch(200), send);
    expect(send.mock.calls[2][0]).toEqual(batch(200));
    expect(send.mock.calls[2][1]).not.toBe(send.mock.calls[0][1]);
  });

  it('keeps the same request ID after receipt persistence fails and the page reloads', async () => {
    const { storage } = memoryStorage(); const set = storage.setItem;
    storage.setItem = (key, value) => { if (JSON.parse(value).receipt) throw new Error('quota'); set(key, value); };
    const send = vi.fn().mockResolvedValue(receipt);
    await new QuarterlySubmissionAttempt(identity, storage).submit(batch(), send);
    const restarted = new QuarterlySubmissionAttempt(identity, storage);
    expect(restarted.hasPending()).toBe(true);
    await restarted.submit(batch(), send);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it.each([{requestId:'broken', batch:batch()}, {requestId:crypto.randomUUID(), batch:{...batch(), p_user_name:null}}])(
    'isolates a legacy request that cannot be sent to the deployed RPC %#', async record => {
      const {storage}=memoryStorage();
      const key=draftCacheKey(identity)+':submission';
      storage.setItem(key,JSON.stringify(record));
      const attempt=new QuarterlySubmissionAttempt(identity,storage);
      expect(attempt.hasPending()).toBe(false);
      const send=vi.fn().mockResolvedValue(receipt);
      await attempt.submit(batch(411),send);
      expect(send).toHaveBeenCalledExactlyOnceWith(batch(411),expect.any(String));
      expect(storage.getItem(key)).toEqual(JSON.stringify(record));
    });

  it('limits old arguments and asks the server to settle contradictory local state',async()=>{
    const {storage}=memoryStorage();
    const id=crypto.randomUUID();
    const rejected={code:'22023',message:'submission_request_payload_mismatch'};
    storage.setItem(draftCacheKey(identity)+':submission',JSON.stringify({
      requestId:id,batch:{...batch(),obsolete:true},receipt,rejected,
    }));
    const attempt=new QuarterlySubmissionAttempt(identity,storage);
    expect(attempt.hasPending()).toBe(true);
    const send=vi.fn().mockRejectedValueOnce(rejected).mockResolvedValue(receipt);
    await expect(attempt.submit(null,send)).rejects.toEqual(rejected);
    expect(send).toHaveBeenCalledExactlyOnceWith(batch(),id);
    expect(attempt.hasPending()).toBe(false);
    await attempt.submit(batch(333),send);
    expect(send.mock.calls[1][0]).toEqual(batch(333));
    expect(send.mock.calls[1][1]).not.toEqual(id);
  });

  it('isolates a cross-account cached record and sends only current input', async () => {
    const { storage } = memoryStorage();
    storage.setItem(`${draftCacheKey(identity)}:submission`, JSON.stringify({ requestId: 'synthetic-request', batch: { ...batch(), p_user_id: 'other-account' } }));
    const attempt = new QuarterlySubmissionAttempt(identity,storage);
    expect(attempt.hasPending()).toBe(false);
    const send=vi.fn().mockResolvedValue(receipt);
    await attempt.submit(batch(111),send);
    expect(send).toHaveBeenCalledExactlyOnceWith(batch(111),expect.any(String));
  });
  it('keeps a terminal SQL rejection record and sends corrected edits with a new request ID', async () => {
    const { storage, values } = memoryStorage();
    const failure = { code: '22023', message: 'invalid_submission_numeric_range:asking_rent' };
    const send = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(receipt);
    const first = new QuarterlySubmissionAttempt(identity, storage);
    await expect(first.submit(batch(-100), send)).rejects.toEqual(failure);
    expect(first.hasPending()).toBe(false);
    const rejectedId = send.mock.calls[0][1];
    const restarted = new QuarterlySubmissionAttempt(identity, storage);
    expect(restarted.hasPending()).toBe(false);
    await restarted.submit(batch(100), send);
    const acceptedId = send.mock.calls[1][1];
    expect(acceptedId).not.toBe(rejectedId);
    const prefix = `${draftCacheKey(identity)}:submission:request:`;
    expect(JSON.parse(values.get(`${prefix}${rejectedId}`)!)).toMatchObject({ requestId: rejectedId, batch: batch(-100), rejected: failure });
    expect(JSON.parse(values.get(`${prefix}${acceptedId}`)!)).toMatchObject({ requestId: acceptedId, batch: batch(100), receipt });
  });

  it('refreshes a shared pending pointer across concurrently active instances without changing its payload or ID', async () => {
    const { storage, values } = memoryStorage();
    const first = new QuarterlySubmissionAttempt(identity, storage);
    const second = new QuarterlySubmissionAttempt(identity, storage);
    const pending = deferred<SubmissionReceipt>();
    const sendA = vi.fn().mockReturnValue(pending.promise);
    const sendB = vi.fn().mockResolvedValue(receipt);
    const original = first.submit(batch(100), sendA);
    await second.submit(batch(200), sendB);
    expect(sendB.mock.calls[0]).toEqual(sendA.mock.calls[0]);
    pending.resolve(receipt); await original;
    expect([...values.keys()].filter((key) => key.includes(':request:'))).toHaveLength(1);
    const restarted = new QuarterlySubmissionAttempt(identity, storage);
    const sendAfterReload = vi.fn();
    expect(await restarted.submit(batch(100), sendAfterReload)).toEqual(receipt);
    expect(sendAfterReload).not.toHaveBeenCalled();
  });

  it('discovers and reconciles every immutable pending request even after the shared pointer was overwritten', async () => {
    const { storage, values } = memoryStorage();
    const key = `${draftCacheKey(identity)}:submission`;
    const first = { requestId: crypto.randomUUID(), batch: batch(100) };
    const second = { requestId: crypto.randomUUID(), batch: batch(200) };
    storage.setItem(`${key}:request:${first.requestId}`, JSON.stringify(first));
    storage.setItem(`${key}:request:${second.requestId}`, JSON.stringify(second));
    storage.setItem(key, JSON.stringify(second));
    const send = vi.fn().mockResolvedValue(receipt);
    const firstReload = new QuarterlySubmissionAttempt(identity, storage);
    await firstReload.submit(batch(999), send);
    expect(send).toHaveBeenNthCalledWith(1, batch(100), first.requestId);
    const secondReload = new QuarterlySubmissionAttempt(identity, storage);
    expect(secondReload.hasPending()).toBe(true);
    await secondReload.submit(batch(999), send);
    expect(send).toHaveBeenNthCalledWith(2, batch(200), second.requestId);
    expect(JSON.parse(values.get(`${key}:request:${first.requestId}`)!)).toMatchObject({ ...first, receipt });
    expect(JSON.parse(values.get(`${key}:request:${second.requestId}`)!)).toMatchObject({ ...second, receipt });
  });

  it.each(['regular_submission_assignment_or_category_mismatch', 'future_submission_assignment_or_category_mismatch'])('allows a corrected request after the explicitly terminal 42501 %s', async (message) => {
    const { storage, values } = memoryStorage();
    const failure = { code: '42501', message };
    const send = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    await expect(attempt.submit(batch(100), send)).rejects.toEqual(failure);
    expect(attempt.hasPending()).toBe(false);
    const firstId = send.mock.calls[0][1];
    await new QuarterlySubmissionAttempt(identity, storage).submit(batch(200), send);
    expect(send.mock.calls[1][1]).not.toBe(firstId);
    expect(JSON.parse(values.get(`${draftCacheKey(identity)}:submission:request:${firstId}`)!)).toMatchObject({ rejected: failure, batch: batch(100) });
  });

  it.each([
    ['22023', 'quarterly_master_area_changed', false],
    ['22023', 'quarterly_master_area_changed_extra', true],
    ['XX000', 'quarterly_master_area_changed', true],
  ] as const)('only retires an exact area rejection %s %s', async (code, message, pending) => {
    const { storage } = memoryStorage();
    const failure = { code, message };
    const send = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(receipt);
    await expect(new QuarterlySubmissionAttempt(identity, storage).submit(batch(), send)).rejects.toEqual(failure);
    const retry = new QuarterlySubmissionAttempt(identity, storage);
    expect(retry.hasPending()).toBe(pending);
    await retry.submit(batch(), send);
    expect(send.mock.calls[0][1] === send.mock.calls[1][1]).toBe(pending);
  });

  it('retains a generic authorization 42501 as unresolved and reuses its original request after reload', async () => {
    const { storage } = memoryStorage();
    const failure = { code: '42501', message: 'permission denied for table quarterly_submissions' };
    const send = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    await expect(attempt.submit(batch(100), send)).rejects.toEqual(failure);
    expect(attempt.hasPending()).toBe(true);
    await new QuarterlySubmissionAttempt(identity, storage).submit(batch(200), send);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it('uses browser-wide Web Locks to serialize duplicate requests from two controllers', async () => {
    const { storage } = memoryStorage();
    let tail = Promise.resolve();
    const request = vi.fn((_name: string, callback: () => Promise<unknown>) => {
      const result = tail.then(callback);
      tail = result.then(() => undefined, () => undefined);
      return result;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    const pending = deferred<SubmissionReceipt>();
    const send = vi.fn().mockReturnValue(pending.promise);
    const first = new QuarterlySubmissionAttempt(identity, storage);
    const second = new QuarterlySubmissionAttempt(identity, storage);
    const resultA = first.submit(batch(), send);
    const resultB = second.submit(batch(), send);
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
    pending.resolve(receipt);
    expect(await resultA).toEqual(receipt);
    expect(await resultB).toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0]).toBe(request.mock.calls[1][0]);
  });

  it('distinguishes a fresh server write from a reused cached receipt via submitWithOutcome', async () => {
    const { storage } = memoryStorage();
    const send = vi.fn().mockResolvedValue(receipt);
    const attempt = new QuarterlySubmissionAttempt(identity, storage);
    expect(await attempt.submitWithOutcome(batch(100), send)).toEqual({ receipt, reused: false });
    expect(await attempt.submitWithOutcome(batch(100), send)).toEqual({ receipt, reused: true });
    expect(await new QuarterlySubmissionAttempt(identity, storage).submitWithOutcome(batch(100), send)).toEqual({ receipt, reused: true });
    expect(await new QuarterlySubmissionAttempt(identity, storage).submitWithOutcome(batch(200), send)).toEqual({ receipt, reused: false });
    expect(send).toHaveBeenCalledTimes(2);
  });

});

it('重开并核验超时请求时，回执仍只绑定原先提交的私人草稿版本', async () => {
  const { storage } = memoryStorage();
  const pending = new QuarterlySubmissionAttempt(identity, storage);
  const first = { id: crypto.randomUUID(), version: 3 };
  const failed = vi.fn().mockRejectedValue(Error('timeout'));
  await expect(pending.submitWithOutcome(batch(222), failed, first)).rejects.toThrow('timeout');
  expect(pending.confirmedDraft()).toBeUndefined();
  const resume = new QuarterlySubmissionAttempt(identity, storage);
  const retry = vi.fn().mockResolvedValue(receipt);
  const newer = { ...first, version: 4 };
  await resume.submitWithOutcome(batch(444), retry, newer);
  expect(retry).toHaveBeenCalledExactlyOnceWith(batch(222), failed.mock.calls[0][1]);
  expect(resume.confirmedDraft()).toEqual(first);
  const restart = new QuarterlySubmissionAttempt(identity, storage);
  expect(restart.confirmedDraft()).toEqual(first);
  await restart.submitWithOutcome(batch(444), retry, newer);
  expect(restart.confirmedDraft()).toEqual(newer);
  expect(retry).toHaveBeenCalledTimes(2);
});
