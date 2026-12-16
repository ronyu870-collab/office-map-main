import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
  const pitchFoundation = await load('20261125165826_pitch_studio_foundation.sql');
  await sql.query([
    pitch ? '' : section(pitchFoundation, 'create function private.pitch_session', 'create function private.pitch_access'),
    section(unified, '-- The submission-period', 'alter table public.industry_classification'),
    section(unified, 'insert into public.site_system_config', 'create or replace function private.site_config_change'),
    section(unified, '-- Login session markers', '-- Session-bearing browser writes'),
    section(unified, 'create or replace function private.unified_source_revision', '-- Recompute both old signatures'),
    section(unified, 'create or replace function private.unified_data_authority',
      pitch ? '-- Organization is a data boundary' : 'create or replace function private.pitch_query_authority'),
  ].join('\n'));
}
