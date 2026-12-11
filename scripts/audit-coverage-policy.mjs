const SERVER_AUDIT_CALL = /\b(?:withCriticalAudit|writeAuditBestEffort|writeAuditStackingSpace)\s*\(/gi;
export const RELIABLE_ROUTES = new Map([
  ['src/app/api/intelligence/pitch/ai/route.ts',['handleAiRequest(', 'pitch_studio_access']],
  ['src/app/api/intelligence/pitch/workspace/route.ts',['handleWorkspaceRequest(', 'pitch_studio_access']],
  ['src/app/api/intelligence/pitch/business/route.ts',['handleBusinessRequest(', 'pitch_studio_access']],
  ['src/app/api/intelligence/pitch/library/route.ts',['handleLibraryRequest(', 'pitch_studio_access']],
  // inspectPitchVisuals requires an encrypted audit receipt before the model budget can be reserved.
  ['src/app/api/intelligence/pitch/v2/visual-inspect/route.ts',[
    'withPitchRequest(', 'readPitchSourceReceipt(', 'await inspectPitchVisuals(context, input.data.deck)',
  ]],
  // Both service-only team RPCs write private.pitch_events in the mutation transaction.
  ['src/app/api/intelligence/pitch/v2/team-slides/route.ts',[
    "await client.rpc('pitch_v2_team_save'", "await client.rpc('pitch_v2_team_remove'",
    'p_reference: reference', 'saveReceipt.safeParse(data)', 'removeReceipt.safeParse(data)',
  ]],
  ['src/app/api/intelligence/pitch/v2/drafts/route.ts',[
    "await client.rpc('pitch_v2_draft_save'", "await client.rpc('pitch_v2_draft_remove'",
    'draftReceiptSchema.safeParse(data)', 'receipt.data.revision === input.revision + 1',
  ]],
  ['src/app/api/intelligence/pitch/route.ts',['handlePitchRequest(', 'pitch_studio_access']],
  // Atomic ai_management_events and mandatory encrypted protocol-test audit are
  // enforced in the delegated handler/RPCs; PostgreSQL and real Auth tests cover failures.
  ['src/app/api/intelligence/management/route.ts',['await handleManagement(','queryHttpDependencies()']],
  ...['map/building-photos','map/sales-materials'].map(route=>[`src/app/api/${route}/route.ts`,['withCriticalAudit(']]),
  ...['admin/create-user','admin/reset-password','admin/users','auth/complete-password-change','oss','map/submarket','admin/audit/export','lease-submission/export','audit-events/critical'].map(route=>[`src/app/api/${route}/route.ts`,['withCriticalAudit(']]),
  ['src/app/api/admin/transfer-submission/route.ts',["await client.rpc('transfer_lease_submission_v1'",'if (error)',"'TRANSFER_UNCONFIRMED'"]],
  ['src/app/api/admin/impersonate/route.ts',[".from('audit_logs')","if (insertError)"]],
  ['src/app/api/communication/route.ts',[".rpc('post_market_message'"]],
  ['src/app/api/stacking-plan/[buildingId]/route.ts',[".rpc('stacking_plan_space_save'",".rpc('stacking_plan_source_attach'",'withCriticalAudit(',"action_type:'STACKING_PLAN_EXPORT'","action_type:'STACKING_PLAN_ORIGINAL_DOWNLOAD'"]],
]);
export function unawaitedServerAuditCalls(text) {
  const violations = [];
  SERVER_AUDIT_CALL.lastIndex = 0;
  for (const match of text.matchAll(SERVER_AUDIT_CALL)) {
    const index = match.index ?? 0;
    const prefix = text.slice(Math.max(0, index - 80), index);
    if (/(?:async\s+)?function\s+$/.test(prefix)) continue;
    if (/\b(?:await|return)\s+$/.test(prefix)) continue;
    violations.push(match[0].replace(/\s*\($/, ''));
  }
  return violations;
}

export function reliableSourceGaps(path,text){return (RELIABLE_ROUTES.get(path)||[]).filter(marker=>!text.includes(marker));}
