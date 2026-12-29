const SERVER_AUDIT_CALL = /\b(?:withCriticalAudit|writeAuditBestEffort|writeAuditStackingSpace|writeCoreAudit)\s*\(/gi;
export const RELIABLE_ROUTES = new Map([
  ['src/app/api/drafts/[action]/route.ts', [
    'normalizeDraftAction(', 'validateDraftInput(action, await readBody(request))', 'isQuerySameOrigin(request)', 'hasImpersonationHeaders(request.headers)',
    'configClient(bearer)', 'await withRequestTimeout(8000, request.signal, async signal =>\n      client.rpc(DRAFT_ACTIONS[action], { p_input: input }).abortSignal(signal))',
    'if (error || !data)', "typeof data.error === 'string'",
  ]],
  ['src/app/api/company-registry/route.ts', [
    'companyRegistryAction.safeParse(', "evaluatePermission(context, 'business_write')",
    "await db.rpc('confirm_standard_company_registry_v1'", 'if (result.error) throw result.error',
  ]],
  ['src/app/api/admin/quarterly-reports/route.ts', [
    'await managementClient(request)', 'generateInput.safeParse(', 'patchInput.safeParse(',
    'releaseInput.safeParse(', "await client.rpc('release_quarterly_research_v1'", 'row.visibility !== visibility', 'row.published_at === null',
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
  ['src/app/api/update/admin-override/route.ts', ['await managementClient(request)', 'schema.safeParse(', "await client.rpc('submit_quarterly_admin_override_v1'", "await client.rpc('submit_quarterly_admin_override_draft_v1'", 'return mutationResult(']],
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
    "await actor.client.rpc('admin_dev_plan_versioned_action'", "p_expected_updated_at: updated_at",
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
    "await client.rpc('pitch_v2_draft_save'", "await client.rpc('pitch_v2_draft_archive'",
    "await getUserClient().rpc('pitch_v2_draft_restore'", 'canDeleteDraft(permissions, actor.actorId, owner)',
    'draftReceiptSchema.safeParse(data)', 'receipt.data.revision === input.revision + 1',
  ]],
  ['src/app/api/intelligence/pitch/v2/personal/route.ts',[
    'export const GET = withPitchRequest(', "import { POST as download } from '../download/route'", "case 'export': return download(request)",
  ]],
  ['src/app/api/intelligence/pitch/v2/export/route.ts',['export const GET = withPitchRequest(', "export const POST = withAuditOutcome('intelligence/pitch/v2/export', withPitchRequest(",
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
    "const request = configClient(token).rpc('impersonation_control_v1'", 'await new AuditBudget().wait(', 'request.abortSignal(signal)',
    'if (error || !data) return unavailable()', 'data.admin_user_id !== operation.actor',
    'data.operation_seq !== operation.seq', 'data.operation_id !== operation.id',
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
  ['src/lib/drafts/registry.ts', ['draft_restart', 'draft_save_batch', 'draft_file_complete', 'draft_resolve_conflict', 'draft_authorize_restore']],
  ['trigger/audit-outbox.ts', ["await client.rpc('audit_drain_outbox'", 'if (!data) break', 'deferred++', "await client.rpc('audit_compact_outbox')"]],
  ['supabase/migrations/20261229011000_audit_outbox_and_identity.sql', [
    'private.freeze_audit_outbox()', 'private.audit_resolve_actor(', 'private.process_audit_outbox(',
    'for update skip locked', 'dead_lettered_at', 'private.compact_processed_audit_outbox(', 'server_authoritative', 'client_observed', 'superseded_by=new.event_id',
  ]],
  ['supabase/migrations/20261229012000_workspace_drafts.sql', [
    'private.workspace_api(', 'private.workspace_clean(p_input)', 'private.workspace_audit(',
    'DRAFT_ADMIN_RESTORE', 'DRAFT_PERMISSION_DENIED', 'DRAFT_SAVE_FAILED', 'DRAFT_CONFLICT',
    'private.workspace_record_submission(', 'auth.uid()', 'private.workspace_allowed(',
  ]],
  ['supabase/migrations/20261229013000_audit_draft_health.sql', ['public.admin_audit_health()', 'private.audit_outbox', 'private.workspace_draft_conflicts']],
  ['supabase/migrations/20261229014000_p0_workspace_editors.sql', [
    'public.draft_restart(p_input jsonb)', "private.workspace_snapshot(d,'before_restart',actor)",
    "private.workspace_audit('DRAFT_CREATE'", "private.workspace_audit('DRAFT_PERMISSION_DENIED'",
    "private.workspace_audit('DRAFT_SAVE_FAILED'", 'public.submit_quarterly_admin_override_draft_v1(',
    "private.workspace_allowed('admin','colliers-china')", 'owner_id=actor and id=',
    "d.data#>>'{form,request,body}'", 'perform private.require_assignment_admin_v1()',
    'v_receipt:=public.submit_quarterly_admin_override_v1(', 'r.receipt=v_receipt', 'override_receipt_not_confirmed',
    'perform private.workspace_record_submission(p_owner,p_draft,p_operation,p_version,p_submission)',
    'perform private.workspace_archive_confirmed(actor,d.id,op,revision,op)',
    "private.workspace_api('file_prepare',p_input)", 'f.completed_at is null',
    'public.submit_lease_transaction_draft_v1(p_transaction jsonb,p_draft jsonb)',
    'workspace_lease_creation_receipt after insert on public.lease_transactions',
    'LEASE_START_REQUIRED', 'INVALID_LEASE_START_PAIR', 'item.is_lease_start_unknown',
    'perform private.workspace_archive_confirmed(actor,receipt_draft,receipt_draft,receipt_version,new.id)',
    'values(actor,task,new.id,receipt_draft,receipt_version,',
    'insert into private.lease_creation_receipts(', 'prior:=public.lease_creation_receipt_v1(task,p_transaction)',
    "prior->>'submission_id' is distinct from saved->>'id'", 'lease_receipt_not_confirmed',
  ]],
  ['supabase/migrations/20261229021000_lease_start_compatibility.sql', [
    'private.ih_ai_lease_research_snapshot(jsonb,uuid,uuid,uuid,text)',
    'revision:=replace(revision,entry_step,normalize||entry_step)',
    'revision:=replace(revision,pair_step,pair_step||strict_month)',
    'LEASE_START_COMPATIBILITY_VERIFICATION_FAILED',
  ]],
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
  ['src/lib/audit/protectedDelivery.ts', ['private remaining = 3_000', 'await withRequestTimeout(Math.ceil(this.remaining)', 'body.cancel(', 'Math.min(100,', 'withRequestTimeout(limit,', "'Cache-Control': 'no-store'"]],
  ['src/lib/serverAudit.ts', ['await budget.wait(', 'write.abortSignal(signal)', 'await budget.release(response)', 'return auditUnavailable(',
    "request.select('id,actor_id,action_type,target_table,target_id,state')", 'data.length === 1', 'row?.id !== id',
    "row.state !== 'pending'", 'row.actor_id !== payload.user_id', 'row.action_type !== payload.action_type',
    'await complete(id,', 'result.data === true']],
  ['src/lib/audit/coreEvents.ts', ["client.from('audit_logs').insert(", 'deliveryBudget(response)', 'await budget.wait(', 'await budget.release(response)', "writeCoreAudit(client, event, 'success', response.status, signal)", 'write.abortSignal(signal)', 'return auditUnavailable()', 'after(deliver)', "_delivery: 'audit_outbox'", "tier !== 'A'"]],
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
  ['src/app/api/research/ai/[id]/route.ts', ["'RESEARCH_AI_GENERATE'", 'scheduleCoreAudit(']],
  ['supabase/migrations/20261211031859_core_module_audit_projection.sql', [
    'after insert on private.pitch_events', 'after insert on private.ai_management_events',
    'public.ai_knowledge_upsert_chunk_embeddings(', 'insert into public.audit_logs',
  ]],
]);
