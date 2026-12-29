import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { draftIdentity } from '../identity';
import { sendOverride } from '../quarterly';
import type { DraftDocument } from '../types';

const service = vi.hoisted(() => ({ request: vi.fn(), fetch: vi.fn(), actor: crypto.randomUUID() }));
vi.mock('../api', () => ({ draftRequest: service.request }));
vi.mock('@/src/services/Auth', () => ({
  getSessionFast: async () => ({user:{id:service.actor},session:{user:{id:service.actor},access_token:'fixture'}}),
}));
vi.mock('@/src/services/impersonationHeaders', () => ({withImpersonationHeaders: () => new Headers()}));

const id=crypto.randomUUID();
const when='2026-12-15T12:30:56.930712+08:00';
const args={p_year:2026,p_quarter:4,p_tab:'GradeA',p_reason:null,p_regular_rows:[{building_id:crypto.randomUUID()}],p_future_rows:[]};
const ack={regular_count:1,future_count:0,submitted_at:when};
const document:DraftDocument={
  ...draftIdentity(service.actor,'admin','override:2026:4'),id:crypto.randomUUID(),
  version:5,updated_at:when,data:{},status:'active',conflict_count:0,conflicts:[],files:[],
};
const receipt={operation_id:id,submission_id:id,version:5,submitted_at:when};
beforeEach(()=>{
  vi.stubGlobal('fetch',service.fetch.mockReset());
  service.request.mockReset().mockResolvedValue({submitted:true,receipt});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it.each([{...ack,regular_count:0},{...ack,submitted_at:null},{...ack,submitted_at:'2026-02-31T12:00:00Z'},null])(
  'rejects malformed business acknowledgements %#',async malformed=>{
    service.fetch.mockResolvedValue(Response.json(malformed));
    await expect(sendOverride(args,id,service.actor)).rejects.toThrow('回执');
    expect(service.request).not.toHaveBeenCalled();
  });

it.each([400,401,403,409])('never consults a draft on a %s response with an invalid body',async status=>{
  service.fetch.mockResolvedValue(new Response('not JSON',{status}));
  await expect(sendOverride(args,id,service.actor,document)).rejects.toMatchObject({status});
  expect(service.request).not.toHaveBeenCalled();
});

it('preserves a refusal carrying an invalid structured error',async()=>{
  service.fetch.mockResolvedValue(Response.json({error:{toString:null}},{status:403}));
  await expect(sendOverride(args,id,service.actor,document)).rejects.toMatchObject({status:403});
  expect(service.request).not.toHaveBeenCalled();
});

it('keeps a permission denial even if the error response never completes',async()=>{
  vi.useFakeTimers();
  service.fetch.mockResolvedValue(new Response(new ReadableStream({}),{status:403}));
  const failure=expect(sendOverride(args,id,service.actor,document)).rejects.toMatchObject({status:403});
  await vi.advanceTimersByTimeAsync(520);
  await failure;
  expect(service.request).not.toHaveBeenCalled();
});

it.each([{version:3},{operation_id:'different'},{submission_id:'different'},{submitted_at:'2026-02-31T10:00:00Z'}])(
  'rejects an ambiguous response with mismatched fallback evidence %#',async patch=>{
    service.fetch.mockRejectedValue(Error('offline'));
    service.request.mockResolvedValue({submitted:true,receipt:{...receipt,...patch}});
    await expect(sendOverride(args,id,service.actor,document)).rejects.toThrow('offline');
  });

it('only confirms the matching final operation, no retry of a committed business write',async()=>{
  service.fetch.mockRejectedValue(Error('offline'));
  await expect(sendOverride(args,id,service.actor,document,false)).rejects.toThrow('offline');
  expect(service.request).not.toHaveBeenCalled();
  await expect(sendOverride(args,id,service.actor,document,true)).resolves.toEqual(ack);
  expect(service.request).toHaveBeenCalledTimes(1);
  expect(service.fetch).toHaveBeenCalledTimes(2);
});

it('bounds an unavailable draft receipt and preserves the original business error',async()=>{
  vi.useFakeTimers();
  service.fetch.mockRejectedValue(Error('offline'));
  service.request.mockImplementation(()=>new Promise(()=>{}));
  const failure=expect(sendOverride(args,id,service.actor,document)).rejects.toThrow('offline');
  await vi.advanceTimersByTimeAsync(930);
  await failure;
  expect(service.request.mock.calls[0][2].signal.aborted).toBe(true);
  expect(service.fetch).toHaveBeenCalledTimes(1);
});

it('accepts a valid PostgreSQL timezone and microseconds without any fallback',async()=>{
  service.fetch.mockResolvedValue(Response.json(ack));
  await expect(sendOverride(args,id,service.actor,document)).resolves.toEqual(ack);
  expect(service.request).not.toHaveBeenCalled();
});
