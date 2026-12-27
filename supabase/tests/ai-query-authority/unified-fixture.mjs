import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { installImpersonationChecks } from '../phase0-foundations/fixture.mjs';

const load = file => readFile(new URL('../../migrations/' + file, import.meta.url), 'utf8');

export function section(sql, start, end) {
  const from = sql.indexOf(start);
  const to = sql.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, 'Missing test fixture SQL: ' + start);
  return sql.slice(from, to);
}

// Install the production authority and its dependencies without installing
// unrelated workspace, audit-management or industry configuration changes.
export async function installUnifiedQueryAuthority(sql, { pitch = false } = {}) {
  await sql.query(await load('20261125152942_ai_control_center.sql'));
  await sql.query(`alter table public.user_roles add column session_id uuid;
    update public.user_roles r set session_id=s.id
    from (select distinct on(user_id) user_id,id from auth.sessions order by user_id,id) s
    where r.user_id=s.user_id`);
  const unified = await load('20261215060000_unified_system_config_and_role_permissions.sql');
  await installUnifiedPermissionContext(sql, { pitch, unified });
  await installDataAuthority(sql, unified, pitch);
}

async function installDataAuthority(sql, unified, pitch) {
  await sql.query([
    section(unified, 'create or replace function private.unified_source_revision', '-- Recompute both old signatures'),
    section(unified, 'create or replace function private.unified_data_authority',
      pitch ? '-- Organization is a data boundary' : 'create or replace function private.pitch_query_authority'),
  ].join('\n'));
}

// Browser and map fixtures need the session-aware RPC without replacing their
// existing query grants or installing the rest of the AI authority.
export async function installUnifiedPermissionContext(sql, { pitch = false, unified } = {}) {
  unified ??= await load('20261215060000_unified_system_config_and_role_permissions.sql');
  const pitchFoundation = await load('20261125165826_pitch_studio_foundation.sql');
  await sql.query([
    pitch ? '' : section(pitchFoundation, 'create function private.pitch_session', 'create function private.pitch_access'),
    section(unified, '-- The submission-period', 'alter table public.industry_classification'),
    section(unified, 'insert into public.site_system_config', 'create or replace function private.site_config_change'),
    section(unified, '-- Login session markers', '-- Session-bearing browser writes'),
  ].join('\n'));
}

// These E2Es also exercise narrower document, field and export grants. Require
// both production resolvers so those fixtures can only restrict unified access.
export async function installScopedBrowserAuthority(sql, { pitch = false } = {}) {
  const unified = await load('20261215060000_unified_system_config_and_role_permissions.sql');
  await installUnifiedPermissionContext(sql, { pitch, unified });
  // The browser proxy checks the authenticated login before dispatching any AI request.
  await sql.query('alter table auth.sessions add column created_at timestamptz not null default now()');
  await installImpersonationChecks(sql);
  await sql.query(`alter function private.ai_query_authority(uuid,uuid,uuid) rename to fixture_scoped_authority;
    revoke all on function private.fixture_scoped_authority(uuid,uuid,uuid) from public,anon,authenticated,service_role`);
  await installDataAuthority(sql, unified, pitch);
  await sql.query(`
    create or replace function private.ai_query_authority(p_actor uuid,p_effective uuid,p_session uuid)
    returns jsonb language plpgsql security definer set search_path='' as $$
    declare current_access jsonb; scoped jsonb;
    begin
      current_access := private.unified_data_authority(p_actor,p_effective,p_session,false);
      if current_access->>'allowed' is distinct from 'true' then return current_access; end if;
      scoped := private.fixture_scoped_authority(p_actor,p_effective,p_session);
      if scoped->>'allowed' is distinct from 'true' then return scoped; end if;
      if ((current_access->'capabilities') @> (scoped->'capabilities')
        and (current_access->'fields') @> (scoped->'fields')
        and current_access->>'all_buildings'='true' and current_access->>'all_submarkets'='true') is not true
        then return '{"allowed":false}'; end if;
      return current_access || jsonb_build_object(
        'capabilities', scoped->'capabilities', 'fields', scoped->'fields',
        'all_submarkets', scoped->'all_submarkets', 'submarkets', scoped->'submarkets',
        'all_buildings', scoped->'all_buildings', 'building_ids', scoped->'building_ids',
        'permission_revision', encode(sha256(convert_to(
          (current_access->>'permission_revision') || (scoped->>'permission_revision'),'UTF8')),'hex'));
    end $$;
    revoke all on function private.ai_query_authority(uuid,uuid,uuid) from public,anon,authenticated;
    grant execute on function private.ai_query_authority(uuid,uuid,uuid) to service_role;
  `);
}
