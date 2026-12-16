import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPitchMigrations } from '../../supabase/tests/pitch-studio/migrations.mjs';
import { ensurePitchExecutionMigrations } from '../../supabase/tests/pitch-studio/business-data-fixture.mjs';
import { section } from '../../supabase/tests/ai-query-authority/unified-fixture.mjs';


export async function installPitchHandoffFixture(sql) {
  await sql.query(`alter table auth.users add column if not exists email text, add column if not exists email_confirmed_at timestamptz;
    create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    update public.buildings set city='北京' where city is null;
    alter table public.buildings enable row level security;
    grant select on public.buildings to authenticated`);
  await loadPitchMigrations(sql);
  await ensurePitchExecutionMigrations(sql);
}

export async function installCurrentPitchPermissions(sql) {
  const read = file => readFile(new URL('../../supabase/migrations/' + file, import.meta.url), 'utf8');
  const [unified, rls] = await Promise.all([
    read('20261215060000_unified_system_config_and_role_permissions.sql'),
    read('20261216010000_rls_unify_and_kb_default.sql'),
  ]);
  await sql.query(section(unified, '-- Organization is a data boundary', 'create or replace function private.ai_control_runtime'));
  await sql.query(section(rls, 'drop policy if exists "role scoped read buildings"', 'drop policy if exists "role scoped read future supplies"'));
}

async function openStudioHandoff(pitch) {
  await pitch.getByRole('heading', { name: '这次要做什么演示？' }).waitFor();
  const destination = new URL(pitch.url());
  assert.equal(destination.pathname, '/intelligence/pitch');
  assert.equal(destination.searchParams.has('classic'), false);
  await pitch.getByText('已带入 Colliers AI 查询结果', { exact: true }).waitFor();
}

export const pitchEvidenceLink = answer => answer.getByRole('link', { name: '一键带入 PPT Studio 做提案', exact: true });

export async function verifyEvidenceHandoff({ page, link, receipt, conversationId, turnId, prompt, expectedBuildings, capture }) {
  await link.waitFor();
  const destination = new URL(await link.getAttribute('href'), page.url());
  const prefix = '#add-to-pitch=';
  assert.ok(destination.hash.startsWith(prefix));
  const handoff = JSON.parse(decodeURIComponent(destination.hash.slice(prefix.length)));
  assert.ok(receipt?.evidenceId && receipt.digest && conversationId && turnId);
  assert.deepEqual(handoff.source, {
    kind: 'ai-evidence', conversationId, turnId, evidenceId: receipt.evidenceId, digest: receipt.digest,
  });
  const preview = page.context().waitForEvent('response', response => new URL(response.url()).pathname === '/api/intelligence/pitch/v2/plan'
    && response.request().method() === 'POST' && response.request().postDataJSON()?.previewHandoff?.source?.turnId === turnId,
  { timeout: 30_000 });
  const [pitch, response] = await Promise.all([page.waitForEvent('popup'), preview, link.click()]);
  try {
    assert.equal(response.status(), 200, 'PPT Studio 应重新校验证据并读取当前问答');
    const result = await response.json();
    assert.ok(result.prompt.startsWith(prompt));
    assert.deepEqual([...result.pinnedBuildingIds].sort(), [...expectedBuildings].sort());
    await openStudioHandoff(pitch);
    await capture(pitch);
  } finally { await pitch.close(); }
}

export async function verifyPitchHandoff({ sql, page, rankTurn, app, owner, marketTurn, leaseTurn }) {
  const previewDir = process.env.COLLIERS_PITCH_PREVIEW_DIR;
  async function capture(view, target, name) {
    if (!previewDir) return;
    await mkdir(previewDir, { recursive: true });
    for (const width of [2560, 1920, 1440, 390]) {
      await view.setViewportSize({ width, height: width === 390 ? 844 : width === 2560 ? 1440 : width === 1920 ? 1080 : 900 });
      await target.scrollIntoViewIfNeeded();
      await view.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
      await view.screenshot({ path: join(previewDir, name + '-' + width + '.png') });
    }
  }
  const headers = { authorization: 'Bearer ' + owner.token };
  async function checkTransfer({ answer, submitted }, tool, scene) {
    const link = pitchEvidenceLink(answer);
    await link.waitFor();
    const { conversationId } = submitted;
    const response = await page.request.get(app + '/api/v2/ai/conversations/' + conversationId, { headers });
    assert.equal(response.status(), 200);
    const assistant = (await response.json()).messages.at(-1);
    const output = assistant.parts.find(part => part.type === 'tool-' + tool)?.output;
    assert.equal(output?.status, 'ok', tool);
    const expectedBuildings = tool === 'rank_buildings' ? output.table.rows.map(row => row.entityId) : [];
    const prompt = submitted.message.parts.find(part => part.type === 'text').text;
    await capture(page, link, scene + '-source');
    await verifyEvidenceHandoff({ page, link, receipt: output.evidence[0], conversationId, turnId: assistant.id, prompt, expectedBuildings,
      capture: studio => capture(studio, studio.getByRole('heading', { name: '这次要做什么演示？' }), scene) });
  }
  await checkTransfer(rankTurn, 'rank_buildings', 'ranking');
  await checkTransfer(await marketTurn(), 'query_market_trend', 'market');
  await checkTransfer(await leaseTurn(), 'query_transaction_summary', 'lease');
  const projects = () => page.request.get(app + '/api/intelligence/pitch/v2/projects?action=list_projects', { headers });
  const allowed = await projects();
  assert.equal(allowed.status(), 200);
  assert.ok(Array.isArray((await allowed.json()).items));
  const setPitch = mode => sql.query("update public.site_system_config set value=jsonb_set(value,'{ppt_studio}',to_jsonb($1::text)) where key='module_flags'", [mode]);
  try {
    await setPitch('off');
    const denied = await projects();
    assert.equal(denied.status(), 403);
    assert.deepEqual(await denied.json(), { error: '当前账号没有访问所选资料的权限。' });
  } finally { await setPitch('admin_only'); }
  assert.equal((await projects()).status(), 200);
}
