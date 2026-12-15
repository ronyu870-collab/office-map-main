import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPitchMigrations } from '../../supabase/tests/pitch-studio/migrations.mjs';
import { ensurePitchExecutionMigrations } from '../../supabase/tests/pitch-studio/business-data-fixture.mjs';


export async function installPitchHandoffFixture(sql, owner, secondReader) {
  await sql.query(`alter table auth.users add column if not exists email text, add column if not exists email_confirmed_at timestamptz;
    create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security`);
  await loadPitchMigrations(sql);
  await ensurePitchExecutionMigrations(sql);
  await sql.query('update private.pitch_control set enabled=true');
  await sql.query(`insert into private.pitch_grants(user_id,organization_id,region,city,business_line,can_generate,valid_until,granted_by)
    select uid,'synthetic-org','华北','北京','office',true,now()+interval '1 day',$1
    from unnest($2::uuid[]) uid`, [owner, [owner, secondReader]]);
}

async function openStudioHandoff(pitch) {
  await pitch.getByRole('heading', { name: '这次要做什么演示？' }).waitFor();
  const destination = new URL(pitch.url());
  assert.equal(destination.pathname, '/intelligence/pitch');
  assert.equal(destination.searchParams.has('classic'), false);
  await pitch.getByText(/^已带入/).waitFor();
}

export async function verifyMapPitchHandoff({page, link, receipt, capture}) {
  const handoff = JSON.parse(decodeURIComponent((await link.getAttribute('href')).split('#add-to-pitch=')[1]));
  assert.deepEqual([handoff.source.evidenceId, handoff.source.digest], [receipt.evidenceId, receipt.digest]);
  const [pitch] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  try {
    await openStudioHandoff(pitch);
    await capture(pitch);
  } finally { await pitch.close(); }
}

export async function verifyPitchHandoff({ sql, page, answer, app, owner, marketTurn, leaseTurn }) {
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
  async function checkTransfer(view, name, scene) {
    const link = view.getByRole('link', { name }).last();
    await link.waitFor();
    const href = await link.getAttribute('href');
    const handoff = JSON.parse(decodeURIComponent(href.split('#add-to-pitch=')[1]));
    assert.deepEqual(Object.keys(handoff.source).sort(), ['conversationId', 'digest', 'evidenceId', 'kind']);
    assert.ok(handoff.source.evidenceId && handoff.source.digest);
    await capture(page, link, scene+'-source');
    const [studio] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    try {
      await openStudioHandoff(studio);
      await capture(studio, studio.getByRole('heading',{ name:'这次要做什么演示？' }), scene);
    } finally { await studio.close(); }
  }
  await checkTransfer(answer, /排名.*加入提案/, 'ranking');
  await checkTransfer((await marketTurn()).answer, /市场趋势.*加入提案/, 'market');
  await checkTransfer((await leaseTurn()).answer, /租赁成交汇总.*加入提案/, 'lease');
  const projects = () => page.request.get(app+'/api/intelligence/pitch/v2/projects?action=list_projects',
    {headers:{authorization:'Bearer '+owner.token}});
  const allowed = await projects();
  assert.equal(allowed.status(),200);
  assert.ok(Array.isArray((await allowed.json()).items));
  await sql.query('update private.pitch_grants set enabled=false where user_id=$1',[owner.id]);
  assert.equal((await projects()).status(),403);
}
