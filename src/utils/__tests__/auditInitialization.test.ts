import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, afterEach, it, vi, expect } from 'vitest';

const setup = vi.hoisted(()=>({getSession:vi.fn()}));
vi.mock('@/src/services/supabaseClient',()=>({supabase:{auth:{getSession:setup.getSession}}}));
vi.mock('@/src/services/deviceIdentity',()=>({getOrCreateDeviceId:()=> 'test-device'}));
vi.mock('../authSession',()=>({getSessionIdFromAccessToken:()=> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}));
const owner = '11111111-1111-4111-8111-111111111111';
let service: typeof import('@/src/services/auditService').AuditService;
let queue: typeof import('../audit');
const delivered: Array<{event_id:string;origin_user_id:string;action_type:string;details:Record<string,unknown>}> = [];
beforeEach(async()=>{
  vi.resetModules();
  vi.stubGlobal('indexedDB',new IDBFactory());
  vi.stubGlobal('fetch',vi.fn(async (_url:string, init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    delivered.push(...body.events);
    return Response.json({accepted_event_ids:body.events.map((e:{event_id:string})=>e.event_id)});
  }));
  setup.getSession.mockResolvedValue({data:{session:{user:{id:owner},access_token:'synthetic'}}});
  queue=await import('../audit');
  service=(await import('@/src/services/auditService')).AuditService;
});
afterEach(()=>{
  service.clearCurrentUser();
  vi.unstubAllGlobals();
  setup.getSession.mockReset();
  delivered.splice(0);
});
it('binds first paint and rapid route changes when the initial user becomes available and flushes immediately',async()=>{
  service.pageView('/map');
  service.pageView('/update');
  service.enterModule('update');
  expect(queue.getAuditQueueHealth().initializing).toBe(3);
  expect(setup.getSession).not.toHaveBeenCalled();
  service.setCurrentUser(owner);
  await vi.waitFor(()=>expect(delivered).toHaveLength(3));
  expect(delivered.map(item=>item.details.page).filter(Boolean).sort()).toEqual(['/map','/update']);
  expect(delivered.every(item=>item.origin_user_id===owner && item.details._evidence==='client_observed')).toBe(true);
  expect(queue.getAuditQueueHealth().initializing).toBe(0);
});

it('never transfers a buffered page from the previous login to the next identity',async()=>{
  queue.beginAuditSession('previous');
  service.pageView('/previous');
  service.clearCurrentUser();
  service.pageView('/signed-out');
  service.setCurrentUser(owner);
  service.pageView('/current');
  await vi.waitFor(()=>expect(delivered).toHaveLength(1));
  expect(delivered[0].details.page).toBe('/current');
});
