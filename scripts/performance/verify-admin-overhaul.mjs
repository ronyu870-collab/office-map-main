import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { join } from 'node:path';
import { trackRouteCallbacks } from './route-callback-drain.mjs';
import { fixture, installAdminSession, systemConfig } from './admin-browser-fixture.mjs';

const base = new URL(process.argv[2]);
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
const { chromium } = createRequire(import.meta.url)(process.env.PERF_PLAYWRIGHT_MODULE || 'playwright-core');
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'server-only'
      ? { url: 'data:text/javascript,export%20%7B%7D', shortCircuit: true }
      : next(specifier, context);
  },
});
const { getProjectRoadmapData } = await import('../../src/lib/admin/projectRoadmapData.ts');
hooks.deregister();
const browser = await chromium.launch({ ...(process.env.PERF_BROWSER_CHANNEL === 'chromium' ? {} : { channel: 'chrome' }), headless: true });
const actor = { id: '23456789-1111-4111-8111-111111111111', email: 'operations@example.test', app_metadata: {}, user_metadata: {} };
const target = '34567890-1111-4111-8111-111111111111';
const expires_at = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const access_token = `${encode({ alg: 'HS256' })}.${encode({ sub: actor.id, exp: expires_at, aud: 'authenticated', session_id: actor.id })}.fixture`;
const session = { user: actor, expires_at, expires_in: 3600, token_type: 'bearer', refresh_token: 'synthetic', access_token };
const now = new Date().toISOString();
const plan = { priority: 'medium', effort: 'medium', status: 'ready', prompt_body: '', notes: '', source_issue_id: null, images: [], sort_order: 0, created_at: now, updated_at: now };
const directory = process.env.ADMIN_OVERHAUL_SCREEN_DIR;
if (directory) await mkdir(directory, { recursive: true });
const report = [];

try {
  for (const width of [2560, 1920, 1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390, serviceWorkers: 'block' });
    const plans = [
      { ...plan, id: target, plan_code: 'DEV-001', title: '演示交付检查', module: 'ppt', roadmap_project_id: null },
      { ...plan, id: actor.id, plan_code: 'DEV-002', title: '提案成稿回归', module: 'research', roadmap_project_id: 'pitch-ppt', status: 'in_progress' },
      { ...plan, id: '45678901-1111-4111-8111-111111111111', plan_code: 'DEV-003', title: '全年报告排版', module: 'ppt', roadmap_project_id: 'annual-report' },
    ];
    const aiActions = [];
    let stored = { project_id: 'pitch-ppt', status: '交付待核对', progress: 76, focus: '检查成稿和导出文件', revision: actor.id };
    const routes = trackRouteCallbacks(async route => {
      const request = route.request();
      const url = new URL(request.url());
      const reply = json => route.fulfill({ json });
      if (url.origin === base.origin) {
        if (url.origin === base.origin && url.pathname === '/api/system-config') {
          return route.fulfill({ json: systemConfig });
        }
        if (url.origin === base.origin && url.pathname === '/api/admin/impersonate' && request.method() === 'GET') {
          return route.fulfill({ json: { session_id: null, user_id: null } });
        }
        if (url.pathname === '/api/admin/project-roadmap') {
          assert.equal(request.headers().authorization, `Bearer ${access_token}`);
          if (request.method() === 'PATCH') {
            const value = request.postDataJSON();
            assert.equal(value.expected_revision, stored.revision);
            assert.equal(value.project_id, 'pitch-ppt');
            stored = { ...value, revision: target };
            return reply(stored);
          }
          const data = getProjectRoadmapData(true);
          const pitchPlans = [plans[0], plans[1]];
          return reply({ ...data, projects: {
            ...data.projects, 'pitch-ppt': { ...data.projects['pitch-ppt'], status: stored.status, progress: stored.progress,
              phaseFocus: stored.focus, overrideRevision: stored.revision },
          }, planCounts: { 'pitch-ppt': {
            readyCount: pitchPlans.filter(plan => plan.status === 'ready').length,
            inProgressCount: pitchPlans.filter(plan => plan.status === 'in_progress').length,
            doneCount: 0,
          } } });
        }
        if (url.pathname === '/api/admin/dev-plans') return reply(plans);
        if (url.pathname === `/api/admin/dev-plans/${target}` && request.method() === 'PATCH') {
          assert.equal(request.postDataJSON().status, 'in_progress');
          plans[0] = { ...plans[0], status: 'in_progress', updated_at: new Date().toISOString() };
          return reply(plans[0]);
        }
        if (url.pathname === '/api/admin/users') return reply({ period: { year: 2026, quarter: 4 }, assignments: [
          { user_id: actor.id, stock_assignment_count: 0, future_assignment_count: 0, review_version: 'a'.repeat(32) },
        ], users: [
          { user_id: actor.id, email: actor.email, chinese_name: '合成管理员', role: 'admin', disabled: false, last_sign_in_at: now },
        ] });
        if (url.pathname === '/api/admin/quarterly-publish') return reply({
          quarterKey: url.searchParams.get('year') + 'Q' + url.searchParams.get('quarter'), lockedCount: 0,
          fullSnapshotId: null, fullPublishedAt: null, rolledBack: false, lastPatchAt: null, releaseUpdatedAt: null,
          live: null, draft: null, archived: false,
        });
        if (url.pathname === '/api/admin/knowledge-ledger') return reply({ items: [] });
        if (url.pathname === '/api/intelligence/management') {
          const input = request.postDataJSON();
          aiActions.push(input);
          const shape = {
            read: { allowed: true, capabilities: ['operations:read'], state: { version: null, revision: actor.id, paused: false, disabled_providers: [], disabled_models: [], changed_at: now },
              models: [], config: null, drafts: [], environment: { models: [], limits: { tokens: 60000, usd: .25, outputTokens: 1800, timeoutMs: 18000 }, providers: { deepseek: { credentials: false, enabled: false }, openai: { credentials: false, enabled: false } }, fallback: false } },
            overview: { allowed: true, asOf: now, from: now, to: now, bucket: 'hour',
              metrics: { requests: 0, completed: 0, partial: 0, failed: 0, cancelled: 0, denied: 0, clarification: 0,
                running: 0, possiblyInterrupted: 0, p95Ms: null, formalResults: 0, fileTasks: 0, fileTasksCompleted: 0 },
              usage: { calls: 0, notSent: 0, unknownUsage: 0, inputTokens: null, outputTokens: null, cachedInputTokens: null,
                reasoningTokens: null, estimatedUsd: null, reservedUnknownUsd: null, actualBilledUsd: null, billingStatus: 'not_reconciled' },
              routes: [], models: [], trend: [], coverage: { firstProjectedAt: null, projectedRequests: 0, auditRequests: 0, missingEvents: 0 } },
            budget: { allowed: true, asOf: now, totals: [], unsettledAttempts: 0 },
            diagnostics: { allowed: true, asOf: now, rules: [], alerts: [] },
            history: { allowed: true, versions: [] },
            registry: { allowed: true, models: [], tests: [] },
            evaluations: { allowed: true, runs: [] },
          };
          return reply({ status: 'ready', data: shape[input.action], asOf: now });
        }
        return route.fulfill({ status: 204 });
      }
      if (url.origin !== fixture.origin) return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
        'access-control-allow-headers': '*', 'access-control-expose-headers': 'content-range' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.pathname === '/auth/v1/user') return route.fulfill({ headers, json: actor });
      // A capped page may be shorter than requested. Clients keep reading until an empty result.
      if (Number(url.searchParams.get('offset')) > 0) return route.fulfill({ headers, json: [] });
      if (url.pathname === '/rest/v1/user_roles') {
        const row = { user_id: actor.id, role: 'admin', session_id: actor.id, full_name: '合成管理员', is_offboarded: false };
        return route.fulfill({ headers, json: request.headers().accept?.includes('vnd.pgrst.object') ? row : [row] });
      }
      if (url.pathname === '/rest/v1/rpc/project_assignment_snapshot_v1') {
        assert.equal(request.postDataJSON().p_kind, 'people');
        return route.fulfill({ headers, json: { people: [{ id: actor.id, name: '合成管理员' }], projects: [] } });
      }
      if (url.pathname === '/rest/v1/app_settings') return route.fulfill({ headers, json: [
        { key: 'current_submission_year', value: '2026' }, { key: 'current_submission_quarter', value: '4' },
      ] });
      if (url.pathname === '/rest/v1/rpc/get_quarterly_rollout_status') return route.fulfill({ headers, json: [{ quarter_configuration_frozen: false }] });
      if (url.pathname === '/rest/v1/buildings') return route.fulfill({ headers, json: [{
        id: target, name: '合成办公楼', grade: 'A', submarket: 'CBD', is_active: true, tracking_scope: 'tracked',
      }] });
      if (url.pathname === '/rest/v1/building_metrics') return route.fulfill({ headers, json: [{
        id: actor.id, building_id: target, record_year: 2026, record_quarter: 3, net_effective_rent: 55,
      }] });
      if (url.pathname === '/rest/v1/rpc/admin_audit_health') return route.fulfill({ headers, json: {
        sampled_at: now, auth: { failed_logins: 0, inspected: 3 }, permission_changes: 0, pending_operations: 0,
        retention: { ordinary_days: 90, automatic_cleanup: false },
        summary: { inspected: 12, denied: 0, unknown_actors: 0, recent_exports: 0, recent_deletes: 0, last_write: now },
      } });
      return route.fulfill({ headers, json: [] });
    });
    try {
      await context.routeWebSocket(url => url.host !== base.host, socket => socket.close());
      await context.route(url => url.origin !== base.origin || url.pathname.startsWith('/api/'), routes.handle);
      await installAdminSession(context, base, session);
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      const open = async path => page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
      const observe = async name => {
        const main = page.getByRole('main', { name });
        await main.waitFor();
        await main.evaluate(node => document.fonts.ready.then(() => node.offsetWidth));
        assert.ok(await main.evaluate(node => document.documentElement.scrollWidth <= innerWidth + 1
          && node.scrollWidth <= node.clientWidth + 1), `no page overflow at ${width}px in ${name}`);
        if (directory) await page.screenshot({ path: join(directory, `${width}-${name}.png`) });
      };

      await open('/admin?section=pm&tab=roadmap');
      const card = page.getByRole('button', { name: '核心方案 PPT', exact: true });
      await card.waitFor();
      await observe('项目管理');
      assert.match(await card.getAttribute('aria-describedby'), /pm-progress-pitch-ppt/);
      await card.click();
      const detail = page.getByRole('dialog', { name: '核心方案 PPT' });
      await detail.getByText('估计进度 76%').waitFor();
      await detail.getByRole('button', { name: '编辑状态' }).click();
      await detail.getByLabel('状态', { exact: true }).fill('交付检查已安排');
      await detail.getByRole('spinbutton').fill('85');
      await detail.getByLabel('阶段重点', { exact: true }).fill('逐页检查演示文件');
      await detail.getByRole('button', { name: '保存状态' }).click();
      await detail.getByText('项目状态已保存').waitFor();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await card.getByText('交付检查已安排', { exact: true }).waitFor();
      await card.click();
      await detail.getByText('估计进度 85%', { exact: true }).waitFor();
      await detail.getByText(/逐页检查演示文件/).waitFor();
      await detail.getByRole('button', { name: '关闭详情' }).click();
      await page.getByRole('link', { name: /核心方案 PPT的开发计划，1 条待跑/ }).click();
      await page.waitForURL('**/admin?section=pm&tab=plans&project=pitch-ppt');
      await page.getByText('演示交付检查', { exact: true }).waitFor();
      assert.equal(await page.getByText('全年报告排版', { exact: true }).count(), 0);
      const savedPlan = page.waitForResponse(response => response.request().method() === 'PATCH'
        && new URL(response.url()).pathname === `/api/admin/dev-plans/${target}` && response.ok());
      await page.getByRole('combobox', { name: 'DEV-001 状态' }).selectOption('in_progress');
      await savedPlan;
      await page.getByRole('tab', { name: '项目总览' }).click();
      await page.getByRole('link', { name: /核心方案 PPT的开发计划，2 条进行中/ }).waitFor();

      await open(`/admin?section=ai-management&tab=grants&q=${target}`);
      // Retired grants links open the overview without querying individual grants.
      await page.getByText('AI 请求', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: '运行总览' }).getAttribute('aria-current'), 'page');
      assert.equal(await page.getByLabel('姓名或完整用户 ID').count(), 0);
      assert.ok(await page.getByLabel('统计范围').isVisible());
      await observe('AI 管理');
      const primary = page.getByRole('navigation', { name: 'AI 管理标签' }).locator('.cc-tabs');
      assert.deepEqual(await primary.getByRole('button').allTextContents(), ['运行总览','模型与路由','用量与预算','任务监控','追踪与差评复盘','更多设置']);
      await primary.getByRole('button', { name: '模型与路由' }).click();
      await page.getByRole('button', { name: '路由策略', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: '路由策略', exact: true }).getAttribute('aria-pressed'), 'true');
      await primary.getByRole('button', { name: '更多设置' }).click();
      for (const option of ['故障诊断','评估测试','配置记录']) {
        await page.getByRole('button', { name: option, exact: true }).click();
        assert.equal(await page.getByRole('button', { name: option, exact: true }).getAttribute('aria-pressed'), 'true');
      }
      assert.ok(aiActions.some(action => action.action === 'overview'));
      assert.ok(!aiActions.some(action => action.action === 'grants'));

      const widths = [1440, 390];
      const sections = [
        ['users', '用户与权限', () => page.getByRole('button', { name: '管理', exact: true })],
        ['database', '数据库管理', () => page.getByPlaceholder('搜索', { exact: true })],
        ['submissions', '填报管理', () => page.getByRole('button', { name: '导出总表', exact: true })],
        ['oss', '楼宇与资料', () => page.getByText('没有符合条件的资料', { exact: true })],
        ['logs', '审计中心', () => page.getByText(/近 24 小时未发现上述异常/)],
        ['operations', '运营与反馈', () => page.getByRole('heading', { name: '用户反馈', exact: true })],
      ];
      if (widths.includes(width)) for (const [section, label, control] of sections) {
        await open('/admin?section=' + section);
        if (section === 'submissions' && width === 390) {
          await page.getByRole('button', { name: '导出等操作', exact: true }).click();
        }
        const ready = control();
        await ready.waitFor();
        if (section === 'submissions' && width === 390) {
          assert.ok(await ready.evaluate(node => node.getBoundingClientRect().height >= 44 && getComputedStyle(node).whiteSpace === 'nowrap'));
        }
        if (section === 'submissions') {
          await ready.click();
          const menu = page.getByRole('menu', { name: '选择导出范围' });
          await menu.getByRole('menuitem', { name: /导出全部楼宇总表/ }).waitFor();
          await menu.getByRole('menuitem', { name: /仅导出甲级/ }).waitFor();
          assert.ok(await menu.evaluate(node => node.getBoundingClientRect().left >= 0 && node.getBoundingClientRect().right <= innerWidth));
          await page.keyboard.press('Escape');
          await menu.waitFor({ state: 'hidden' });
          await page.getByLabel('正在读取填报进度').waitFor({ state: 'hidden' });
          assert.equal(await page.getByText(/读取失败|有效负责人读取失败/).count(), 0);
        }
        if (section === 'oss') await page.waitForURL('**/admin?section=buildings-materials&tab=library');
        await observe(label);
      }
      report.push({ width, entries: widths.includes(width) ? 8 : 2, savedProgress: stored.progress, linkedPlanStatus: plans[0].status });
    } finally {
      try { await routes.drain({ unregister: () => context.unrouteAll() }); } finally { await context.close(); }
    }
  }
  console.log(JSON.stringify({ status: 'pass', browser: browser.version(), report }, null, 2));
} finally {
  await browser.close();
}
