const SERVER_AUDIT_CALL = /\b(?:withCriticalAudit|writeAuditBestEffort|writeAuditStackingSpace|writeCoreAudit)\s*\(/gi;
export const RELIABLE_ROUTES = new Map([
  ['src/app/api/company-registry/route.ts', [
    'companyRegistryAction.safeParse(', "evaluatePermission(context, 'business_write')",
    "await db.rpc('confirm_standard_company_registry_v1'", 'if (result.error) throw result.error',
  ]],
  ['src/app/api/admin/quarterly-reports/route.ts', [
    'await managementClient(request)', 'generateInput.safeParse(', 'patchInput.safeParse(',
    'client.from(publicationTable)', 'table.insert(', 'table.update(refreshed)', '.update(changes)',
    'if (saved.error)', 'if (!saved.data)',
  ]],
  ['src/app/api/admin/ai-trace-review/route.ts', ['await managementClient(request)', 'update.safeParse(',
    "await client.rpc('admin_update_ai_feedback_v1'", 'if (error) return failure(error.code)', 'data?.id !== entry.id']],
  ['src/app/api/notifications/route.ts', ['mark.safeParse(', 'configClient(token)', "await client.rpc('user_inbox_v1'", 'if (error) throw error', 'inbox.parse(data)']],
  ['src/app/api/admin/buildings/route.ts', ['await managementClient(request)', "await client.rpc('admin_save_building_v1'", 'if (error || !data?.id']],
  ['src/app/api/admin/buildings/enrichment/route.ts', ['await managementClient(request)', "await client.rpc('admin_building_enrichment_stage_v1'", "await client.rpc('admin_building_enrichment_review_v1'", 'staged?.building_id !== building_id', 'data?.building_id !== building_id']],
  ['src/app/api/admin/buildings/pipeline/route.ts', ['await managementClient(request)', "await client.rpc('admin_save_building_v1'", "p_action: 'promote'", 'data?.id !== input.data.id']],
  ['src/app/api/admin/buildings/photos/route.ts', ['await managementClient(request)', "await client.rpc('admin_building_photo_v1'", "await client.rpc('set_building_cover_photo_v1'", 'data !== input.data.id']],
  ['src/app/api/admin/knowledge-ledger/route.ts', ['await managementClient(request)', "await client.rpc('admin_ledger_write_v1'", "await write('finish'", 'receipt.data?.id !== id']],
  ['src/app/api/admin/health-check/route.ts', ['await managementClient(request)', 'schema.safeParse(', 'recovery.safeParse(',
    "await client.rpc('admin_health_v1'", "await client.rpc('restore_inactive_cleanup_v1'", 'if (error)']],
  ['src/app/api/admin/industry-dictionary/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('admin_industry_v1'", 'if (error)']],
  ['src/app/api/admin/backup/route.ts', ['await managementClient(request)', 'schema.safeParse(', 'await withCriticalAudit(', "await client.rpc('admin_backup_page_v1'", '}, true)']],
  ['src/app/api/admin/quarterly-publish/route.ts', ['await managementClient(request)', 'input.safeParse(', "await client.rpc('apply_quarterly_review_v1'", 'if (error)', 'receipt.data.length !== count']],
  ['src/app/api/update/admin-override/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('submit_quarterly_admin_override_v1'", 'return mutationResult(']],
  ['src/app/api/lease-submission/revise/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('revise_lease_transaction_v1'", 'return mutationResult(']],
  ['src/app/api/lease-submission/void/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('void_lease_transaction_v1'", 'return mutationResult(']],
  ['src/app/api/lease-submission/restore/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('restore_lease_transaction_v1'", 'return mutationResult(']],
  ['src/app/api/lease-submission/versions/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('admin_lease_versions_v1'", 'return mutationResult(']],
  // RLS and the site_system_config audit trigger run in the caller's transaction.
  ['src/app/api/system-config/route.ts', ["evaluatePermission(context, 'manage')", 'configUpdateSchema.safeParse(', 'await updateSystemConfig(client, context, input.data)']],
  // The service-only save function commits the override and its audit row together.
  ['src/app/api/admin/project-roadmap/route.ts',[
    "await dependencies.client.rpc('admin_project_roadmap_save'", "p_actor: identity.caller.id",
    "p_expected_revision: value.expected_revision", "roadmapOverride.parse(saved.data)",
  ]],
  ['src/app/api/admin/dev-plans/[[...path]]/route.ts',[
    'handleDevPlanRequest(', "await actor.client.rpc('admin_dev_plan_action'", "'create', input.id, input",
    "section ? 'delete_image' : 'delete'", "await adminAction(actor, 'export'",
  ]],
  ['src/app/api/intelligence/pitch/v2/projects/route.ts', [
    'await authorizePitch(request, pitchDependencies())', 'clientGenerationSchema.safeParse(raw)',
    'await generateClientProposal(ctx, input.data)', 'await createV2ClientShare(request)',
  ]],
  // generatePitchSlide uses writePitchJson with encrypted audit + pitch_model_budget per attempt.
  ['src/app/api/intelligence/pitch/v2/generate-slide/route.ts', [
    'withPitchRequest(', 'slideRequest.safeParse(', 'await generatePitchSlide(context, input.data)',
  ]],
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
    "await client.rpc('pitch_v2_admin_draft_remove'", 'canDeleteDraft(permissions, actor.actorId, owner)',
    'draftReceiptSchema.safeParse(data)', 'receipt.data.revision === input.revision + 1',
  ]],
  ['src/app/api/intelligence/pitch/v2/personal/route.ts',[
    'export const GET = withPitchRequest(', "import { POST as download } from '../download/route'", "case 'export': return download(request)",
  ]],
  ['src/app/api/intelligence/pitch/v2/export/route.ts',['export const GET = withPitchRequest(', 'export const POST = withPitchRequest(',
    "action: 'PPT_STUDIO_PDF_JOB'", "operation: 'export-status'", "action: 'PPT_STUDIO_EXPORT'", 'return pitchPdfStatus(context)', 'return renderPitchDownload(']],
  ['src/app/api/intelligence/pitch/v2/download/route.ts',['withPitchRequest(', "action: 'PPT_STUDIO_EXPORT'",
    "source: 'replay'", 'await renderPitchDownload(']],
  ['src/app/api/v2/ai/export/route.ts',['exportEvidence']],
  ['src/app/api/v2/ai/export/research/route.ts',['exportResearchEvidence']],
  ['src/app/api/v2/ai/knowledge/document/route.ts',['knowledgeDocument']],
  // Atomic ai_management_events and mandatory encrypted protocol-test audit are
  // enforced in the delegated handler/RPCs; PostgreSQL and real Auth tests cover failures.
  ['src/app/api/intelligence/management/route.ts',['await handleManagement(','queryHttpDependencies()']],
  ...['map/building-photos','map/sales-materials'].map(route=>[`src/app/api/${route}/route.ts`,['withCriticalAudit(']]),
  ...['admin/create-user','admin/reset-password','auth/complete-password-change','auth/request-password-reset','oss','map/submarket','admin/audit/export','lease-submission/export','audit-events/critical'].map(route=>[`src/app/api/${route}/route.ts`,['withCriticalAudit(']]),
  ['src/app/api/admin/users/route.ts', ['withCriticalAudit(', "await actor.rpc('offboard_user_and_release_assignments_v1'", "await actor.rpc('set_user_status_v1'"]],
  ['src/app/api/admin/building-sort/route.ts', ["await client.rpc('save_building_sort_group_v1'", "await client.rpc('import_building_baseline_sort_v1'", 'if (error)', 'data?.requestId !== body.requestId']],
  ['src/app/api/admin/transfer-submission/route.ts',["await client.rpc('transfer_lease_submission_v1'",'if (error)',"'TRANSFER_UNCONFIRMED'"]],
  ['src/app/api/admin/impersonate/route.ts', [
    "await configClient(token).rpc('impersonation_control_v1'", 'if (error || !data) return unavailable()',
    "'impersonate_start'", "'impersonate_switch'", "'impersonate_end'", "'impersonate_cancel'",
    'p_operation_seq: operation.seq', 'p_operation_id: operation.id',
    'return await control(token, action, target, sid, operation)',
    'return await control(token, action, null, sid, operation)',
  ]],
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
  ['supabase/migrations/20261227020100_true_impersonation_session_and_rls.sql', [
    'public.impersonation_control_v1(', 'insert into private.impersonation_sessions', "end_reason='switch'",
    'create trigger impersonation_receipt_v1 after insert or update of ended_at on private.impersonation_sessions',
    'execute function private.audit_impersonation_v1()', 'insert into public.audit_logs(',
    "then 'impersonate_start' else 'impersonate_end'", "raise exception 'IMPERSONATION_RECEIPT_MISSING'",
    'create trigger validate_impersonation_receipt_v1 before insert on public.audit_logs',
  ]],
  ['supabase/migrations/20261217143000_building_field_provenance_and_enrichment.sql', [
    'perform private.require_assignment_admin_v1()', 'public.admin_building_enrichment_stage_v1(',
    'public.admin_building_enrichment_review_v1(', 'insert into public.audit_logs', "'AI_FIELD_FILL'",
  ]],
  ['supabase/migrations/20261216040000_admin_undo_recovery_and_notifications.sql', [
    'perform private.require_assignment_admin_v1()', 'public.undo_project_assignment_batch_v1(',
    'public.restore_inactive_cleanup_v1(', 'insert into public.audit_logs(', "'PROJECTS_ASSIGNED'",
    "'undo_project_assignment_batch'", "'clear_inactive_assignments_and_drafts'",
    "'restore_inactive_assignments_and_drafts'", "'NOTIFICATIONS_READ'",
  ]],
  ['supabase/migrations/20261215210000_phase6_standard_company_registry.sql', [
    'public.confirm_standard_company_registry_v1(', 'insert into public.standard_company_registry as registry',
    'insert into public.audit_logs', "'COMPANY_REGISTRY_CONFIRM'",
  ]],
  ['supabase/migrations/20261215211000_phase6_quarterly_report_cms.sql', [
    'create trigger quarterly_research_publication_audit', 'after insert or update or delete on public.quarterly_research_publications',
    'execute function private.audit_quarterly_research_publication()', 'insert into public.audit_logs',
    "'QUARTERLY_RESEARCH_PUBLICATION_CHANGE'",
  ]],
  ['supabase/migrations/20261215173000_phase4c_ai_trace_and_feedback_review.sql', [
    'perform private.require_assignment_admin_v1()', 'insert into public.audit_logs(', "'AI_FEEDBACK_REVIEW_UPDATE'",
    'update private.ai_turn_feedback set review_status=', 'alter table public.ai_trace_runs enable row level security',
  ]],
  ['supabase/migrations/20261215123000_phase2_buildings_media_and_kb_ledger.sql', [
    'private.require_assignment_admin_v1()', 'insert into public.audit_logs(', "perform private.media_audit_v1('building_photos'",
    "perform private.media_audit_v1('buildings'", "perform private.media_audit_v1('building_sales_materials'",
  ]],
  ['supabase/migrations/20261215140000_admin_health_and_dictionary.sql', [
    'private.require_assignment_admin_v1()', 'public.admin_health_v1(', 'public.admin_industry_v1(',
    "'clear_inactive_assignments_and_drafts'", "'save_industry_dictionary'", 'insert into public.audit_logs(',
  ]],
  ['supabase/migrations/20261215113000_phase13_quarterly_review.sql', [
    'private.require_assignment_admin_v1()', 'private.foundation_actor_v1(true)', 'public.publish_quarterly_metrics_v1(p_year',
    'public.rollback_quarterly_publish_v1(active', 'public.patch_published_building_metric_v1(target',
  ]],
  ['supabase/migrations/20261215103000_phase1_admin_direct_quarterly_edit.sql', [
    'private.require_assignment_admin_v1()', "'ADMIN_QUARTERLY_OVERRIDE'", "'LEASE_TRANSACTION_REVISE'", 'insert into public.audit_logs(',
  ]],
  ['supabase/migrations/20261215100000_phase1_user_offboarding_and_assignments.sql', [
    "private.has_unified_permission('manage')", "public.set_user_status_v1(", "'ADMIN_DATA_OPERATION'", "update auth.users set banned_until", "'PROJECTS_ASSIGNED'", "'USER_OFFBOARDED_AND_RELEASED'", 'insert into public.audit_logs(',
  ]],
  ['src/lib/system-config/service.ts', ["await client.from('site_system_config').upsert(", "evaluatePermission(context, 'manage')"]],
  ['supabase/migrations/20261215060000_unified_system_config_and_role_permissions.sql', [
    "insert into public.audit_logs(", "'SYSTEM_CONFIG_UPDATE'", 'create trigger site_config_audit after insert or update or delete', 'insert into private.pitch_events']],
  ['src/lib/audit/coreEvents.ts', ["await client.from('audit_logs').insert(", 'await writeCoreAudit(', 'return auditUnavailable()']],
  ['src/lib/pitch-v2/http.ts', ['await checkPitchAuthority(', 'return auditCoreResponse(', 'return finish(response)',
    "await loadDataAuthority(client, actor, request.signal, 'pitch')", "evaluatePermission(permissions, 'ppt_studio')",
    'finishPitchAudit(verified, audit, summary, response)', 'fileFormat !== summary.format',
    "action: queued ? 'PPT_STUDIO_PDF_JOB' : action", "operation: queued ? 'queue' : operation"]],
  ['src/lib/pitch-v2/server-pdf-export.ts', ['await authorizeJob(', 'context.actor.actorId, context.actor.sessionId, organization,',
    'context.authority.permissionRevision', "client.rpc('pitch_v2_draft_scope'", 'grant.canClientExport',
    'receipt.fingerprint !== fingerprint', 'await pitchExportOrganization(context, edition) !== organization']],
  ['src/lib/pitch/business/client-proposal.ts', ["action: 'business_generate_commit'", "clientProposal: 'client-proposal/1'", 'await pitchRpc(ctx, command)']],
  ['src/lib/pitch-shared/data/store.ts', ["await ctx.client.rpc('pitch_studio_access'", 'p_actor: ctx.identity.actorId', 'p_session: ctx.identity.sessionId']],
  ['src/lib/pitch-shared/workspace/sharing-v2.ts', ["await client.rpc('pitch_workspace_v2_share_create'", 'transactionAudited: true']],
  ['src/lib/intelligence/control/managementHttp.ts', ['auditCoreResponse(', "'AI_CONFIG_UPDATE'", 'managementInputSchema.safeParse(']],
  ['src/features/colliers-ai/server/http.ts', ['auditCoreResponse(', "auditFile: 'original'", "auditFile: 'artifact'", "auditFile: 'research'"]],
  ['src/app/api/research/ai/[id]/route.ts', ["'RESEARCH_AI_GENERATE'", 'await writeCoreAudit(']],
  ['supabase/migrations/20261211031859_core_module_audit_projection.sql', [
    'after insert on private.pitch_events', 'after insert on private.ai_management_events',
    'public.ai_knowledge_upsert_chunk_embeddings(', 'insert into public.audit_logs',
  ]],
]);
