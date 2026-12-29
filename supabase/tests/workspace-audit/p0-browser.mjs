import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { build } from 'vite';
import { launch } from 'puppeteer-core';

const origin = 'https://workspace-editor.invalid/';
const entry = 'virtual:research-editor';
const procedures = new Map([
  ['get', 'draft_get'], ['save', 'draft_save'], ['versions', 'draft_versions'],
  ['submission-status', 'draft_submission_status'], ['list', 'draft_list'], ['restart', 'draft_restart'],
  ['restore', 'draft_restore'], ['resolve-conflict', 'draft_resolve_conflict'], ['archive', 'draft_archive'],
]);

// Exercise the real React editor, styles, synchronization engine, IndexedDB and
// database procedures. The browser cannot access a live account or remote site.
export async function bundleEditor(owner, extra = '', fixture = {}) {
  const bundle = await build({
    configFile: false, envDir: false, logLevel: 'error', resolve: { alias: { '@': process.cwd() } },
    esbuild: { jsx: 'automatic' }, build: { write: false, rollupOptions: { input: entry } },
    plugins: [{
      name: 'disposable-workspace', enforce: 'pre',
      resolveId(id) {
        if (id === entry || Object.hasOwn(fixture.dependencies ?? {}, id)) return '\0' + id;
      },
      load(id) {
        if (id === '\0' + entry) return [
          'import {createRoot} from "react-dom/client"; import {createElement} from "react";',
          'import "@/src/app/globals.css"; import "@/src/app/map/components/submarket-research.css";',
          'import {SubmarketProfileEditor} from "@/src/app/map/components/SubmarketProfileEditor";',
          'import {emptySubmarketProfile} from "@/src/app/map/model/submarketProfile";',
          'import {LeaseTransactionForm} from "@/src/app/lease-submission/components/LeaseTransactionWorkspaceForm";',
          'import {mapLeaseRecordToFormDefaults,currentLeasePeriod} from "@/src/app/lease-submission/leaseEntryModel";',
          'const editor=createRoot(document.querySelector("main"));',
          'const props={name:"测试商圈", value:emptySubmarketProfile(), buildings:[], error:null, saving:false,',
          'baseVersion:"v1", onSave:async()=>{await window.publishDraft();return true},onCancel:()=>{}};',
          'window.openEditor=()=>editor.render(createElement(SubmarketProfileEditor,props));',
          `const legacy={company:'旧版待提交企业',new_building:'演示甲楼',floor_info:'A',floor:'8',area_sqm:100,
            face_rent:300,effective_rent:200,...currentLeasePeriod(),demand_type:'新租',enterprise_type:'民企',
            industry:'专业服务',sub_industry:'咨询',building_grade:'A',sub_market:'CBD',district:'朝阳区'};
          window.legacyDraft={version:1,values:mapLeaseRecordToFormDefaults(legacy),ui:{
            faceRentUnit:'monthly',effectiveRentUnit:'monthly',floorUnknown:false,floorInfoUnknown:false,
            oldAddressUnknown:false,oldSubmarketUnknown:false,oldDistrictUnknown:false,oldGradeUnknown:false,
            isCustomSubIndustry:false,customSubIndustryText:'',isOnBehalf:false,behalfUserId:'',
            manualBuilding:false,manualOldBuilding:false,buildingLocked:true,oldBuildingLocked:false}};
          window.openLease=()=>editor.render(createElement(LeaseTransactionForm,{
            isOpen:true,onClose:()=>{},onSubmitSuccess:()=>{},userId:${JSON.stringify(owner)},userName:'编辑甲'}));`,
          extra,
        ].join('\n');
        if (id.startsWith('\0') && fixture.dependencies?.[id.slice(1)]) return fixture.dependencies[id.slice(1)];
        for (const [suffix, code] of Object.entries(fixture.modules ?? {})) if (id.endsWith(suffix)) return code;
        if (id.endsWith('/src/components/SessionProvider.tsx')) return `
          const user={id:${JSON.stringify(owner)}};
          export const useAppSession=()=>({status:"authenticated",session:{user,session:{user}}});`;
        if (id.endsWith('/src/services/mapDataClient.ts')) return 'export const fetchSubmarketResearchHistory=async()=>[]';
        if (id.endsWith('/src/services/impersonationHeaders.ts')) return 'export const getImpersonationTargetUserId=()=>null,withImpersonationHeaders=h=>h,getImpersonationRequestHeaders=()=>({})';
        if (id.endsWith('/src/services/Auth.ts')) return 'export const getSessionFast=async()=>null,clearImpersonationCache=()=>{}';
        if (id.endsWith('/src/services/adminSubmission.ts')) return 'export const adminSubmission=()=>{throw Error("unexpected admin write")}';
        if (id.endsWith('/src/lib/system-config/client.tsx')) return `
          import {DEFAULT_SYSTEM_CONFIG} from './defaults'; export const useSystemConfig=()=>DEFAULT_SYSTEM_CONFIG;`;
        if (id.endsWith('/src/hooks/useBuildings.ts')) return `
          export const useBuildings=()=>({buildings:[{id:'a', name:'演示甲楼', submarket:'CBD', district:'朝阳区', grade:'A'}], isLoading:false});`;
        if (id.endsWith('/src/services/supabaseClient.ts')) return `
          export const supabase={
            auth:{getSession:async()=>({data:{session:null}})},
            rpc:(name,params)=>window.leaseWrite(name,params),
            from(table) {
              const query={select:()=>query,eq:(key,value)=>{if(key==='id') query.id=value;return query;},
                order:()=>query,ilike:()=>query,limit:()=>query,
                range:async()=>({data:[{industry_level1:'专业服务',sub_industry:'咨询',sort_order:1,is_active:true,aliases:[]}],count:1}),
                maybeSingle:async()=>{
                  if(table==='lease_transaction_drafts')return {data:{updated_at:'2026-12-12',draft_data:window.legacyDraft}};
                  if(table==='buildings')return {data:{leasable_area:3000}};
                  if(table==='lease_transactions')return {data:await window.readLease(query.id)};
                  throw Error('unrecognized table');
                }};
              return query;
            },
          };`;
        if (id.endsWith('/src/utils/audit.ts')) return 'export const logAuditEvent=()=>{},logAction=()=>{}';
      },
      transform(source, id) {
        if (!fixture.useRealDraftClient && id.endsWith('/src/lib/drafts/api.ts')) {
          return source.slice(0, source.indexOf('async function sessionFor')) +
            'export const draftRequest=(action, input)=>window.draftRpc(action, input);';
        }
      },
    }],
  });
  const resources = new Map();
  const tags = [];
  for (const item of bundle.output) {
    if (item.type === 'chunk') {
      if (item.isEntry) tags.push('<script type="module" src="/' + item.fileName + '"></script>');
      resources.set('/' + item.fileName, { contentType: 'text/javascript', body: item.code });
    } else if (item.fileName.endsWith('.js')) {
      resources.set('/' + item.fileName, { contentType: 'text/javascript', body: item.source });
    } else if (item.fileName.endsWith('.css')) {
      tags.push('<link rel="stylesheet" href="/' + item.fileName + '">');
      resources.set('/' + item.fileName, { contentType: 'text/css', body: item.source });
    }
  }
  resources.set('/', { contentType: 'text/html', body:
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    tags.join('') + '<main style="max-width:780px;margin:auto;padding:16px;background:white"></main>' });
  return resources;
}

export async function verifyResearchEditor({ executablePath, open, owner }) {
  const resources = await bundleEditor(owner);
  const browser = await launch({ executablePath, headless: true, pipe: true,
    args: ['--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-component-update'] });
  const db = await open();
  const errors = [], calls = [], saves = [];
  let publications = 0, leaseWrites = 0, leaseReads = 0;
  let leaseId;
  let stage = 'initializing';
  const capture = async (page, name) => {
    await page.evaluate(() => Promise.all(document.getAnimations().filter(animation =>
      animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'horizontal overflow');
    if (process.env.WORKSPACE_TEST_SCREEN_DIR) await page.screenshot({
      path: join(process.env.WORKSPACE_TEST_SCREEN_DIR, 'p0-' + name + '.png'),
    });
  };
  async function device(width, lease = false) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: width < 600 ? 844 : 980 });
    page.setDefaultTimeout(7500);
    page.on('pageerror', error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      const resource = url.origin + '/' === origin && resources.get(url.pathname);
      return resource ? request.respond({ status: 200, ...resource }) : request.abort();
    });
    await page.exposeFunction('publishDraft', () => { publications++; });
    await page.exposeFunction('draftRpc', async (action, input) => {
      assert.equal(input.owner_id, owner);
      assert.equal(input.module, lease ? 'lease-submission' : 'research');
      assert(procedures.has(action));
      calls.push(action);
      const { rows: [{ result }] } = await db.query('select public.' + procedures.get(action) + '($1) result', [input]);
      if (result.error) errors.push(result.error);
      if (action === 'save') saves.push(result);
      return result;
    });
    if (lease) {
      await page.exposeFunction('leaseWrite', async (name, params) => {
        assert.equal(name, 'submit_lease_transaction_draft_v1');
        assert.equal(params.p_transaction.company, '旧版待提交企业');
        assert.equal(params.p_transaction.id, undefined);
        leaseWrites++;
        const { rows: [{ result }] } = await db.query(
          'select public.submit_lease_transaction_draft_v1($1,$2) result',[params.p_transaction, params.p_draft]);
        assert.equal(result.is_lease_start_unknown,true);
        assert.equal(result.lease_start_month,null);
        leaseId = result.id;
        throw Error('simulated loss of the committed response');
      });
      await page.exposeFunction('readLease', async id => {
        leaseReads++;
        assert.equal(id, leaseId);
        return (await db.query('select * from public.lease_transactions where id=$1', [id])).rows[0];
      });
    }
    const before = calls.length;
    await page.goto(origin);
    await page.waitForFunction(() => typeof window.openEditor === 'function');
    assert.equal(calls.length, before, 'no transport before opening an editor');
    if (lease) await page.evaluate(() => window.openLease());
    else {
      await page.evaluate(() => window.openEditor());
      await page.waitForSelector('textarea');
    }
    return page;
  }
  async function click(page, label) {
    stage = label;
    const button = await page.waitForFunction(name => Array.from(document.querySelectorAll('button'))
      .find(item => !item.disabled && item.textContent.trim().startsWith(name)), { polling: 40 }, label);
    await button.asElement().click();
  }
  const visible = (page, text) => page.waitForFunction(t => document.body.innerText.includes(t), { polling: 40 }, text);
  async function edit(page, text) {
    await page.bringToFront();
    await page.click('textarea', { clickCount: 3 });
    await page.keyboard.sendCharacter(text);
  }
  try {
    await db.query("select set_config('test.actor',$1,false)", [owner]);
    await db.query('set role authenticated');
    stage = 'first save';
    const a = await device(2560);
    await edit(a, '首版市场研究');
    await visible(a, '已保存到云端');
    assert.equal(saves.at(-1).draft.data.form.profile.overview, '首版市场研究');
    for (const width of [2560, 1920, 1440, 390]) {
      await a.setViewport({ width, height: width === 390 ? 844 : 980 });
      await capture(a, width);
    }
    stage = 'second device';
    const b = await device(390);
    await visible(b, '继续上次的编辑');
    await capture(b, 'recovery');
    await click(b, '继续编辑');
    stage = 'rehydrated form';
    await b.waitForFunction(() => document.querySelector('textarea').value === '首版市场研究');
    await b.waitForFunction(() => !document.querySelector('[role=dialog]'));
    await edit(b, '第二台设备修订');
    await b.waitForFunction(() => !document.body.innerText.includes('正在同步'));
    await visible(b, '已保存到云端');
    assert.equal(saves.at(-1).draft.data.form.profile.overview, '第二台设备修订');
    await a.bringToFront();
    // Refresh a's engine without replacing the text still on screen.
    const before = calls.length;
    await a.evaluate(() => window.dispatchEvent(new Event('online')));
    await a.waitForFunction(() => !document.body.innerText.includes('已保存到云端'));
    assert.equal(await a.$eval('textarea', el => el.value), '首版市场研究');
    stage = 'overlapping edit';
    await edit(a, '首台设备保留内容');
    await visible(a, '有修改冲突');
    assert(calls.length > before);
    await click(a, '查看冲突');
    await visible(a, '第二台设备修订');
    await visible(a, '商圈资料与深度研究 · 区域概况');
    await capture(a, 'conflict');
    await click(a, '保留本机修改');
    await visible(a, '已保存到云端');
    await a.waitForFunction(() => !document.querySelector('[role=dialog]'));
    await click(a, '草稿历史');
    await visible(a, '首次保存');
    await capture(a, 'history');
    await click(a, '恢复此版');
    await click(a, '确认恢复');
    await a.waitForFunction(() => !document.querySelector('[role=dialog]'));
    assert(calls.includes('restore'));
    assert.equal(publications, 0);
    assert.deepEqual(errors, []);
    console.log('PASS: private research editor, 2560/1920/1440/390px, two browser profiles, recovery, real conflict, history and no publication');
    stage = 'legacy lease';
    const lease = await device(1440, true);
    await click(lease, '载入旧版草稿');
    await visible(lease, '已保存到云端');
    const first = saves.at(-1).draft;
    assert.match(first.draft_id, /^new:/);
    assert.equal(first.data.form.values.company, '旧版待提交企业');
    await capture(lease, 'lease-desktop');
    await lease.setViewport({width:390,height:844});
    await capture(lease, 'lease-mobile');
    stage = 'lease reload';
    lease.on('dialog', prompt => {
      if (prompt.type() !== 'beforeunload') errors.push('Unexpected ' + prompt.type());
      return prompt.accept();
    });
    await lease.reload({waitUntil:'domcontentloaded'});
    await lease.waitForFunction(() => typeof window.openLease === 'function');
    await lease.evaluate(() => window.openLease());
    await click(lease, '继续编辑');
    stage = 'recovered legacy values';
    await lease.waitForFunction(() => !document.body.innerText.includes('继续上次的编辑') &&
      Array.from(document.querySelectorAll('input')).some(el => el.value === '旧版待提交企业'));
    assert.equal(leaseWrites,0);
    const unknown = await lease.waitForSelector('input[aria-label="起租时间未知"]');
    await unknown.evaluate(el => { if (!el.checked) el.click(); });
    await lease.waitForFunction(() => document.querySelector('input[aria-label="起租时间未知"]').checked);
    await click(lease, '提交记录');
    await visible(lease, '成交已提交');
    assert.equal(leaseWrites,1);
    assert.equal(leaseReads,1);
    assert(calls.includes('submission-status'));
    const { rows } = await db.query('select public.draft_get($1) as state', [{
      module:first.module,organization_id:first.organization_id,owner_id:owner,draft_id:first.draft_id}]);
    assert.equal(rows[0].state.draft.status, 'submitted');
    await capture(lease, 'lease-receipt');
    await click(lease, '继续新增');
    await visible(lease, '另开一笔');
    await lease.waitForFunction(() => Array.from(document.querySelectorAll('input')).every(el => el.value !== '旧版待提交企业'));
    assert.equal(leaseWrites,1);
    assert.deepEqual(errors, []);
    console.log('PASS: Chrome lease legacy import, mobile reload, committed response lost, exact private receipt and clean next entry');
  } catch (error) {
    throw Error(stage + ' — ' + error.message + ' ' + errors.join(' ') + ' (' + calls.join(',') + ')');
  } finally {
    await browser.close();
    await db.end();
  }
}
