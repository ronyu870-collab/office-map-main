import assert from 'node:assert/strict';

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

export function verifyDatabaseContracts(sql, before) {
  const json = query => JSON.parse(sql(query));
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
    insert into public.buildings(id,name,city,grade,submarket) values ('${building}','回归样本楼','北京','A','中关村');
    insert into public.stacking_plan_sources(id,building_id,title) values ('test-reviewed','${building}','样本来源');
    insert into public.stacking_plan_towers(id,building_id,code,display_name) values ('${tower}','${building}','T1','样本楼座');
    insert into public.stacking_plan_floors(id,tower_id,floor_code,level_order,source_id) values ('${floor}','${tower}','08',8,'test-reviewed');
    insert into public.stacking_plan_spaces(id,floor_id,unit_code,source_id) values ('${unit}','${floor}','0801','test-reviewed');
  `);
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
  const [historyCount, liveResult, historicalScans] = sql(`
    begin;
    insert into public.lease_transactions_history(id,source_uid,company,new_building,sub_market,
      transaction_year,transaction_quarter,transaction_date,area_sqm,quality_status)
      select gen_random_uuid(),'replay-over-limit-'||n,'历史样本','回归样本楼','中关村',
        2020,'Q1','2020-01-01',200,'valid' from generate_series(1,20001-(select count(*)::int from public.lease_transactions_history)) n;
    select count(*) from public.lease_transactions_history;
    commit;
    begin;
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
  assert.equal(historicalScans, '0');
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
}
