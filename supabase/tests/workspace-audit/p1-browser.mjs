import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { launch } from 'puppeteer-core';
import { bundleEditor } from './p0-browser.mjs';

const origin = 'https://workspace-editor.invalid/';
const application = `
  import {DevPlanEditor} from "@/src/components/admin/project-management/dev-plans/DevPlanEditor";
  import {createPitchPreset} from "@/src/lib/pitch-v2/sample-deck";
  import {createPitchDraftStore} from "@/src/lib/pitch-v2/draft-store";
  import {backgroundJournal,backgroundPack} from "@/src/lib/pitch-v2/draft-background";
  import {PitchStudioV2Preview} from "@/src/components/pitch-v2/PitchStudioV2Preview";
  window.openPlan=()=>editor.render(createElement(DevPlanEditor,{
    onSaved:window.publishDraft, onBack:()=>{}, onAction:window.publishDraft, onRemove:window.publishDraft
  }));
  window.longTasks=[];
  const observer=new PerformanceObserver(list=>window.longTasks.push(...list.getEntries().map(row=>row.duration)));
  observer.observe({type:'longtask'});
  window.resetTasks=()=>{observer.takeRecords();window.longTasks=[]};
  const store=createPitchDraftStore('synthetic-editor');
  window.openCanvas=async()=>{
    const {deck,plan}=createPitchPreset('quarterly-brief');
    // A non-empty real IndexedDB with more than the cache target. Include
    // synthetic JPEGs so cloning and packing costs are part of the test.
    const image=document.createElement('canvas');
    image.width=image.height=448;
    const ctx=image.getContext('2d');
    const pixels=ctx.createImageData(448,448);
    for(let i=0;i<pixels.data.length;i++)
      pixels.data[i]=i%4===3?255:((i*13)^(i>>5)^(i>>9))&255;
    ctx.putImageData(pixels,0,0);
    const photo=image.toDataURL('image/jpeg',0.8);
    if(photo.length<30000)throw Error('missing photo fixture');
    const attachments=[{id:'photo',name:'synthetic.jpg',material:{quotes:[],markets:[]},photo}];
    for(let i=0;i<24;i++)await store.saveDraft({id:'cache-'+i,scenario:plan.scenario,step:'deck',
      prompt:plan.prompt,plan,deck,title:deck.title,attachments});
    if((await store.listDrafts()).length!==24)throw Error('lost offline draft');
    document.querySelector('main').style.maxWidth='none';
    editor.render(createElement(PitchStudioV2Preview,{initialDeck:deck,onDeckChange:next=>{
      if(next.slides[0].title===deck.slides[0].title)return;
      const title=next.slides[0].title;
      const input={id:'deck',scenario:plan.scenario,step:'deck',prompt:plan.prompt,plan,deck:next,title,attachments};
      const journal=store.stageEdit(input,backgroundJournal);
      if(!(journal instanceof Promise))throw Error('worker disabled');
      window.edited=journal.then(async receipt=>{
        if(!receipt)return;
        window.staged=JSON.parse(receipt.raw).draft.deck.slides[0].title;
        const saved=await store.saveDraft(input,receipt);
        await backgroundPack(saved);
        window.persisted=saved.deck.slides[0].title;
      });
    }}));
  };
  window.restoreCanvas=async()=> {
    const reopened=await createPitchDraftStore('synthetic-editor').restoreDrafts();
    if(reopened.drafts.length!==25)throw Error('lost offline draft after reopen');
    return reopened.drafts[0]?.deck.slides[0].title;
  };
`;

export async function verifyLongEditors({ executablePath, open, owner }) {
  const resources = await bundleEditor(owner, application);
  const browser = await launch({ executablePath, headless: true, pipe: true,
    args: ['--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-component-update'] });
  const db = await open();
  const calls = [], errors = [], saves = [], workers = [];
  let writes = 0;
  const procedures = { get: 'draft_get', save: 'draft_save', versions: 'draft_versions' };
  let stage = 'mount';
  async function device() {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.setViewport({ width: 1440, height: 960 });
    await page.setRequestInterception(true);
    page.on('pageerror', error => errors.push(error.message));
    page.on('workercreated', worker => workers.push(worker.url()));
    page.on('request', request => {
      const url = new URL(request.url());
      const resource = url.origin + '/' === origin && resources.get(url.pathname);
      return resource ? request.respond({ status: 200, ...resource }) : request.abort();
    });
    await page.exposeFunction('publishDraft', () => { writes++; });
    await page.exposeFunction('draftRpc', async (action, input) => {
      assert.equal(input.owner_id, owner);
      assert.equal(input.module, 'admin');
      assert(Object.hasOwn(procedures, action));
      calls.push(action);
      const { rows: [{ result }] } = await db.query('select public.' + procedures[action] + '($1) result', [input]);
      if (result.error) errors.push(result.error);
      if (action === 'save') saves.push(result);
      return result;
    });
    const before = calls.length;
    await page.goto(origin);
    await page.waitForFunction(() => typeof window.openPlan === 'function');
    assert.equal(calls.length, before, 'zero draft reads before opening editor');
    return page;
  }
  async function measure(page, label) {
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 120)));
    const durations = await page.evaluate(() => window.longTasks);
    console.log('P1', label, 'long tasks >= 50ms', durations);
    assert.deepEqual(durations, []);
  }
  try {
    await db.query("select set_config('test.actor',$1,false)", [owner]);
    await db.query('set role authenticated');
    const page = await device();
    await page.evaluate(() => window.openPlan());
    const selector = '#dev-plan-prompt';
    await page.waitForSelector(selector);
    await page.focus(selector);
    await page.waitForFunction(() => document.activeElement.id === 'dev-plan-prompt');
    await page.evaluate(() => window.resetTasks());
    stage = '100k paste';
    const body = '开发计划按季度复核。\n'.repeat(9000).padEnd(99990, '甲');
    assert.equal(body.length, 99990);
    await page.keyboard.sendCharacter(body);
    await page.keyboard.type('0123456789', { delay: 35 });
    await page.waitForFunction(() => document.body.innerText.includes('已保存到云端'));
    await measure(page, '100k plan');
    assert.equal(saves.at(-1).draft.data.form.prompt_body, body + '0123456789');
    stage = 'responsive editor';
    for (const width of [2560, 1920, 1440, 390]) {
      await page.setViewport({ width, height: width === 390 ? 844 : 980 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'overflow at ' + width);
      if (process.env.WORKSPACE_TEST_SCREEN_DIR) await page.screenshot({
        path: join(process.env.WORKSPACE_TEST_SCREEN_DIR, 'p1-' + width + '.png'),
      });
    }
    stage = 'recover on second device';
    const second = await device();
    await second.evaluate(() => window.openPlan());
    await second.waitForFunction(() => document.body.innerText.includes('继续上次的编辑'));
    await second.evaluate(() => Promise.all(document.getAnimations().filter(animation =>
      animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
    stage = 'recovery dialog';
    const button = await second.waitForFunction(() => Array.from(document.querySelectorAll('button'))
      .find(item => !item.disabled && item.textContent.trim().startsWith('继续编辑')));
    await second.evaluate(() => window.resetTasks());
    await button.asElement().click();
    stage = 'restored plan';
    await second.waitForFunction(() => document.querySelector('#dev-plan-prompt').value.length === 100000);
    assert.equal(await second.$eval(selector, input => input.value), body + '0123456789');
    await measure(second, '100k recovery');
    stage = 'canvas editing';
    await second.evaluate(() => window.openCanvas());
    const title = 'textarea[aria-label="页面标题"]';
    await second.waitForSelector(title, { visible: true });
    await second.evaluate(() => Promise.all(document.getAnimations().filter(animation =>
      animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
    await second.focus(title);
    await second.evaluate(() => { document.activeElement.select(); window.resetTasks(); });
    await second.keyboard.sendCharacter('更新后的画布标题');
    await second.keyboard.type('2026', { delay: 45 });
    stage = 'worker and journal';
    await second.waitForFunction(() => window.persisted === '更新后的画布标题2026');
    assert(workers.length > 0, 'background worker started');
    assert.equal(await second.evaluate(() => window.staged), '更新后的画布标题2026');
    await measure(second, 'canvas + 24 offline decks, JPEG and IndexedDB');
    assert.equal(await second.evaluate(() => window.restoreCanvas()), '更新后的画布标题2026');
    assert.equal(writes, 0);
    assert.deepEqual(errors, []);
    console.log('PASS: P1 100k plan, 4 viewports, second-device recovery, unblurred canvas with 24 local decks and no publication');
  } catch (error) {
    const page = (await browser.pages()).at(-1);
    console.error('P1 browser stage', stage, errors.slice(0, 3), calls.slice(-6), workers.length,
      await page?.evaluate(() => [document.body.innerText.slice(-200),
        document.querySelector('#dev-plan-prompt')?.value?.length, !!window.staged, !!window.persisted]));
    throw error;
  } finally {
    await db.end();
    await browser.close();
  }
}
