import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { OWNER, OTHER, ADMIN, VIEWER, sessionFor } from './database.mjs';
import { reapplyPitchCloudMigration } from './migrations.mjs';

const org = 'synthetic-org';
const payload = (id, title) => ({ id, title, step: 'deck', refineHistory: [{ summary: '确认假设' }] });
const saveRpc = 'select public.pitch_v2_draft_save($1,$2,$3,$4,$5,$6,$7) receipt';
const removeRpc = 'select public.pitch_v2_draft_remove($1,$2,$3,$4,$5,$6) receipt';

async function mutate(connection, sql, values) {
  await connection.query('begin');
  try {
    await connection.query('set local role service_role');
    const result = (await connection.query(sql, values)).rows[0].receipt;
    await connection.query('commit');
    return result;
  } catch (error) {
    await connection.query('rollback');
    throw error;
  }
}

export async function verifyCloudDrafts(db, check) {
  const id = randomUUID();
  await check('source-bound and legacy packed drafts require current enterprise authority even via direct authenticated reads', async () => {
    for (const scope of [{ draftAccessRevision: 'old' }, { format: 'pitch-draft/gzip-1', bytes: 'opaque' }]) {
      const guarded = randomUUID();
      const identity = [OWNER, sessionFor(OWNER), org, guarded];
      const save = [...identity, randomUUID(), 0, { ...payload(guarded, '来源凭证'), ...scope }];
      await mutate(db.setup, saveRpc, save);
      assert.equal((await db.asUser(OWNER, 'select payload from public.pitch_v2_drafts where draft_id=$1', [guarded])).rowCount, 0);
      assert.equal((await db.asUser(OWNER, 'select * from public.pitch_v2_visible_drafts() where draft_id=$1', [guarded])).rowCount, 0);
      await mutate(db.setup, removeRpc, [...identity, randomUUID(), 1]);
    }
  });
  const firstOperation = randomUUID();
  const identity = (actor = OWNER, organization = org) => [actor, sessionFor(actor), organization, id];
  const first = [...identity(), firstOperation, 0, payload(id, '首稿')];
  const second = [...identity(), randomUUID(), 1, payload(id, '第二稿')];
  const events = async () => (await db.setup.query(
    "select action,before_value,after_value from private.pitch_events where target_id=$1 and action like 'v2_draft_%' order by id",
    [id],
  )).rows;
  await check('private cloud draft creates and replays through the server with revision, history, and owner-only SELECT', async () => {
    const result = { id, revision: 1 };
    assert.deepEqual(await mutate(db.setup, saveRpc, first), result);
    assert.deepEqual(await mutate(db.setup, saveRpc, first), result);
    assert.deepEqual((await db.asUser(OWNER, 'select payload from public.pitch_v2_drafts where draft_id=$1', [id])).rows[0].payload, first[6]);
    assert.equal((await db.asUser(OWNER, 'select * from public.pitch_v2_visible_drafts() where draft_id=$1', [id])).rowCount, 1);
    for (const user of [OTHER, ADMIN]) {
      assert.equal((await db.asUser(user, 'select * from public.pitch_v2_drafts where draft_id=$1', [id])).rowCount, 0);
    }
    assert.equal((await events()).length, 1);
  });
  await check('draft denies direct insert, update, delete, privileged RPC, and unauthorized org/session', async () => {
    for (const sql of [
      'insert into public.pitch_v2_drafts (draft_id) values ($1)',
      "update public.pitch_v2_drafts set title='injected' where draft_id=$1",
      'delete from public.pitch_v2_drafts where draft_id=$1',
    ]) {
      await assert.rejects(db.asUser(OWNER, sql, [id]), { code: '42501' });
    }
    await assert.rejects(db.asUser(OWNER, saveRpc, first), { code: '42501' });
    await assert.rejects(db.asUser(OWNER, removeRpc, [...identity(), randomUUID(), 1]), { code: '42501' });
    await assert.rejects(mutate(db.setup, saveRpc, [OWNER, sessionFor(OTHER), ...first.slice(2)]), { code: '42501' });
    await assert.rejects(mutate(db.setup, saveRpc, [...identity(OWNER, 'ungranted-org'), ...first.slice(4)]), { code: '42501' });
    await assert.rejects(mutate(db.setup, removeRpc, [...identity(OTHER), randomUUID(), 1]), { code: '23505' });
    await assert.rejects(mutate(db.setup, saveRpc, [...identity(OTHER), randomUUID(), 1, payload(id, '越权')]), { code: '23505' });
    await db.setup.query("update private.pitch_grants set organization_id='new-org' where user_id=$1", [OWNER]);
    try {
      assert.equal((await db.asUser(OWNER, 'select * from public.pitch_v2_drafts where draft_id=$1', [id])).rowCount, 0);
      await assert.rejects(mutate(db.setup, saveRpc, second), { code: '42501' });
    } finally {
      await db.setup.query('update private.pitch_grants set organization_id=$2 where user_id=$1', [OWNER, org]);
    }
    assert.equal((await events()).length, 1);
  });
  await check('concurrent draft updates allow one revision; old replay works without reapplying or auditing it', async () => {
    const side = new pg.Client({ ...db.config, database: db.database });
    await side.connect();
    try {
      const alternative = [...identity(), randomUUID(), 1, payload(id, '另一处编辑')];
      const updates = await Promise.allSettled([mutate(db.setup, saveRpc, second), mutate(side, saveRpc, alternative)]);
      const accepted = updates.filter(update => update.status === 'fulfilled');
      const denied = updates.filter(update => update.status === 'rejected');
      assert.equal(accepted.length, 1);
      assert.deepEqual(accepted[0].value, { id, revision: 2 });
      assert.equal(denied[0].reason.code, '23505');
      assert.deepEqual(await mutate(db.setup, saveRpc, first), { id, revision: 1 });
      await assert.rejects(mutate(db.setup, saveRpc, [...first.slice(0, 6), payload(id, '改写重放')]), { code: '23505' });
      assert.equal((await events()).length, 2);
    } finally {
      await side.end();
    }
  });
  await check('audit write failure rolls back snapshot and idempotency receipt together', async () => {
    const operationId = randomUUID();
    const values = [...identity(), operationId, 2, payload(id, '审计失败时不应提交')];
    await db.setup.query(`
      create function private.pitch_draft_test_audit_failure() returns trigger language plpgsql as $$
      begin raise exception 'injected draft audit failure'; end $$;
      create trigger pitch_draft_test_audit_failure before insert on private.pitch_events
      for each row when (new.action='v2_draft_save') execute function private.pitch_draft_test_audit_failure()
    `);
    try {
      await assert.rejects(mutate(db.setup, saveRpc, values), /injected draft audit failure/);
      assert.equal((await db.asUser(OWNER, 'select revision from public.pitch_v2_drafts where draft_id=$1', [id])).rows[0].revision, 2);
      assert.equal((await db.setup.query('select 1 from private.pitch_v2_draft_operations where operation_id=$1', [operationId])).rowCount, 0);
    } finally {
      await db.setup.query('drop trigger pitch_draft_test_audit_failure on private.pitch_events; drop function private.pitch_draft_test_audit_failure()');
    }
  });
  await check('revision-checked deletion and replay remain safe after applying the migration again', async () => {
    await reapplyPitchCloudMigration(db.setup);
    const params = [...identity(), randomUUID(), 2];
    await assert.rejects(mutate(db.setup, removeRpc, [...identity(), randomUUID(), 1]), { code: '23505' });
    assert.deepEqual(await mutate(db.setup, removeRpc, params), { id, revision: 3 });
    assert.deepEqual(await mutate(db.setup, removeRpc, params), { id, revision: 3 });
    assert.deepEqual(await mutate(db.setup, saveRpc, first), { id, revision: 1 });
    await assert.rejects(mutate(db.setup, saveRpc, [...identity(), randomUUID(), 0, payload(id, '过期副本')]), { code: '23505' });
    assert.equal((await db.asUser(OWNER, 'select 1 from public.pitch_v2_drafts where draft_id=$1', [id])).rowCount, 0);
    const recorded = await events();
    assert.deepEqual(recorded.map(event => event.action), ['v2_draft_save', 'v2_draft_save', 'v2_draft_delete']);
    assert.deepEqual(recorded[2], { action: 'v2_draft_delete', before_value: { organizationId: org, revision: 2 }, after_value: null });
  });
}

async function waitForDraftLock(observer, peers) {
  const pids = peers.map(peer => peer.processID);
  const deadline = performance.now() + 5_000;
  while (performance.now() < deadline) {
    const { rows: [{ waiting }] } = await observer.query(`
      select count(*)::int as waiting from pg_locks where pid=any($1::int[]) and locktype='advisory' and not granted
    `, [pids]);
    if (waiting === pids.length) return;
    await delay(20);
  }
  assert.fail('Draft save and removal did not reach the PostgreSQL advisory lock');
}

export async function verifyCloudDraftWriteAuthority(db, check) {
  await check('a Viewer with a generate grant can resolve draft scope but cannot save or remove', async () => {
    const scope = [VIEWER, sessionFor(VIEWER), org];
    const id = randomUUID();
    assert.equal((await db.setup.query('select public.pitch_v2_draft_scope($1,$2) as org', scope.slice(0, 2))).rows[0].org, org);
    await assert.rejects(mutate(db.setup, saveRpc, [...scope, id, randomUUID(), 0, payload(id, '只读账号的草稿')]), { code: '42501' });
    await assert.rejects(mutate(db.setup, removeRpc, [...scope, id, randomUUID(), 1]), { code: '42501' });
  });

  for (const { label, revoke, restore } of [
    { label: 'the owner becomes a Viewer', revoke: "update public.user_roles set role='viewer' where user_id=$1",
      restore: "update public.user_roles set role='editor' where user_id=$1" },
    { label: 'the owner loses generate permission', revoke: 'update private.pitch_grants set can_generate=false where user_id=$1',
      restore: 'update private.pitch_grants set can_generate=true where user_id=$1' },
  ]) {
    await check(`in-flight draft save and removal are denied when ${label} while waiting for the lock`, async () => {
      const id = randomUUID();
      const identity = [OWNER, sessionFor(OWNER), org, id];
      const first = [...identity, randomUUID(), 0, payload(id, '保留的草稿')];
      const save = [...identity, randomUUID(), 1, payload(id, '撤权期间的修改')];
      const remove = [...identity, randomUUID(), 1];
      assert.deepEqual(await mutate(db.setup, saveRpc, first), { id, revision: 1 });

      const peers = [save, remove].map(() => new pg.Client({ ...db.config, database: db.database, statement_timeout: 10_000 }));
      try {
        await Promise.all(peers.map(peer => peer.connect()));
        await db.setup.query('begin');
        let lockReleased = false;
        try {
          await db.setup.query(`select pg_advisory_xact_lock(hashtextextended(jsonb_build_array('pitch-v2-draft',$1::text,$2::uuid)::text,0))`, [org, OWNER]);
          const mutations = Promise.allSettled([mutate(peers[0], saveRpc, save), mutate(peers[1], removeRpc, remove)]);
          // Revoke only after both requests are waiting, then commit the revoke and release the lock together.
          await waitForDraftLock(db.setup, peers);
          await db.setup.query(revoke, [OWNER]);
          await db.setup.query('commit');
          lockReleased = true;
          for (const result of await mutations) {
            assert.equal(result.status, 'rejected');
            assert.equal(result.reason.code, '42501');
          }
        } finally {
          if (!lockReleased) await db.setup.query('rollback');
        }

        assert.equal((await db.setup.query('select public.pitch_v2_draft_scope($1,$2) as org', identity.slice(0, 2))).rows[0].org, org);
        await assert.rejects(mutate(db.setup, saveRpc, first), { code: '42501' });
        const snapshot = (await db.asUser(OWNER, 'select revision,payload from public.pitch_v2_drafts where draft_id=$1', [id])).rows;
        assert.deepEqual(snapshot, [{ revision: 1, payload: first[6] }]);
        const receipts = (await db.setup.query('select operation_id from private.pitch_v2_draft_operations where draft_id=$1', [id])).rows;
        assert.deepEqual(receipts, [{ operation_id: first[4] }]);
        const audit = (await db.setup.query('select action from private.pitch_events where target_id=$1', [id])).rows;
        assert.deepEqual(audit, [{ action: 'v2_draft_save' }]);
      } finally {
        await Promise.all(peers.map(peer => peer.end()));
        await db.setup.query(restore, [OWNER]);
      }
    });
  }
}
