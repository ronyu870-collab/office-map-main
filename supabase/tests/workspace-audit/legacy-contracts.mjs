import assert from 'node:assert/strict';

// Install the last explicit definitions used by the dynamic SQL in migration 1.
// Some bodies mention tables outside this fixture. The catalog comparison below
// checks callable contracts only. business-faults.mjs executes the critical paths.
const sourceFiles = [
  ['20261026095401_fix_lease_transaction_audit_change_count.sql', 'private.audit_lease_transaction_update'],
  ['20261027100738_protect_building_identity_renames.sql', 'private.finish_building_identity_update'],
  ['20261027151600_preserve_merged_building_identities.sql', 'private.merge_verified_buildings'],
  ['20261113195000_market_communication_p0.sql', 'public.post_market_message'],
  ['20261121140949_fix_audit_export_role_check.sql', 'public.audit_complete_operation'],
  ['20261124142812_secure_lease_submission_transfer.sql', 'public.transfer_lease_submission_v1'],
  ['20261203170100_update_submarket_cover_audit.sql', 'public.update_submarket_cover'],
  ['20261211025430_admin_dev_plans.sql', 'public.admin_dev_plan_action'],
  ['20261211031859_core_module_audit_projection.sql', 'private.core_pitch_audit_projection private.core_ai_management_audit_projection public.ai_knowledge_upsert_chunk_embeddings'],
  ['20261211050930_admin_roadmap_overrides.sql', 'public.admin_project_roadmap_save'],
  ['20261215060000_unified_system_config_and_role_permissions.sql', 'private.site_config_change'],
  ['20261215063000_quarterly_publish_and_lease_family_active_view.sql', 'private.write_quarterly_metrics_v1 private.change_lease_version_v1'],
  ['20261215110000_phase1_building_baseline_sort.sql', 'private.write_building_sort_v1'],
  ['20261215123000_phase2_buildings_media_and_kb_ledger.sql', 'private.media_audit_v1'],
  ['20261215140000_admin_health_and_dictionary.sql', 'public.admin_industry_v1'],
  ['20261215173000_phase4c_ai_trace_and_feedback_review.sql', 'public.admin_update_ai_feedback_v1'],
  ['20261215210000_phase6_standard_company_registry.sql', 'public.confirm_standard_company_registry_v1'],
  ['20261215211000_phase6_quarterly_report_cms.sql', 'private.audit_quarterly_research_publication'],
  ['20261215212000_phase6_pitch_share_management_and_notifications.sql', 'public.pitch_v2_share_revoke_v1 public.pitch_v2_tour_request_update_v1'],
  ['20261215212500_phase6_stacking_plan_initialization.sql', 'public.stacking_plan_initialize_v1'],
  ['20261215213000_phase6_lease_expiry_assignment.sql', 'private.lease_expiry_save_v2 private.lease_expiry_assign_batch_v1 public.lease_expiry_review_save'],
  // The newer four-argument guard still delegates to this receipt-bearing overload.
  ['20261216020000_offboarding_active_submission_period.sql', 'public.offboard_user_and_release_assignments_v1'],
  ['20261216040000_admin_undo_recovery_and_notifications.sql', 'public.restore_inactive_cleanup_v1'],
  ['20261217120000_quarterly_reporting_scope.sql', 'public.assign_projects_v1 public.admin_health_v1'],
  ['20261217143000_building_field_provenance_and_enrichment.sql', 'public.admin_building_enrichment_stage_v1 public.admin_building_enrichment_review_v1'],
  ['20261224095500_backfill_comparison_area.sql', 'public.read_quarterly_backfill_v1 public.submit_quarterly_backfill_v1'],
  ['20261225100000_backfill_cloud_sync.sql', 'public.read_quarterly_backfill_v1 public.save_quarterly_backfill_drafts_v1 public.submit_quarterly_backfill_v2 public.submit_quarterly_backfill_v1'],
  ['20261227010100_p0_user_and_assignment_guards.sql', 'public.set_user_status_v1 public.offboard_user_and_release_assignments_v1 public.admin_update_user_role_v1 public.assign_projects_v1 public.undo_project_assignment_batch_v1'],
  ['20261227010200_p0_quarterly_restore_and_enrichment_guards.sql', 'public.admin_building_enrichment_review_v1'],
  ['20261227020200_impersonation_readonly_inbox_and_feedback.sql', 'public.transfer_lease_submission_v1 public.post_market_message public.user_inbox_v1'],
  ['20261227030100_quarterly_report_draft_and_status.sql', 'private.audit_quarterly_research_draft'],
  ['20261228002000_quarterly_area_and_restore_guards.sql', 'public.submit_quarterly_admin_override_v1'],
];

export async function verifyLegacyContracts({ sql, read }) {
  await sql('begin;set local check_function_bodies=on');
  try {
    // Supply row types for PL/pgSQL declarations only. None of these placeholder
    // tables is used by the functional simulations, which have separate fixtures.
    for (const relation of [
      'private.lease_version_requests', 'private.lease_transfer_requests', 'private.quarterly_override_requests',
      'private.building_sort_receipts_v1', 'private.ai_turn_feedback', 'private.assignment_batch_undo_archive',
      'private.inactive_cleanup_archive', 'public.lease_expiry_review_events', 'public.admin_roadmap_overrides',
      'public.standard_company_registry', 'public.pitch_v2_client_shares', 'public.pitch_v2_share_tour_requests',
      'public.stacking_plan_floors', 'public.stacking_plan_towers', 'public.building_field_provenance', 'public.building_brochure_data',
      'public.audit_operation_receipts', 'private.quarterly_backfill_receipts',
    ]) await sql('create table if not exists ' + relation + ' ()');
    const installed = [];
    for (const [file, list] of sourceFiles) {
      const source = await read('../../migrations/' + file);
      for (const name of list.split(' ')) {
        const declaration = new RegExp('create\\s+(?:or\\s+replace\\s+)?function\\s+' + name.replace('.', '\\.') +
          '\\s*\\([^)]*\\)[\\s\\S]*?\\bas\\s+(\\$[a-z0-9_]*\\$)[\\s\\S]*?\\1\\s*;', 'ig');
        const matches = [...source.matchAll(declaration)];
        const overloads = name === 'public.lease_expiry_review_save' || name === 'public.submit_quarterly_admin_override_v1'
          || (name === 'public.assign_projects_v1' && file.startsWith('20261227010100'));
        assert.equal(matches.length, overloads ? 2 : 1, file + ' ' + name);
        // Later migrations moved the pre-sync backfills and checked assignment writer to private.
        const moved = file.startsWith('20261224095500')
          || (file.startsWith('20261217120000') && name === 'public.assign_projects_v1');
        const target = moved ? name.replace('public.', 'private.') : name;
        installed.push(target);
        for (const [stmt] of matches) {
          await sql(stmt.replace(/^create\s+(?:or\s+replace\s+)?function/i, 'create or replace function').replace(name, target));
        }
      }
    }
    const contracts = () => sql(`
      select p.oid, n.nspname || '.' || p.proname as name,
        pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result,
        p.proretset, p.prosecdef, p.provolatile, p.proowner, p.proparallel,
        (select array_agg(x::text order by x::text) from unnest(p.proacl) x) as privileges,
        (select array_agg(x order by x) from unnest(p.proconfig) x where x not like 'lock_timeout=%') as config,
        has_function_privilege('anon',p.oid,'execute') as anon,
        has_function_privilege('authenticated',p.oid,'execute') as authenticated,
        has_function_privilege('service_role',p.oid,'execute') as service
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname || '.' || p.proname = any($1::text[])
      order by p.oid`, [installed]);
    // Deliberately use distinct grants for the synthetic roles so a reset to
    // default PUBLIC execution would be caught, even for overloads.
    await sql(`do $grant$
      declare f record;
      begin
        for f in select p.oid::regprocedure as spec,n.nspname as schema_name,p.proname
          from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname || '.' || p.proname in ('${installed.join("','")}')
        loop
          execute format('revoke execute on function %s from public,anon,authenticated,service_role',f.spec);
          execute format('grant execute on function %s to %I',f.spec,
            case when f.schema_name='private' or f.proname in ('audit_complete_operation',
              'set_user_status_v1','offboard_user_and_release_assignments_v1','lease_expiry_review_save')
            then 'service_role' else 'authenticated' end);
        end loop;
      end $grant$`);
    const before = await contracts();
    assert.equal(before.length, 53);
    const migration = await read('../../migrations/20261229011000_audit_outbox_and_identity.sql');
    const change = migration.slice(migration.indexOf('create or replace function public.save_quarterly_backfill_drafts_v1('),
      migration.indexOf('end $required_audit$;') + 'end $required_audit$;'.length);
    for (let attempt = 0; attempt < 2; attempt++) {
      await sql(change);
      assert.deepEqual(await contracts(), before);
      const markers = await sql(`
        select count(*) filter (where p.prosrc like '%/* ordinary-audit-v1 */%')::int as ordinary,
          count(*) filter (where p.prosrc like '%/* required-audit-v1 */%')::int as required
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname || '.' || p.proname = any($1::text[])`, [installed]);
      assert.deepEqual(markers, [{ordinary:35,required:4}]);
    }
    console.log('PASS: 53 legacy function contracts and grants, 35 ordinary and 4 required writers, two applications');
  } finally { await sql('rollback'); }
}
