// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { withCriticalAudit } from '../serverAudit';
import { withAuditedStackingDelivery } from '../pitch-shared/visual-data/stacking-delivery';
import type { PitchContext } from '../pitch-shared/data/store';
import { auditCoreResponse } from '../audit/coreEvents';

vi.mock('../pitch/visual-data/resolve', () => ({ resolveReferencedVisualMedia: async () => [] }));
const never = () => new Promise<never>(() => {});
const payload = { action_type: 'EXPORT_BACKUP' };
const delayed = (ms: number) => new Promise(resolve => setTimeout(() => resolve({ data: true, error: null }), ms));
const pins = [crypto.randomUUID(), crypto.randomUUID()].map(buildingId => ({
  id: crypto.randomUUID(), kind: 'stacking-plan', buildingIds: [buildingId], version: 1,
  versionHash: 'a'.repeat(64), contentHash: 'b'.repeat(64),
  origin: { type: 'stacking-snapshot', buildingId, selection: { towerIds: [crypto.randomUUID()] } },
}));

function fixture() {
  const insert = vi.fn<() => unknown>().mockResolvedValue({ error: null });
  const rpc = vi.fn<() => unknown>().mockResolvedValue({ data: true });
  const client = { from: () => ({ insert }), rpc } as unknown as SupabaseClient;
  const cancel = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const prepare = vi.fn(async () => new Response(new ReadableStream({ cancel })));
  const stacking = () => withAuditedStackingDelivery({ client, identity: { actorId: 'actor' } } as PitchContext,
    pins, { audience: 'internal', format: 'pdf', stage: 'download' }, prepare);
  return { insert, rpc, client, cancel, prepare, stacking };
}
async function deniedAt(pending: Promise<Response>, ms: number) {
  const settled = vi.fn();
  void pending.then(settled);
  await vi.advanceTimersByTimeAsync(ms - 1);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toHaveBeenCalledOnce();
  const response = await pending;
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(vi.getTimerCount()).toBe(0);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('初始凭据挂起时中止写入，不生成文件', async () => {
  const { client, insert, prepare, rpc } = fixture();
  const abortSignal = vi.fn<(signal: AbortSignal) => Promise<never>>(() => never());
  insert.mockReturnValueOnce({ abortSignal });
  await deniedAt(withCriticalAudit(client, payload, 'backup', prepare, true), 3000);
  expect(abortSignal.mock.calls[0][0].aborted).toBe(true);
  expect(prepare).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
it('最终确认挂起时只等待初始写入剩下的时间，释放文件流', async () => {
  const { client, insert, rpc, prepare, cancel } = fixture();
  insert.mockImplementationOnce(() => delayed(1200));
  rpc.mockImplementationOnce(never);
  await deniedAt(withCriticalAudit(client, payload, 'backup', prepare, true), 3000);
  expect(cancel).toHaveBeenCalledOnce();
});
it('两栋楼的初始写入和嵌套确认共享三秒，内层挂起时释放文件流', async () => {
  const { insert, rpc, stacking, cancel } = fixture();
  insert.mockImplementation(() => delayed(900));
  rpc.mockImplementationOnce(never);
  await deniedAt(stacking(), 3000);
  expect(insert).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
});
it('来源确认和最后的提案交付也共享预算', async () => {
  const { client, insert, rpc, stacking, cancel } = fixture();
  rpc.mockImplementation(() => delayed(1000));
  insert.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: null }).mockImplementationOnce(never);
  const pending = stacking().then(response => auditCoreResponse(client, {
    action:'PPT_STUDIO_EXPORT', actorId:'actor', module:'ppt-studio', target:'提案',
  }, response));
  await deniedAt(pending, 3000);
  expect(cancel).toHaveBeenCalledOnce();
});
it('流取消挂起时最多等一百毫秒', async () => {
  const { client, rpc, prepare, cancel } = fixture();
  rpc.mockResolvedValueOnce({ error: { code: 'offline' } });
  cancel.mockImplementationOnce(never);
  await deniedAt(withCriticalAudit(client, payload, 'backup', prepare, true), 100);
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([403,409,413])('即使最终凭据写入失败，也保留原业务拒绝 %s', async status => {
  const { client, rpc } = fixture();
  const response = Response.json({ error: 'original' }, { status });
  rpc.mockRejectedValueOnce(new Error('unavailable'));
  const returned = await withCriticalAudit(client, payload, 'backup', async () => response, true);
  expect(returned).toBe(response);
  expect(await returned.json()).toEqual({ error: 'original' });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
