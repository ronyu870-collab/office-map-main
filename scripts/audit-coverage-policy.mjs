const SERVER_AUDIT_CALL = /\b(?:withCriticalAudit|writeAuditBestEffort|writeAuditStackingSpace|writeCoreAudit)\s*\(/gi;
export const RELIABLE_ROUTES = new Map([
  // The service-only save function commits the override and its audit row together.
  ['src/app/api/admin/project-roadmap/route.ts',[
    "await dependencies.client.rpc('admin_project_roadmap_save'", "p_actor: identity.caller.id",
    "p_expected_revision: value.expected_revision", "roadmapOverride.parse(saved.data)",
  ]],
  ['src/app/api/admin/dev-plans/[[...path]]/route.ts',[
    'handleDevPlanRequest(', "await actor.client.rpc('admin_dev_plan_action'", "'create', input.id, input",
    "section ? 'delete_image' : 'delete'", "await adminAction(actor, 'export'",
  ]],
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
  ['src/app/api/intelligence/pitch/v2/personal/route.ts',[
    'export const POST = withPersonalPitch(', "user.rpc('pitch_v2_visible_drafts')", "summarize({ title: deck.data.title",
    'await renderDownload(deck.data, format)', "await read('revision')",
  ]],
  ['src/app/api/intelligence/pitch/v2/export/route.ts',['withPitchRequest(', "action: 'PPT_STUDIO_EXPORT'"]],
  ['src/app/api/intelligence/pitch/v2/download/route.ts',['withPitchRequest(', "action: 'PPT_STUDIO_EXPORT'"]],
  ['src/app/api/intelligence/query/artifact/route.ts',["handleResultRecovery(", "'artifact'"]],
  ['src/app/api/intelligence/query/document/route.ts',["handleResultRecovery(", "'document'"]],
  ['src/app/api/v2/ai/export/route.ts',['exportEvidence']],
  ['src/app/api/v2/ai/export/research/route.ts',['exportResearchEvidence']],
  ['src/app/api/v2/ai/knowledge/document/route.ts',['knowledgeDocument']],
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


export const CORE_AUDIT_SOURCES = new Map([
  ['src/lib/audit/coreEvents.ts', ["await client.from('audit_logs').insert(", 'await writeCoreAudit(', 'return auditUnavailable()']],
  ['src/lib/pitch-v2/http.ts', ['await checkPitchAuthority(', 'return auditCoreResponse(', 'return finish(response)',
    "action: 'PPT_STUDIO_EXPORT'", "await client.rpc('pitch_personal_scope'", 'await scope() !== organization',
    'finishPitchAudit(verified, audit, summary, response)']],
  ['src/lib/pitch/http.ts', ['await downloadArtifact(', 'return auditCoreResponse(']],
  ['src/lib/pitch/library/http.ts', ['await sourceFile(', 'return finish(response)']],
  ['src/lib/pitch-shared/workspace/sharing-v2.ts', ["await client.rpc('pitch_workspace_v2_share_create'", 'transactionAudited: true']],
  ['src/lib/pitch/workspace/http.ts', ['auditCoreResponse(', 'return finish(workspaceFailure(error))']],
  ['src/lib/intelligence/control/managementHttp.ts', ['auditCoreResponse(', "'AI_CONFIG_UPDATE'", "'AI_GRANT_UPDATE'"]],
  ['src/lib/intelligence/query/recoveryHttp.ts', ['auditCoreResponse(', 'return finish(response)', "'RESEARCH_REPORT_EXPORT'"]],
  ['src/features/colliers-ai/server/http.ts', ['auditCoreResponse(', "auditFile: 'original'", "auditFile: 'artifact'", "auditFile: 'research'"]],
  ['src/app/api/research/ai/[id]/route.ts', ["'RESEARCH_AI_GENERATE'", 'await writeCoreAudit(']],
  ['src/lib/intelligence/agent/agentHttp.ts', ["'RESEARCH_AI_GENERATE'", 'await writeCoreAudit(']],
  ['supabase/migrations/20261211031859_core_module_audit_projection.sql', [
    'after insert on private.pitch_events', 'after insert on private.ai_management_events',
    'public.ai_knowledge_upsert_chunk_embeddings(', 'insert into public.audit_logs',
  ]],
]);
