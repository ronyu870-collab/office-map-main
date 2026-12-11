import JSZip from 'jszip';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPitchMigrations } from '../../supabase/tests/pitch-studio/migrations.mjs';
import { ensurePitchExecutionMigrations } from '../../supabase/tests/pitch-studio/business-data-fixture.mjs';

const scope = { organizationId: 'synthetic-org', region: '华北', city: '北京', businessLine: 'office' };
const theme = { themeId: 'colliers-default-v1', themeVersion: 2 };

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

function pitchActions(app, owner, until) {
  function call(input, { route = '/workspace', method = 'POST', who = owner } = {}) {
    return fetch(app + '/api/intelligence/pitch' + route + (method === 'GET' ? '?' + new URLSearchParams(input) : ''), {
      method, headers: { authorization: 'Bearer ' + who.token, 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(45000),
    });
  }
  async function json(input, options) {
    const reply = await call(input, options);
    const body = await reply.json();
    assert.ok(reply.ok, JSON.stringify([input.action, reply.status, body]));
    return body;
  }
  async function editAndExport(projectId, expectedCategories, inspectSlides) {
    const draft = await json({ action: 'get', projectId });
    const [first, ...others] = draft.slides;
    assert.ok(first, '生成结果缺少页面');
    const edited = '复核后的研究页';
    await json({ action: 'save', projectId, expectedVersion: draft.project.version, title: '本地复核提案',
      themeId: draft.project.theme_id, themeVersion: draft.project.theme_version, context: draft.workspace.context,
      activeSlide: first.id, pages: [{ id: first.id, title: edited }, ...others.map(({ id }) => ({ id }))] });
    const reopened = await json({ action: 'get', projectId });
    assert.equal(reopened.slides[0].content.title, edited);
    const exportId = randomUUID();
    await json({ action: 'export_start', projectId, exportId, expectedVersion: reopened.project.version,
      audience: 'internal', format: 'pptx' }, { route: '' });
    const get = { route: '', method: 'GET' };
    await until(async () => {
      const receipt = await json({ action: 'export_status', projectId, exportId }, get);
      assert.notEqual(receipt.state, 'failed', JSON.stringify(receipt));
      return receipt.state === 'ready';
    }, '原生导出', 45000);
    const download = { action: 'download', projectId, exportId, audience: 'internal' };
    const file = await call(download, get);
    assert.equal(file.status, 200);
    assert.match(file.headers.get('content-type'), /presentationml/);
    const bytes = Buffer.from(await file.arrayBuffer());
    const pptx = await JSZip.loadAsync(bytes);
    const slides = await Promise.all(pptx.file(/^ppt\/slides\/slide\d+\.xml$/).map(file => file.async('string')));
    assert.ok(slides.some(slide => slide.includes(edited)), '导出的文稿缺少已保存的标题');
    assert.ok(slides.some(slide => slide.includes('<a:tbl>')), '导出的正式数据页缺少原生表格');
    if (inspectSlides) await inspectSlides(slides);
    if (expectedCategories) {
      const charts = await Promise.all(pptx.file(/^ppt\/charts\/chart\d+\.xml$/).map(file => file.async('string')));
      assert.ok(charts.length > 0 && charts.every(chart => expectedCategories.every(label => chart.includes('>' + label + '<'))));
      assert.equal(pptx.file(/^ppt\/embeddings\/.+\.xlsx$/).length, charts.length);
    }
    return download;
  }
  async function waitTask(projectId, taskId) {
    await until(async () => {
      const task = await json({ action: 'status', projectId, taskId });
      assert.notEqual(task.state, 'failed', JSON.stringify(task));
      return task.state === 'completed';
    }, '生成任务', 45000);
  }
  return { call, json, waitTask, editAndExport };
}

async function openClassicHandoff(pitch) {
  const link = pitch.getByRole('link', { name: '打开旧版工作台' });
  const href = await link.getAttribute('href');
  assert.ok(href, '旧版入口必须包含目标网址');
  const target = new URL(href, pitch.url());
  const decodeHandoff = hash => JSON.parse(decodeURIComponent(hash.slice('#add-to-pitch='.length)));
  assert.deepEqual(decodeHandoff(target.hash), decodeHandoff(new URL(pitch.url()).hash), '明确切到旧版时保留原始提案资料');
  await Promise.all([
    pitch.waitForURL(url => url.searchParams.get('classic') === '1'),
    link.click(),
  ]);
}

export async function verifyMapPitchHandoff({ app, owner, sql, until, page, link, receipt, known, capture }) {
  const { call, json, waitTask, editAndExport } = pitchActions(app, owner, until);
  const [pitch] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  try {
    await openClassicHandoff(pitch);
    const [response] = await Promise.all([
      pitch.waitForResponse(response => response.request().method() === 'POST' &&
        response.url().endsWith('/pitch/workspace') && response.request().postDataJSON()?.action === 'review_handoff'),
      pitch.getByRole('button', { name: '核对来源' }).click(),
    ]);
    assert.equal(response.status(), 200);
    const review = await response.json();
    const { handoff } = response.request().postDataJSON();
    const source = review.pages[0].sources[0];
    assert.deepEqual([source.recordId, source.sha256], [receipt.evidenceId, receipt.digest]);
    const tables = review.pages.flatMap(slide => slide.blocks.filter(block => block.kind === 'table'));
    assert.ok(tables.length);
    for (const table of tables) {
      assert.equal(table.rows.length, 1);
      assert.ok(table.rows[0].includes(known), '每张续表都应保留选中的楼宇');
    }
    const dialog = pitch.getByRole('dialog');
    await dialog.getByText(known, { exact: true }).first().waitFor();
    await capture(pitch);
    const [created] = await Promise.all([
      pitch.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/pitch/workspace') &&
        r.request().postDataJSON()?.action === 'add_to_pitch'),
      dialog.getByRole('button', { name: '确认并创建' }).click(),
    ]);
    assert.equal(created.status(), 202);
    const { taskId, target: { projectId } } = created.request().postDataJSON();
    await waitTask(projectId, taskId);
    const saved = await json({ action: 'get', projectId });
    assert.ok(saved.slides.some(slide => slide.content.sources.some(ref =>
      ref.recordId === receipt.evidenceId && ref.sha256 === receipt.digest)), '项目重开后应保留原始证据');
    const file = await editAndExport(projectId, undefined, async slides => {
      const exportedTables = await page.evaluate(xmlSlides => xmlSlides.flatMap(xml => {
        const slide = new DOMParser().parseFromString(xml, 'application/xml');
        return [...slide.getElementsByTagNameNS('*', 'tbl')].map(table =>
          [...table.getElementsByTagNameNS('*', 'tr')].map(row =>
            [...row.getElementsByTagNameNS('*', 'tc')].map(cell =>
              [...cell.getElementsByTagNameNS('*', 't')].map(run => run.textContent).join(''))));
      }), slides);
      const expected = tables.map(table => [table.columns, ...table.rows].map(row => row.map(String)));
      assert.deepEqual(exportedTables, expected, '原生 PPTX 的列名、楼名和每个单元格应与来源核对页一致');
    });
    await sql.query("update private.ai_query_grants set capabilities=array_remove(capabilities,'export:internal') where user_id=$1", [owner.id]);
    assert.equal((await call({ action: 'review_handoff', handoff })).status, 403);
    assert.equal((await call(file, { route: '', method: 'GET' })).status, 403);
    console.log('PASS 地图原问题转交、核对来源、编辑重开、原生表格逐格核验及撤销导出权');
  } finally {
    await pitch.close();
  }
}

export async function verifyPitchHandoff({ sql, page, answer, app, owner, other, until, buildingId, marketTurn, leaseTurn }) {
  const { call, json, waitTask, editAndExport } = pitchActions(app, owner, until);
  const link = answer.getByRole('link', { name: /排名.*加入提案/ });
  await link.waitFor();
  const href = await link.getAttribute('href');
  const handoff = JSON.parse(decodeURIComponent(href.split('#add-to-pitch=')[1]));
  assert.deepEqual(Object.keys(handoff.source).sort(), ['conversationId', 'digest', 'evidenceId', 'kind']);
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
  await capture(page, link, 'ai');
  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const pitch = await popupPromise;
  await openClassicHandoff(pitch);
  const button = pitch.getByRole('button', { name: '核对来源' });
  await button.click();
  await pitch.getByText('楼宇排名', { exact: true }).first().waitFor();
  await capture(pitch, pitch.getByRole('dialog'), 'pitch');
  const review = await json({ action: 'review_handoff', handoff });
  assert.equal(review.period, '2026-Q2');
  assert.equal(review.pages[0].sources[0].sha256, handoff.source.digest);
  assert.equal(review.pages[0].sources[0].recordId, handoff.source.evidenceId);
  const tampered = { ...handoff, source: { ...handoff.source, digest: '0'.repeat(64) } };
  assert.equal((await call({ action: 'review_handoff', handoff: tampered })).status, 403);
  assert.equal((await call({ action: 'catalog' }, { route: '', method: 'GET', who: other })).status, 200);
  assert.equal((await call({ action: 'review_handoff', handoff }, { who: other })).status, 403);

  const [accepted] = await Promise.all([
    pitch.waitForResponse(response => response.url().endsWith('/api/intelligence/pitch/workspace') &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'add_to_pitch'),
    pitch.getByRole('button', { name: '确认并创建' }).click(),
  ]);
  assert.equal(accepted.status(), 202);
  const request = accepted.request().postDataJSON();
  assert.equal(request.fingerprint, review.fingerprint);
  const { taskId, target: { projectId } } = request;
  await waitTask(projectId, taskId);
  const created = await json({ action: 'get', projectId });
  assert.ok(created.slides.some(s => s.content.sources.some(ref => ref.sha256 === handoff.source.digest)));
  const download = await editAndExport(projectId);
  console.log('通过：研究结果与证据转交、核对、生成、保存、重开、原生导出。');

  async function sourceFrom(turn, name) {
    const { answer } = await turn();
    const href = await answer.getByRole('link', { name }).getAttribute('href');
    return JSON.parse(decodeURIComponent(href.split('#add-to-pitch=')[1]));
  }
  const market = await sourceFrom(marketTurn, /市场趋势.*加入提案/);
  const checked = await json({ action: 'review_handoff', handoff: market });
  const graphs = checked.pages.flatMap(p => p.blocks).filter(b => b.kind === 'chart');
  assert.ok(graphs.length);
  for (const graph of graphs) {
    assert.deepEqual(graph.categories, ['2026-Q1', '2026-Q2', '2026-Q3']);
    assert.equal(graph.series[0].values.length, 3);
  }
  const trendId = randomUUID(), trendTask = randomUUID();
  await json({ action: 'add_to_pitch', handoff: market, fingerprint: checked.fingerprint, taskId: trendTask,
    target: { mode: 'create', projectId: trendId, title: '市场趋势', scope, ...theme } });
  await waitTask(trendId, trendTask);
  await editAndExport(trendId, graphs[0].categories);
  const lease = await sourceFrom(leaseTurn, /租赁成交汇总.*加入提案/);
  const [leasePage] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: /租赁成交汇总.*加入提案/ }).last().click()]);
  await openClassicHandoff(leasePage);
  await leasePage.getByRole('button', { name: '核对来源' }).click();
  await leasePage.getByText('含受限来源的提案仅可在工作区查看和编辑，无法导出文件。').waitFor();
  await capture(leasePage, leasePage.getByRole('dialog'), 'restricted');
  await leasePage.setViewportSize({ width: 390, height: 844 });
  const table = leasePage.getByRole('region', { name: '数据预览' }).first();
  const lastVisible = await table.evaluate(node => {
    node.scrollLeft = node.scrollWidth;
    const cell = node.querySelector('th:last-child').getBoundingClientRect();
    return cell.right <= node.getBoundingClientRect().right + 1;
  });
  assert.ok(lastVisible, '手机核对框的末列无法查看');
  const leaseInput = { ...lease, projectId };
  const leaseReview = await json({ action: 'review_handoff', handoff: leaseInput });
  assert.equal(leaseReview.binding.disclosure, 'restricted');
  const target = await json({ action: 'get', projectId });
  const append = randomUUID();
  await json({ action: 'add_to_pitch', handoff: leaseInput, taskId: append, fingerprint: leaseReview.fingerprint,
    target: { mode: 'append', expectedVersion: target.project.version } });
  await waitTask(projectId, append);
  const appended = await json({ action: 'get', projectId });
  assert.ok(appended.slides.some(s => s.content.disclosure === 'restricted' && s.content.sources.some(r => r.sha256 === lease.source.digest)));
  const restrictedExport = await call({ action: 'export_start', projectId, exportId: randomUUID(),
    expectedVersion: appended.project.version, audience: 'internal', format: 'pptx' }, { route: '' });
  assert.equal(restrictedExport.status, 403);
  assert.ok((await restrictedExport.json()).pages.some(p => p.reasons.includes('restricted')));
  console.log('通过：市场趋势原生图、工作簿及季度标签；受限成交汇总可追加并保存，整稿导出按披露规则拒绝。');

  const solo = randomUUID(), soloTask = randomUUID();
  const standalone = await json({ action: 'create', projectId: solo, title: '独立市场研究', scope, ...theme, context: { language: 'zh' } });
  const period = { year: 2026, quarter: 2 };
  await json({ action: 'start', projectId: solo, taskId: soloTask, expectedVersion: standalone.project.version,
    part: { mode: 'dynamic', parameters: { templateId: 'building-profile', buildingIds: [buildingId], submarkets: [], inventory: 'tracked',
      period, start: period, end: period, fields: ['totalArea'], chart: 'table', direction: 'asc',
      from: '2026-01-01', to: '2026-12-31', leaseSource: 'combined', measure: 'count' } } });
  await waitTask(solo, soloTask);
  const soloFile = await editAndExport(solo);
  console.log('通过：独立生成业务提案、保存重开、导出。');
  await sql.query('update private.ai_lease_research_grants set allow_export=false where user_id=$1', [owner.id]);
  assert.equal((await call({ action: 'review_handoff', handoff: lease })).status, 403);
  const get = { method: 'GET', route: '' };
  assert.equal((await call({ action: 'get', projectId })).status, 403);
  assert.equal((await call(soloFile, get)).status, 200);
  await sql.query('update private.ai_query_grants set enabled=false where user_id=$1', [owner.id]);
  assert.equal((await call({ action: 'review_handoff', handoff })).status, 403);
  assert.equal((await call(request)).status, 403);
  assert.equal((await call({ action: 'get', projectId: solo })).status, 403);
  assert.equal((await call(soloFile, get)).status, 403);
  const unused = randomUUID();
  assert.equal((await call({ ...request, taskId: randomUUID(), target: { ...request.target, projectId: unused } })).status, 403);
  assert.equal((await sql.query('select id from public.pitch_projects where id=$1',[unused])).rowCount, 0);
  assert.equal((await call(download, { method: 'GET', route: '' })).status, 403);
  const freshExport = { action: 'export_start', projectId, exportId: randomUUID(), expectedVersion: (await sql.query(
    'select version from public.pitch_projects where id=$1', [projectId])).rows[0].version, audience: 'internal', format: 'pptx' };
  assert.equal((await call(freshExport, { route: '' })).status, 403);
  console.log('通过：撤权后拒绝核对、重放、重新导出和下载旧文件。');
}
