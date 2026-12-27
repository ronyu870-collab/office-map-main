import assert from 'node:assert/strict';
import test from 'node:test';
import { reliableSourceGaps,unawaitedServerAuditCalls } from './audit-coverage-policy.mjs';
test('critical routes cannot pass through an audit keyword or ordinary managed task',()=>{
 const path='src/app/api/admin/create-user/route.ts';
 assert.ok(reliableSourceGaps(path,"// audit_logs\nawait writeAuditBestEffort(client,{action_type:'CREATE_USER'});").length);
 assert.ok(reliableSourceGaps(path,"scheduleAuditBestEffort(client,{action_type:'CREATE_USER'});").length);
 assert.deepEqual(reliableSourceGaps(path,'return await withCriticalAudit(client,payload,context,run);'),[]);
});
test('managed ordinary summaries need no awaited network write while reliable effects cannot be detached',()=>{
 assert.deepEqual(unawaitedServerAuditCalls("scheduleAuditBestEffort(client,{action_type:'BUILDING_PHOTO_ACCESS'});"),[]);
 assert.deepEqual(unawaitedServerAuditCalls('await withCriticalAudit(client,payload,context,run);'),[]);
 assert.deepEqual(unawaitedServerAuditCalls('return withCriticalAudit(client,payload,context,run);'),[]);
 assert.deepEqual(unawaitedServerAuditCalls('void withCriticalAudit(client,payload,context,run);'),['withCriticalAudit']);
});
test('simulation start, switch and exit require the awaited transaction and error handling', () => {
  const path = 'src/app/api/admin/impersonate/route.ts';
  const source = "await configClient(token).rpc('impersonation_control_v1',p); if (error || !data) return unavailable();" +
    "['impersonate_start','impersonate_switch','impersonate_end','impersonate_cancel']; " +
    'p_operation_seq: operation.seq, p_operation_id: operation.id; ' +
    'return await control(token, action, target, sid, operation); return await control(token, action, null, sid, operation)';
  assert.deepEqual(reliableSourceGaps(path, source), []);
  for (const marker of ['await configClient', 'if (error || !data)', 'impersonate_switch', 'impersonate_cancel',
    'p_operation_seq', 'p_operation_id', 'return await control', 'null, sid, operation', 'target, sid, operation']) {
    assert.ok(reliableSourceGaps(path, source.replace(marker, '')).length);
  }
});
test('transactional stacking contracts include both mutations and export evidence',()=>{
 const path='src/app/api/stacking-plan/[buildingId]/route.ts';
 assert.ok(reliableSourceGaps(path,"await client.rpc('stacking_plan_space_save',payload)").length);
 assert.deepEqual(reliableSourceGaps(path,"client.rpc('stacking_plan_space_save',p);client.rpc('stacking_plan_source_attach',p);withCriticalAudit(c,{action_type:'STACKING_PLAN_EXPORT'},x,r);withCriticalAudit(c,{action_type:'STACKING_PLAN_ORIGINAL_DOWNLOAD'},x,r)"),[]);
});
test('atomic lease transfer requires its awaited audited RPC and ambiguous-result failure handling',()=>{
 const path='src/app/api/admin/transfer-submission/route.ts';
 assert.ok(reliableSourceGaps(path,"await client.rpc('unrelated',p); if (error) throw error;").length);
 assert.ok(reliableSourceGaps(path,"void client.rpc('transfer_lease_submission_v1',p)").length);
 assert.deepEqual(reliableSourceGaps(path,"await client.rpc('transfer_lease_submission_v1',p); if (error) return failure('unknown','TRANSFER_UNCONFIRMED',503);"),[]);
});
test('cloud drafts require both audited mutations with matching revision receipts',()=>{
 const path='src/app/api/intelligence/pitch/v2/drafts/route.ts';
 const save="await client.rpc('pitch_v2_draft_save',p); draftReceiptSchema.safeParse(data);";
 const remove="canDeleteDraft(permissions, actor.actorId, owner); await client.rpc('pitch_v2_draft_remove',p); await client.rpc('pitch_v2_admin_draft_remove',p);";
 assert.equal(reliableSourceGaps(path,save+remove).length,1);
 assert.deepEqual(reliableSourceGaps(path,save+remove+'receipt.data.revision === input.revision + 1'),[]);
});
test('team slides require awaited audited mutations, reference metadata and validated receipts',()=>{
 const path='src/app/api/intelligence/pitch/v2/team-slides/route.ts';
 const save="await client.rpc('pitch_v2_team_save',{p_reference: reference}); saveReceipt.safeParse(data);";
 const remove="await client.rpc('pitch_v2_team_remove',p); removeReceipt.safeParse(data);";
 assert.equal(reliableSourceGaps(path,save).length,2);
 assert.equal(reliableSourceGaps(path,remove).length,3);
 assert.deepEqual(reliableSourceGaps(path,save.replace('p_reference: reference','p')+remove),['p_reference: reference']);
 assert.equal(reliableSourceGaps(path,save+remove.replace('await','void')).length,1);
 assert.deepEqual(reliableSourceGaps(path,save+remove),[]);
});
test('legacy personal requests delegate to the standard audited download handler',()=>{
 const route='src/app/api/intelligence/pitch/v2/personal/route.ts';
 const signals=['export const GET = withPitchRequest(', "import { POST as download } from '../download/route'", "case 'export': return download(request)"];
 assert.deepEqual(reliableSourceGaps(route,signals.join('\n')),[]);
 for(const required of signals){
   assert.deepEqual(reliableSourceGaps(route,signals.filter(value=>value!==required).join('\n')),[required]);
 }
});
