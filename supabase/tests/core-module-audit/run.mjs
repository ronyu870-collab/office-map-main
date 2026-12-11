import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ADMIN, OWNER, createLeaseTestDatabase, recordId } from '../lease-change-history/database.mjs';

const db = await createLeaseTestDatabase();
const query = (sql, params) => db.setup.query(sql, params);
const migration = await readFile(new URL('../../migrations/20261211031859_core_module_audit_projection.sql', import.meta.url), 'utf8');
const session = recordId(11), project = recordId(12), share = recordId(13), deck = recordId(14);
try {
  // Match the source interfaces while keeping all records and document contents synthetic.
  await query(`
    alter table public.audit_logs add column if not exists auth_session_id uuid;
    alter table public.user_roles add column if not exists full_name text;
    alter table public.user_roles add column if not exists chinese_name text;
    create table public.pitch_content_assets (id uuid primary key, state text);
    create table public.pitch_source_documents (id uuid primary key, state text);
    create table public.pitch_exports (id uuid primary key, project_id uuid, format text, slide_versions jsonb);
    create table private.pitch_events (
      id bigint generated always as identity primary key, actor_id uuid, session_id uuid,
      action text not null, target_id text not null, before_value jsonb, after_value jsonb
    );
    create table private.ai_management_events (
      id bigint generated always as identity primary key, actor_id uuid, session_id uuid,
      action text not null, reason text not null, before_state jsonb, after_state jsonb
    );
    create table private.synthetic_index_write (id uuid primary key);
    create function private.ai_knowledge_upsert_chunk_embeddings(
      uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, text
    ) returns jsonb language plpgsql security definer set search_path='' as $$
    begin
      if $1 is distinct from $2 then return '{"allowed":false}'; end if;
      if $9 is null then return '{"allowed":true}'; end if;
      insert into private.synthetic_index_write values ($4);
      return jsonb_build_object('allowed',true,'count',jsonb_array_length($9));
    end
    $$;
    grant usage on schema private to service_role;
    grant insert on public.audit_logs to service_role;
    create policy synthetic_service_audit_insert on public.audit_logs for insert to service_role with check (true);
    grant usage on all sequences in schema public to service_role;
    revoke all on private.pitch_events, private.ai_management_events from public, anon, authenticated, service_role;
  `);
  await query(migration);
  await query("update public.user_roles set chinese_name='测试同事' where user_id=$1", [OWNER]);
  await query('insert into public.pitch_exports values ($1,$2,$3,$4)', [deck, project, 'pptx', '[{},{}]']);
  const pitch = (action, target, summary) => query('insert into private.pitch_events (actor_id,session_id,action,target_id,after_value) values ($1,$2,$3,$4,$5)', [ADMIN, session, action, target, summary]);
  const ai = (action, summary) => query("insert into private.ai_management_events (actor_id,session_id,action,reason,after_state) values ($1,$2,$3,'private reason',$4)", [ADMIN, session, action, summary]);

  await pitch('workspace_share_v2_create', share, { projectId: project, pageCount: 2, snapshot: 'private snapshot', recipientEmail: 'client@example.invalid' });
  await pitch('workspace_share_revoke', share, { projectId: project, token: 'sensitive link token' });
  await pitch('export_complete', project, { exportId: deck, storagePath: 'private storage path' });
  await pitch('export_fail', deck, { internalError: 'private export error' });
  await pitch('v2_team_slide_save', deck, { content: 'private deck content' });
  await pitch('v2_team_slide_delete', deck, {});
  await pitch('library_confirm', deck, {});
  await query("insert into public.pitch_source_documents values ($1,'archived')", [deck]);
  await pitch('library_document_save', deck, {});
  await pitch('library_document', deck, { text: 'should never be audited' });
  await ai('grant', { user_id: OWNER, enabled: false, policy: 'private grant policy' });
  await ai('publish', { api_key: 'private key', model_id: 'private model' });
  await ai('draft', { config: 'private draft' });

  const rows = (await query("select * from public.audit_logs where event_id like 'core-%' order by id")).rows;
  assert.deepEqual(rows.map(row => row.action_type), ['PITCH_SHARE_CREATE', 'PITCH_SHARE_REVOKE', 'PITCH_EXPORT', 'PITCH_EXPORT',
    'PPT_TEAM_SLIDE_MUTATION', 'PPT_TEAM_SLIDE_DELETE', 'PITCH_WORKSPACE_MUTATION', 'PITCH_WORKSPACE_DELETE', 'AI_GRANT_UPDATE', 'AI_CONFIG_UPDATE']);
  assert.ok(rows.every(row => row.user_id === ADMIN && row.auth_session_id === session && row.request_source === 'server'));
  assert.equal(rows[0].target_id, project);
  assert.equal(rows[0].target_name, '客户分享链接');
  assert.equal(rows[0].details.page_count, 2);
  assert.equal(rows[0].details.share_status, 'active');
  assert.equal(rows[1].details.share_status, 'revoked');
  assert.equal(rows[2].details.page_count, 2);
  assert.equal(rows[2].details.format, 'pptx');
  assert.equal(rows[3].details.outcome, 'failed');
  assert.equal(rows[4].module, 'ppt-studio');
  assert.equal(rows[8].target_id, OWNER);
  assert.equal(rows[8].target_name, '测试同事');
  assert.equal(rows[8].details.grant_enabled, false);
  assert.ok(!JSON.stringify(rows).includes(share), 'The public share identifier is itself a capability');
  assert.doesNotMatch(JSON.stringify(rows), /private (snapshot|reason|key|model|grant|storage|export|deck|draft)|client@example|sensitive link token/);

  const indexSql = "select public.ai_knowledge_upsert_chunk_embeddings($1,$2,$3,$4,'sha','version','parser','model',$5,'revision','internal') result";
  const knowledge = async (actor, effective, chunks) => {
    await query('begin');
    try {
      await query('set local role service_role');
      const result = (await query(indexSql, [actor, effective, session, deck, chunks])).rows[0].result;
      await query('commit');
      return result;
    } catch (error) { await query('rollback'); throw error; }
  };
  assert.equal((await knowledge(ADMIN, OWNER, '[{}]')).allowed, false);
  assert.equal((await knowledge(ADMIN, ADMIN, null)).allowed, true);
  assert.equal((await query("select * from public.audit_logs where action_type='AI_KNOWLEDGE_MUTATION'")).rowCount, 0);
  assert.equal((await knowledge(ADMIN, ADMIN, '[{"text":"private document text"}]')).count, 1);
  const { rows: indexed } = await query("select * from public.audit_logs where action_type='AI_KNOWLEDGE_MUTATION'");
  assert.equal(indexed.length, 1);
  assert.deepEqual(indexed[0].details, { outcome: 'success', evidence: 'server_confirmed', operation: 'index_sync', source_count: 1 });
  assert.equal(indexed[0].target_id, deck);

  await query("create function private.reject_core_test() returns trigger language plpgsql as $$begin raise exception 'injected audit failure';end$$; create trigger reject_core_test before insert on public.audit_logs for each row execute function private.reject_core_test()");
  await assert.rejects(pitch('workspace_share_create', recordId(16), { projectId: project }), /injected audit failure/);
  await assert.rejects(ai('emergency', {}), /injected audit failure/);
  assert.equal((await query("select 1 from private.pitch_events where action='workspace_share_create'")).rowCount, 0);
  assert.equal((await query("select 1 from private.ai_management_events where action='emergency'")).rowCount, 0);
  await query('delete from private.synthetic_index_write');
  await assert.rejects(knowledge(ADMIN, ADMIN, '[{}]'), /injected audit failure/);
  assert.equal((await query('select 1 from private.synthetic_index_write')).rowCount, 0);
  console.log('PASS PostgreSQL 17 core audit projection, actor and redaction, knowledge preflight and atomic rollback.');
} finally {
  await db.close();
}
