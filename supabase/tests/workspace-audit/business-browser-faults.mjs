// Run from the project root with WORKSPACE_TEST_CHROME set to a Chrome binary.
// Each scenario gets a clean browser context. Intercept all network requests,
// including the actual /api/drafts/* requests made by the production client.
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { launch } from 'puppeteer-core';
import { createUIMessageStreamResponse } from 'ai';
import { bundleEditor } from './p0-browser.mjs';
import { application, fixture, owner } from './business-fixture.mjs';

const origin = 'http://127.0.0.1:3000';
const pages = ['quarter','admin','building','grid','market','newLease','editLease','ai'];
const modes = ['idb','private','quota','silent','legacy','during','cloud-only'];
const conversation = { id:'d1f4d1e0-a662-4fc5-9555-0f08354dffaf', createdAt:'2026-12-02T02:04:05Z' };
const pause = ms => new Promise(done => setTimeout(done,ms));

function breakStorage(mode, id) {
  window.denied=0;
  const blocked = () => { window.denied++; throw new DOMException('blocked', 'SecurityError'); };
  const full = () => { window.denied++; throw new DOMException('full', 'QuotaExceededError'); };
  if (mode === 'cloud-only') return;
  if (mode === 'during') {
    // The initial read succeeds. Real HTTP reads start, then local writes hit
    // quota. This exercises both faults even when the editor normally avoids
    // talking to the server until a local checkpoint is available.
    const transact = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(...args) {
      if (args[1] === 'readwrite') return full();
      return transact.apply(this,args);
    };
    return;
  }
  if (mode === 'legacy') {
    sessionStorage.setItem('colliers.workspace.resume.v1','{"draft_id":42}');
    sessionStorage.setItem('lease-transaction:resume:'+id,'../bad');
    sessionStorage.setItem('lease-transaction:recovery:'+id,'{"draft":{"version":1,"values":[]}}');
    sessionStorage.setItem('colliers-ai-v2:drafts:'+id,'{"selected":42,"slots":{"new":false}}');
    localStorage.setItem('quarterly-draft:v1:'+id+':2026:Q4:GradeA','{');
    localStorage.setItem('quarterly-draft:v1:'+id+':2026:Q4:GradeA:submission','{"requestId":"broken"}');
    Object.defineProperty(window,'indexedDB',{get(){window.denied++;return undefined;}});
  } else if (mode === 'private') {
    for (const name of ['indexedDB','localStorage','sessionStorage','BroadcastChannel']) {
      Object.defineProperty(window,name,{configurable:true,get:blocked});
    }
  } else {
    Object.defineProperty(window,'indexedDB',{value:{open:mode === 'silent' ? ()=>({}) : blocked}});
    if (mode !== 'idb') Storage.prototype.setItem=full;
  }
}

async function answer(request, message) {
  const chunks=[
    {type:'start',messageId:'answer'},
    {type:'text-start',id:'text'},
    {type:'text-delta',id:'text',delta:'本次问题已收到'},
    {type:'text-end',id:'text'},
    {type:'finish',finishReason:'stop'},
    {type:'data-turn-persisted',data:{conversationId:conversation.id,messageId:message.id},transient:true},
  ];
  const response=createUIMessageStreamResponse({
    stream:new ReadableStream({start(writer){for (const chunk of chunks) writer.enqueue(chunk);writer.close();}}),
    headers:{'X-Colliers-Conversation-Id':conversation.id},
  });
  return request.respond({status:200,headers:Object.fromEntries(response.headers.entries()),body:await response.text()});
}

async function scenario(browser,resources,kind,failure,mode) {
  const context=await browser.createBrowserContext();
  const page=await context.newPage();
  const errors=[], draft=[], chats=[];
  let stage='render';
  try {
    await page.setViewport({width:kind==='grid'?390:1440,height:1000});
    page.setDefaultTimeout(4500);
    page.on('pageerror',error=>errors.push(error.message.slice(0,95)));
    page.on('dialog',dialog=>dialog.accept());
    await page.setRequestInterception(true);
    page.on('request',async request=>{
      const url=new URL(request.url());
      if(url.origin!==origin) return request.abort();
      const path=url.pathname;
      const resource=resources.get(path);
      if(resource) return request.respond({status:200,...resource});
      const json=(value,status=200)=>request.respond({status,contentType:'application/json',body:JSON.stringify(value)});
      if(path.startsWith('/api/drafts/')){
        draft.push(path.split('/').at(-1));
        if(failure==='hang') return;
        if(failure==='500') return json({error:'DRAFT_UNAVAILABLE'},500);
        return json({draft:null,drafts:[],submitted:false,receipt:null});
      }
      if(path==='/api/v2/ai/status') return json({enabled:true,rollout:'global',model:{role:'chat.agent',available:true,provider:'deepseek'},briefImageAvailable:true});
      if(path==='/api/v2/ai/conversations') return request.method()==='POST'?json({conversation},201):json({conversations:[]});
      if(path==='/api/v2/ai/conversations/'+conversation.id) return json({conversation,messages:[],evidence:[]});
      if(path==='/api/v2/ai/chat'){
        const {message}=JSON.parse(request.postData());
        chats.push(message.parts[0].text);
        return answer(request,message);
      }
      if(path.includes('lease')) return json({records:[],duplicates:[]});
      return request.abort();
    });
    await page.evaluateOnNewDocument(breakStorage,mode,owner);
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof window.openBusiness==='function');
    await page.evaluate(name=>window.openBusiness(name),kind);
    const click=async label=>{
      stage=label;
      const found=await page.waitForFunction(text=>[...document.querySelectorAll('button')].reverse().find(btn=>
        !btn.disabled&&btn.getClientRects().length&&[btn.textContent.trim(),btn.getAttribute('aria-label')].includes(text)),
        {polling:35},label);
      await found.asElement().click();
      await found.dispose();
    };
    const visible=async label=>{
      stage=label;
      await page.waitForFunction(text=>document.body.innerText.includes(text),{polling:35},label);
    };
    const expected={
      quarter:11000,admin:480,building:'修订楼名',grid:'修订记录',market:'修订区域概况',
      newLease:'新增企业',editLease:'更正企业',ai:'北京甲级写字楼情况',
    }[kind];
    const type=async(selector,previous)=>{
      stage='field '+selector;
      const field=await page.waitForFunction((query,old)=>[...document.querySelectorAll(query)].find(el=>
        el.getClientRects().length&&!el.disabled&&!el.readOnly&&(old===undefined||el.value===old)),
        {polling:35},selector,previous);
      await field.asElement().click({clickCount:3});
      await field.evaluate(el=>el.select());
      await page.keyboard.sendCharacter(String(expected));
      stage='input retained';
      await pause(460);
      const input=await field.evaluate(el=>el.isConnected?el.value:undefined);
      assert.equal(input,String(expected));
      await field.dispose();
    };
    if (kind==='quarter') {
      await visible('甲级');
      if (await page.evaluate(()=>document.body.innerText.includes('开始填写'))) await click('开始填写');
      await type('input[data-quarterly-field="qVacArea"]');
      await click('提交当前分类');
      await click('提交已填数据');
      await visible('提交成功');
    } else if (kind==='admin') {
      await type('input[aria-label="国贸一期 报价"]');
      await click('仅提交已修改的 1 栋');
      await click('确认提交');
      await visible('已成功提交 1 栋楼宇的修改记录');
    } else if (kind==='building') {
      await type('input[name="name"]','国贸一期');
      await page.$eval('input[name="name"]',entry=>entry.form.requestSubmit());
      await page.waitForFunction(()=>window.finished);
    } else if (kind==='grid') {
      await click('编辑');
      await type('[role="dialog"] input','合成甲');
      await click('取消');
      await click('保存并继续');
      await page.waitForFunction(()=>!document.querySelector('[role="dialog"]'),{polling:35});
    } else if (kind==='market') {
      await type('textarea');
      await click('保存并展示');
    } else if (kind==='ai') {
      await type('textarea[aria-label="输入问题"]');
      await click('发送');
      await visible('本次问题已收到');
    } else {
      if(kind==='newLease') await click('载入旧版草稿');
      await type('input','旧版待提交企业');
      const unknown=await page.waitForSelector('input[aria-label="起租时间未知"]');
      await unknown.evaluate(el=>{if(!el.checked) el.click()});
      if(kind==='newLease') await click('提交记录');
      else {await click('更新记录');await click('保存修改');}
      await visible(kind==='newLease'?'成交已提交':'修改已保存');
      if(kind==='newLease') {
        await click('继续新增');
        await type('#company','');
      }
    }
    stage='verify submission';
    if(kind!=='ai') await page.waitForFunction(()=>window.writes.length>0,{polling:35});
    await pause(170);
    const writes=kind==='ai'?chats:await page.evaluate(()=>window.writes);
    assert.deepEqual(writes,[expected]);
    assert.deepEqual(errors,[]);
    if (mode==='cloud-only'||mode==='during') assert(draft.length>0,'draft failure not exercised');
    if (mode!=='cloud-only') assert((await page.evaluate(()=>window.denied))>0,'storage failure not exercised');
    return true;
  } catch(error) {
    const summary=await page.evaluate(()=>({
      text:document.body.innerText.slice(-248),writes:window.writes,
      buttons:[...document.querySelectorAll('button')].filter(b=>!b.disabled).map(b=>b.innerText).slice(-8),
    })).catch(()=>null);
    console.error('FAILED',kind,failure,mode,stage,error.message.slice(0,90),JSON.stringify({errors:errors.slice(0,2),draft:draft.slice(0,5),summary}));
    return false;
  } finally {await context.close();}
}

export async function verifyBusinessFaults({executablePath,filters=[]}) {
  const resources=await bundleEditor(owner,application,fixture);
  const browser=await launch({executablePath,pipe:true,headless:true,args:[
    '--disable-background-networking','--disable-extensions','--disable-component-update','--disable-sync',
    '--disable-default-apps','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND',
  ]});
  try {
    const all=['500','hang'].flatMap(failure=>modes.map(mode=>[failure,mode]));
    if(filters.length) {
      assert(['500','hang'].includes(filters[0]) && modes.includes(filters[1]));
      assert(filters.slice(2).every(name=>pages.includes(name)));
    }
    const runs=filters.length?[[filters[0],filters[1]]]:all;
    const selected=filters.length>2?filters.slice(2):pages;
    let total=0, passed=0;
    for(const [failure,mode] of runs) {
      const queue=[...selected];
      let ok=0;
      async function run() {
        while(queue.length) if (await scenario(browser,resources,queue.shift(),failure,mode)) ok++;
      }
      await Promise.all([run(),run(),run()]);
      console.log(failure,mode,ok+'/'+selected.length);
      passed+=ok;
      total+=selected.length;
    }
    assert.equal(passed,total);
    console.log('PASS business browser faults',passed+'/'+total);
  } finally {await browser.close();}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const executablePath=process.env.WORKSPACE_TEST_CHROME;
  assert(executablePath,'Set WORKSPACE_TEST_CHROME to a local Chrome executable.');
  await verifyBusinessFaults({ executablePath,filters:process.argv.slice(2) });
}
