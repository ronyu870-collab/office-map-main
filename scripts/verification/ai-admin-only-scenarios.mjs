import assert from 'node:assert/strict';
import { grantQuery } from '../../supabase/tests/ai-query-authority/database.mjs';

export async function verifyAdminOnly({ db, app, check, person, exportCaps }) {
  const audit = async who => {
    const response = await fetch(app + '/api/intelligence/audit', { method: 'POST', headers: { Authorization: 'Bearer ' + who.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', from: new Date(Date.now() - 86400000).toISOString(), to: new Date().toISOString() }) });
    return { status: response.status, body: await response.json() };
  };
  const grants = async who => {
    await grantQuery({ setup: db }, who.id, { capabilities: exportCaps });
    await db.query("insert into private.ai_audit_read_grants(user_id,valid_until,grant_reference) values($1,now()+interval '1 day','synthetic admin-only matrix')", [who.id]);
  };
  await check('viewer/editor 即使持审计资格也不能读取审计或到期记录', async () => {
    for (const role of ['viewer', 'editor']) {
      const who = await person(role, 'admin-only-' + role); await grants(who);
      assert.equal((await audit(who)).status, 403);
      const expiry = await fetch(app + '/api/intelligence/lease-expiry', { headers: { Authorization: 'Bearer ' + who.token } }); assert.equal(expiry.status, 403);
    }
  });
  await check('管理员降级后旧 JWT 不能查审计，恢复角色后重新核验资格', async () => {
    const who = await person('admin', 'role-revocation'); await grants(who);
    assert.equal((await audit(who)).status, 200);
    await db.query("update public.user_roles set role='viewer' where user_id=$1", [who.id]);
    assert.equal((await audit(who)).status, 403);
    await db.query("update public.user_roles set role='admin' where user_id=$1", [who.id]);
    assert.equal((await audit(who)).status, 200);
  });
}
