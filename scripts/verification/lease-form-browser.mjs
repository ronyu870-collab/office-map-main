// Actual form controls, Auth, HTTP and database. Only synthetic, disposable local data.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// The expiry screen is read-only: entry and return need no unsaved-input workflow.
export async function verifyLeaseExpiryNavigation({ page, app, company }) {
  await page.goto(app + '/lease-submission');
  await page.getByRole('link', { name: '租约到期', exact: true }).click();
  await page.waitForURL(app + '/lease-submission/expiry');
  await page.getByRole('cell').filter({ hasText: company }).waitFor();
  assert.equal(await page.locator('form').count(), 0);
  await page.getByRole('link', { name: '返回租赁成交', exact: true }).click();
  await page.waitForURL(app + '/lease-submission');
}

export async function verifyLeaseFormWorkflow({ page, db, app, actorId }) {
  assert.equal(new URL(app).hostname, '127.0.0.1');
  assert.ok([55792, 55892].includes(Number(db.connectionParameters.port)));
  const suffix = randomUUID().slice(0, 8);
  const company = '合成完整表单验收 ' + suffix;
  const building = '合成表单楼宇 ' + suffix;
  const buildingId = randomUUID(), seedId = randomUUID();
  const load = file => readFile(file, 'utf8');
  const context = page.context();
  const now = new Date();
  const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric' }).format(now));
  const quarter = 'Q' + Math.ceil(Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', month: 'numeric' }).format(now)) / 3);
  const personalRecord = page.getByRole('region', { name: '我的提交记录', exact: true }).getByRole('row')
    .filter({ has: page.getByRole('cell', { name: company, exact: true }) });
  const verifyReceiptAndReturn = async (title) => {
    const receipt = page.getByRole('complementary', { name: '租赁成交填报结果', exact: true });
    await receipt.getByRole('heading', { name: title, exact: true }).waitFor();
    await receipt.getByText(company, { exact: true }).waitFor();
    await receipt.getByText(building, { exact: true }).waitFor();
    await receipt.getByText('100 ㎡', { exact: true }).waitFor();
    await receipt.getByRole('button').filter({ hasText: '返回记录列表' }).click();
    await receipt.waitFor({ state: 'hidden' });
    await personalRecord.waitFor();
  };
  let recordId;
  let fixtureReadinessAttempts = 0, schemaCacheMisses = 0;
  try {
    if (!(await db.query("select to_regclass('public.lease_transaction_drafts') r")).rows[0].r) await db.query(await load('supabase/migrations/20260916053811_create_lease_transaction_drafts.sql'));
    // This isolated fixture predates AI snapshots and workspace RPCs. Install
    // only the insert/view and revision contracts used by the browser workflow.
    await db.query(await load('supabase/migrations/20261225091000_lease_manual_flags.sql'));
    if (!(await db.query("select 1 from information_schema.columns where table_schema='public' and table_name='lease_transactions' and column_name='lease_start_month'")).rowCount) {
      const migration = await load('supabase/migrations/20261229021000_add_lease_start_month.sql');
      const end = migration.indexOf('create or replace view public.lease_transactions_read_v1');
      assert.ok(end > 0);
      await db.query(migration.slice(0, end) + `
        do $fixture$
        declare
          definition text := pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
          anchor text := $fields$'relocation_area_change','floor','old_district'$fields$;
        begin
          if strpos(definition,anchor)=0 then raise exception 'LEASE_REVISION_ALLOWLIST_NOT_FOUND'; end if;
          execute replace(definition,anchor,anchor||$fields$,'lease_start_month','is_lease_start_unknown'$fields$);
        end $fixture$;
        commit;`);
    }
    // The minimal integration fixture starts at the core schema; reproduce its current read column.
    await db.query("alter table public.buildings add column if not exists tracking_scope text default 'tracked'");
    await db.query("insert into public.buildings(id,name,submarket,grade,city,district,leasable_area) values($1,$2,'合成测试子市场','甲级','北京','朝阳区',10000)", [buildingId, building]);
    await db.query("insert into public.lease_transactions(id,company,new_building,transaction_year,transaction_quarter,lease_term_months,area_sqm,submitter_id,submitter_name) values($1,$2,$3,$4,$5,3,100,$6,'合成重复检测样本')", [seedId, company + '（既有样本）', building, year, quarter, actorId]);
    await db.query("notify pgrst,'reload schema'");
    // NOTIFY requests an asynchronous schema refresh. SQL commit alone does not mean
    // PostgREST can serve a newly created table/column to the signed-in account yet.
    assert.equal(await page.evaluate(async () =>
      (await window.F6ActualSubmission.getSupabaseClient().auth.getUser()).data.user?.id),
    actorId, 'The Data API must use the current browser login');
    const deadline = Date.now() + 15000;
    for (;;) {
      fixtureReadinessAttempts++;
      const responses = await page.evaluate(({ buildingId }) => {
        const dataClient = window.F6ActualSubmission.getSupabaseClient();
        return Promise.all([
          dataClient.from('buildings').select('id,tracking_scope').eq('id', buildingId),
          dataClient.from('lease_transaction_drafts').select('user_id').limit(1),
        ]);
      }, { buildingId });
      schemaCacheMisses += responses.filter(response => ['PGRST200', 'PGRST204', 'PGRST205'].includes(response.error?.code)).length;
      for (const response of responses) if (response.error && !['PGRST200', 'PGRST204', 'PGRST205'].includes(response.error.code)) {
        throw new Error('Form fixture Data API access failed: ' + response.error.code);
      }
      if (responses.every(response => !response.error) && responses[0].data?.[0]?.id === buildingId) break;
      assert.ok(Date.now() < deadline, 'Form fixtures did not become visible through the signed-in Data API');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await page.goto(app + '/lease-submission');
    await page.getByRole('button', { name: '新增成交', exact: true }).click();
    await page.getByPlaceholder('请输入企业名称').waitFor();
    const select = async (locator, value) => { await locator.click(); await page.getByRole('option', { name: value, exact: true }).click(); };
    await page.locator('#company').fill(company);
    await select(page.locator('#enterprise_type'), '其他');
    assert.equal(await page.locator('#industry,#sub_industry').count(), 0);
    await page.locator('#lease_start_month').fill('2027-01');
    await select(page.getByPlaceholder('搜索楼宇名称…'), building);
    const demandType = page.locator('#demand_type');
    const newLeaseDefinition = page.getByRole('button', { name: '新租定义', exact: true });
    await newLeaseDefinition.focus();
    await newLeaseDefinition.press('Enter');
    await page.getByText(/^新租指企业/).waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await demandType.evaluate(input => input === document.activeElement), true);
    await select(demandType, '新租');
    for (const [field, value] of Object.entries({ floor_info: '合成A座', floor: '8', area_sqm: '100', face_rent: '100', effective_rent: '90', lease_term_months: '3' })) await page.locator('#' + field).fill(value);
    // Explicitly clear optional numbers: duplicate confirmation must preserve schema normalization.
    for (const field of ['fit_out_months', 'rent_free_months']) { await page.locator('#' + field).fill('1'); await page.locator('#' + field).fill(''); }
    await select(page.getByPlaceholder('年份'), String(year));
    await select(page.getByPlaceholder('季度'), quarter);
    await page.getByRole('button', { name: '提交记录', exact: true }).click();
    await page.getByRole('button', { name: '仍要继续提交', exact: true }).click();
    await verifyReceiptAndReturn('成交已提交');
    const records = (await db.query('select id,industry,sub_industry,lease_start_month::text,is_lease_start_unknown,lease_term_months,fit_out_months,rent_free_months from public.lease_transactions_active_v1 where company=$1', [company])).rows;
    assert.equal(records.length, 1); recordId = records[0].id;
    assert.equal(records[0].industry, null);
    assert.equal(records[0].sub_industry, null);
    assert.equal(records[0].lease_start_month, '2027-01-01');
    assert.equal(records[0].is_lease_start_unknown, false);
    assert.equal(Number(records[0].lease_term_months), 3);
    assert.equal(records[0].fit_out_months, null); assert.equal(records[0].rent_free_months, null);
    const candidate = () => page.getByRole('row').filter({ has: page.getByText(company, { exact: true }) });
    await page.goto(app + '/lease-submission/expiry'); await candidate().waitFor();
    const interval = await candidate().innerText();
    await page.goto(app + '/lease-submission');
    await personalRecord.getByRole('button', { name: '编辑', exact: true }).click();
    assert.equal(await page.locator('#lease_start_month').inputValue(), '2027-01');
    await page.locator('#lease_term_months').fill('4');
    await page.getByRole('button', { name: '更新记录', exact: true }).click();
    await page.getByRole('button', { name: '仍要继续提交', exact: true }).click();
    const confirmEdit = page.getByRole('dialog', { name: '确认保存修改？', exact: true });
    await confirmEdit.getByRole('button', { name: '保存修改', exact: true }).click();
    await verifyReceiptAndReturn('修改已保存');
    const editedRecords = (await db.query('select id,supersedes_id,lease_term_months from public.lease_transactions_active_v1 where company=$1', [company])).rows;
    assert.deepEqual(editedRecords.map(record => [record.supersedes_id, Number(record.lease_term_months)]), [[recordId, 4]]);
    assert.notEqual(editedRecords[0].id, recordId);
    recordId = editedRecords[0].id;
    await page.goto(app + '/lease-submission/expiry'); await candidate().waitFor();
    assert.notEqual(await candidate().innerText(), interval);
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByRole('alert').filter({ has: page.getByRole('button', { name: '重新读取', exact: true }) }).waitFor();
    assert.equal(await candidate().count(), 0, 'Failed reads clear stale records');
    await context.setOffline(false);
    await page.getByRole('button', { name: '重新读取', exact: true }).click();
    await candidate().waitFor();
    assert.equal((await db.query('select count(*)::int n from public.lease_expiry_reviews where source_id=$1', [recordId])).rows[0].n, 0);
    return { fullForm: true, duplicateConfirmation: true, blankOptionalNumbers: true, editRecalculation: true, offlineRetry: true, fixtureReadinessAttempts, schemaCacheMisses };
  } finally {
    await context.setOffline(false);
    // Exact synthetic fixture identities only, even if a failure happened after commit but before readback.
    const ids = (await db.query('select id from public.lease_transactions where id=$1 or company=$2', [seedId, company])).rows.map(row => row.id);
    if (ids.length) {
      await db.query('delete from public.lease_expiry_review_events where source_kind=\'live\' and source_id=any($1::uuid[])', [ids]);
      await db.query('delete from public.lease_expiry_reviews where source_kind=\'live\' and source_id=any($1::uuid[])', [ids]);
      await db.query('delete from public.lease_transactions where id=any($1::uuid[])', [ids]);
    }
    await db.query('delete from public.buildings where id=$1', [buildingId]);
  }
}
