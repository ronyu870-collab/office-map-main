import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { ADMIN, createLeaseTestDatabase } from '../lease-change-history/database.mjs';
import { readEdition } from '../../../scripts/submarket-research/edition.mjs';
import { verifySubmarketHttp } from './http.mjs';
import { editionImportSql } from '../../../scripts/submarket-research/import-edition.mjs';

const source = name => readFile(new URL('../../migrations/' + name, import.meta.url), 'utf8');
const db = await createLeaseTestDatabase();
const sql = db.setup;
const edition = readEdition();
const updatedAt = '2026-11-20T04:55:02.983Z';
const covers = { CBD: 'submarket-covers/v1/cbd/cover-0123456789ab.webp', 燕莎: 'submarket-covers/v1/yansha/cover-0123456789ab.webp' };
const config = { host: '127.0.0.1', port: Number(process.env.LEASE_TEST_PG_PORT),
  user: 'postgres', password: 'synthetic_ci_only', database: db.database };

async function one(query, args) {
  return (await sql.query(query, args)).rows[0];
}

try {
  await sql.query(await source('20261119122000_map_submarket_profiles.sql'));
  await sql.query(await source('20261120123000_submarket_client_publication.sql'));
  await sql.query(`
    create table public.buildings (
      id uuid primary key, submarket text, is_active boolean default true,
      tracking_scope text default 'tracked', project_type text
    );
    grant select, insert on public.audit_logs to service_role;
    grant usage on sequence public.audit_logs_id_seq to service_role;
    alter role service_role bypassrls;
  `);
  for (const row of edition) {
    await sql.query(`insert into public.map_submarket_profiles(submarket,headline,overview,industries,transport,updated_at,is_published,published_at)
      values ($1,'某区域旧版定位','某区域旧版资料','既有产业资料','既有交通资料',$2,$1 <> '燕莎',$2)`, [row.market, updatedAt]);
    for (const project of row.projects) {
      await sql.query('insert into public.buildings(id,submarket) values ($1,$2)', [project.buildingId, row.market]);
    }
  }
  const migration = await source('20261126164732_map_submarket_structured_research.sql');
  await sql.query(migration);
  await sql.query(migration);
  await sql.query(await source('20261203170000_map_submarket_cover_media.sql'));
  await sql.query(await source('20261203170100_update_submarket_cover_audit.sql'));
  const updateCover = 'select public.update_submarket_cover($1,$2,$3,$4,$5,$6,$7) as changed';
  const coverDetails = { sha256: '0123456789ab'.padEnd(64, '0'), bytes: 128, width: 24, height: 16 };
  const coverArgs = ['CBD', null, covers.CBD, ...Object.values(coverDetails)];
  for (const role of ['anon', 'authenticated']) {
    await sql.query(`set role ${role}`);
    await assert.rejects(sql.query('select research from public.map_submarket_profiles'), { code: '42501' });
    await assert.rejects(sql.query('select cover_storage_path from public.map_submarket_profiles'), { code: '42501' });
    await assert.rejects(sql.query(updateCover, coverArgs), { code: '42501' });
    await assert.rejects(sql.query('select research from public.map_submarket_research_versions'), { code: '42501' });
    await assert.rejects(sql.query("update public.map_submarket_profiles set research=null where submarket='CBD'"), { code: '42501' });
    await sql.query('reset role');
  }
  await sql.query('set role service_role');
  try {
    const setCover = 'update public.map_submarket_profiles set cover_storage_path=$1 where submarket=$2';
    for (const badPath of ['submarket-covers/v1/cbd/../cover.webp', 'submarket-covers/v1/cbd/cover.svg']) {
      await assert.rejects(sql.query(setCover, [badPath, 'CBD']),
        { code: '23514', constraint: 'map_submarket_profiles_cover_storage_path_check' });
    }
    await sql.query(setCover, [covers.燕莎, '燕莎']);
    assert.equal((await one(updateCover, coverArgs)).changed, true);
    assert.equal((await one(updateCover, coverArgs)).changed, false);
    const coverRow = () => one("select cover_storage_path from map_submarket_profiles where submarket='CBD'");
    assert.equal((await coverRow()).cover_storage_path, covers.CBD);

    const replacement = 'submarket-covers/v1/cbd/cover-abcdef012345.webp';
    const replaceArgs = ['CBD', covers.CBD, replacement, 'abcdef012345'.padEnd(64, '0'), 129, 32, 18];
    await assert.rejects(sql.query(updateCover, [replaceArgs[0], null, ...replaceArgs.slice(2)]), { code: '40001' });
    await sql.query('reset role');
    await sql.query(`alter table public.audit_logs add constraint cover_audit_failure
      check (details->>'operation' is distinct from 'update_submarket_cover') not valid`);
    await sql.query('set role service_role');
    await assert.rejects(sql.query(updateCover, replaceArgs), { code: '23514', constraint: 'cover_audit_failure' });
    assert.equal((await coverRow()).cover_storage_path, covers.CBD);
  } finally {
    await sql.query('reset role');
  }
  await sql.query('alter table public.audit_logs drop constraint cover_audit_failure');
  const { rows: coverAudits } = await sql.query(`select user_id, request_source, action_type, module, target_table, target_id,
    target_name, details, old_values, new_values from public.audit_logs where details->>'operation'='update_submarket_cover'`);
  assert.deepEqual(coverAudits, [{
    user_id: 'tool:chatgpt_submarket_research', request_source: 'server', action_type: 'ADMIN_DATA_OPERATION', module: 'map',
    target_table: 'map_submarket_profiles', target_id: 'CBD', target_name: 'CBD',
    details: { operation: 'update_submarket_cover', ...coverDetails },
    old_values: { cover_storage_path: null }, new_values: { cover_storage_path: covers.CBD },
  }]);
  const cbd = edition.find(item => item.market === 'CBD');
  const id = cbd.projects[0].buildingId;
  await sql.query("update buildings set submarket='燕莎' where id=$1", [id]);
  await assert.rejects(sql.query(editionImportSql(edition, true)), /outside its active market/);
  await sql.query('rollback');
  assert.equal((await one('select count(research)::int as n from map_submarket_profiles')).n, 0);
  await sql.query("update buildings set submarket='CBD' where id=$1", [id]);

  // An audit failure in the import must roll back profiles and snapshots.
  await sql.query("alter table public.audit_logs add constraint fixture_fail check (action_type <> 'ADMIN_DATA_OPERATION') not valid");
  await assert.rejects(sql.query(editionImportSql(edition, true)), { code: '23514' });
  await sql.query('rollback');
  assert.equal((await one('select count(research)::int as n from map_submarket_profiles')).n, 0);
  assert.equal((await one('select count(*)::int as n from map_submarket_research_versions')).n, 0);
  await sql.query('alter table public.audit_logs drop constraint fixture_fail');
  await sql.query(editionImportSql(edition, false));
  assert.equal((await one('select count(research)::int as n from map_submarket_profiles')).n, 0);
  await sql.query(editionImportSql(edition, true));
  await sql.query(editionImportSql(edition, true));
  assert.equal((await one('select count(research)::int as n from map_submarket_profiles')).n, 15);
  assert.equal((await one('select count(*)::int as n from map_submarket_research_versions')).n, 15);
  assert.equal((await one("select count(*)::int as n from audit_logs where details->>'operation'='auto_publish_structured_research'")).n, 15);
  assert.deepEqual(await one("select research,headline,overview,is_published from map_submarket_profiles where submarket='CBD'"),
    { research: cbd, headline: '某区域旧版定位', overview: '某区域旧版资料', is_published: true });
  assert.equal((await one("select research from map_submarket_profiles where submarket='燕莎'")).research, null);

  await sql.query("update map_submarket_profiles set is_published=true where submarket='燕莎'");
  await sql.query(editionImportSql(edition, true));
  assert.equal((await one('select count(research)::int as n from map_submarket_profiles')).n, 16);

  // Two editors loaded the same edition. The same update predicate as the REST
  // write must affect exactly one row even when PostgreSQL waits on a row lock.
  const tx1 = new pg.Client(config);
  const tx2 = new pg.Client(config);
  await Promise.all([tx1.connect(), tx2.connect()]);
  try {
    const before = await one("select updated_at::text as token from map_submarket_profiles where submarket='CBD'");
    const update = `update map_submarket_profiles set research=$1,updated_at=clock_timestamp(),updated_by=$2
      where submarket='CBD' and updated_at=$3 returning research`;
    const draft = { ...cbd, positioning: '并发验证后的新定位' };
    await Promise.all([tx1.query('begin; set local role service_role'), tx2.query('set role service_role')]);
    assert.equal((await tx1.query(update, [draft, ADMIN, before.token])).rowCount, 1);
    const competing = tx2.query(update, [{ ...cbd, positioning: '过期编辑' }, ADMIN, before.token]);
    await tx1.query('commit');
    assert.equal((await competing).rowCount, 0);
    assert.equal((await one("select research from map_submarket_profiles where submarket='CBD'")).research.positioning, draft.positioning);
    const previous = await one("select research, was_published, replaced_by from map_submarket_research_versions where submarket='CBD' and research is not null");
    assert.deepEqual(previous, { research: cbd, was_published: true, replaced_by: ADMIN });
    await tx2.query("update map_submarket_profiles set research=research where submarket='CBD'");
    assert.equal((await one("select count(*)::int as n from map_submarket_research_versions where submarket='CBD'")).n, 2);

    await assert.rejects(tx2.query("update map_submarket_profiles set research=$1 where submarket='CBD'",
      [{ ...draft, market: '燕莎' }]), { code: '23514' });
    await assert.rejects(tx2.query("delete from map_submarket_research_versions where submarket='CBD'"), { code: '42501' });
    // Roll back the structured edition to the prior legacy presentation; a rerun of
    // the deterministic import respects that explicit choice.
    await tx2.query("update map_submarket_profiles set research=null where submarket='CBD'");
    await sql.query(editionImportSql(edition, true));
    assert.equal((await one("select research from map_submarket_profiles where submarket='CBD'")).research, null);
    assert.equal((await one("select count(*)::int as n from map_submarket_research_versions where submarket='CBD'")).n, 3);
  } finally {
    await Promise.all([tx1.end(), tx2.end()]);
  }
  if (process.argv.includes('--http')) await verifySubmarketHttp(db, edition, source, covers);
  await sql.query(await source('20261203103000_map_submarket_guide_v2.sql'));
  const guide = JSON.parse(await readFile(new URL('../../../data/submarket-research/2026-12-03/cbd.json', import.meta.url), 'utf8'));
  const guideSql = execFileSync(process.execPath, [fileURLToPath(new URL('../../../scripts/submarket-research/import-guide-v2.mjs', import.meta.url)), '--apply'], { encoding: 'utf8' });
  const guideCount = async () => (await one("select count(*)::int as n from map_submarket_profiles where research->'version' = '2'::jsonb")).n;
  const archiveCount = async () => (await one('select count(*)::int as n from map_submarket_research_versions')).n;
  const beforeFirstGuide = await archiveCount();
  await sql.query(guideSql);
  assert.equal((await one("select research from map_submarket_profiles where submarket='CBD'")).research, null);
  assert.equal(await guideCount(), 15);
  assert.equal(await archiveCount(), beforeFirstGuide + 15);

  await sql.query("update map_submarket_profiles set research=$1 where submarket='CBD'", [cbd]);
  const beforeCbdGuide = await archiveCount();
  await sql.query(guideSql);
  assert.equal(await guideCount(), 16);
  assert.equal(await archiveCount(), beforeCbdGuide + 1);
  await sql.query(guideSql);
  assert.equal(await guideCount(), 16);
  assert.deepEqual((await one("select research from map_submarket_profiles where submarket='CBD'")).research, guide);
  assert.equal(await archiveCount(), beforeCbdGuide + 1);
  const { rows: guideAudits } = await sql.query(`select target_id, user_id, request_source, old_values->'research' as previous
    from audit_logs where details->>'operation'='auto_publish_submarket_guide'`);
  assert.deepEqual(guideAudits.map(row => row.target_id).sort(), edition.map(row => row.market).sort());
  assert.deepEqual(guideAudits.find(row => row.target_id === 'CBD'),
    { target_id: 'CBD', user_id: 'tool:chatgpt_submarket_research', request_source: 'server', previous: cbd });
  console.log(`${db.version}: cover paths and audited writes, structured import, audit rollback, denied roles, concurrency, version restore and idempotency passed`);
} finally {
  await db.close();
}
