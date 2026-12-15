import assert from 'node:assert/strict';
import { adminRecoveryContracts } from './admin-recovery-contracts.mjs';

const actor = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const admin = actor(1);
const editor = actor(2);
const viewer = actor(3);
const historyRecipient = actor(4);
const oldThread = actor(20);
const oldRequest = actor(21);
const liveDeal = actor(31);
const historyDeal = actor(32);
const oldAlias = actor(33);
const building = actor(40);
const tower = actor(41);
const floor = actor(42);
const unit = actor(43);
const claims = id => `set request.jwt.claims='{"sub":"${id}","session_id":"${id}","role":"authenticated"}';`;
const asUser = (id, body) => `set role authenticated; ${claims(id)} ${body}`;
const asService = body => `set role service_role; ${body}`;
const archivalRows = `
  select jsonb_build_object(
    'thread',(select to_jsonb(t) from private.ai_query_history_threads t where conversation_id='${oldThread}'),
    'request',(select to_jsonb(i) from private.ai_query_history_index i where request_id='${oldRequest}'),
    'draft',(select to_jsonb(d) from public.pitch_v2_drafts d where draft_id='replay-old-draft'))
`;

export function seedCleanupContract(sql) {
  sql(`
    insert into auth.users(id,email) values
      ('${admin}','admin@synthetic.invalid'),('${editor}','editor@synthetic.invalid'),
      ('${viewer}','viewer@synthetic.invalid'),('${historyRecipient}','second-admin@synthetic.invalid');
    insert into auth.sessions(id,user_id) values
      ('${admin}','${admin}'),('${editor}','${editor}'),('${viewer}','${viewer}'),('${historyRecipient}','${historyRecipient}');
    insert into public.user_roles(user_id,role,session_id,chinese_name) values
      ('${admin}','admin','${admin}','验证管理员'),('${editor}','editor','${editor}','验证编辑'),
      ('${viewer}','viewer','${viewer}','验证访客'),('${historyRecipient}','admin','${historyRecipient}','验证历史管理员')
      on conflict(user_id) do update set role=excluded.role,session_id=excluded.session_id,chinese_name=excluded.chinese_name;
    insert into private.ai_query_audit_streams(request_id,actor_id,effective_user_id,identity_valid,policy_version,payload_digest)
      values('${oldRequest}','${admin}','${admin}',true,'isolated-test',repeat('1',64));
    insert into private.ai_query_history_threads(actor_id,effective_user_id,conversation_id,created_at,updated_at,last_request_id,title_event_id,title_cipher)
      values('${admin}','${admin}','${oldThread}','2026-09-30T08:00:00+08','2026-10-01T08:00:00+08','${oldRequest}','${actor(22)}','{"bytes":[1,2,3]}');
    insert into private.ai_query_history_index(request_id,actor_id,effective_user_id,conversation_id,submitted_at,unreadable,indexed_at)
      values('${oldRequest}','${admin}','${admin}','${oldThread}','2026-10-01T08:00:00+08',true,'2026-10-02T08:00:00+08');
    insert into public.pitch_v2_drafts(owner_id,organization_id,draft_id,title,revision,payload,updated_at) values
      ('${admin}','colliers-china','replay-old-draft','待查旧草稿',7,'{"id":"replay-old-draft","title":"待查旧草稿","pages":[{"note":"无损恢复"}]}','2026-10-03T08:00:00+08'),
      ('${admin}','colliers-china','replay-shared-draft','旧分享草稿',2,'{"id":"replay-shared-draft","title":"旧分享草稿","shared":true}','2026-10-03T08:00:00+08');
  `);
  const before = JSON.parse(sql(archivalRows));
  assert.ok(before.thread && before.request && before.draft);
  return before;
}

export async function verifyDatabaseContracts(sql, before, reconnect) {
  const json = query => JSON.parse(sql(query));
  verifyTraceJobAggregation(sql);
  assert.deepEqual(json(archivalRows), { thread: null, request: null, draft: null });
  assert.equal(sql('select count(*) from private.legacy_ai_cleanup_archive_20261215'), '3');
  assert.equal(sql("select count(*) from public.pitch_v2_drafts where draft_id='replay-shared-draft'"), '1');
  assert.equal(sql(`select count(*) from private.ai_query_audit_streams where request_id='${oldRequest}'`), '1');
  assert.throws(() => sql(asUser(admin, 'select private.restore_legacy_ai_cleanup_20261215()')), /permission denied/);
  const recovered = json('select private.restore_legacy_ai_cleanup_20261215()');
  assert.equal(Object.values(recovered).length, 3);
  assert.ok(Object.values(recovered).every(count => count === 1));
  assert.deepEqual(json(archivalRows), before);
  assert.ok(Object.values(json('select private.restore_legacy_ai_cleanup_20261215()')).every(count => count === 0));
  console.log('P1-09: 3 original rows archived and restored byte-for-byte as row JSON, shared drafts/audit retained, repeat restores 0');

  // v2 share reads and workspace file exports use the same eligibility gate.
  // Include the case where a legacy image appears only on the saved scene.
  const doc = actor(70), page = actor(71), image = actor(72);
  sql(`
    insert into public.pitch_source_documents(id,filename,mime,storage_path,sha256,size_bytes,language,visibility,
      created_by,updated_by,organization_id,region,city,business_line,state,allow_client_export)
    values ('${doc}','sample','image/png','fixture/doc',repeat('a',64),10,'zh','organization',
      '${admin}','${admin}','test','cn','BJ','office','published',true);
    insert into public.pitch_source_pages(id,document_id,ordinal,locator,extracted_text,parser_version)
      values ('${page}','${doc}',1,'1','','fixture');
    insert into public.pitch_media_assets(id,version,source_page_id,storage_path,mime,sha256,size_bytes,alt,
      created_by,updated_by,organization_id,region,city,business_line,state)
    values ('${image}',1,'${page}','fixture/media','image/png',repeat('b',64),10,'sample',
      '${admin}','${admin}','test','cn','BJ','office','published');
  `);
  const media = sql(`select private.pitch_delivery_dependencies(
    jsonb_populate_record(null::public.pitch_project_slides,
      '{"content":{"blocks":[],"sources":[]},"scene":{"elements":[{"kind":"image","mediaAssetId":"${image}","mediaVersion":1}]}}'),false)->'media'`);
  assert.deepEqual(JSON.parse(media), [{id:image,version:1}]);
  const allowed = () => sql(`select private.pitch_client_media_approved('${media}')`);
  assert.equal(allowed(), 'f');
  sql(`update public.pitch_source_documents set library_managed=true where id='${doc}'`);
  assert.equal(allowed(), 't');
  sql(`update public.pitch_source_documents set allow_client_export=false where id='${doc}'`);
  assert.equal(allowed(), 'f');
  console.log('P0-02: scene-only legacy upload rejected, published library asset allowed, revocation effective');

  const snapshot = (id, payload) => asService(`select public.ai_business_research_snapshot('${id}','${id}','${id}','${JSON.stringify(payload)}')`);
  const capabilities = { tool: 'capabilities' };
  assert.equal(sql(`select value#>>'{editor,ai_chat}' from public.site_system_config where key='role_ai_policy'`), 'false');
  assert.equal(sql(`select value->>'ai_entry' from public.site_system_config where key='module_flags'`), 'admin_only');
  sql("update private.ai_query_control set enabled=true where singleton; update private.ai_control_state set paused=false where singleton");
  assert.equal(json(snapshot(editor, capabilities)).allowed, false);
  sql(`${claims(admin)}
    update public.site_system_config set value=jsonb_set(value,'{ai_entry}','"role_based"') where key='module_flags';
    update public.site_system_config set value=jsonb_set(value,'{editor,ai_chat}','true') where key='role_ai_policy';
    insert into public.stacking_plan_sources(id,building_id,title) values ('test-reviewed','${building}','样本来源');
    insert into public.stacking_plan_towers(id,building_id,code,display_name) values ('${tower}','${building}','T1','样本楼座');
    insert into public.stacking_plan_floors(id,tower_id,floor_code,level_order,source_id) values ('${floor}','${tower}','08',8,'test-reviewed');
    insert into public.stacking_plan_spaces(id,floor_id,unit_code,source_id) values ('${unit}','${floor}','0801','test-reviewed');
  `);
  sql(`insert into auth.audit_log_entries(id,payload,created_at) values
    (gen_random_uuid(),'{"action":"login","user_id":"${admin}"}',now()),
    (gen_random_uuid(),'{"action":"login","user_id":"${editor}"}',now()),
    (gen_random_uuid(),'{"action":"login","user_id":"${viewer}"}',now())`);
  assert.equal(sql(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prosrc like '%super_admin%'`), '0');
  const audit = 'select user_id from public.admin_get_auth_audit_logs(p_exclude_admins=>true) order by user_id';
  assert.equal(sql(asUser(admin, audit)), editor + '\n' + viewer);
  assert.throws(() => sql(asUser(editor, audit)), /forbidden/);
  verifyInventoryAccess(sql);
  verifyActiveAssignments(sql);
  sql(adminRecoveryContracts);
  console.log('P1-10: atomic batch undo, cleanup recovery, version checks and quarter notification receipts passed');
  // Release transaction-local recovery and RLS plans before the knowledge RPCs.
  await reconnect?.();
  const material = actor(75);
  sql(asUser(admin, `select public.admin_ledger_write_v1('standalone','${material}',
    '{"building_id":"${building}","content":"中央空调","filename":"样本.md"}')`));
  sql(`update public.building_sales_materials set ai_enabled=true where id='${material}';
    insert into private.ai_knowledge_document_classifications(document_id,source_sha256,classification,external_model)
      select id,source_sha256,'internal','prohibited' from public.building_sales_materials where id='${material}'`);
  const identity = `'${admin}','${admin}','${admin}'`;
  const pending = () => json(asService(`select public.ai_knowledge_pending_sync_documents(
    ${identity},'local-text/1','BAAI/bge-m3','{"documentIds":["${material}"]}',1)`));
  const [binding] = pending().documents;
  assert.equal(binding.documentId, material);
  const index = (model, chunks = 'null', revision = 'null') => json(asService(`select public.ai_knowledge_upsert_chunk_embeddings(
    ${identity},'${material}','${binding.expectedSourceSha256}','${binding.expectedSourceVersion}',
    'local-text/1','${model}',${chunks},${revision},'internal')`));
  const guard = index('BAAI/bge-m3');
  assert.equal(guard.classification, 'internal');
  assert.equal(guard.externalModel, 'prohibited');
  const chunks = `jsonb_build_array(jsonb_build_object('ordinal',0,'text','中央空调','location','正文','page',null,
    'tokens',array['中央空调'],'chunkSha256',encode(sha256(convert_to('中央空调','UTF8')),'hex'),
    'embedding',array[1]||array_fill(0,array[1023])))`;
  assert.equal(index('local-deterministic-1024-v4', chunks, `'${guard.permission_revision}'`).count, 1);
  assert.deepEqual(pending().documents, []);
  const knowledgeSearch = json(asService(`select public.ai_knowledge_hybrid_search(
    ${identity},'中央空调',null,'BAAI/bge-m3','{"documentIds":["${material}"]}',5)`));
  assert.equal(knowledgeSearch.unindexedAuthorizedCount, 0);
  assert.equal(knowledgeSearch.candidates[0].excerpt, '中央空调');
  assert.equal(knowledgeSearch.candidates[0].externalModel, 'prohibited');
  sql(`update private.ai_knowledge_document_classifications set external_model='requires_disclosure_check' where document_id='${material}'`);
  assert.equal(index('BAAI/bge-m3').externalModel, 'requires_disclosure_check');
  assert.equal(pending().documents[0].documentId, material);
  console.log('P0-01: private prohibition returned by preflight, local-only index searchable and absent from remote backlog');

  const editorCapabilities = json(snapshot(editor, capabilities));
  assert.equal(editorCapabilities.allowed, true);
  assert.ok(editorCapabilities.modules.includes('profile'));
  assert.ok(!editorCapabilities.modules.includes('stacking'));
  assert.ok(json(snapshot(admin, capabilities)).modules.includes('stacking'));
  for (const tool of ['query_stacking_plan', 'query_building_towers']) {
    assert.equal(json(snapshot(editor, { tool, buildingIds: [building] })).allowed, false);
    const adminResult = json(snapshot(admin, { tool, buildingIds: [building] }));
    assert.equal(adminResult.allowed, true);
    assert.ok(adminResult.records.some(({ id }) => [tower, unit].includes(id)));
  }
  console.log('P1-01: Editor AI opt-in keeps building profile and denies stacking/tower; real Admin rows returned');

  sql(`
    insert into public.lease_transactions(id,company,suspected_company_fullname,new_building,sub_market,transaction_year,transaction_quarter,
      transaction_date,lease_term_months,area_sqm,submitter_id,submitter_name)
    values ('${liveDeal}','东篱现场','北京东篱智造有限公司','回归样本楼','中关村',2026,'Q4','2026-10-01',3,200,'${editor}','验证编辑');
    insert into public.lease_transactions_history(id,source_uid,company,suspected_company_fullname,new_building,sub_market,
      transaction_year,transaction_quarter,transaction_date,lease_term_months,area_sqm,quality_status) values
      ('${historyDeal}','test-original','霜原专名','霜原咨询有限公司','回归样本楼','中关村',2026,'Q4','2026-10-01',3,200,'valid'),
      ('${oldAlias}','test-alias','南冥线索','北京东篱智造有限公司','回归样本楼','中关村',2020,'Q1','2020-01-01',3,200,'valid');
    set time zone 'UTC';
    insert into private.ai_lease_verified_duplicates(live_id,history_id,live_fingerprint,history_fingerprint,evidence_reference,change_reference)
      select l.source_record_id,h.source_record_id,encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex'),
        encode(sha256(convert_to(to_jsonb(h)::text,'UTF8')),'hex'),'领用记录测试','配对测试'
      from public.lease_transactions_read_v1 l,public.lease_transactions_read_v1 h
      where l.record_source='live' and l.source_record_id='${liveDeal}'
        and h.record_source='history' and h.source_record_id='${historyDeal}';
  `);
  assert.equal(sql('select count(*) from private.ai_lease_verified_duplicates'), '1');
  // Native psql already opens a fresh session per call. Release the WASM
  // backend's cached trigger plans before exercising the nested expiry views.
  await reconnect?.();
  const date = "'2026-12-15'::date";
  const expiry = (id, tail = '') => json(asService(`select public.lease_expiry_context_list('${id}',${date}${tail})`));
  const reviewList = tail => json(asService(`select public.lease_expiry_review_list('${admin}',${date}${tail})`));
  assert.deepEqual(expiry(admin).items.map(item => item.source_kind), ['live']);
  assert.deepEqual(expiry(admin, ',p_export=>true').items.map(item => item.source_kind), ['live']);
  assert.deepEqual(reviewList('').items.map(item => item.source_kind), ['live']);
  assert.deepEqual(expiry(admin, ",p_source_kind=>'history'").items.map(item => item.source_kind), ['history']);
  assert.deepEqual(reviewList(",p_source_kind=>'history'").items.map(item => item.source_kind), ['history']);
  const aiExpiry = json(asService(`select public.ai_lease_expiry_leads('${admin}','${admin}','${admin}',${date},6,null,null,null,null,null,50)`));
  assert.ok(!JSON.stringify(aiExpiry).includes(historyDeal));
  assert.ok(JSON.stringify(aiExpiry).includes(liveDeal));
  const updated = json(asUser(editor, `select public.revise_lease_transaction_v1('${liveDeal}',
    (select updated_at from public.lease_transactions where id='${liveDeal}'),'{"area_sqm":205}','修订面积','replay-test-revise')`));
  assert.equal(updated.version_no, 2);
  assert.equal(updated.supersedes_id, liveDeal);
  assert.equal(sql(`set time zone 'UTC';
    select d.live_id=l.source_record_id and d.live_fingerprint=encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex')
      and d.history_fingerprint=encode(sha256(convert_to(to_jsonb(h)::text,'UTF8')),'hex')
    from private.ai_lease_verified_duplicates d
      join public.lease_transactions_read_v1 l on l.record_source='live' and l.source_record_id=d.live_id
      join public.lease_transactions_read_v1 h on h.record_source='history' and h.source_record_id=d.history_id
    where d.live_id='${updated.id}' and d.history_id='${historyDeal}'`), 't');
  const adminLeaseArgs = `'${admin}','${admin}','${admin}'`;
  const snapshotCall = (args, source) => `public.ai_lease_research_snapshot(${args}${source ? "," + source : ""})`;
  const adminLease = source => json(asService(`select ${snapshotCall(adminLeaseArgs, source ? "'" + source + "'" : undefined)}`));
  // Use disposable rows and a fresh stats transaction to measure only the RPC.
  const [historyCount, beforeScans, liveResult, afterScans] = sql(`
    begin;
    insert into public.lease_transactions_history(id,source_uid,company,new_building,sub_market,
      transaction_year,transaction_quarter,transaction_date,area_sqm,quality_status)
      select gen_random_uuid(),'replay-over-limit-'||n,'历史样本','回归样本楼','中关村',
        2020,'Q1','2020-01-01',200,'valid' from generate_series(1,20001-(select count(*)::int from public.lease_transactions_history)) n;
    select count(*) from public.lease_transactions_history;
    commit;
    begin;
    select seq_scan+idx_scan from pg_stat_xact_user_tables where relid='public.lease_transactions_history'::regclass;
    set local plan_cache_mode='force_generic_plan';
    set local role service_role;
    select ${snapshotCall(adminLeaseArgs)};
    reset role;
    select seq_scan+idx_scan from pg_stat_xact_user_tables where relid='public.lease_transactions_history'::regclass;
    rollback;
  `).split('\n');
  assert.equal(historyCount, '20001');
  assert.equal(JSON.parse(liveResult).over_limit, undefined);
  assert.deepEqual(JSON.parse(liveResult).sources, ['live']);
  assert.deepEqual(JSON.parse(liveResult).rows.map(row => row.id), ['live:' + updated.id]);
  assert.equal(Number(afterScans) - Number(beforeScans), 0);
  for (const source of ['history', 'combined']) assert.deepEqual(adminLease(source), { allowed: true, over_limit: true });
  assert.deepEqual(adminLease('live'), JSON.parse(liveResult));
  sql("delete from public.lease_transactions_history where source_uid like 'replay-over-limit-%'");
  const explicitHistory = adminLease('history');
  assert.deepEqual(explicitHistory.sources, ['history']);
  assert.ok(explicitHistory.rows.every(row => row.source === 'history'));
  for (const id of [historyDeal, oldAlias]) assert.ok(explicitHistory.rows.some(row => row.id === 'history:' + id));
  assert.deepEqual(explicitHistory.links, []);
  const editorLeaseArgs = `'${editor}','${editor}','${editor}'`;
  assert.equal(json(asService(`select ${snapshotCall(editorLeaseArgs, "'history'")}`)).allowed, false);
  assert.equal(json(asService(`select ${snapshotCall(adminLeaseArgs, 'null')}`)).allowed, false);
  assert.equal(json(asService(`select ${snapshotCall(adminLeaseArgs, "'all'")}`)).allowed, false);
  assert.throws(() => sql(asUser(editor, `select ${snapshotCall(editorLeaseArgs, "'live'")}`)), /permission denied/);
  console.log('P1-04: 20,001 history rows cause zero history scans in default live; explicit history and combined hit their cap');
  const aiLease = adminLease('combined');
  assert.equal(aiLease.links.find(link => link.live === 'live:' + updated.id)?.liveFingerprint,
    aiLease.rows.find(row => row.id === 'live:' + updated.id)?.fingerprint);
  assert.equal(expiry(admin).total, 1);
  console.log('P1-04: default workbench, notes, export and AI expiry use live only; Admin can request history; V2 preserved both duplicate fingerprints');

  const search = (query, id, history = false) => sql(asService(
    `select * from public.search_standard_company_registry_v1('${query}',8,${history},'${id}','${id}')`));
  verifyFastRegistry(sql, search, updated.id);
  sql(asService('select public.seed_standard_company_registry_from_leases_v1()'));
  assert.equal(sql("select visibility_scope from public.standard_company_registry where canonical_name='霜原咨询有限公司'"), 'admin_history');
  assert.equal(sql("select visibility_scope||':'||hit_count from public.standard_company_registry where canonical_name='北京东篱智造有限公司'"), 'shared:1');
  for (const id of [editor, viewer]) {
    assert.equal(search('霜原专名', id, true), '');
    assert.equal(search('南冥线索', id, true), '');
    assert.equal(search('东篱现场', id), '北京东篱智造有限公司');
  }
  assert.equal(search('霜原专名', admin), '');
  assert.equal(search('霜原专名', admin, true), '霜原咨询有限公司');
  assert.equal(search('南冥线索', admin, true), '北京东篱智造有限公司');
  assert.throws(() => sql(asUser(viewer, "select * from public.search_standard_company_registry_v1('霜原专名')")), /permission denied/);
  sql(asService(`select public.confirm_standard_company_registry_v1('${admin}','${admin}','霜原咨询有限公司',null,null,null,'manual_verified')`));
  assert.equal(search('霜原咨询', viewer), '霜原咨询有限公司');
  assert.equal(search('霜原专名', viewer), '');
  console.log('P1-05: shared/current aliases and ranking isolated from historical aliases/counts; fresh Admin session unlocks history; verification promotes the name only');

  const direct = id => sql(asUser(id, `select count(*) from public.lease_transactions; select count(*) from public.lease_transactions_active_v1;`));
  assert.equal(direct(editor), '1\n1');
  assert.equal(direct(viewer), '1\n1');
  sql(`update public.user_roles set is_offboarded=true where user_id='${editor}';`);
  assert.equal(direct(editor), '0\n0');
  sql(`update public.user_roles set is_offboarded=false where user_id='${editor}';`);
  sql(`update auth.users set banned_until='infinity' where id='${editor}'`);
  assert.equal(direct(editor), '0\n0');
  sql(`update auth.users set banned_until=null where id='${editor}'`);
  sql(`${claims(admin)} update public.site_system_config set value=jsonb_set(value,'{editor,business_read}','false') where key='role_ai_policy';`);
  assert.equal(direct(editor), '0\n0');
  sql(`${claims(admin)} update public.site_system_config set value=jsonb_set(value,'{editor,business_read}','true') where key='role_ai_policy';`);
  assert.equal(direct(editor), '1\n1');
  console.log('P1-07: same token loses rows in active view and base table on offboarding, ban and business permission withdrawal');

  const saveHistory = `
    select public.lease_expiry_review_save('${admin}','${historyDeal}',0,
      md5(private.lease_expiry_source_v2('history','${historyDeal}')::text),'${actor(50)}','pending','','',
      'history','${historyRecipient}',true);
  `;
  // Compute the production fingerprint as the database owner and invoke the public service endpoint.
  const fingerprint = sql(`select md5(private.lease_expiry_source_v2('history','${historyDeal}')::text)`);
  sql(asService(saveHistory.replace(`md5(private.lease_expiry_source_v2('history','${historyDeal}')::text)`, `'${fingerprint}'`)));
  const inbox = id => json(asUser(id, 'select public.user_inbox_v1()'));
  const notices = id => sql(asUser(id, "select count(*) from public.user_notifications where category='lease_expiry_assignment'"));
  assert.equal(notices(historyRecipient), '1');
  const notification = inbox(historyRecipient).notifications.find(row => row.category === 'lease_expiry_assignment');
  assert.ok(notification?.summary);
  assert.doesNotMatch(JSON.stringify(notification), /霜原|回归样本楼/);
  assert.equal(sql("select source_scope from public.user_notifications where category='lease_expiry_assignment'"), 'admin_history');
  sql(`update public.user_roles set role='editor' where user_id='${historyRecipient}'`);
  assert.equal(notices(historyRecipient), '0');
  assert.equal(inbox(historyRecipient).unreadCount, 0);
  assert.throws(() => sql(asUser(historyRecipient, `select public.user_inbox_v1('${notification.id}')`)), /NOTIFICATION_NOT_FOUND/);
  sql(`${claims(admin)} update public.site_system_config set value=jsonb_set(value,'{lease_expiry}','"role_based"') where key='module_flags';`);
  assert.throws(() => expiry(editor, ",p_source_kind=>'history'"), /EXPIRY_SOURCE_DENIED/);
  sql(`${claims(admin)} update public.site_system_config set value=jsonb_set(value,'{editor,business_read}','false') where key='role_ai_policy';`);
  assert.throws(() => inbox(historyRecipient), /INBOX_DENIED/);
  console.log('P1-08: history assignment notification is generic and becomes invisible and unmarkable after demotion; withdrawn business access denies inbox');

  sql(asUser(admin, `select public.void_lease_transaction_v1('${updated.id}','回归验证')`));
  assert.equal(search('东篱现场', viewer), '');
  const staleLive = actor(34);
  sql(`${claims(admin)} set time zone 'UTC';
    insert into public.lease_transactions(id,company,new_building,sub_market,transaction_year,transaction_quarter,
      transaction_date,lease_term_months,area_sqm,submitter_id,submitter_name)
      values ('${staleLive}','独立成交','回归样本楼','中关村',2026,'Q4','2026-10-01',3,210,'${editor}','验证编辑');
    insert into private.ai_lease_verified_duplicates(live_id,history_id,live_fingerprint,history_fingerprint,evidence_reference,change_reference)
      select l.source_record_id,h.source_record_id,encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex'),
        encode(sha256(convert_to(to_jsonb(h)::text,'UTF8')),'hex'),'过期配对样本','过期配对测试'
      from public.lease_transactions_read_v1 l,public.lease_transactions_read_v1 h
      where l.record_source='live' and l.source_record_id='${staleLive}'
        and h.record_source='history' and h.source_record_id='${oldAlias}';
    update public.lease_transactions set remarks='核对后改动' where id='${staleLive}';
  `);
  const staleFingerprint = sql(`set time zone 'UTC';
    select d.live_fingerprint from private.ai_lease_verified_duplicates d
    join public.lease_transactions_read_v1 l on l.record_source='live' and l.source_record_id=d.live_id
    where d.live_id='${staleLive}' and d.live_fingerprint<>encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex')`);
  assert.match(staleFingerprint, /^[0-9a-f]{64}$/);
  const staleRevision = json(asUser(admin, `select public.revise_lease_transaction_v1('${staleLive}',
    (select updated_at from public.lease_transactions where id='${staleLive}'),'{"area_sqm":215}','再次修订','replay-stale-revise')`));
  assert.equal(staleRevision.supersedes_id, staleLive);
  assert.equal(sql(`select live_id||':'||live_fingerprint from private.ai_lease_verified_duplicates
    where history_id='${oldAlias}'`), staleLive + ':' + staleFingerprint);
  const afterStaleRevision = adminLease('combined');
  assert.ok(afterStaleRevision.rows.some(row => row.id === 'live:' + staleRevision.id));
  assert.ok(afterStaleRevision.rows.some(row => row.id === 'history:' + oldAlias));
  assert.ok(afterStaleRevision.links.every(link => link.history !== 'history:' + oldAlias));
  console.log('P1-04: a stale duplicate remains tied to the superseded record and does not suppress the history row');
  verifyTraceSigningFailure(sql);
}

const supply = actor(91);
const departing = actor(92);
const existingMaterial = actor(93);

function insertMaterial(id, visibility) {
  const hash = id.replaceAll('-', '').repeat(2);
  return `insert into public.building_sales_materials(id,building_id,title,source,original_name,storage_path,mime_type,
    file_size,source_sha256,extraction_sha256,extraction,status,published_at,content_types,markdown_body
    ${visibility ? ',ai_visibility' : ''})
    values('${id}','${building}','样本','隔离测试','样本.md','${building}/${id}/original.md','text/markdown',
      8,'${hash}','${hash}','{"extraction":{"method":"markdown_direct","source_sha256":"${hash}"}}',
      'ready',now(),array['brochure'],'样本'${visibility ? ",'all'" : ''}) returning ai_visibility`;
}

export function seedVisibilityUpgrade(sql) {
  sql(`insert into public.buildings(id,name,city,grade,submarket) values ('${building}','回归样本楼','北京','A','中关村')`);
  assert.equal(sql(insertMaterial(existingMaterial, true)), 'all');
}

function verifyInventoryAccess(sql) {
  assert.equal(sql(`select ai_visibility from public.building_sales_materials where id='${existingMaterial}'`), 'all');
  assert.equal(sql(insertMaterial(actor(94), false)), 'admin_only');
  sql(`insert into public.building_metrics(building_id,record_year,record_quarter,is_locked,net_effective_rent)
         values ('${building}',2026,2,true,350),('${building}',2026,3,false,211);
       insert into public.building_current_data(building_id) values ('${building}');
       insert into public.building_display_overrides(building_id,field_name,display_label,display_value)
         values ('${building}','grade','等级','A');
       insert into public.building_brochure_data(building_id,name_cn) values ('${building}','回归样本楼');
       insert into public.future_supplies(id,name,location_lng,location_lat,is_entered_market)
         values ('${supply}','跨季度项目',116,40,false);
       insert into public.announcements(content) values ('业务通知样本');
       insert into public.building_assignments(building_id,project_name,user_id,user_name)
         values ('${building}','回归样本楼','${editor}','编辑');`);
  const inventory = `select
    (select count(*) from public.buildings where id='${building}'),
    (select count(*) from public.building_metrics where building_id='${building}'),
    (select count(*) from public.building_current_data where building_id='${building}'),
    (select count(*) from public.building_display_overrides where building_id='${building}'),
    (select count(*) from public.building_brochure_data where building_id='${building}'),
    (select count(*) from public.future_supplies where id='${supply}'),
    (select count(*) from public.announcements where content='业务通知样本'),
    (select count(*) from public.building_assignments where building_id='${building}')`;
  const counts = id => sql(asUser(id, inventory));
  const none = '0|0|0|0|0|0|0|0';
  for (const id of [admin, editor, viewer]) {
    const allowed = id === viewer ? '1|2|1|1|1|1|1|0' : '1|2|1|1|1|1|1|1';
    assert.equal(counts(id), allowed);
    assert.equal(sql(`set role authenticated; set request.jwt.claims='{"sub":"${id}"}'; ${inventory}`), none);
    for (const [table, key, field, restricted, restored] of [
      ['public.user_roles', 'user_id', 'is_offboarded', 'true', 'false'],
      ['auth.users', 'id', 'banned_until', "'infinity'", 'null'],
      ['auth.users', 'id', 'raw_app_meta_data', `'{"must_change_password":true}'`, "'{}'"],
      ['auth.sessions', 'id', 'not_after', "'-infinity'", 'null'],
      ['public.user_roles', 'user_id', 'session_id', 'null', `'${id}'`],
    ]) {
      const set = value => sql(`update ${table} set ${field}=${value} where ${key}='${id}'`);
      set(restricted);
      assert.equal(counts(id), none, `${id} ${field}`);
      set(restored);
      assert.equal(counts(id), allowed);
    }
  }
  const business = enabled => sql(`${claims(admin)} update public.site_system_config
    set value=jsonb_set(value,'{editor,business_read}','${enabled}') where key='role_ai_policy'`);
  business(false);
  assert.equal(counts(editor), none);
  business(true);
  const args = `'${admin}','${admin}','${admin}'`;
  const snapshot = JSON.parse(sql(asService(`select public.pitch_query_snapshot_read(${args},
    public.pitch_query_authority(${args})->>'permission_revision',array['netEffectiveRent'],
    '[{"year":2026,"quarter":2},{"year":2026,"quarter":3}]','tracked',null,array['${building}']::uuid[])`)));
  assert.deepEqual(snapshot.rows[0].metrics.map(metric => metric.values.netEffectiveRent), ['350']);
  console.log('P1-8: 6 inventory tables + scoped assignments, 3 roles, revoked sessions, ban, departure, password and access switch; default admin_only, existing all retained; locked pitch rows only');
}

function verifyFastRegistry(sql, search, revisedId) {
  // Run before any explicit reseed. The revision above must have removed its
  // superseded contribution and inserted precisely one active observation.
  assert.equal(search('东篱现场', viewer), '北京东篱智造有限公司');
  assert.equal(search('北京冬篱', editor), '北京东篱智造有限公司');
  assert.equal(search('南冥线索', viewer, true), '');
  assert.equal(search('南冥线索', admin, true), '北京东篱智造有限公司');
  assert.equal(sql(asService(`select * from public.search_standard_company_registry_v1(
    '南冥线索',8,true,'${admin}','${viewer}')`)), '');
  assert.equal(sql(`select live_hits,history_hits from public.standard_company_registry
    where canonical_name='北京东篱智造有限公司'`), '1|1');
  assert.equal(sql(`select count(*) from pg_indexes where schemaname='public' and tablename='standard_company_registry'
    and indexdef like '%gin_trgm_ops%' and indexname in ('registry_keys_trgm','registry_history_keys_trgm')`), '2');
  assert.throws(() => sql(asService('select * from private.registry_lease_terms')), /permission denied/);
  const scans = `select sum(seq_scan+idx_scan) from pg_stat_xact_user_tables
    where relid in ('public.lease_transactions'::regclass,'public.lease_transactions_history'::regclass)`;
  const [before, shared, history, after] = sql(`begin; ${scans}; set local role service_role;
    select * from public.search_standard_company_registry_v1('东篱');
    select * from public.search_standard_company_registry_v1('南冥线索',8,true,'${admin}','${admin}');
    reset role; ${scans}; rollback`).split('\n');
  assert.equal(before, after);
  assert.deepEqual([shared, history], ['北京东篱智造有限公司', '北京东篱智造有限公司']);
  const result = sql(`begin;
    update public.lease_transactions set company='远帆现场' where id='${revisedId}';
    update public.lease_transactions_history set company='远帆归档' where id='${oldAlias}';
    select count(*) from public.search_standard_company_registry_v1('东篱现场');
    select count(*) from public.search_standard_company_registry_v1('远帆现场');
    select count(*) from public.search_standard_company_registry_v1('远帆归档');
    select count(*) from public.search_standard_company_registry_v1('远帆归档',8,true,'${admin}','${admin}');
    delete from public.lease_transactions_history where id='${oldAlias}';
    select count(*) from public.search_standard_company_registry_v1('远帆归档',8,true,'${admin}','${admin}');
    rollback`);
  assert.equal(result, '0\n1\n0\n1\n0');
  console.log('P2-10: registry lookup scans neither lease table, live and admin-only terms track inserts, corrections and deletes');
}

function verifyActiveAssignments(sql) {
  const quarterIndex = Number(sql(`select extract(year from d)::int*4 + extract(quarter from d)::int-1
    from (select statement_timestamp() at time zone 'Asia/Shanghai' as d) t`));
  const period = offset => [Math.floor((quarterIndex + offset) / 4), (quarterIndex + offset) % 4 + 1];
  const [year, quarter] = period(-1);
  sql(`delete from public.app_settings where key in ('current_submission_year','current_submission_quarter')`);
  assert.equal(sql('select * from private.active_submission_period_v1()'), period(0).join('|'));
  sql(`insert into public.app_settings(key,value) values ('current_submission_year','${year}'),('current_submission_quarter','${quarter}');
    insert into auth.users(id,email) values ('${departing}','leaving@example.invalid');
    insert into public.user_roles(user_id,role) values ('${departing}','editor')
      on conflict(user_id) do update set role='editor';
    insert into public.building_assignments(building_id,project_name,user_id,user_name)
      values ('${building}','回归样本楼','${departing}','原负责人');`);
  assert.equal(sql('select * from private.active_submission_period_v1()'), period(-1).join('|'));
  const insertOwner = offset => sql(`insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter)
    values('${supply}','${departing}',${period(offset)})`);
  for (const offset of [-2, -1, 0]) insertOwner(offset);
  const release = () => JSON.parse(sql(asUser(admin,
    `select public.offboard_user_and_release_assignments_v1('${departing}','离职','isolation')`)));
  const remaining = () => sql(`select record_year,record_quarter,user_id from public.future_supply_assignments
    where future_supply_id='${supply}' order by record_year,record_quarter`);
  const historical = [...period(-2), departing].join('|');
  assert.deepEqual(release(), { stockCount: 1, futureCount: 2 });
  assert.equal(remaining(), historical);
  insertOwner(-1);
  const repeated = { stockCount: 1, futureCount: 3, alreadyOffboarded: true };
  assert.deepEqual(release(), repeated);
  assert.deepEqual(release(), repeated);
  assert.equal(remaining(), historical);
  assert.equal(sql(`select count(*) from public.audit_logs where action_type='USER_OFFBOARDED_AND_RELEASED'
    and target_id='${departing}'`), '2');
  const assign = (offset, owner) => sql(asUser(admin,
    `select public.assign_projects_v1('future',array['${supply}']::uuid[],'${owner}',${period(offset)})`));
  assert.throws(() => assign(-2, editor), /HISTORICAL_ASSIGNMENT/);
  assert.throws(() => assign(-1, departing), /INVALID_OWNER/);
  const assigned = JSON.parse(assign(-1, editor));
  assert.equal(assigned.count, 1);
  assert.match(assigned.batchId, /^[0-9a-f-]{36}$/);
  assert.equal(remaining(), historical + '\n' + [year, quarter, editor].join('|'));
  console.log('P1-9: Shanghai fallback, prior-quarter release, residual cleanup, idempotent audit, historical denial and reassignment passed');
}

export function seedLegacyTrace(sql, round) {
  const legacy = { id: actor(80 + round), actor_id: editor, request_kind: 'qa', status: 'ok', latency_ms: 250,
    slide_count: 0, failed_slide_count: 0, retry_count: 0, retry_reasons: [] };
  sql(asService(`select public.record_ai_trace_v1('${JSON.stringify(legacy)}');`));
}

function verifyTraceJobAggregation(sql) {
  assert.equal(sql("select to_regclass('public.ai_trace_runs') is null"), 't');
  assert.equal(sql(`select count(*) from private.ai_trace_runs where id in ('${actor(81)}','${actor(82)}')`), '2');
  assert.equal(sql("select relrowsecurity from pg_class where oid='private.ai_trace_runs'::regclass"), 't');
  assert.throws(() => sql(asUser(editor, 'select * from private.ai_trace_runs')), /permission denied/);
  assert.throws(() => sql(asService('select * from private.ai_trace_runs')), /permission denied/);
  assert.throws(() => sql(asUser(editor, 'select public.admin_ai_trace_review_v1()')), /ADMIN_REQUIRED|permission denied/i);
  assert.throws(() => sql(asService('select public.admin_ai_trace_review_v1()')), /permission denied/);
  assert.throws(() => sql(asUser(admin, "select public.record_ai_trace_v1('{}')")), /permission denied/);

  const firstJob = actor(84), secondJob = actor(85);
  const trace = (id, page, status, owner = editor, job = firstJob, expected = 3, retried = false) => ({
    id: actor(id), actor_id: owner, job_id: job, request_kind: 'ppt_generate', status,
    latency_ms: 1000, slide_count: 1, retry_count: +retried, retry_reasons: [],
    failed_slide_count: +(status === 'failed'), expected_slide_count: expected,
    page_results: [{ page_number: page, status, retried }],
  });
  const recovered = trace(101, 2, 'ok');
  recovered.page_results[0].page_token = 'slide-two';
  const firstAttempt = trace(103, 3, 'failed');
  firstAttempt.page_results[0].page_token = 'slide-two'; // A retry can follow page reordering.
  const entries = [
    [recovered, '8s'],
    [trace(102, 1, 'ok', editor, firstJob, 3, true), '11s'],
    [firstAttempt, '10s'],
    [trace(104, 3, 'failed'), '9s'],
    [trace(105, 1, 'ok', viewer, firstJob, 1), '7s'],
    [trace(106, 1, 'ok', editor, secondJob, 2), '8d'],
    [trace(107, 2, 'ok', editor, secondJob, 2), '7d -5s'],
    [{ ...recovered, status: 'failed', failed_slide_count: 1, created_at: '2099-01-01' }, '1s'],
  ].map(([row, age]) => `('${JSON.stringify(row)}'::jsonb,interval '${age}')`);
  sql(asService(`select public.record_ai_trace_v1(payload || jsonb_build_object('created_at',now()-age))
    from (values ${entries.join(',')}) as seeds(payload,age)`));

  const board = (actorId = admin, filter = 'null', page = 0) => JSON.parse(sql(asUser(actorId,
    `select public.admin_ai_trace_review_v1(7,null,null,0,0,${filter},${page})`)));
  const result = board();
  assert.equal(result.job_total, 3);
  assert.deepEqual(result.jobs.map(({ job_id, actor_id, latency_ms, status, successful_pages, failed_pages, remaining_pages, retry_rate }) => ({
    job_id, actor_id, latency_ms, status, successful_pages, failed_pages, remaining_pages, retry_rate,
  })), [
    { job_id: firstJob, actor_id: viewer, latency_ms: 1000, status: 'ok',
      successful_pages: 1, failed_pages: 0, remaining_pages: 0, retry_rate: 0 },
    { job_id: firstJob, actor_id: editor, latency_ms: 4000, status: 'partial',
      successful_pages: 2, failed_pages: 1, remaining_pages: 0, retry_rate: 0.66667 },
    { job_id: secondJob, actor_id: editor, latency_ms: 86406000, status: 'ok',
      successful_pages: 2, failed_pages: 0, remaining_pages: 0, retry_rate: 0 },
  ]);
  assert.equal(board(admin, "'" + editor + "'").job_total, 2);
  assert.equal(board(admin, 'null', 1).jobs.length, 0);
  assert.equal(sql(`select count(*) from private.ai_trace_runs where id='${recovered.id}'`), '1');
  assert.equal(JSON.parse(sql(asUser(admin, 'select public.admin_ai_trace_review_v1()'))).job_total, 3);

  console.log('P2-4: legacy rows preserved on both upgrades, 3 actor-scoped jobs, cross-window span and latest-page retry metrics verified');
}

function verifyTraceSigningFailure(sql) {
  const deliveryJob = actor(86);
  const deliveryAttempt = {
    id: actor(108), actor_id: editor, job_id: deliveryJob, request_kind: 'ppt_generate', status: 'failed',
    latency_ms: 1000, slide_count: 2, failed_slide_count: 0, expected_slide_count: 2, retry_count: 0, retry_reasons: [],
    page_results: [1, 2].map(page_number => ({ page_number, status: 'ok', retried: false })),
  };
  sql(asService(`select public.record_ai_trace_v1('${JSON.stringify(deliveryAttempt)}'::jsonb
    || jsonb_build_object('created_at', now()-interval '2 seconds'))`));
  const deliveryMetrics = () => {
    const { jobs } = JSON.parse(sql(asUser(admin, 'select public.admin_ai_trace_review_v1()')));
    const { status, successful_pages, failed_pages, remaining_pages, retry_rate } = jobs.find(job => job.job_id === deliveryJob);
    return { status, successful_pages, failed_pages, remaining_pages, retry_rate };
  };
  const pages = { successful_pages: 2, failed_pages: 0, remaining_pages: 0 };
  assert.deepEqual(deliveryMetrics(), { ...pages, status: 'partial', retry_rate: 0 });
  const retry = { ...deliveryAttempt, id: actor(109), status: 'ok', slide_count: 1, retry_count: 1,
    page_results: [{ page_number: 2, status: 'ok', retried: true }] };
  sql(asService(`select public.record_ai_trace_v1('${JSON.stringify(retry)}')`));
  assert.deepEqual(deliveryMetrics(), { ...pages, status: 'ok', retry_rate: 0.5 });
  console.log('P2-4: signing failure retains successful page counts and retry recovers the job');
}
