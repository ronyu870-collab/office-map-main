import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { auditCoreResponse, type CoreAuditEvent } from '../coreEvents';

const afterTasks = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock('next/server', () => ({ after: (task: () => Promise<void>) => { afterTasks.push(task); } }));
const event: CoreAuditEvent = { action:'PPT_STUDIO_PDF_JOB', actorId:'example-user', module:'ppt-studio', target:'提案' };
const insert = vi.fn();
const client = { from: () => ({insert}) } as unknown as SupabaseClient;
afterEach(()=>{ vi.useRealTimers(); vi.restoreAllMocks(); insert.mockReset(); afterTasks.length=0; });

it('commits the ordinary response before attempting audit delivery even when the write fails', async()=>{
  vi.spyOn(console, 'error').mockImplementation(()=>{});
  insert.mockRejectedValueOnce(new Error('unavailable'));
  const response=Response.json({ state:'ready' });
  expect(await auditCoreResponse(client,event,response)).toBe(response);
  expect(insert).not.toHaveBeenCalled();
  expect(afterTasks).toHaveLength(1);
  await afterTasks[0]();
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({details:expect.objectContaining({outcome:'success',evidence:'server_authoritative'})}));
  expect(response.status).toBe(200);
});

it('passes an existing denial through, and keeps a durable outbox receipt mandatory for successful protected delivery',async()=>{
  const critical={ ...event, action:'PPT_STUDIO_EXPORT' };
  const denied=new Response(null,{status:403});
  expect(await auditCoreResponse(client,critical,denied)).toBe(denied);
  expect(insert).not.toHaveBeenCalled();
  expect(afterTasks).toHaveLength(1);
  insert.mockResolvedValueOnce({ error:{code:'unavailable'} });
  expect((await auditCoreResponse(client,critical,new Response('protected'))).status).toBe(503);
  expect(insert.mock.calls[0][0].details._delivery).toBe('audit_outbox');
  insert.mockResolvedValueOnce({error:null});
  const ok=new Response('protected');
  expect(await auditCoreResponse(client,critical,ok)).toBe(ok);
});

it('受保护文件等待回执最多 3 秒，写入和取消流都无响应时仍拒绝交付', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const body = new ReadableStream({ cancel });
  const abortSignal = vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise<never>(() => {}));
  insert.mockReturnValueOnce({ abortSignal });
  const settled = vi.fn();
  const pending = auditCoreResponse(client, { ...event, action: 'PPT_STUDIO_EXPORT' }, new Response(body)).then(settled);
  await vi.advanceTimersByTimeAsync(2_999);
  expect(settled).not.toHaveBeenCalled();
  const signal = abortSignal.mock.calls[0][0];
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await pending;
  expect(signal.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  const denial = settled.mock.calls[0][0] as Response;
  expect(denial.status).toBe(503);
  expect(denial.headers.get('cache-control')).toContain('no-store');
  expect(afterTasks).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('正常受保护交付收到回执后撤销计时，不打断已确认的请求', async () => {
  vi.useFakeTimers();
  const abortSignal = vi.fn<(signal: AbortSignal) => Promise<{ error: null }>>().mockResolvedValue({ error: null });
  insert.mockReturnValueOnce({ abortSignal });
  const file = new Response('protected');
  expect(await auditCoreResponse(client, { ...event, action: 'PPT_STUDIO_EXPORT' }, file)).toBe(file);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(abortSignal.mock.calls[0][0].aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
