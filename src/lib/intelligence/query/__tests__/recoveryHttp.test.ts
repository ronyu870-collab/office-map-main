import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildAggregateResult } from '../result';
import { fixture } from './fixtures';
import { encryptAuditContent } from '../auditCrypto';
import { AGENT_CONVERSATION_PROTOCOL } from '../../agent/agentConversation';

const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const keys = {keyId:'test',encryptionKey:new Uint8Array(32).fill(1),digestKey:new Uint8Array(32).fill(2)};
const assistant = '这是已经归档的回答。';
const options = [{ id: 'rent', label: '净有效租金', question: '按净有效租金查询' }];

const state=vi.hoisted(()=>({reads:0,mode:'progress',action:'status'}));
vi.mock('../serverAuthority',()=>({
  verifyQueryIdentity:async()=>({actorId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',effectiveUserId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sessionId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',expiresAt:Date.now()+60000}),
  loadDataAuthority:async()=>({actorId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',effectiveUserId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sessionActive:true,policyVersion:'test',permissionRevision:'a'.repeat(64),grants:['query:catalog'],fields:[]}),
}));
vi.mock('../recovery',()=>({
  readOwnResult:async(_client: unknown, _identity: unknown, requestId: string)=>{
    state.reads++;
    if (state.mode.startsWith('agent')) {
      const documents = [
        ['received', { authority: { actorId, effectiveUserId: actorId }, sessionId: state.mode === 'agent-other-session' ? crypto.randomUUID() : sessionId,
          metadata: { protocol: AGENT_CONVERSATION_PROTOCOL, conversation: { id: actorId, parentRequestId: sessionId } } }],
        ['tool_finished', { protocol: 'agent-answer/1', permissionRevision: 'a'.repeat(64), history: [{ user: '归档问题', assistant }],
          ...(state.mode === 'agent-clarification' ? { semanticContext: {
            version: 'colliers-semantic-context/1', comparisonSubmarkets: [],
            pending: { question: '租金怎么样', clarification: { code: 'conditions_required', reason: 'metric_required', message: assistant, options } },
          } } : {}) }],
        ['response_generated', { result: { version: 'agent-message/1', text: assistant } }],
        ['succeeded', {}],
      ] as const;
      return { allowed: true, state: 'succeeded', permission_revision: 'a'.repeat(64), head_hash: 'c'.repeat(64), head_sequence: 4,
        events: documents.map(([kind, content], index) => {
          const eventId = crypto.randomUUID();
          return { request_id: requestId, event_id: eventId, sequence: index + 1, kind,
            cipher: encryptAuditContent(JSON.stringify({ content, redactionTypes: [] }), { requestId, eventId, actorId, effectiveUserId: actorId }, keys.keyId, keys.encryptionKey) };
        }) };
    }
    return {allowed:true,state:state.action==='recover'?'succeeded':state.reads===1?'running':'succeeded',
      permission_revision:state.reads>1&&state.mode==='revoked'?'b'.repeat(64):'a'.repeat(64),
      head_hash:state.reads===1?'c'.repeat(64):'d'.repeat(64),head_sequence:state.reads===1?3:4,events:[]};
  },
  recoverOwnResult:async()=>{const result=buildAggregateResult(fixture(),'rent');return {result,resultId:result.resultId,redactionTypes:[],recheck:async()=>{}};},
}));
import { handleResultRecovery } from '../recoveryHttp';

describe('recovery state races at the HTTP boundary',()=>{
  beforeEach(()=>{state.reads=0;state.mode='progress';state.action='status';});
  const run=async()=>{
    const rpc=vi.fn(()=>({abortSignal:()=>Promise.resolve({data:{event_id:crypto.randomUUID(),sequence:1,event_hash:'a'.repeat(64),replayed:false},error:null})}));
    const request=new Request('http://localhost/api/intelligence/query/recover',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer synthetic'},body:JSON.stringify({requestId:crypto.randomUUID(),action:state.action})});
    const response=await handleResultRecovery(request,{client:{rpc} as unknown as SupabaseClient,enabled:true,keys});
    return {response,body:await response.json()};
  };
  it('does not turn normal task progress during a status poll into permission denial',async()=>{
    const {response,body}=await run();expect(response.status).toBe(200);expect(body.status).toBe('running');expect(body).not.toHaveProperty('result');
  });
  it('asks to retry a changed archived result without misreporting a permission denial',async()=>{
    state.action='recover';const {response,body}=await run();expect(response.status).toBe(409);
    expect(body).toMatchObject({ status: 'changed', failureCode: 'changed', error: expect.stringContaining('检查状态并恢复结果') });
    expect(body).not.toHaveProperty('result');
  });
  it('restores an audited text-only Agent reply with the original session and a signed receipt', async () => {
    state.action = 'recover'; state.mode = 'agent';
    const { response, body } = await run();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: 'assistant', message: assistant });
    expect(response.headers.get('x-query-delivery-token')).toBeTruthy();
    state.mode = 'agent-other-session';
    expect((await run()).response.status).toBe(403);
  });
  it('restores clickable clarification options and the verified conversation reference', async () => {
    state.action = 'recover'; state.mode = 'agent-clarification';
    const { response, body } = await run();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: 'assistant', message: assistant, options,
      conversation: { id: actorId, parentRequestId: sessionId } });
    expect(response.headers.get('x-query-delivery-token')).toBeTruthy();
  });
  it('still refuses a status response when the actual permission revision changed',async()=>{
    state.mode='revoked';const {response,body}=await run();expect(response.status).toBe(403);
    expect(body).toMatchObject({ status: 'denied', failureCode: 'access_denied' });
  });
});
