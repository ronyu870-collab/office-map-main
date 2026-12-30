// @vitest-environment node
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const sql = (file: string) => readFileSync('supabase/migrations/' + file + '.sql', 'utf8')
function definition(file: string, name: string) {
  const source = sql(file)
  const start = source.indexOf('create or replace function public.' + name + '(')
  expect(start).toBeGreaterThan(-1)
  return source.slice(start, source.indexOf('end $$;', start) + 7)
}

it('keeps quarterly reporting separate from profile health in the migrated queries', async () => {
  const db = new PGlite()
  try {
    await db.exec(definition('20261227040200_building_assignment_guards', 'admin_buildings_read_v1'))
    await db.exec(definition('20261217120000_quarterly_reporting_scope', 'admin_health_v1'))
    const migration = sql('20261230010000_building_area_status')
    await db.exec(migration)
    await db.exec(migration)
    // Exercise the changed projections independently of the unrelated assignment and audit tables.
    const { rows } = await db.query<{ proname: string; prosrc: string }>(
      "select proname, prosrc from pg_proc where proname in ('admin_buildings_read_v1','admin_health_v1')")
    const sources = Object.fromEntries(rows.map(r => [r.proname, r.prosrc]))
    const join = sources.admin_buildings_read_v1.match(/from public\.buildings b[^;]+?\) latest on true/)?.[0]
    const gap = sources.admin_health_v1.match(/\(coalesce\(b\.leasable_area[^\n]+? as area/)?.[0]
    expect(sources.admin_health_v1).not.toContain('public.building_metrics')
    await db.exec(`
      create table buildings(id int, leasable_area int);
      create table building_metrics(id int, building_id int, record_year int, record_quarter int, total_area int, is_draft boolean);
      insert into buildings values (1,12000),(2,300),(3,null),(4,500);
      insert into building_metrics values (1,2,2026,1,300,false),(2,2,2026,2,null,false),
        (3,2,2026,3,900,true),(4,3,2026,1,100,false),(5,4,2026,2,500,true);
    `)
    const result = await db.query(`select b.id, latest.total_area, latest.latest_report_quarter, ${gap} ${join} order by b.id`)
    expect(result.rows).toEqual([
      { id: 1, total_area: null, latest_report_quarter: null, area: false },
      { id: 2, total_area: null, latest_report_quarter: '2026Q2', area: false },
      { id: 3, total_area: 100, latest_report_quarter: '2026Q1', area: true },
      { id: 4, total_area: null, latest_report_quarter: null, area: false },
    ])
  } finally { await db.close() }
})
