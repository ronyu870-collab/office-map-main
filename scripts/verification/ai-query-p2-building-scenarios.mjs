import assert from 'node:assert/strict';

/** Load only existing production catalogue schema into the disposable local Auth fixture. */
export async function setupP2Buildings(db, load) {
  for (const [table, file, end] of [
    ['lease_building_name_map', '20260915053000_create_historical_lease_read_layer_v1.sql', 'with candidate_aliases as ('],
    ['lease_building_project_map', '20260915060530_expand_historical_building_identity_governance_v2.sql', 'create temp table _safe_exact_aliases ('],
  ]) {
    if ((await db.query('select to_regclass($1) relation', [`public.${table}`])).rows[0].relation) continue;
    const source = await load(file), start = source.indexOf(`create table if not exists public.${table} (`), finish = source.indexOf(end);
    assert.ok(start >= 0 && finish > start); await db.query(source.slice(start, finish));
  }
  if (!(await db.query("select to_regclass('public.building_photos') relation")).rows[0].relation) {
    await db.query(await load('20261105153236_building_photos.sql'));
  }
}
