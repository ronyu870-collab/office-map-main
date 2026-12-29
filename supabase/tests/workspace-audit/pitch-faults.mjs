// Run from the project root with WORKSPACE_TEST_CHROME set to a local Chrome
// executable. Uses a disposable context per case and intercepts every request.
// No database, application server, real identity or external service is used.
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { launch } from 'puppeteer-core';

const owner = '10000000-0000-4000-8000-000000000001';
const origin = 'http://127.0.0.1:3000';
const entry = 'virtual:pitch-faults';
const api = '/api/intelligence/pitch/v2/';
const prompt = '北京办公选址提案，请保留这条新输入';
const title = '成稿上的新输入';

async function bundleWorkbench() {
  const bundle = await build({
    configFile: false, envDir: false, logLevel: 'error', resolve: { alias: { '@': process.cwd() } },
    esbuild: { jsx: 'automatic' }, build: { write: false, rollupOptions: { input: entry } },
    plugins: [{
      name: 'isolated-pitch-faults', enforce: 'pre',
      resolveId(id) { if (id === entry) return '\0' + entry; },
      load(id) {
        if (id === '\0' + entry) return [
          'import {createRoot} from "react-dom/client"; import {createElement} from "react";',
          'import "@/src/app/globals.css";',
          'import {mediaSnapshot} from "@/src/lib/media-library/catalog";',
          'import {createPitchPreset} from "@/src/lib/pitch-v2/sample-deck";',
          'import {PitchWorkbench} from "@/src/components/pitch-v2/PitchWorkbench";',
          'window.fixture = createPitchPreset("law-firm", undefined, undefined, mediaSnapshot);',
          'window.openPitch = userId => createRoot(document.querySelector("#app")).render(createElement(PitchWorkbench, {userId}));',
        ].join('\n');
        if (id.endsWith('/src/components/SessionProvider.tsx')) return 'const user={id:' + JSON.stringify(owner) +
          '}; export const useAppSession=()=>({status:"authenticated",session:{user,session:{user}}});';
        if (id.endsWith('/src/services/supabaseClient.ts')) return 'export const supabase={};';
        if (id.endsWith('/src/services/impersonationHeaders.ts')) return 'export const getImpersonationTargetUserId=()=>null,withImpersonationHeaders=h=>h,getImpersonationRequestHeaders=()=>({});';
        if (id.endsWith('/src/services/Auth.ts')) return 'export const getSessionFast=async()=>null,clearImpersonationCache=()=>{};';
        if (id.endsWith('/src/lib/system-config/client.tsx')) return 'import {DEFAULT_SYSTEM_CONFIG} from "./defaults"; export const useSystemConfig=()=>DEFAULT_SYSTEM_CONFIG;';
        if (id.endsWith('/src/utils/audit.ts')) return 'export const logAuditEvent=()=>{},logAction=()=>{};';
      },
      transform(source, id) {
        // Replace account lookups only. Real serializers, fetch, React state,
        // timers, generation runner, checkpointing and workers stay enabled.
        if (id.endsWith('/src/components/pitch-v2/client.ts')) {
          const begin = source.indexOf('export async function pitchHeaders(');
          const end = source.indexOf('export class PitchRequestError', begin);
          assert(begin >= 0 && end > begin);
          return source.slice(0, begin) + 'export async function pitchHeaders(){return {}}\n' + source.slice(end);
        }
        if (id.endsWith('/src/lib/drafts/api.ts')) {
          const begin = source.indexOf('async function sessionFor(');
          const end = source.indexOf('export const draftRequest', begin);
          assert(begin >= 0 && end > begin);
          return source.slice(0, begin) + 'async function sessionFor(){return {}}\n' + source.slice(end);
        }
      },
    }],
  });
  const resources = new Map();
  const tags = [];
  for (const file of bundle.output) {
    const path = '/' + file.fileName;
    if (file.type === 'chunk' || file.fileName.endsWith('.js')) {
      resources.set(path, { contentType: 'text/javascript', body: file.type === 'chunk' ? file.code : file.source });
      if (file.isEntry) tags.push('<script type="module" src="' + path + '"></script>');
    } else if (file.fileName.endsWith('.css')) {
      resources.set(path, { contentType: 'text/css', body: file.source });
      tags.push('<link rel="stylesheet" href="' + path + '">');
    }
  }
  resources.set('/', { contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' + tags.join('') + '<div id="app"></div>' });
  return resources;
}

function breakStorage(mode, account) {
  const key = 'colliers-pitch-drafts:' + account;
  const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
  const full = () => { throw new DOMException('full', 'QuotaExceededError'); };
  if (mode === 'legacy') {
    localStorage.setItem(key, JSON.stringify({ active: 42, drafts: [null, {}, { id: 'broken', deck: [] }] }));
    sessionStorage.setItem(key + ':pending', '{');
    sessionStorage.setItem('colliers.workspace.resume.v1', '{"draft_id":42}');
    Object.defineProperty(window, 'indexedDB', { value: undefined });
  } else if (mode === 'private') {
    for (const name of ['indexedDB', 'localStorage', 'sessionStorage', 'BroadcastChannel']) {
      Object.defineProperty(window, name, { configurable: true, get: blocked });
    }
  } else {
    Object.defineProperty(window, 'indexedDB', { value: { open: mode === 'silent' ? () => ({}) : blocked } });
    if (mode !== 'idb') Storage.prototype.setItem = full;
  }
}

async function click(page, label) {
  const element = await page.waitForFunction(text => [...document.querySelectorAll('button')].find(button =>
    !button.disabled && button.textContent.trim() === text && button.getClientRects().length), {}, label);
  await element.asElement().click();
  await element.dispose();
}

async function runCase(browser, resources, failure, mode) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const failWrite = mode === 'legacy' || mode === 'quota';
  let fixture, triggerCount = 0, plans = 0, stage = 'open';
  const errors = [], pages = [], jobs = new Set();
  function fail(error) { errors.push(error.name || 'Error'); }
  try {
    page.setDefaultTimeout(10000);
    await page.setViewport({ width: 1440, height: 960 });
    await page.setRequestInterception(true);
    page.on('pageerror', fail);
    page.on('request', request => {
      const respond = (body, status = 200) => request.respond({
        status, contentType: 'application/json', body: JSON.stringify(body),
      });
      const intercept = async () => {
        const url = new URL(request.url());
        if (url.origin !== origin) return request.abort();
        const path = url.pathname;
        const resource = resources.get(path);
        if (resource) return request.respond({ status: 200, ...resource });
        if (path === api + 'drafts' && failWrite && request.method() === 'GET') {
          return respond({ organizationId: 'colliers-china', items: [] });
        }
        if (path.startsWith('/api/drafts/') || path === api + 'drafts') {
          if (path === api + 'drafts') triggerCount++;
          if (failure === 'hang') return; // Held until the isolated context is closed.
          return respond({ error: 'DRAFT_UNAVAILABLE' }, 500);
        }
        if (path === api + 'team-slides') return respond({ items: [] });
        if (path === api + 'plan') {
          plans++;
          assert.equal(request.method(), 'POST');
          assert.equal(JSON.parse(request.postData()).prompt, prompt);
          return respond(fixture.plan);
        }
        if (path === api + 'generate-slide') {
          const { index, jobId, pageId } = JSON.parse(request.postData());
          assert.equal(request.method(), 'POST');
          assert.equal(fixture.plan.slides[index].id, pageId);
          assert(jobId);
          jobs.add(jobId);
          pages.push(index);
          return respond({ ...fixture.deck, slides: [fixture.deck.slides[index]] });
        }
        if (path.startsWith('/api/')) return respond({}, 404);
        return request.abort();
      };
      void intercept().catch(error => { fail(error); void request.abort().catch(() => {}); });
    });
    await page.evaluateOnNewDocument(breakStorage, mode, owner);
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.fixture && typeof window.openPitch === 'function');
    fixture = await page.evaluate(() => window.fixture);
    assert.equal(fixture.deck.slides.length, 9);
    await page.evaluate(account => window.openPitch(account), owner);
    stage = 'input';
    const brief = 'textarea[aria-label="演示需求"]';
    await page.waitForSelector(brief, { visible: true });
    await page.focus(brief);
    await page.keyboard.sendCharacter(prompt);
    await page.waitForFunction((selector, text) => document.querySelector(selector)?.value === text, {}, brief, prompt);
    stage = 'plan';
    await click(page, '生成大纲');
    stage = 'generate';
    await click(page, '生成 PPT');
    await page.waitForSelector('[aria-label="编辑工具"]', { visible: true });
    assert.equal(plans, 1);
    assert.deepEqual(pages.toSorted((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(jobs.size, 1);
    assert(triggerCount > 0, 'the intended draft outage must be exercised');
    stage = 'edit';
    const field = 'input[aria-label="方案标题"]';
    await page.waitForSelector(field, { visible: true });
    await page.click(field, { clickCount: 3 });
    await page.keyboard.sendCharacter(title);
    await page.waitForFunction((selector, text) => document.querySelector(selector)?.value === text, {}, field, title);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 950)));
    assert.equal(await page.$eval(field, input => input.value), title);
    assert.equal(await page.evaluate(() => document.body.innerText.includes('已同步云端草稿')), false);
    assert.deepEqual(errors, []);
    console.log('PASS Pitch', failure, mode, '1 plan, 9 pages, edits retained');
  } catch (error) {
    console.error('FAIL Pitch', failure, mode, stage, { pages: pages.length, plans, triggerCount, errors });
    throw error;
  } finally { await context.close(); }
}

export async function verifyPitchFaults({ executablePath }) {
  const resources = await bundleWorkbench();
  const browser = await launch({ executablePath, headless: true, pipe: true, args: [
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-component-update',
    '--disable-default-apps', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
  ] });
  try {
    for (const failure of ['500', 'hang']) {
      for (const mode of ['idb', 'private', 'quota', 'silent', 'legacy']) {
        await runCase(browser, resources, failure, mode);
      }
    }
    console.log('PASS Pitch fault matrix, 10/10 cases, 90/90 page requests');
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const executablePath = process.env.WORKSPACE_TEST_CHROME;
  assert(executablePath, 'WORKSPACE_TEST_CHROME must point to a local Chrome executable');
  await verifyPitchFaults({ executablePath });
}
