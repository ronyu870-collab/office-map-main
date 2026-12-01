import '../../supabase/tests/pitch-studio/load-app.cjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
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

const output = '/tmp/pitch-step2-visuals';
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
  await writeFile(join(output, name + '.png'), await renderScenePng(scene, STUDIO_THEME, []));
}
await writeFile(join(output, 'step2-fixtures.pptx'),
  await renderPitchPptx('Pitch 视觉检查 · 合成数据', slides.map(({ scene }) => ({ theme: STUDIO_THEME, scene })), []));

async function captureWorkspace(url) {
  const base = new URL(url);
  assert.equal(base.origin, 'http://' + base.host);
  assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a loopback-only build');
  const { chromium } = require(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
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
    for (const [width, height] of [[1440, 900], [1280, 800]]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block' });
      try {
        await context.routeWebSocket(/.*/, socket => socket.close());
        await context.route('**/*', async route => {
          const request = route.request(), requestUrl = new URL(request.url());
          if (requestUrl.origin === base.origin) {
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

if (process.argv[2]) await captureWorkspace(process.argv[2]);
console.log(output);
