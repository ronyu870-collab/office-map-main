import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { GET as search } from './fuzzy-search/route';
import { POST as duplicates } from './duplicate-check/route';
import { GET, PATCH, POST } from '../notifications/route';

const deps = vi.hoisted(()=>({identity:vi.fn(),client:vi.fn()}));
vi.mock('@/src/lib/server/impersonationAuth',()=>({resolveEffectiveRequestIdentity:deps.identity}));
vi.mock('@/src/lib/system-config/service',()=>({configClient:deps.client}));
const id='11111111-1111-4111-8111-111111111111';
const headers={authorization:'Bearer synthetic'};
const request=(query='',body?:unknown,extra={})=>new Request('https://test.invalid/api?'+query,{
  headers:{...headers,...extra},method:body?'POST':'GET',body:JSON.stringify(body),
});
const transport=vi.fn();
beforeEach(()=>{
  transport.mockReset();
  deps.identity.mockResolvedValue({identity:{effectiveRole:'viewer',effectiveUserId:id,isImpersonating:false}});
  deps.client.mockImplementation((token?:string)=>createClient('https://test.invalid','synthetic',{
    accessToken:async()=>token??null,global:{fetch:transport},
  }));
});
afterEach(()=>vi.clearAllMocks());

it('enforces live scope for simulated viewers and carries paging and filters into the actual PostgREST request',async()=>{
  deps.identity.mockResolvedValue({identity:{effectiveRole:'viewer',effectiveUserId:id,isImpersonating:true}});
  for (const scope of ['all','history']) expect((await search(request('q=甲&scope='+scope))).status).toBe(403);
  expect(transport).not.toHaveBeenCalled();
  transport.mockResolvedValueOnce(Response.json([{read_id:'live:'+id}],{headers:{'content-range':'50-50/51'}}));
  const req=request('company=星河&building=别名&area_min=100&year_to=2026&offset=50',undefined,{'X-Colliers-Impersonate-User':id});
  const result=await search(req);
  expect(deps.client.mock.calls.at(-1)?.[1]).toBe(req.headers);
  expect(await result.json()).toMatchObject({count:51,access:{effectiveSource:'live',impersonating:true}});
  const [url,init]=transport.mock.calls[0];
  expect(String(url)).toContain('rpc/search_lease_transactions_fuzzy_v1');
  expect(new URL(url).searchParams.get('area_sqm')).toBe('gte.100');
  expect(new URL(url).searchParams.get('offset')).toBe('50');
  expect(JSON.parse(init.body)).toMatchObject({p_query:'星河 别名',p_scope:'live'});
  expect(new Headers(init.headers).get('Authorization')).toBe('Bearer synthetic');
});

it('returns exact filtered totals, rechecks personal ownership, and never accepts client identity',async()=>{
  deps.identity.mockResolvedValue({identity:{effectiveRole:'admin',effectiveUserId:id,isImpersonating:false}});
  transport.mockResolvedValueOnce(Response.json([],{headers:{'content-range':'0-0/20'}}));
  expect(await (await search(request('building=甲&count_only=1'))).json()).toMatchObject({count:20,access:{effectiveSource:'live'}});
  transport.mockResolvedValueOnce(Response.json([{id}])).mockResolvedValueOnce(Response.json([{id,company:'甲'}]));
  expect(await (await search(request('q=甲&mine=1&include_count=0&submitter_id=other'))).json()).toEqual({records:[{id,company:'甲'}]});
  expect(JSON.parse(transport.mock.calls[1][1].body)).toMatchObject({p_submitter_id:id,p_scope:'live'});
  expect(new URL(transport.mock.calls[2][0]).searchParams.get('submitter_id')).toBe('eq.'+id);
});

it('validates duplicate inputs and returns the reasons supplied by the RPC',async()=>{
  const args={p_company:'甲',p_building:'乙',p_area:150,p_year:2027,p_quarter:'Q1',p_exclude_family_id:id};
  expect((await duplicates(request('',{...args,p_area:0}))).status).toBe(400);
  transport.mockResolvedValueOnce(Response.json([{id,reasons:['相邻季度']}]));
  expect(await (await duplicates(request('',args))).json()).toEqual({hasDuplicate:true,duplicates:[{id,reasons:['相邻季度']}]});
  expect(JSON.parse(transport.mock.calls[0][1].body)).toEqual(args);
});

it('refuses impersonation, forged recipients and ambiguous read commands',async()=>{
  expect((await GET(new Request('https://test.invalid'))).status).toBe(401);
  expect((await GET(request('',undefined,{'X-Colliers-Impersonate-User':id}))).status).toBe(403);
  for (const body of [{id,all:true},{all:false},{id,user_id:id},{}]) expect((await POST(request('',body))).status).toBe(400);
  expect(transport).not.toHaveBeenCalled();
});

it('supports a private inbox, single and bulk receipts and refuses invalid acknowledgements',async()=>{
  for (const [handler,body] of [[GET,undefined],[POST,{id}],[PATCH,{all:true}]] as const) {
    transport.mockResolvedValueOnce(Response.json({notifications:[],unreadCount:0}));
    const response=await handler(request('',body));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(JSON.parse(transport.mock.calls.at(-1)?.[1].body)).toEqual({p_id:body && 'id' in body?id:null,p_all:!!body && 'all' in body});
  }
  transport.mockResolvedValueOnce(Response.json({}));
  expect((await PATCH(request('',{all:true}))).status).toBe(503);
});
