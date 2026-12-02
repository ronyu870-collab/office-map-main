import { readFileSync } from 'node:fs';
import { describe,it,expect,vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { operationMetadata } from './operationsProjection';
import { createRpcAuditPort, sanitizeAuditContent } from '../query/auditStore';
import { routeEvaluation } from './evaluation';
describe('production-shaped safe operational projection',()=>{
 it('unwraps the real audit sanitizer and retains only registered model metadata',()=>{
  const raw={protocol:'agent-model-attempt/1',attempt:1,mode:'quick',provider:'deepseek',model:'deepseek-flash',purpose:'agent',configurationVersion:crypto.randomUUID(),state:'completed',durationMs:30,usageStatus:'provider_reported',inputTokens:10,outputTokens:5,estimateUsd:.001,prompt:'private prompt',rawResponse:'private response',continuation:'opaque',context:{messageBytes:20,opaqueBytes:0,prompt:'private'}};
  const projected=operationMetadata('accounting',sanitizeAuditContent(raw));
  expect(projected).toMatchObject({type:'model_attempt',attempt:1,inputTokens:10,messageBytes:20});
  expect(JSON.stringify(projected)).not.toMatch(/private|opaque"|continuation|prompt/);
 });
 it('does not mistake model prose for a formal result, or a sanitized summary for a lifecycle-only record',()=>{
  expect(operationMetadata('response_generated',{content:'I completed the result'})).not.toHaveProperty('formalResult');
  expect(operationMetadata('response_generated',sanitizeAuditContent({result:{resultId:crypto.randomUUID(),table:{columns:[]}}}))).toHaveProperty('formalResult',true);
  expect(operationMetadata('accounting',sanitizeAuditContent({provider:'server_policy',durationMs:90,filesRequested:1,filesCompleted:0,formalResult:true,status:'partial',operations:{mode:'deep',budgetRejection:'attempt_limit'}}))).toMatchObject({type:'summary',status:'partial',durationMs:90,errorCode:'attempt_limit',filesCompleted:0});
 });
 it('maps incomplete execution and post-completion delivery suppression without retaining a false formal delivery',()=>{
  expect(operationMetadata('succeeded',sanitizeAuditContent({executionStatus:'limited'}))).toMatchObject({status:'incomplete'});
  expect(operationMetadata('correction',sanitizeAuditContent({delivery:'not_sent',reason:'authorization_changed_before_response'}))).toMatchObject({status:'denied',formalResult:false,filesCompleted:0});
 });
 it('does not count a technically completed but incomplete formal answer as business success',()=>{
  const project=(answerStatus:string,executionStatus='completed')=>operationMetadata('succeeded',sanitizeAuditContent({provider:'server_policy',executionStatus,answerStatus,notice:'private business text'}));
  expect(project('answered')).toMatchObject({status:'completed'});
  expect(project('partial')).toMatchObject({status:'partial',errorCode:'answer_incomplete',errorCategory:'data'});
  expect(project('unavailable')).toMatchObject({status:'incomplete',errorCode:'answer_data_unavailable',errorCategory:'data'});
  expect(project('needs_conditions')).toMatchObject({status:'clarification'});
  expect(project('answered','partial')).toMatchObject({status:'partial'});
  expect(JSON.stringify(project('partial'))).not.toContain('private business text');
 });
 it('tracks explicit legal recovery and removes success after a final authorization correction',()=>{
  expect(operationMetadata('running',{phase:'result_recovery',recoveryRequested:true})).toMatchObject({recoveryRequested:true});
  expect(operationMetadata('succeeded',{recoveryCompleted:true})).toMatchObject({status:'completed',recoveryCompleted:true});
  expect(operationMetadata('correction',{delivery:'not_sent',reason:'recovery_not_granted'})).toMatchObject({status:'denied',recoveryCompleted:false,errorCategory:'security'});
 });
 it('passes real metadata in the original mandatory audit RPC, including fragmented result archives',async()=>{
  const rpc=vi.fn(()=>({abortSignal:async()=>({data:{event_id:crypto.randomUUID(),sequence:1,event_hash:'a'.repeat(64),replayed:false},error:null})}));
  const id=crypto.randomUUID(),actor=crypto.randomUUID();
  const audit=createRpcAuditPort({rpc} as unknown as SupabaseClient,{actorId:actor,effectiveUserId:actor,sessionId:crypto.randomUUID(),expiresAt:Date.now()+10000},{keyId:'isolated',encryptionKey:new Uint8Array(32).fill(1),digestKey:new Uint8Array(32).fill(2)});
  await audit.append(id,'accounting',{protocol:'agent-model-attempt/1',provider:'deepseek',model:'deepseek-flash',attempt:1,inputTokens:20,usageStatus:'provider_reported'});
  expect(rpc.mock.calls[0]).toEqual(['ai_query_audit_append_operational',expect.objectContaining({p_metadata:expect.objectContaining({type:'model_attempt',inputTokens:20})})]);
  rpc.mockClear();await audit.append(id,'response_generated',{resultId:crypto.randomUUID(),table:{columns:[]},padding:'x'.repeat(90000)});
  expect(rpc.mock.calls.length).toBeGreaterThan(1);for(const call of rpc.mock.calls)expect(call).toEqual(['ai_query_audit_append_operational',expect.objectContaining({p_metadata:expect.objectContaining({formalResult:true})})]);
 });
 it('runs fixed evaluation cases against the production router with no model or data calls',()=>{expect(routeEvaluation().filter(r=>r.state==='failed')).toEqual([]);});
});

it('links requested and effective mode, attempt status and safe failure and recovery details to the deployment', () => {
  const commit = 'abcde'.repeat(8), sourceRequestId = crypto.randomUUID();
  expect(operationMetadata('tool_finished', sanitizeAuditContent({
    phase: 'task_routed', requestedMode: 'auto', executionRoute: 'bounded_agent',
    operations: { mode: 'professional', configurationVersion: 'environment/1' }, prompt: 'private prompt',
  }), commit)).toEqual({
    protocol: 'ai-operations/1', kind: 'tool_finished', type: 'lifecycle',
    commitSha: commit, phase: 'task_routed', requestedMode: 'auto', route: 'bounded_agent',
    mode: 'professional', configurationVersion: 'environment/1',
  });
  expect(operationMetadata('accounting', sanitizeAuditContent({
    protocol: 'agent-model-attempt/1', provider: 'deepseek', model: 'deepseek-flash', durationMs: 18000,
    httpStatus: 200, finishReason: 'length', state: 'failed', errorCode: 'invalid_response', error: 'private body',
  }))).toMatchObject({ model: 'deepseek-flash', modelHttpStatus: 200, finishReason: 'length', durationMs: 18000,
    attemptState: 'failed', errorCode: 'invalid_response' });
  expect(operationMetadata('failed', { failureCode: 'budget_exceeded', budgetRejection: 'account_admission', delivery: 'not_sent' }))
    .toMatchObject({ failureCode: 'budget_exceeded', errorCode: 'budget_exceeded', budgetRejection: 'account_admission', deliveryState: 'not_sent' });
  expect(operationMetadata('succeeded', { sourceRequestId, recoveryState: 'restored', recoveryCompleted: true }))
    .toMatchObject({ sourceRequestId, recoveryState: 'restored', recoveryCompleted: true });
  expect(operationMetadata('accounting', { protocol: 'agent-model-attempt/1', finishReason: 'raw supplier text', httpStatus: 'private' },
    'invalid-commit')).toEqual({ protocol: 'ai-operations/1', kind: 'accounting', type: 'model_attempt' });
});

it.each([false, true])('writes an accepted operational event against the deployed whitelist (expanded=%s)', async expanded => {
  const migration = readFileSync('supabase/migrations/20261125152942_ai_control_center.sql', 'utf8');
  const fields = /jsonb_object_keys\(meta\) k where k not in \(([^)]+)\)/.exec(migration)![1];
  const allowlisted = new Set([...fields.matchAll(/'([^']+)'/g)].map(match => match[1]));
  const stored: unknown[] = [];
  const rpc = vi.fn((name: string, args: { p_metadata: Record<string, unknown>; p_event_id: string }) => ({
    abortSignal: async () => {
      if (name.endsWith('_v2') && !expanded) return { data: null, error: { code: 'PGRST202', message: `Could not find ${name}` } };
      if (!name.endsWith('_v2')) expect(Object.keys(args.p_metadata).every(key => allowlisted.has(key))).toBe(true);
      stored.push(args.p_metadata);
      return { data: { event_id: args.p_event_id, sequence: stored.length, event_hash: 'a'.repeat(64), replayed: false }, error: null };
    },
  }));
  const actor = crypto.randomUUID(), requestId = crypto.randomUUID();
  const audit = createRpcAuditPort({ rpc } as unknown as SupabaseClient,
    { actorId: actor, effectiveUserId: actor, sessionId: crypto.randomUUID(), expiresAt: Date.now() + 10000 },
    { keyId: 'old-schema', encryptionKey: new Uint8Array(32).fill(1), digestKey: new Uint8Array(32).fill(2) });
  for (let event = 0; event < 2; event++) await audit.append(requestId, 'failed', {
    executionRoute: 'bounded_agent', requestedMode: 'auto', failureCode: 'provider_timeout', delivery: 'not_sent',
    operations: { mode: 'quick', configurationVersion: 'environment/1' },
  });
  expect(stored).toHaveLength(2);
  expect(stored[0]).toMatchObject({ route: 'bounded_agent', mode: 'quick', errorCode: 'provider_timeout' });
  if (expanded) expect(stored[0]).toMatchObject({ requestedMode: 'auto', failureCode: 'provider_timeout', deliveryState: 'not_sent' });
  else expect(stored[0]).not.toHaveProperty('requestedMode');
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(expanded
    ? ['ai_query_audit_append_operational_v2', 'ai_query_audit_append_operational_v2']
    : ['ai_query_audit_append_operational_v2', 'ai_query_audit_append_operational', 'ai_query_audit_append_operational']);
});
