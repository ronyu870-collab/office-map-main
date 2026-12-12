import assert from 'node:assert/strict';

const ids = {
  latest: '33333333-3333-4333-8333-333333333333',
  area: '33333333-3333-4333-8333-333333333334',
  locked: '33333333-3333-4333-8333-333333333335',
  missing: '33333333-3333-4333-8333-333333333336',
  departed: '33333333-3333-4333-8333-333333333337',
};
const actor = '11111111-1111-4111-8111-111111111111';
const formerActor = '22222222-2222-4222-8222-222222222222';
const source = (sql, from, to) => sql.slice(sql.indexOf(from), sql.indexOf(to));

export async function exerciseRollover({ setup, connect, migration, baseSchema, auditSchema, waitUntil, waiting }) {
  await setup.query(`
    alter table auth.users add column deleted_at timestamptz, add column banned_until timestamptz;
    update auth.users set banned_until = now() + interval '1 year' where id = '${formerActor}';
    alter table public.user_roles add column chinese_name text, add column full_name text;
    update public.user_roles set chinese_name = '合成负责人', role = 'admin' where user_id = '${actor}';
    ${source(baseSchema, 'create or replace function private.is_admin()', 'create or replace function private.handle_new_user()')}
    alter table public.buildings add column name text, add column is_active boolean default true,
      add column tracking_scope text default 'tracked', add column project_type text default 'stock';
    update public.buildings set name = '多次提交楼';
    alter table public.app_settings enable row level security;
    grant select, update on public.app_settings to authenticated;
    create policy "authenticated read app settings" on public.app_settings for select to authenticated using (true);

    ${source(baseSchema, 'create table public.building_metrics (', 'create table public.lease_transactions (')}
    ${source(baseSchema, 'create table public.audit_logs (', 'create index buildings_active_name_idx')}
    create trigger building_metrics_set_updated_at before update on public.building_metrics
      for each row execute function private.set_updated_at();
    ${source(auditSchema, 'create function private.audit_critical_business_change()', 'create trigger audit_critical_buildings')}
    ${source(auditSchema, 'create trigger audit_critical_metrics', '-- Bounded adapter')}
  `);

  await setup.query(migration);
  await setup.query(migration);
  await setup.query(`
    update private.quarterly_rollout_control set quarter_configuration_frozen = true;
    update public.app_settings set value = '4' where key = 'current_submission_quarter';
    update public.future_supply_assignments set record_quarter = 4 where record_quarter = 3;
    insert into public.buildings(id, name, grade) values
      ('${ids.area}', '仅填面积楼', 'A'), ('${ids.locked}', '已锁定楼', 'A'),
      ('${ids.missing}', '缺口楼', 'A'), ('${ids.departed}', '离职分配楼', 'A');
    insert into public.building_assignments(building_id, project_name, user_id, user_name)
      select id, name, case when id = '${ids.departed}' then '${formerActor}' else '${actor}' end, '合成经纪人'
      from public.buildings where id <> '${ids.latest}';
    insert into public.quarterly_submissions(building_id, user_id, user_name, record_year, record_quarter,
      total_area, vacant_area, vacancy_rate, asking_rent, created_at)
    values
      ('${ids.latest}', '${actor}', '合成经纪人', 2026, 4, 100, 10, 10, 100, '2026-11-01T00:00:00Z'),
      ('${ids.latest}', '${actor}', '合成经纪人', 2026, 4, 150, 30, 20, 200, '2026-11-02T00:00:00Z'),
      ('${ids.latest}', '${actor}', '合成经纪人', 2026, 4, 150, 31, 101, 1500, '2026-11-03T00:00:00Z'),
      ('${ids.area}', '${actor}', '合成经纪人', 2026, 4, 50, null, null, null, '2026-11-02T00:00:00Z'),
      ('${ids.locked}', '${actor}', '合成经纪人', 2026, 4, 100, 10, 10, 100, '2026-11-02T00:00:00Z'),
      ('${ids.missing}', '${actor}', '合成经纪人', 2026, 4, null, null, null, null, '2026-11-02T00:00:00Z');
    insert into public.building_metrics(building_id, record_year, record_quarter, total_area, vacant_area,
      vacancy_rate, asking_rent, is_locked, is_draft, locked_at, locked_by)
    values ('${ids.locked}', 2026, 4, 100, 10, 0.1, 100, true, false, '2026-11-02T00:00:00Z', '${actor}'),
           ('${ids.area}', 2026, 4, 50, null, null, 999, false, true, null, null);
  `);
  const admin = await connect('rollover-admin', true);
  const denied = await connect('rollover-denied', true);
  const anonymous = await connect('rollover-anon');
  await denied.query("select set_config('test.user_id',$1,false)", [formerActor]);
  await anonymous.query('set role anon');
  const preview = async c => (await c.query('select public.get_quarterly_rollover_preview() as plan')).rows[0].plan;
  const publish = async (c, version) => (await c.query('select public.publish_quarterly_rollover(2026,4,$1) as plan', [version])).rows[0].plan;
  const open = (c, version, confirm) => c.query('select public.open_next_quarterly_rollover(2026,4,$1,$2) as result', [version, confirm]);
  const metricRows = async () => (await setup.query('select * from public.building_metrics order by building_id')).rows;
  const auditRows = async () => (await setup.query('select * from public.audit_logs order by id')).rows;
  const originalDrafts = await setup.query('select * from public.update_drafts order by id');
  const originalSubmissions = await setup.query('select * from public.quarterly_submissions order by id');

  assert.equal((await admin.query('select * from public.get_quarterly_rollout_status()')).rows[0].quarter_configuration_frozen, false);
  const first = await preview(admin);
  assert.deepEqual(
    [first.assigned, first.submitted, first.locked, first.inserts, first.updates, first.readyToOpen],
    [4, 3, 1, 1, 1, false],
  );
  assert.deepEqual(first.gaps.map(({ buildingName, owners }) => [buildingName, owners]), [['缺口楼', ['合成负责人']]]);
  assert.equal(first.samples.find(row => row.buildingId === ids.latest).metrics.asking_rent, 200);
  const oldArea = first.samples.find(row => row.buildingId === ids.area);
  assert.equal(oldArea.metrics.asking_rent, null);
  assert.equal(oldArea.previous.asking_rent, 999);

  for (const c of [denied, anonymous]) {
    await assert.rejects(preview(c), { code: '42501' });
    await assert.rejects(publish(c, first.version), { code: '42501' });
    await assert.rejects(open(c, first.version, true), { code: '42501' });
    await assert.rejects(c.query('select * from public.set_current_submission_period(2027,1)'), { code: '42501' });
  }
  await admin.query("select set_config('request.headers', '{\"x-colliers-impersonate-user\":\"synthetic-target\"}', false)");
  await assert.rejects(publish(admin, first.version), { code: '42501' });
  await assert.rejects(open(admin, first.version, true), { code: '42501' });
  await assert.rejects(admin.query('select * from public.set_current_submission_period_v2(2027,1)'), { code: '42501' });
  assert.equal((await admin.query("update public.app_settings set value = '2' where key = 'current_submission_quarter'")).rowCount, 0);
  await admin.query("select set_config('request.headers', '{}', false)");
  await assert.rejects(open(admin, first.version, true), /quarterly_rollover_snapshot_changed/);
  await assert.rejects(publish(admin, 'stale'), /quarterly_rollover_snapshot_changed/);

  const beforeRows = await metricRows();
  const beforeAudit = await auditRows();
  await setup.query(`
    create function private.fail_rollover_audit() returns trigger language plpgsql as $$
    begin
      if new.target_table = 'quarterly_rollover_receipts' then raise exception 'synthetic audit failure'; end if;
      return new;
    end $$;
    create trigger fail_rollover_audit before insert on public.audit_logs
      for each row execute function private.fail_rollover_audit();
  `);
  await assert.rejects(publish(admin, first.version), /synthetic audit failure/);
  assert.deepEqual(await metricRows(), beforeRows);
  assert.deepEqual(await auditRows(), beforeAudit);
  assert.equal((await preview(admin)).readyToOpen, false);
  await setup.query('drop trigger fail_rollover_audit on public.audit_logs');

  const locked = await publish(admin, first.version);
  assert.deepEqual([locked.locked, locked.inserts, locked.updates, locked.readyToOpen], [3, 0, 0, true]);
  assert.deepEqual(await publish(admin, first.version), locked);
  const rows = await metricRows();
  assert.deepEqual(rows.find(r => r.building_id === ids.locked), beforeRows.find(r => r.building_id === ids.locked));
  assert.equal(rows.find(r => r.building_id === ids.latest).vacancy_rate, 0.2);
  assert.equal(rows.find(r => r.building_id === ids.area).asking_rent, null);
  assert.equal(rows.find(r => r.building_id === ids.area).is_draft, false);
  assert.equal(rows.find(r => r.building_id === ids.latest).locked_by, actor);
  const changes = (await auditRows()).slice(beforeAudit.length);
  assert.equal(changes.filter(row => row.target_table === 'building_metrics').length, 2);
  assert.ok(changes.every(row => row.user_id === actor));
  assert.equal(changes.at(-1).details.sources.length, 2);
  assert.ok(changes.at(-1).details.sources.every(row => row.submission_id && row.metric_id));
  await assert.rejects(open(admin, locked.version, false), /quarterly_rollover_confirm_gaps/);

  const writer = await connect('rollover-held-submission', true);
  await writer.query('begin; select pg_advisory_xact_lock_shared(71402,1)');
  const opening = open(admin, locked.version, true);
  await waitUntil(() => waiting(setup, admin.testPid), 'cutover waiting on a concurrent submission');
  await writer.query(
    "select * from public.submit_quarterly_batch_v2(gen_random_uuid(), $1, '合成经纪人', 2026, 4, 'GradeA', $2, '[]'::jsonb)",
    [actor, JSON.stringify([{ building_id: ids.latest, total_area: 160 }])],
  );
  const staleOpen = assert.rejects(opening, /quarterly_rollover_snapshot_changed/);
  await writer.query('commit');
  await staleOpen;
  const newPlan = await preview(admin);
  assert.equal(newPlan.readyToOpen, false);
  const reviewed = await publish(admin, newPlan.version);
  assert.equal(reviewed.locked, 3);
  await assert.rejects(open(admin, reviewed.version, false), /quarterly_rollover_confirm_gaps/);

  const result = await open(admin, reviewed.version, true);
  assert.deepEqual(result.rows[0].result, { year: 2027, quarter: 1, futureAssignmentsCreated: 2 });
  assert.equal((await preview(admin)).year, 2027);
  const cutoffAudit = (await auditRows()).at(-1);
  assert.equal(cutoffAudit.details.confirmed_gaps, true);
  assert.equal(cutoffAudit.details.comparison_available, 3);
  assert.deepEqual((await setup.query('select * from public.update_drafts order by id')).rows, originalDrafts.rows);
  const submissions = (await setup.query('select * from public.quarterly_submissions order by id')).rows;
  assert.deepEqual(submissions.filter(row => !originalSubmissions.rows.every(original => original.id !== row.id)), originalSubmissions.rows);
  await assert.rejects(admin.query('select * from public.set_current_submission_period(2026,4)'), /submission_period_cannot_move_backward/);
  assert.equal((await admin.query('select * from public.set_current_submission_period(2027,1)')).rows[0].drafts_rolled, 0);
  assert.equal((await admin.query('select * from public.set_current_submission_period_v2(2027,2)')).rows[0].current_quarter, 2);
}
