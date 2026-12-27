import { beforeEach,afterEach,describe,it,expect,vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
const {identity}=vi.hoisted(()=>({identity:vi.fn()}));
vi.mock('../query/serverAuthority',()=>({verifyQueryIdentity:identity}));
import { handleManagement } from './managementHttp';
import { budgetFields } from './managementView';
import { controlConfigSchema } from './config';
const actorId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sessionId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const state={version:null,revision:crypto.randomUUID(),paused:false,disabled_providers:[],disabled_models:[],changed_at:new Date().toISOString()};
const current=(capabilities=['operations:read'])=>({allowed:true,capabilities,state,config:null,models:[],drafts:[]});
const request=(input:unknown,headers:Record<string,string>={})=>new Request('https://example.invalid/api/intelligence/management',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)});
const insert = vi.fn<(row: unknown) => Promise<{ error: null }>>();
const dependencies=(answer:(name:string,args:Record<string,unknown>)=>unknown)=>({client:{from: () => ({ insert }), rpc:vi.fn((name,args)=>({abortSignal:async()=>({data:answer(name,args),error:null})}))} as unknown as SupabaseClient,digestKey:new Uint8Array(32).fill(2)});
beforeEach(()=>{insert.mockReset().mockResolvedValue({ error: null });identity.mockResolvedValue({actorId,effectiveUserId:actorId,sessionId,expiresAt:Date.now()+3600000});});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe('management HTTP trusted boundary',()=>{
 it.each(['before request', 'during authorization'] as const)('blocks each registered synthetic protocol when emergency pause starts %s', async phase => {
  for (const kind of ['connection', 'structured', 'tools', 'stream']) {
   const fetcher = vi.fn();
   vi.stubGlobal('fetch', fetcher);
   vi.stubEnv('COLLIERS_AI_V2_PAUSED', phase === 'before request' ? 'true' : '');
   vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-only');
   const deps = dependencies(() => {
    if (phase === 'during authorization') vi.stubEnv('COLLIERS_AI_V2_PAUSED', '1');
    return current(['tests:run']);
   });
   const response = await handleManagement(request({ action: 'test_run', modelId: 'ds-flash', expectedRevision: state.revision,
    kind, confirmed: true, maxUsd: .001, reason: 'synthetic pause check' }), deps);
   expect(response.status).toBe(403);
   expect(fetcher).not.toHaveBeenCalled();
   expect(vi.mocked(deps.client.rpc).mock.calls.every(([name]) => name === 'ai_control_manage')).toBe(true);
  }
 });
 it('never accepts a client operator, raw model endpoint, arbitrary SQL or unconfirmed paid test',async()=>{
  for(const input of [{action:'read',actorId},{action:'simulate',question:'你好',url:'https://foreign.invalid'},{action:'query',sql:'select 1'},{action:'test_run',modelId:'ds',expectedRevision:crypto.randomUUID(),kind:'connection',confirmed:false,maxUsd:.001,reason:'synthetic'}]){
   const deps=dependencies(()=>current());expect((await handleManagement(request(input),deps)).status).toBe(400);expect(deps.client.rpc).not.toHaveBeenCalled();
  }
 });
 it('rejects cross origin and oversized or overlong range inputs before querying operational data',async()=>{
  const deps=dependencies(()=>current());expect((await handleManagement(request({action:'read'},{Origin:'https://other.invalid'}),deps)).status).toBe(400);
  expect((await handleManagement(request({action:'simulate',question:'x'.repeat(30000)}),deps)).status).toBe(413);
  expect((await handleManagement(request({action:'overview',from:'2025-01-01T00:00:00Z',to:'2026-01-01T00:00:00Z'}),deps)).status).toBe(400);
  expect(vi.mocked(deps.client.rpc).mock.calls.every(c=>c[0]==='ai_control_manage')).toBe(true);
 });
 it('denies identity mismatch and a removed management qualification',async()=>{
  identity.mockResolvedValueOnce({actorId,effectiveUserId:crypto.randomUUID(),sessionId,expiresAt:Date.now()+10000});expect((await handleManagement(request({action:'read'}),dependencies(()=>current()))).status).toBe(401);
  expect((await handleManagement(request({action:'read'}),dependencies(()=>({allowed:false})))).status).toBe(403);
 });
 it('rechecks the exact operational permission before delivery even when another management qualification remains',async()=>{
  let reads=0;const deps=dependencies((name)=>name==='ai_control_manage'?current(++reads===1?['operations:read']:['models:write']):{allowed:true,asOf:new Date().toISOString(),items:[],hasMore:false});
  const response=await handleManagement(request({action:'tasks',from:new Date(Date.now()-60000).toISOString(),to:new Date().toISOString()}),deps);
  expect(response.status).toBe(403);expect(await response.json()).toEqual({status:'denied'});expect(reads).toBe(2);
 });
 it('reads legacy operational rows and events before the Phase 1 migration',async()=>{
  const requestId=crypto.randomUUID(),at=new Date().toISOString();
  const legacy={route:'bounded_agent',mode:'professional',errorCode:'timeout'};
  const deps=dependencies(name=>name==='ai_control_manage'?current():{
   allowed:true,asOf:at,request:{request_id:requestId,received_at:at,updated_at:at,last_sequence:2,state:'failed',metadata:legacy},
   events:[{event_id:crypto.randomUUID(),sequence:2,at,metadata:{protocol:'ai-operations/1',kind:'failed',type:'lifecycle',...legacy}}],
   hasMore:false,
  });
  const response=await handleManagement(request({action:'detail',requestId}),deps);
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({request:{metadata:legacy},events:[{metadata:legacy}]});
 });
 it('uses the actual production router for fixed offline evaluations without a paid adapter or arbitrary executor',async()=>{
  const deps=dependencies((name,args)=>name==='ai_control_admin'?{allowed:true,run:{summary:(args.p_input as {summary:unknown}).summary}}:current());const response=await handleManagement(request({action:'evaluate'}),deps);expect(response.status).toBe(200);
  const body=await response.json();expect(body.data.run.summary.paidCalls).toBe(0);expect(body.data.run.summary.results.every((r:{state:string})=>r.state==='offline_passed')).toBe(true);
  expect(vi.mocked(deps.client.rpc).mock.calls.map(c=>c[0])).toEqual(['ai_control_manage','ai_control_admin','ai_control_manage']);
 });
});

it('records a verified but unauthorized AI configuration attempt without logging its reason', async () => {
 const response = await handleManagement(request({ action: 'emergency', expectedRevision: state.revision,
   paused: true, disabledProviders: [], disabledModels: [], reason: 'synthetic internal explanation' }), dependencies(() => current()));
 expect(response.status).toBe(403);
 expect(insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: actorId, auth_session_id: sessionId,
   module: 'ai', action_type: 'AI_CONFIG_UPDATE', target_name: 'AI 运行配置',
   details: expect.objectContaining({ operation: 'emergency', outcome: 'denied' }) }));
 expect(JSON.stringify(insert.mock.calls)).not.toContain('synthetic internal explanation');
});

describe('budget-only control requests', () => {
  const limits = { tokens: 32000, usd: 1, outputTokens: 512, timeoutMs: 5000, attempts: 1, tools: 1 };
  const mode = { model: 'primary', fallback: null, limits };
  const config = controlConfigSchema.parse({
    protocol: 'ai-control-config/1', modes: { quick: mode, professional: mode, deep: mode },
    purposes: { synthesis: null, semantic_intent: null }, disabledTools: [],
    budget: { kind: 'soft', dailyUsd: 4, monthlyUsd: 20, testDailyUsd: 0, warningPercent: [80] },
  });
  const model = { id: mode.model, name: '合成模型', model: 'deepseek-flash', provider: 'deepseek', enabled: true,
    verification: 'environment_legacy', verifiedAt: null, tools: true, structured: true, streaming: true, reasoning: null,
    continuation: false, contextLimit: null, outputLimit: null, inputRate: 1, cachedInputRate: null, outputRate: 1,
    currency: 'USD', priceSource: 'synthetic', priceDate: null };
  const routed = { ...config, disabledTools: ['search_buildings'] };
  const changed = { ...config, budget: { ...config.budget, dailyUsd: 8 } };
  const draft = { id: crypto.randomUUID(), actor_id: actorId, base_revision: state.revision, config: routed,
    updated_at: new Date().toISOString(), scope: 'full' };
  const budgetDraft = { ...draft, scope: 'budget', id: crypto.randomUUID(), config: changed };
  const live = { ...current(['models:write', 'budgets:write']), state: { ...state, version: crypto.randomUUID() },
    models: [model], drafts: [draft], budgetDraft, config };
  const base = { scope: 'budget', expectedRevision: state.revision };
  const patch = budgetFields(changed);
  const publish = { ...base, action: 'publish', draftId: budgetDraft.id, reason: '合成预算审核' };
  beforeEach(() => { vi.stubEnv('DEEPSEEK_API_KEY', 'synthetic-only'); });

  it('uses only the live snapshot for validation and keeps the RPC payload budget-only', async () => {
    const deps = dependencies((_, args) => args.p_action === 'draft' ? { allowed: true, draft: budgetDraft } : live);
    const response = await handleManagement(request({ ...base, action: 'validate', config: patch }), deps);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      diff: [{ path: 'budget.dailyUsd', before: 4, after: 8 }], expectedRevision: state.revision,
    });
    const payload = { ...base, config: patch, expectedDraftId: budgetDraft.id };
    expect((await handleManagement(request({ action: 'draft', ...payload }), deps)).status).toBe(200);
    expect(deps.client.rpc).toHaveBeenCalledWith('ai_control_manage', {
      p_actor: actorId, p_session: sessionId, p_action: 'draft', p_input: payload,
    });
  });

  it('rejects unknown fields, tools, purpose and routing before any RPC, including for a full administrator', async () => {
    const deps = dependencies(() => live);
    for (const candidate of [
      config, { ...patch, disabledTools: [] }, { ...patch, purposes: config.purposes },
      { ...patch, modes: { ...patch.modes, deep: mode } },
      { ...patch, modes: { ...patch.modes, quick: { limits, fallback: 'other' } } },
      { ...patch, budget: { ...patch.budget, disabledTools: [] } },
    ]) {
      for (const action of ['validate', 'draft']) {
        expect((await handleManagement(request({ ...base, action, config: candidate }), deps)).status).toBe(400);
      }
    }
    expect((await handleManagement(request({ ...publish, config: routed }), deps)).status).toBe(400);
    expect(deps.client.rpc).not.toHaveBeenCalled();
  });

  it('rejects missing authority, crossed scopes, changed drafts, stale revisions and a tampered budget snapshot', async () => {
    for (const [input, result, expected] of [
      [publish, { ...live, capabilities: ['models:write'] }, 403],
      [publish, { ...live, config: null }, 403],
      [publish, { ...live, budgetDraft: { ...budgetDraft, config: routed } }, 403],
      [publish, { ...live, budgetDraft: { ...budgetDraft, actor_id: crypto.randomUUID() } }, 409],
      [publish, { ...live, budgetDraft: { ...budgetDraft, base_revision: crypto.randomUUID() } }, 409],
      [{ ...publish, draftId: draft.id }, live, 409],
      [{ ...publish, scope: 'full' }, live, 409],
      [{ ...base, action: 'draft', config: patch, expectedDraftId: crypto.randomUUID() }, live, 409],
    ] as const) {
      const deps = dependencies(() => result);
      expect((await handleManagement(request(input), deps)).status).toBe(expected);
      expect(vi.mocked(deps.client.rpc).mock.calls.map(([, args]) => args?.p_action)).toEqual(['read']);
    }
  });

  it('denies legacy payloads before any RPC, even for dual-role accounts', async () => {
    const deps = dependencies(() => live);
    for (const input of [
      { ...base, action:'draft', config:patch },
      { action:'draft', scope:'full', config:routed, expectedRevision:state.revision },
      { action:'draft', config:routed, expectedDraftId:draft.id, expectedRevision:state.revision },
      { action:'publish', draftId:draft.id, expectedRevision:state.revision, reason:'旧预算页' },
    ]) expect((await handleManagement(request(input),deps)).status).toBe(400);
    expect(deps.client.rpc).not.toHaveBeenCalled();
  });

  it('requires a budget scope for budget-only editors even when an unscoped draft would leave routes unchanged', async () => {
    const only = { ...live, capabilities: ['budgets:write'], drafts: [{ ...draft, config: changed }] };
    const expectedRevision = state.revision;
    for (const input of [
      { action: 'validate', config: changed, expectedRevision },
      { action: 'draft', scope: 'full', config: changed, expectedRevision, expectedDraftId: draft.id },
      { action: 'publish', scope: 'full', draftId: draft.id, expectedRevision, reason: 'synthetic' },
      { action: 'rollback', version: crypto.randomUUID(), expectedRevision, reason: 'synthetic' },
    ]) {
      const deps = dependencies(() => only);
      expect((await handleManagement(request(input), deps)).status).toBe(403);
      expect(vi.mocked(deps.client.rpc).mock.calls.map(([, args]) => args?.p_action)).toEqual(['read']);
    }
    const deps = dependencies(() => only);
    expect((await handleManagement(request({ ...base, action: 'validate', config: patch }), deps)).status).toBe(200);
  });

  it('rechecks the budget grant before delivering the preview', async () => {
    let n = 0;
    const deps = dependencies(() => ++n === 1 ? live : { ...live, capabilities: ['models:write'] });
    expect((await handleManagement(request({ ...base, action: 'validate', config: patch }), deps)).status).toBe(403);
    expect(n).toBe(2);
  });
});
