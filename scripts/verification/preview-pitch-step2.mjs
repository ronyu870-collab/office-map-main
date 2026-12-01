import '../../supabase/tests/pitch-studio/load-app.cjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { layoutFixture } = require('../../src/lib/pitch/fixtures/layouts.ts');
const { layoutSlides } = require('../../src/lib/pitch/layout/engine.ts');
const { assertSceneQuality } = require('../../src/lib/pitch/layout/quality.ts');
const { STUDIO_THEME } = require('../../src/lib/pitch/design/theme.ts');
const { renderScenePng, renderSceneSvg } = require('../../src/lib/pitch/render/svg.ts');
const { renderPitchPptx } = require('../../src/lib/pitch/render/pptx.ts');
const { leaseSlideMethod } = require('../../src/lib/pitch/business/slide-method.ts');
const { slideContentSchema } = require('../../src/lib/pitch/contracts/content.ts');
const { workspaceDetailSchema } = require('../../src/lib/pitch/workspace/protocol.ts');
const { proposalPageReviewSchema } = require('../../src/lib/pitch/ai/proposal-page-protocol.ts');

const proposalReview = process.argv.includes('--proposal-review');
const output = proposalReview ? '/tmp/pitch-step3-visuals' : '/tmp/pitch-step2-visuals';
const projectId = '11111111-1111-4111-8111-111111111111';
const assetId = '44444444-4444-4444-8444-444444444444';
const reportDate = '2026-06-30';
const observedDate = '2026-11-28';
const { id: themeId, version: themeVersion } = STUDIO_THEME;

const lease = layoutFixture('two-columns');
lease.title = '成交样本与面积口径';
lease.dataAsOf = reportDate;
lease.blocks[0].text = leaseSlideMethod(false);
lease.blocks[1].text = '样本仅用于展示口径与版面，未包含真实成交记录。';
lease.sources[0] = { ...lease.sources[0], dataAsOf: reportDate, kind: 'record', label: '租赁成交库', recordId: 'isolated-lease' };

const map = layoutFixture('map-analysis');
const versionHash = 'a'.repeat(64), contentHash = 'b'.repeat(64);
map.title = '上半年报告 · 样本区位';
map.dataAsOf = reportDate;
map.sources[0] = { ...map.sources[0], kind: 'record', label: '楼宇目录', dataAsOf: observedDate,
  version: versionHash, sha256: contentHash, visual: {
    id: assetId, kind: 'map', buildingIds: [assetId], version: 1, versionHash, contentHash,
    origin: { type: 'building-locations', buildingIds: [assetId] },
  } };

const trend = layoutFixture('chart-insight');
trend.title = '季度指标与缺期';
trend.dataAsOf = reportDate;
trend.sources[0] = { ...trend.sources[0], kind: 'record', dataAsOf: reportDate,
  label: '已授权正式数据库 · building_metrics / buildings', recordId: 'isolated-quarter' };

await mkdir(output, { recursive: true });
const slides = [];
const previews = [];
for (const [index, [name, layout, previewContent]] of [
  ['lease-method', 'two-columns', lease],
  ['historical-map', 'map-analysis', map],
  ['quarterly-trend', 'chart-insight', trend],
].entries()) {
  const content = slideContentSchema.parse(previewContent);
  const scenes = await layoutSlides(content, STUDIO_THEME, layout);
  assert.equal(scenes.length, 1);
  const [scene] = scenes;
  await assertSceneQuality(scene, STUDIO_THEME, []);
  const id = `22222222-2222-4222-8222-00000000000${index}`;
  slides.push({ id, asset_id: assetId, asset_version: 1, template_id: 'studio-content', template_version: 1, content, scene });
  previews.push({ scene, svg: await renderSceneSvg(scene, STUDIO_THEME, []) });
  if (!proposalReview) await writeFile(join(output, name + '.png'), await renderScenePng(scene, STUDIO_THEME, []));
}
if (!proposalReview) await writeFile(join(output, 'step2-fixtures.pptx'),
  await renderPitchPptx('Pitch 视觉检查 · 合成数据', slides.map(({ scene }) => ({ theme: STUDIO_THEME, scene })), []));

async function proposalFixture() {
  const buildingIds = ['77777777-7777-4777-8777-777777777777', '88888888-8888-4888-8888-888888888888'];
  const bytes = await readFile(new URL('../../public/occupier-insights/office-interior.webp', import.meta.url));
  const photoId = '99999999-9999-4999-8999-999999999999';
  const sourceId = '66666666-6666-4666-8666-666666666666';
  const photo = { id: photoId, version: 1, kind: 'photo', buildingIds: [buildingIds[0]],
    origin: { type: 'building-photo', buildingId: buildingIds[0], photoId },
    versionHash: 'c'.repeat(64), contentHash: createHash('sha256').update(bytes).digest('hex') };
  const caption = '办公空间照片 · 视觉夹具';
  const photoUrl = `https://example.supabase.co/storage/v1/object/sign/building-sales-materials/building-photos/v1/${buildingIds[0]}/${photoId}/interior.webp`;
  const visual = { ...photo, caption, source: { id: sourceId, kind: 'record', label: '本地视觉夹具',
    sha256: photo.contentHash, version: photo.versionHash, recordId: photoId, visual: photo } };
  const specs = [
    { layoutId: 'cover', pageKind: 'cover', title: '北京 CBD 办公选址', summary: '标识城市、项目用途和正式季度。',
      lockedReason: '封面固定保留', sources: [], photos: [] },
    { layoutId: 'data-table', pageKind: 'selection-matching', title: '候选楼宇及筛选依据',
      summary: '逐栋对照可租面积、报价和超差。', sources: [{ label: '业主销控 · 隔离夹具', asOf: observedDate }], photos: [], formalEvidence: true },
    { layoutId: 'image-text', pageKind: 'profile', title: '候选楼宇实景', summary: '结合获权照片展示办公空间。',
      sources: [{ label: '本地视觉夹具', asOf: observedDate }], photos: [{ id: photoId, version: 1, label: caption }] },
    { layoutId: 'chart-insight', pageKind: 'quarter', title: '季度租金参考', summary: '查看同口径季度指标。',
      sources: [{ label: '正式季度库 · 隔离夹具', asOf: reportDate }], photos: [], formalEvidence: true },
  ];
  const pages = [];
  for (const [index, spec] of specs.entries()) {
    const fixture = layoutFixture(spec.layoutId, 'zh', sourceId, photoId);
    const [scene] = await layoutSlides({ ...fixture, title: spec.title,
      blocks: spec.pageKind === 'cover' ? fixture.blocks.filter(block => block.kind !== 'image') : fixture.blocks }, STUDIO_THEME, spec.layoutId);
    pages.push({ ...spec, key: `page-0${index + 1}`, elements: scene.elements.slice(0, 30).map(({ kind, x, y, w, h }) => ({
      kind, x: x / scene.width, y: y / scene.height, width: Math.min(1, w / scene.width), height: Math.min(1, h / scene.height),
    })) });
  }
  const result = {
    status: 'ready', selection: 'scoped-sample',
    plan: { id: projectId, version: 1, title: '写字楼选址方案 · 隔离示例', contextFingerprint: 'a'.repeat(64), gaps: [],
      slides: [{ id: slides[0].id, title: '候选楼宇实景', visuals: [visual] }] },
    brief: { city: '北京', submarkets: ['CBD'], period: '2026-Q2', buildingIds, language: 'zh', scenario: 'site-selection' },
    candidateReviews: [
      { id: buildingIds[0], name: '示例甲座', status: 'exact', tier: 0, explicit: false,
        reason: `12A · 建筑面积 505㎡ · 报价租金 215元/㎡/月 · 业主销控 ${observedDate}` },
      { id: buildingIds[1], name: '示例乙座', status: 'relaxed', tier: 5, explicit: false,
        reason: `9B · 建筑面积 533㎡ · 面积高出上限 13㎡ · 报价租金 220元/㎡/月 · 业主销控 ${observedDate}` },
    ],
    pageReview: proposalPageReviewSchema.parse({ paginationFingerprint: 'b'.repeat(64), pages }),
  };
  return { result, bytes, photoUrl, caption };
}

async function captureWorkspace(url) {
  const base = new URL(url);
  assert.equal(base.origin, 'http://' + base.host);
  assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a loopback-only build');
  const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
  const proposal = proposalReview ? await proposalFixture() : null;
  const browser = await chromium.launch(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' });
  const user = { id: '33333333-3333-4333-8333-333333333333', email: 'fixture@example.test', app_metadata: {}, user_metadata: {} };
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const access_token = `${encode({ alg: 'HS256' })}.${encode({ sub: user.id, exp: expires_at,
    aud: 'authenticated', session_id: user.id })}.fixture`;
  const session = { user, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'fixture', access_token };
  const scope = { organizationId: 'fixture', region: '华北', city: '北京', businessLine: 'office' };
  const detail = workspaceDetailSchema.parse({
    project: { id: projectId, title: '办公楼市场报告 · 视觉验收', version: 1, theme_id: themeId, theme_version: themeVersion,
      organization_id: scope.organizationId, region: scope.region, city: scope.city, business_line: scope.businessLine },
    workspace: { context: { period: '2026-Q2' }, active_slide: slides[0].id, page_settings: {} },
    slides, history: [], tasks: [], exports: [],
  });
  const responses = {
    '/api/intelligence/pitch': {
      catalog: { scopes: [{ ...scope, canGenerate: true, canMaintain: false, canAdmin: false, canClientExport: false }],
        categories: [], themes: [{ id: themeId, current_version: themeVersion }] },
    },
    '/api/intelligence/pitch/business': { catalog: { recipes: [], dynamic: [] } },
    '/api/intelligence/pitch/ai': { proposal_plan: proposal?.result },
    '/api/intelligence/pitch/workspace': {
      get: detail, preferences: { favorites: [], recent: [] }, capabilities: { allowedDynamic: [], buildingSearch: false },
      document_bindings: { projectVersion: 1, pages: slides.map(({ id, content }) => ({
        id, objects: content.blocks.map((block, index) => ({
          index, kind: block.kind, sourceIds: block.sourceIds, valueOrigin: index === 0 ? 'business' : 'asset',
        })),
      })) },
    },
  };
  try {
    for (const [width, height] of proposal ? [[1440, 900]] : [[1440, 900], [1280, 800]]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block' });
      try {
        await context.routeWebSocket(/.*/, socket => socket.close());
        await context.route('**/*', async route => {
          const request = route.request(), requestUrl = new URL(request.url());
          if (requestUrl.origin === base.origin) {
            if (proposal && requestUrl.pathname === '/api/map/building-photos') return route.fulfill({ json: {
              url: proposal.photoUrl, can_download: true, is_preview: false, source_url: '', source_name: '本地视觉夹具',
            } });
            const actions = responses[requestUrl.pathname];
            if (!actions) {
              return requestUrl.pathname.startsWith('/api/') ? route.fulfill({ status: 204 }) : route.continue();
            }
            const input = request.method() === 'POST' ? request.postDataJSON() : Object.fromEntries(requestUrl.searchParams);
            const response = input.action === 'preview' ? previews[Number(input.page ?? 0)] : actions[input.action];
            return response ? route.fulfill({ json: response }) : route.fulfill({ status: 404, json: { error: '该操作未配置视觉夹具' } });
          }
          if (requestUrl.hostname !== 'example.supabase.co') return route.abort();
          const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
            'access-control-allow-methods': 'GET, POST, OPTIONS' };
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          if (proposal && requestUrl.href === proposal.photoUrl) return route.fulfill({ headers, contentType: 'image/webp', body: proposal.bytes });
          if (requestUrl.pathname === '/auth/v1/user') return route.fulfill({ headers, json: user });
          if (requestUrl.pathname === '/rest/v1/user_roles')
            return route.fulfill({ headers, json: [{ role: 'editor', session_id: user.id, user_id: user.id, full_name: '隔离视觉验收' }] });
          return route.fulfill({ headers, json: [] });
        });
        await context.addInitScript(({ origin, fixtureSession }) => {
          if (location.origin !== origin) return;
          localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 3600000));
          localStorage.setItem('sb-example-auth-token', JSON.stringify(fixtureSession));
        }, { origin: base.origin, fixtureSession: session });
        const page = await context.newPage();
        if (proposal) {
          await page.goto(`${base.origin}/intelligence/pitch`);
          await page.getByRole('textbox', { name: '你想制作什么？' }).fill('北京 CBD 办公选址，建筑面积 500 至 520㎡，报价租金不超过 230 元/㎡/月');
          await page.getByRole('button', { name: '进入提案助手' }).click();
          const modal = page.getByRole('dialog', { name: '核对提案' });
          await modal.getByText('已选 4 / 4 页').waitFor();
          assert.ok(await modal.getByRole('checkbox', { name: '北京 CBD 办公选址' }).isDisabled());
          await modal.getByText('来源与拟用照片').click();
          await modal.getByRole('img', { name: proposal.caption }).waitFor();
          await modal.getByText('来源与拟用照片').click();
          await modal.getByRole('checkbox', { name: '季度租金参考' }).uncheck();
          await modal.getByText('已选 3 / 4 页').waitFor();
          await modal.getByRole('heading', { name: '写字楼选址方案 · 隔离示例' }).scrollIntoViewIfNeeded();
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ path: join(output, `proposal-review-${width}x${height}.png`) });
          continue;
        }
        await page.goto(`${base.origin}/intelligence/pitch?project=${projectId}`);
        await page.getByRole('region', { name: '页面预览' }).getByRole('img').waitFor();
        await page.getByRole('region', { name: '正式正文' }).waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(output, `workspace-${width}x${height}.png`) });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[2] && process.argv[2] !== '--proposal-review') await captureWorkspace(process.argv[2]);
else if (proposalReview) throw new Error('Pass the loopback URL before --proposal-review.');
console.log(output);
