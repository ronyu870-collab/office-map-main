import { strict as assert } from 'node:assert';
import { lstatSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { launch } from 'puppeteer-core';

const origin = 'https://workspace-perf.invalid/';
const entry = 'virtual:workspace-perf';
const ordinary = ['home', 'mapList', 'expiries', 'notice'];
const sizes = [[2560, 1440], [1920, 1080], [1440, 900], [390, 844]];
const pages = {
  home: ['nav[aria-label="业务入口"]', `import { HomeWorkspace } from "@/src/components/home/HomeWorkspace";
    render(HomeWorkspace);`],
  mapList: ['section[aria-label="完整楼宇列表"]', `import { FullBuildingList } from "@/src/app/map/components/FullBuildingList";
    render(FullBuildingList, {active:true, buildings:[], queryKey:'all', activeFilterChips:[],
      compareGroupCount:0, filterState:null, keyword:'', displayOverrides:new Map()});`],
  expiries: ['[data-finished="expiries"]', `import { LeaseExpiryTimeline } from "@/src/components/lease/LeaseExpiryTimeline";
    render(LeaseExpiryTimeline);`],
  notice: ['textarea', `import { NoticeManager } from "@/src/components/NoticeManager";
    render(NoticeManager,{ adminEmail:'example@workspace.invalid',draftStorageKey:'synthetic-notice' });`],
  health: ['section[aria-label="系统健康"]', `import { AuditHealthPanel } from "@/src/components/admin/AuditHealthPanel";
    render(AuditHealthPanel, {error:'', refresh(){}, onShowComplete(){}, health:{
      summary:{last_write:null, inspected:72,failures:2,denied:1,unknown_actors:0,lag_p95_ms:86},
      storage_bytes:10485760,outbox_storage_bytes:1572864,estimated_rows:2500,pending_operations:0,
      retention:{ordinary_days:90,automatic_cleanup:false},
      outbox:{pending:7,retrying:4,dead_letter_count:3,oldest_pending_age_seconds:125,oldest:'2026-12-28T01:00:00Z'},
      drafts:{stale_sync:2,open_conflicts:3,failed_files:1,pending_submissions:0,
        pending_files:1,save_successes:99,save_attempts:100,save_mean_ms:18,restore_successes:8,restore_attempts:8,
        denied_24h:0,failures_24h:1,admin_restores_24h:0}}});`],
  tour: ['form', `import { TourBooking } from "@/src/components/pitch-v2/ClientPitchTools";
    import { TOUR_ATTEMPT_LIMIT, TOUR_DRAFT_LIFETIME } from "@/src/components/pitch-v2/localTourDraft";
    const root=createRoot(document.getElementById('root')), attempts={current:new Map()};
    window.retryState=()=>[...attempts.current];
    window.maxAttempts=TOUR_ATTEMPT_LIMIT;
    window.expire=()=>{const now=Date.now(); Date.now=()=>now+TOUR_DRAFT_LIFETIME+10; window.dispatchEvent(new Event('pageshow'));};
    window.openTour=shareId=>root.render(createElement(TourBooking, {key:shareId,shareId,
      buildings:['验收楼宇'],booked:false,onBooked(){},onRevoked(){},attempts}));
    window.closeTour=()=>root.unmount();
    window.openTour('tour-first');`],
};

// Load only application sources from an optional P1 snapshot. Both sides use
// the exact same compiler, component fixtures, dependencies and browser.
function sourceFrom(snapshot, id) {
  const name = relative(process.cwd(), id);
  if (!/^src\/[\w/.[\]-]+\.(tsx?|css)$/.test(name) || name.split('/').some(p => !p || p.startsWith('.'))) return;
  let path = snapshot;
  for (const part of name.split('/')) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw Error('unexpected source link');
  }
  return readFileSync(path, 'utf8');
}

const platform = {
  'next/navigation': 'export const usePathname=()=>location.pathname,useRouter=()=>({push(){},replace(){},prefetch(){}});',
  'next/link': 'import {createElement} from "react";export default ({href,children,...props})=>createElement("a",{...props,href},children);',
  'next/image': 'export default ()=>null;',
};
const fixtures = {
  '/notifications/NotificationBell.tsx': 'export const NotificationBell=()=>null;',
  '/components/BrokerSearchLink.tsx': 'export const BrokerSearchLink=()=>null;',
  '/home/HomeAiEntry.tsx': 'export const HomeAiEntry=()=>null;',
  '/components/FeedbackPanel.tsx': 'export const FeedbackPanel=()=>null;',
  '/home/HomeTeamActivity.tsx': `import {useEffect} from 'react';
    export function HomeTeamActivity(){useEffect(()=>{void window.business('activity')},[]);return null}`,
  '/components/demo/index.ts': 'export const MaskedText=({children})=>children, useIsDemo=()=>false;',
  '/i18n/useLanguage.tsx': 'export const useLanguage=()=>({language:"zh",t:s=>s});',
  '/contexts/ImpersonationContext.tsx': 'export const useImpersonation=()=>({isImpersonating:false});',
  '/config/demoMode.ts': 'export const isDemoMode=()=>false;',
  '/lib/system-config/client.tsx': 'export const usePermissionContext=()=>({role:"admin"});',
  '/lib/permissions/index.ts': 'export const evaluatePermission=()=>true,evaluateTargetRoleCapability=()=>true;',
  '/utils/accessControl.ts': 'export const canAccessModule=()=>true,getAccessibilityProps=()=>({}),isModuleRestricted=()=>false;',
  '/utils/adminAccess.ts': 'export const canAccessAdminConsole=()=>true,isAdminRole=()=>false;',
  '/services/Auth.ts': 'export const signOut=()=>{},getSessionFast=async()=>null;',
  '/services/impersonationHeaders.ts': 'export const getImpersonationTargetUserId=()=>null;',
  '/services/supabaseClient.ts': 'export const supabase={rpc:()=>window.unexpected("rpc")};',
  '/utils/audit.ts': `export const logAction=()=>window.unexpected("audit"),logActionImmediate=logAction,
    logAuditEvent=logAction,getAuditQueueHealth=()=>({});`,
  '/utils/auditTranslator.ts': 'export const getLogBadgeStyle=()=>"";',
  '/services/apiClient.ts': `export const MAX_ACTIVE_NOTICES=3,getActiveNoticeSummaries=()=>window.business('notice'),
    getActiveNoticeContent=async()=>'',toNoticeSummary=value=>value;`,
  '/services/adminApi.ts': 'export const publishNotice=()=>window.unexpected("publish"),deactivateNotice=publishNotice;',
  '/lease/useLeaseExpiryAccess.ts': `import {useAppSession} from '@/src/components/SessionProvider';
    export const useLeaseExpiryAccess=()=>({...useAppSession(), permitted:true});`,
  '/services/leaseExpiryApi.ts': 'export class LeaseReviewError extends Error{} export const assignLeaseExpiries=()=>window.unexpected("assignment");',
  '/services/leaseExpiryTimelineApi.ts': `export const listLeaseExpiries=()=>window.business("expiries"),
    downloadLeaseExpiries=()=>window.unexpected("download");`,
  '/components/ui/index.ts': `export {Button} from './Button';export {Input} from './Input';
    export {AppHeader} from './AppHeader';export {Dialog} from './Dialog';export const LoadingState=()=>null;`,
};

async function bundle(route, owner, snapshot, tracked = false) {
  // Test the real page tracker and durable queue separately from the isolated
  // component comparison. Only session acquisition and the HTTP peer are fixtures.
  const tracker = tracked ? `import { PageViewTracker } from '@/src/components/PageViewTracker';
    import { getAuditQueueHealth } from '@/src/utils/audit';
    window.auditHealth=getAuditQueueHealth;
    createRoot(document.body.appendChild(document.createElement('div'))).render(createElement(PageViewTracker));` : '';
  const output = await build({
    configFile: false, envDir: false, logLevel: 'error',
    resolve: { alias: { '@': process.cwd() } }, esbuild: { jsx: 'automatic' },
    build: { write: false, rollupOptions: { input: entry } },
    plugins: [{
      name: 'offline-perf-fixture', enforce: 'pre',
      resolveId(id) { if (id === entry || Object.hasOwn(platform, id)) return '\0' + id; },
      load(id) {
        if (id === '\0' + entry) return `
          import {createRoot} from 'react-dom/client';import {createElement} from 'react';import '@/src/app/globals.css';
          const render=(view,props)=>createRoot(document.getElementById('root')).render(createElement(view,props));
          window.errors=[];
          window.unexpected=what=>{window.errors.push(what);throw Error('unplanned action')};
          window.business=async(name)=>{
            const response=await fetch('/business/'+name);
            document.body.dataset.finished=name;
            return response.json();
          };
          ${pages[route][1]}
          ${tracker}
        `;
        if (id.startsWith('\0')) return platform[id.slice(1)];
        if (id.endsWith('/components/SessionProvider.tsx')) return `
          const user={id:${JSON.stringify(owner)},email:'workspace@example.invalid'};
          const session={role:'admin',displayName:'验收用户',user,session:{user}};
          export const useAppSession=()=>({status:'authenticated',session}),useCanStartHomeNavigation=()=>true;`;
        if (tracked && id.endsWith('/utils/audit.ts')) return;
        if (tracked && id.endsWith('/utils/authSession.ts')) return "export const getSessionIdFromAccessToken=()=> '00000000-0000-4000-8000-000000000018',isUuid=()=>true;";
        if (tracked && id.endsWith('/services/supabaseClient.ts')) return `export const supabase={auth:{
          getSession:async()=>({data:{session:{user:{id:${JSON.stringify(owner)}},access_token:'offline-fixture'}}})
        }};`;
        const stub = Object.keys(fixtures).find(key => id.endsWith(key));
        if (stub) return fixtures[stub];
        if (snapshot) return sourceFrom(snapshot, id);
      },
      transform(code, id) {
        if (id.endsWith('/src/lib/drafts/api.ts')) {
          const pos = code.indexOf('async function sessionFor');
          assert.ok(pos > 0);
          return code.slice(0, pos) + `export const draftRequest=async(action,input,options={})=>{
            const response=await fetch('/api/drafts/'+action,{method:'POST',body:JSON.stringify(input),signal:options.signal});
            if(!response.ok)throw Error('DRAFT_UNAVAILABLE');
            return response.json();
          };`;
        }
      },
    }],
  });
  const resources = new Map();
  const tags = [];
  for (const item of output.output) {
    if (item.type === 'chunk') {
      if (item.isEntry) tags.push('<script type=module src="/' + item.fileName + '"></script>');
      resources.set('/' + item.fileName, { contentType: 'text/javascript', body: item.code });
    } else if (item.fileName.endsWith('.css')) {
      if (!item.fileName.includes('PersonalDraftCenter')) tags.push('<link rel=stylesheet href="/' + item.fileName + '">');
      resources.set('/' + item.fileName, { contentType: 'text/css', body: item.source });
    }
  }
  resources.set('/', { contentType: 'text/html', body: '<!doctype html><meta charset=utf-8>' +
    '<meta name=viewport content="width=device-width,initial-scale=1"><link rel=icon href="data:,">' +
    '<script>window.tasks=[];new PerformanceObserver(l=>window.tasks.push(...l.getEntries().map(e=>({ms:e.duration,start:e.startTime})))).observe({type:"longtask",buffered:true});</script>' +
    tags.join('') + '<div id=root></div>' });
  return resources;
}

const pause = ms => new Promise(done => setTimeout(done, ms));

async function checkLayout(page, route, selector, artifacts) {
  for (const [width, height] of sizes) {
    await page.setViewport({ width, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const fits = await page.$eval(selector, node => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.left >= -1 && box.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1;
    });
    assert.ok(fits, route + ' overflows at ' + width);
    if (artifacts) await page.screenshot({ path: join(artifacts, 'p2-' + route + '-' + width + '.png') });
  }
}

async function verifyCenter(page, activity, artifacts) {
  await page.click('button[aria-label="个人草稿中心"]');
  await page.waitForSelector('[aria-label="草稿中心"] li');
  assert.equal(activity.draft.length, 1);
  assert.equal(activity.draft[0].action, 'center');
  assert.ok(activity.assets.some(name => name.includes('PersonalDraftCenter')), 'center must be a separate chunk');
  await checkLayout(page, 'center', '[aria-label="草稿中心"]', artifacts);
  const selectStatus = async (label, expected) => {
    await page.evaluate(name => Array.from(document.querySelectorAll('[aria-label="草稿状态"] button'))
      .find(button => button.innerText.trim() === name).click(), label);
    await page.waitForFunction(text => document.querySelector('[aria-label="草稿中心"][aria-busy="false"] li')?.innerText.includes(text), {}, expected);
  };
  await selectStatus('有冲突', '处理冲突');
  const last = () => activity.draft.at(-1);
  assert.equal(last().input.conflicts, true);
  await selectStatus('已归档', '查看历史');
  assert.equal(last().input.status, 'archived');
  assert.equal(last().input.conflicts, false);
  await page.select('[aria-label="草稿中心"] select', 'notice');
  await page.waitForFunction(() => document.querySelector('[aria-label="草稿中心"][aria-busy="false"] li')?.innerText.includes('首页公告'));
  assert.equal(last().input.module, 'notice');
  assert.equal(activity.draft.length, 4);
  assert.ok(activity.draft.every(item => item.action === 'center'), 'body requested before opening a version');
  await selectStatus('未提交', '继续编辑');
  assert.equal(last().input.status, 'active');
  const jump = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
  await page.evaluate(() => Array.from(document.querySelectorAll('[aria-label="草稿中心"] li button'))
    .find(button => button.innerText.trim() === '继续编辑').click());
  await jump;
  await page.waitForFunction(() => document.querySelector('textarea')?.value === '待核对的公告');
  await page.waitForFunction(() => location.hash === '');
  assert.equal(page.url(), origin + 'admin?section=operations&tab=notice');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('colliers.workspace.resume.v1')), null);
  assert.deepEqual(activity.draft.map(row => row.action), ['center', 'center', 'center', 'center', 'center', 'get']);
  assert.deepEqual(activity.business, ['/business/activity', '/business/notice']);
  assert.deepEqual(await page.evaluate(() => window.errors), []);
  console.log('PASS: lazy center filters and one-click notice recovery without publishing or retaining the handoff');
}

async function measure(browser, route, owner, resources, current, artifacts, tracked = false) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const activity = { assets: [], business: [], draft: [], errors: [] };
  const delayed = [];
  const audit = [];
  let released = false;
  if (current && route === 'home') {
    for (const [file, data] of await bundle('notice', owner)) resources.set(file === '/' ? '/admin' : file, data);
  }
  page.on('pageerror', error => activity.errors.push(error.message));
  await page.setViewport({ width: 1440, height: 900 });
  await page.setRequestInterception(true);
  const respond = async request => {
    const address = new URL(request.url());
    if (address.protocol === 'data:') return request.continue();
    const path = address.pathname;
    if (address.origin !== new URL(origin).origin) {
      activity.errors.push('unexpected external network');
      return request.abort();
    }
    const json = (data, status = 200) => request.respond({ contentType: 'application/json', body: JSON.stringify(data), status });
    if (resources.has(path)) {
      activity.assets.push(path);
      return request.respond(resources.get(path));
    }
    if (path.startsWith('/business/')) {
      activity.business.push(path);
      return json(path.endsWith('expiries') ? { items: [], total: 0, page_size: 50, page: 1, assignees: [],
        as_of: '2026-12-01', window_end: '2027-06-01', can_assign: true } : []);
    }
    if (tracked && path === '/api/audit-events') {
      const { events } = JSON.parse(request.postData());
      assert(events.some(item => item.action_type === 'PAGE_VIEW' && item.origin_user_id === owner));
      audit.push(() => json({ accepted_event_ids: events.map(item => item.event_id) }));
      return;
    }
    if (path.startsWith('/api/drafts/')) {
      const action = path.split('/').at(-1);
      const input = JSON.parse(request.postData());
      activity.draft.push({ action, input });
      if (action === 'center' && input.owner_id === owner) {
        const summary = { owner_id: owner, organization_id: 'colliers-china', version: 3,
          status: input.status, updated_at: '2026-12-12T00:00:00.000Z', conflict_count: 0 };
        const drafts = [
          { ...summary, id: 'a0000000-0000-4000-8000-000000000001', module: 'notice', draft_id: 'board' },
          { ...summary, id: 'a0000000-0000-4000-8000-000000000002', module: 'admin', draft_id: 'ai-control', conflict_count: 1 },
          { ...summary, id: 'a0000000-0000-4000-8000-000000000003', module: 'admin', draft_id: 'retention' },
        ].filter(item => (!input.conflicts || item.conflict_count) && (!input.module || item.module === input.module));
        return json({ drafts });
      }
      if (route === 'home' && action === 'get' && input.owner_id === owner && input.organization_id === 'colliers-china'
        && input.module === 'notice' && input.draft_id === 'board') {
        return json({ draft: { ...input, id: 'a0000000-0000-4000-8000-000000000001', version: 3,
          updated_at: '2026-12-12T00:00:00.000Z', status: 'active', conflict_count: 0, conflicts: [], files: [],
          data: { form: { slots: ['待核对的公告', '', ''] } } } });
      }
      if (route === 'notice' && !released && action === 'get') {
        delayed.push(() => json({ error: 'DRAFT_UNAVAILABLE' }, 503));
        return;
      }
      return json({ error: 'DRAFT_UNAVAILABLE' }, 503);
    }
    activity.errors.push('unplanned request: ' + path);
    return request.abort();
  };
  page.on('request', request => { void respond(request).catch(() => activity.errors.push('request failed')); });
  try {
    const firstError = new Promise((_, reject) => page.once('pageerror', reject));
    await Promise.race([(async () => {
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pages[route][0]);
      if (route === 'home') await page.waitForSelector('[data-finished="activity"]');
      if (route === 'notice') await page.waitForSelector('[data-finished="notice"]');
    })(), firstError]);
    await pause(180);
    if (tracked) {
      // No response is released until both the page and its business data are
      // visible. An awaited audit would stall the test here.
      await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
      for (let n = 0; !audit.length && n < 450; n++) await pause(10);
      assert.equal(audit.length, 1, route + ' missing or repeated page view');
    }
    assert.deepEqual(activity.draft, [], route + ' unexpectedly requested drafts on first paint');
    assert.ok(!activity.assets.some(name => name.includes('PersonalDraftCenter')), 'unexpected eager center import');
    const first = await page.evaluate(() => ({
      longTasks: window.tasks.map(item => item.ms),
      fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
      errors: window.errors,
    }));
    assert.deepEqual(first.errors, []);
    const result = { route, requests: activity.assets.length + activity.business.length, business: [...activity.business],
      draft: activity.draft.length, longTasks: first.longTasks, fcp: first.fcp };
    if (tracked) {
      assert(first.fcp > 0);
      await audit[0]();
      await page.waitForFunction(() => window.auditHealth().acknowledged > 0);
      assert.deepEqual(activity.draft, []);
      assert.deepEqual(activity.errors, []);
      return { route, fcp: first.fcp, draft: activity.draft.length, audit: audit.length };
    }
    if (route === 'notice') {
      const start = await page.evaluate(() => performance.now());
      await page.focus('textarea');
      // Wait until the read is in flight, then hold its response through all input.
      // If typing wins the local-store race, the engine can skip the read.
      for (let n = 0; current && !delayed.length && n < 100; ++n) await pause(10);
      // Real keystrokes are accepted with the first cloud read suspended.
      const line = 'quarterly-workspace-'.repeat(5);
      await page.keyboard.type(line);
      await pause(130);
      const typed = await page.$eval('textarea', node => node.value);
      assert.equal(typed, line);
      result.inputLongTasks = await page.evaluate(time => window.tasks.filter(item => item.start >= time).map(item => item.ms), start);
      result.inputReads = delayed.length;
      assert.deepEqual(result.inputLongTasks, [], 'long task while typing');
      assert.equal(delayed.length, current ? 1 : 0);
      assert.deepEqual(activity.draft.map(item => item.action), current ? ['get'] : []);
      released = true;
      await Promise.all(delayed.map(fn => fn()));
      await pause(80);
      await page.keyboard.type('!');
      assert.equal(await page.$eval('textarea', node => node.value), line + '!');
      if (current) {
        // No pause for the debounce. Accept only the expected unsaved-edits warning.
        page.on('dialog', dialog => {
          if (dialog.type() !== 'beforeunload') activity.errors.push('unexpected dialog');
          void dialog.accept();
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-finished="notice"]');
        await page.waitForFunction(text => document.querySelector('textarea')?.value === text, {}, line + '!');
        assert.deepEqual(activity.business, ['/business/notice', '/business/notice']);
        console.log('PASS: immediate notice reload after a failed cloud read restores all keystrokes');
      }
    }
    if (route === 'home' && current) await verifyCenter(page, activity, artifacts);
    if (route === 'health') {
      const text = await page.$eval(pages[route][0], node => node.innerText);
      for (const label of ['重试耗尽，待人工处理', '3 条', '125 秒', '10.0 MiB', '1.5 MiB']) assert(text.includes(label));
      await checkLayout(page, route, pages[route][0], artifacts);
    }
    assert.deepEqual(activity.errors, []);
    assert.deepEqual(await page.evaluate(() => window.errors), []);
    return result;
  } finally { await context.close(); }
}

async function verifyTourPrivacy(browser, owner) {
  const resources = await bundle('tour', owner);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [], requests = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol === 'data:') return void request.continue();
    if (url.origin === new URL(origin).origin) {
      if (resources.has(url.pathname)) return void request.respond(resources.get(url.pathname));
      if (/^\/api\/intelligence\/pitch\/shared\/tour-(first|second)\/tour-request$/.test(url.pathname)) {
        requests.push(JSON.parse(request.postData()).requestId);
        return void request.respond({ status: 503, contentType: 'application/json', body: '{}' });
      }
    }
    errors.push('unexpected network during anonymous booking');
    void request.abort();
  });
  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const enter = async () => {
      await page.waitForSelector('form');
      await page.click('details summary');
      await page.click('input[name=building]');
      await page.select('select', 'weekday-morning');
      await page.type('input[name=name]', 'privacy-visitor');
      await page.type('input[name=contact]', 'privacy-contact');
    };
    const submit = async () => {
      const response = page.waitForResponse(r => r.url().endsWith('/tour-request'));
      await page.click('[type=submit]');
      await response;
      await page.waitForSelector('[role=alert]');
      await page.waitForSelector('[type=submit]:enabled');
    };
    const cache = () => page.evaluate(() => window.retryState());
    const clean = async () => {
      assert.deepEqual(await cache(), []);
      assert.equal(await page.evaluate(() => sessionStorage.length + localStorage.length), 0);
    };
    await enter();
    await clean();
    assert.equal(requests.length, 0);
    await submit();
    await submit();
    assert.equal(requests[0], requests[1]);
    const max = await page.evaluate(() => window.maxAttempts);
    assert.equal(max, 8);
    for (let n=0;n<max;n++) {
      await page.type('input[name=company]', 'x');
      await submit();
    }
    const entries = await cache();
    assert.equal(entries.length, max);
    assert(entries.every(([key, id]) => /^[a-f0-9]{64}$/.test(key) && /^[a-f0-9-]{36}$/.test(id)));
    assert(!entries.some(([,id]) => id === requests[0]));
    assert.equal(await page.evaluate(() => sessionStorage.length + localStorage.length), 0);
    await page.click('input[type=checkbox]:not([name])');
    await submit();
    assert.equal(await page.evaluate(() => sessionStorage.length), 1);
    await page.evaluate(() => window.expire());
    await page.waitForFunction(() => !document.querySelector('input[type=checkbox]:not([name])').checked);
    await clean();
    await submit();
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText === '清除暂存').click());
    await clean();
    await submit();
    await page.evaluate(() => window.openTour('tour-second'));
    await page.waitForFunction(() => window.retryState().length === 0 && document.querySelector('[name=contact]').value === '');
    await clean();
    await enter();
    await submit();
    assert.equal((await cache()).length, 1);
    await page.evaluate(() => window.closeTour());
    await clean();
    assert.deepEqual(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name)), []);
    assert.deepEqual(errors, []);
    console.log('PASS: Chrome anonymous booking digest-only, 8-entry bound, retry reuse, expiry, manual clear, share switch and unmount');
  } finally { await context.close(); }
}

export async function verifyP2Browser({ executablePath, owner, baseline, artifacts, candidateFirst = false }) {
  const browser = await launch({ executablePath, headless: true, pipe: true,
    args: ['--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-component-update'] });
  try {
    for (const route of [...ordinary, 'health']) {
      // Keep the two runs sequential. Repeat in the other order to separate
      // cold browser startup from any change to the measured page.
      const original = async () => baseline && route !== 'health'
        ? measure(browser, route, owner, await bundle(route, owner, baseline), false) : null;
      const candidate = async () => measure(browser, route, owner, await bundle(route, owner), true, artifacts);
      const { before, after } = candidateFirst
        ? { after: await candidate(), before: await original() }
        : { before: await original(), after: await candidate() };
      console.log('browser P2', JSON.stringify({ before, after }));
      if (before) {
        assert.deepEqual(after.business, before.business);
        assert.ok(after.longTasks.length <= before.longTasks.length, 'extra first-paint long tasks on ' + route);
        assert.ok(after.requests <= before.requests, 'extra initial requests on ' + route);
      }
    }
    await verifyTourPrivacy(browser, owner);
    for (const route of ordinary) {
      const metrics = await measure(browser, route, owner, await bundle(route, owner, undefined, true), false, undefined, true);
      console.log('browser tracked', JSON.stringify(metrics));
    }
    console.log('PASS: four logged-in first paints without waiting for audit acknowledgements, zero non-editing draft requests');
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = name => process.argv.includes(name) ? resolve(process.argv[process.argv.indexOf(name) + 1]) : undefined;
  await verifyP2Browser({ executablePath: process.env.WORKSPACE_TEST_CHROME,
    owner: '00000000-0000-4000-8000-000000000011', baseline: option('--baseline'),
    artifacts: option('--artifacts'), candidateFirst: process.argv.includes('--candidate-first') });
}
