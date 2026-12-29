import { read, section } from '../phase0-foundations/fixture.mjs';

// Disposable Auth and AI browser stacks use the real session guard, outbox and private
// draft API. They do not need the rest of the cross-module editor migrations.
async function installDraftCore(db) {
  const login = await read('20261227020100');
  const writers = await read('20261227020200');
  const audit = await read('20261229011000');
  const workspace = await read('20261229012000');
  const editors = await read('20261229014000');
  await db.query([
    section(login, 'create or replace function private.reject_impersonation_writes_v1()', 'do $$'),
    section(writers, 'create or replace function private.assert_live_writer_v1(', '-- Guard all three draft mutations'),
    section(audit, 'create table if not exists private.audit_outbox', 'create or replace function private.audit_critical_business_change'),
    `revoke all on function private.audit_trusted_session(), private.audit_context(), private.audit_resolve_actor(text,text,jsonb),
      private.audit_quarter(text,text), private.workspace_clean(jsonb,int,boolean), private.freeze_audit_outbox(),
      private.mark_audit_pending() from public,anon,authenticated,service_role;`,
  ].join('\n'));

  // The lease stack has no Storage service. No bucket or policy changes are needed here.
  await db.query(section(workspace, 'begin;', "-- Take Storage's policy lock") + 'commit;');
  await db.query(section(editors, 'begin;', '-- A business command') + 'commit;');
}

export async function installPitchArchive(db) {
  await installDraftCore(db);
  const editors = await read('20261229015000');
  // Preserve the top-level backfill and separate constraint validations.
  const upgrade = section(editors, 'begin;', '-- Extend only the private draft bucket');
  for (const statement of upgrade.split('-- statement-breakpoint')) {
    if (statement.trim()) await db.query(statement);
  }
  await db.query([
    section(editors, 'create or replace function private.workspace_allowed(', 'create or replace function private.workspace_clean'),
    section(editors, 'create or replace function public.pitch_v2_visible_drafts()', '-- Keep the historical admin reply'),
  ].join('\n'));
}

export async function installNonPitchDrafts(db) {
  // In isolated stacks without Pitch, deny its namespace.
  await db.query(`create or replace function private.unified_draft_org() returns text
    language sql stable set search_path='' as $$ select null::text $$;
    revoke all on function private.unified_draft_org() from public,anon,authenticated,service_role;`);
  await installDraftCore(db);
}

export async function installLeaseEditors(db) {
  await installNonPitchDrafts(db);
  const editors = await read('20261229014000');
  await db.query(section(editors, '-- A business command', '-- Every category must have') +
    section(editors, '-- A creation is keyed by its editor task', 'commit;'));

  // Revisions now verify the exact source via the production admin-only family RPC.
  // Load its real authorization guard without installing the unrelated quarterly workflow.
  const roles = await read('20261215100000');
  const overrides = await read('20261215103000');
  await db.query([
    section(roles, 'create or replace function private.require_assignment_admin_v1()', '-- Status changes'),
    section(overrides, 'create or replace function public.admin_lease_versions_v1(', 'revoke all on function public.submit_quarterly_admin_override_v1'),
    'revoke all on function public.admin_lease_versions_v1(uuid,uuid,boolean) from public,anon,service_role;',
    'grant execute on function public.admin_lease_versions_v1(uuid,uuid,boolean) to authenticated;',
  ].join('\n'));
}
