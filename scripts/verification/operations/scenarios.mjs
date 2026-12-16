import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deliverDaily } from '../../../src/lib/shared-intelligence/operations/daily.ts';

const run = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const day = '2025-10-01';
const testEnv = { PATH: process.env.PATH, LANG: 'en_US.UTF-8', NODE_NO_WARNINGS: '1' };

async function seedAuditDay(sql, actor) {
  const events = [
    ['failed', '2025-09-30T15:59:59.999Z'], ['succeeded', '2025-09-30T16:00:00Z'],
    ['denied', '2025-10-01T07:00:00Z'], ['cancelled', '2025-10-01T08:00:00Z'],
    ['failed', '2025-10-01T15:59:59.999Z'], ['succeeded', '2025-10-01T16:00:00Z'],
  ];
  for (const [kind, time] of events) {
    const id = randomUUID();
    await sql.query(`insert into private.ai_query_audit_streams
      (request_id,actor_id,effective_user_id,identity_valid,policy_version,received_at,payload_digest,state)
      values ($1,$2,$2,true,'synthetic-private-audit',$3::timestamptz-interval '1.5 seconds',repeat('a',64),$4)`,
    [id, actor, time, kind]);
    await sql.query(`insert into private.ai_query_audit_events
      (event_id,request_id,sequence,kind,occurred_at,payload_digest,cipher,previous_hash,event_hash)
      values(gen_random_uuid(),$1,1,$2,$3,repeat('a',64),'{"fixture":"synthetic-private-audit"}',repeat('0',64),repeat('b',64))`,
    [id, kind, time]);
  }
}

async function verifyLease(sql) {
  const replica = 'a'.repeat(64);
  const receipt = async (attempt, action, when = day) => (await sql.query(
    'select public.ai_ops_daily_delivery($1,$2,$3,$4) as r', [when, replica, attempt, action])).rows[0].r;
  const first = randomUUID(), other = randomUUID();
  assert.equal((await receipt(first,'claim')).state, 'claimed');
  for (const action of ['claim','ack','release']) assert.equal((await receipt(other,action)).state, 'busy');
  await sql.query("update private.ai_ops_daily_deliveries set lease_until=clock_timestamp()-interval '1 second' where destination=$1", [replica]);
  assert.equal((await receipt(other,'claim')).state, 'claimed');
  assert.equal((await receipt(first,'ack')).state, 'busy');
  assert.equal((await receipt(other,'ack')).state, 'delivered');
  const empty = await receipt(first,'claim','2025-09-20');
  assert.deepEqual(empty.counts, {succeeded:0, failed:0, denied:0, cancelled:0, meanDurationMs:null});
  await assert.rejects(receipt(first,'claim','2099-01-01'), { code:'22023' });
  for (const role of ['anon','authenticated','service_role']) {
    const { rows: [rights] } = await sql.query(`select
      has_function_privilege($1,'public.ai_ops_daily_delivery(date,text,uuid,text)','execute') as rpc,
      has_table_privilege($1,'private.ai_ops_daily_deliveries','select') as direct`, [role]);
    assert.deepEqual(rights, {rpc:role === 'service_role',direct:false});
  }
}

export async function verifyDelivery(sql, gateway, serviceKey, actor) {
  await seedAuditDay(sql, actor);
  await verifyLease(sql);
  const submissions = [], traces = [];
  const runs = new Map(), accepted = new Set();
  const waiting = Promise.withResolvers(), resume = Promise.withResolvers();
  let reply = 'reject';
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url === '/api/v1/tasks/ai-audit-daily/trigger' && req.method === 'POST') {
      submissions.push({body, auth:req.headers.authorization});
      res.writeHead(200, {'content-type':'application/json','x-trigger-jwt':'synthetic'});
      const key = body.options.idempotencyKey;
      if (!runs.has(key)) runs.set(key, 'run_local_' + runs.size);
      res.end(JSON.stringify({id:runs.get(key)}));
    } else if (req.url === '/api/public/otel/v1/traces' && req.method === 'POST') {
      traces.push({body, auth:req.headers.authorization, version:req.headers['x-langfuse-ingestion-version']});
      if (reply === 'lost' || reply === 'success') {
        const span = body.resourceSpans[0].scopeSpans[0].spans[0];
        accepted.add(span.traceId + '/' + span.spanId);
      }
      if (reply === 'success') { waiting.resolve(); await resume.promise; }
      if (reply === 'lost') { req.socket.destroy(); return; }
      res.writeHead(200, {'content-type':'application/json'});
      res.end(JSON.stringify(reply === 'reject' ? {partialSuccess:{rejectedSpans:'1'}} : reply === 'malformed' ? {error:'bad'} : {}));
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const submit = (date = day) => run(process.execPath, ['scripts/operations/enqueue-daily.mjs',date], {cwd:repo, timeout:30000,
      env:{...testEnv, TRIGGER_API_URL:origin, TRIGGER_SECRET_KEY:'tr_dev_synthetic'}});
    const [one,two] = await Promise.all([submit(),submit()]);
    assert.equal(one.stdout.trim(),two.stdout.trim());
    assert.equal(submissions.length, 2);
    for (const {body,auth} of submissions) {
      assert.equal(auth,'Bearer tr_dev_synthetic');
      assert.ok(body.options.idempotencyKey);
      assert.equal(body.options.idempotencyKeyTTL,'7d');
      assert.deepEqual(JSON.parse(body.payload),{json:{day}});
    }
    assert.equal(submissions[0].body.options.idempotencyKey,submissions[1].body.options.idempotencyKey);
    assert.notEqual((await submit('2025-10-02')).stdout.trim(),one.stdout.trim());
    assert.equal(runs.size,2);
    const payload = JSON.parse(submissions[0].body.payload).json;
    const send = () => deliverDaily(payload,{
      NEXT_PUBLIC_SUPABASE_URL:gateway,SUPABASE_SECRET_KEY:serviceKey,LANGFUSE_BASE_URL:origin,
      LANGFUSE_PUBLIC_KEY:'fixture',LANGFUSE_SECRET_KEY:'fixture-secret',
    });
    await assert.rejects(send(),/OPS_TRACE_REJECTED/);
    reply = 'malformed'; await assert.rejects(send(),/OPS_TRACE_REJECTED/);
    reply = 'lost'; await assert.rejects(send(),/fetch failed/);
    reply = 'success';
    const inFlight = send();
    try {
      await Promise.race([waiting.promise, inFlight.then(() => { throw new Error('投递未到达接收端'); })]);
      await Promise.all([assert.rejects(send(),/OPS_DELIVERY_BUSY/),assert.rejects(send(),/OPS_DELIVERY_BUSY/)]);
    } finally { resume.resolve(); await inFlight; }
    await Promise.all([send(),send()]);
    assert.equal(traces.length,4);
    assert.equal(accepted.size,1);
    for (const trace of traces) assert.deepEqual(trace,traces[0]);
    const {auth,version,body} = traces[0];
    assert.equal(auth,'Basic '+Buffer.from('fixture:fixture-secret').toString('base64'));
    assert.equal(version,'4');
    assert.ok(!JSON.stringify(body).includes(actor) && !JSON.stringify(body).includes('synthetic-private-audit'));
    const span = body.resourceSpans[0].scopeSpans[0].spans[0];
    assert.match(span.traceId,/^[0-9a-f]{32}$/); assert.match(span.spanId,/^[0-9a-f]{16}$/);
    assert.deepEqual(Object.fromEntries(span.attributes.map(({key,value})=>[key.replace('langfuse.observation.metadata.',''),value.stringValue ?? value.intValue])),
      {day,succeeded:'1',failed:'1',denied:'1',cancelled:'1',meanDurationMs:'1500'});
    const {rows:[record]} = await sql.query('select count(*)::integer as n from private.ai_ops_daily_deliveries where observation_id=$1 and delivered_at is not null',[span.traceId]);
    assert.equal(record.n,1);
  } finally { resume.resolve(); await new Promise(resolve=>server.close(resolve)); }
}

export async function verifyRollout(boot, owner, limited, denied, request, sql, setAiAccess) {
  async function toggleEditor(app, account, enabled, allowed = true) {
    const response = await fetch(app + '/api/system-config', {
      method: 'PATCH', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: 'Bearer ' + account.token, 'content-type': 'application/json', origin: app },
      body: JSON.stringify({ editorAi: enabled }),
    });
    const result = await response.json();
    assert.equal(response.status, allowed ? 200 : 403, JSON.stringify(result));
    assert.deepEqual(result, allowed ? { success: true } : { error: '无权修改配置' });
  }
  async function verifyAccess(app, adminAllowed, editorAllowed, stage) {
    for (const [account, allowed, role] of [[owner, adminAllowed, 'Admin'], [limited, editorAllowed, 'Editor'], [denied, false, '未获查询权限']]) {
      for (const path of ['/status', '/conversations']) {
        const label = stage + ' · ' + role + ' ' + path;
        const response = await request(app, account, path);
        assert.equal(response.status, allowed ? 200 : 403, label);
        const result = await response.json();
        if (!allowed) {
          assert.equal(result.error?.code, 'FORBIDDEN', label);
          assert.equal(result.conversations, undefined, label);
        } else if (path === '/status') {
          assert.deepEqual([result.enabled, result.rollout, result.model.available], [true, 'global', true], label);
        } else assert.ok(Array.isArray(result.conversations), label);
      }
    }
  }
  const { app, close } = await boot();
  try {
    await verifyAccess(app, true, false, '默认仅管理员');
    await setAiAccess('admin_only', true);
    await verifyAccess(app, true, false, '仅开启 Editor 角色权限');
    await setAiAccess('role_based', false);
    await verifyAccess(app, true, false, '仅切换模块为按角色开放');
    await setAiAccess('admin_only', false);
    await toggleEditor(app, limited, true, false);
    await verifyAccess(app, true, false, 'Editor 无法自行开启');
    await toggleEditor(app, owner, true);
    await verifyAccess(app, true, true, '管理员快捷开放 Editor');
    await setAiAccess('off', true);
    await verifyAccess(app, false, false, '关闭模块');
    await setAiAccess('role_based', true);
    await verifyAccess(app, true, true, '重新开放模块');
    await sql.query('update private.ai_control_state set paused=true where singleton');
    try { await verifyAccess(app, false, false, '暂停模型服务'); }
    finally { await sql.query('update private.ai_control_state set paused=false where singleton'); }
    await verifyAccess(app, true, true, '恢复模型服务');
    const paused = await boot({ COLLIERS_AI_V2_PAUSED: 'true' });
    try { await verifyAccess(paused.app, false, false, '紧急暂停'); }
    finally { await paused.close(); }
    await toggleEditor(app, owner, false);
    await verifyAccess(app, true, false, '恢复仅管理员');
  } finally {
    await setAiAccess('admin_only', false);
    await close();
  }
}

// Promptfoo retains a dedicated strict-mode case for redacted transaction summaries.
export const promptDisclosure = { COLLIERS_AI_DISCLOSURE_MODE: 'strict' };

export async function verifyPrompts(app, directory, owner, limited, denied) {
  const output = join(directory,'eval.json');
  const bin = process.env.OPS_PROMPTFOO_BIN || 'promptfoo';
  const args = ['eval','-c',join(repo,'scripts/verification/operations/promptfooconfig.yaml'),'--no-write','--no-cache','--no-progress-bar',
    '--max-concurrency','1','--output',output];
  let failure;
  try { await run(bin,args,{cwd:directory,timeout:150000,maxBuffer:4*1024*1024,env:{...testEnv,HOME:directory,TMPDIR:directory,
    NODE_OPTIONS:'--require='+join(repo,'scripts/intelligence/evaluation/offline-guard.cjs'),
    PROMPTFOO_DISABLE_TELEMETRY:'1',PROMPTFOO_DISABLE_UPDATE:'1',PROMPTFOO_CONFIG_DIR:directory,
    COLLIERS_EVAL_APP:app,EVAL_OWNER:owner.token,EVAL_LIMITED:limited.token,EVAL_DENIED:denied.token}}); }
  catch (error) { failure = error; }
  let result;
  try { result = JSON.parse(await readFile(output,'utf8')).results; }
  catch { throw new Error('Promptfoo 未生成报告 · '+String(failure?.stderr || failure?.stdout || '').slice(-1500)); }
  for (const item of result.results) {
    if (!item.success) throw new Error(item.testCase.description+' · '+String(item.error || item.gradingResult?.reason || '').slice(0,450)+' · '+String(item.response?.output || '').slice(0,400));
  }
  assert.equal(result.stats.successes,9);
  assert.equal(result.stats.failures + (result.stats.errors ?? 0),0);
  if (failure) throw new Error('Promptfoo 运行异常退出');
}
