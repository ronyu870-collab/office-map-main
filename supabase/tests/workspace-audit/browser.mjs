import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import ts from 'typescript';

// The test adapter lets the real sync engine operate against the disposable SQL fixture.
// An isolated browser profile serves application modules from memory only. No auth service,
// production data, Supabase project or remote HTTP request is involved.
export async function verifyBrowserDrafts({ executablePath, open, owner, other }) {
  const modules = new Map();
  for (const name of ['api','conflictResolver','crossTab','health','identity','lifecycle','localStore',
    'outbox','registry','security','syncEngine','indexedDb','../requestTimeout',
    '../../services/impersonationHeaders','../../services/impersonationState','../../types/auth','../../utils/authSession']) {
    const source = await readFile(new URL('../../../src/lib/drafts/'+name+'.ts',import.meta.url),'utf8');
    const { outputText } = ts.transpileModule(source,{compilerOptions:{
      module:ts.ModuleKind.ESNext, target:ts.ScriptTarget.ES2022,
    }});
    modules.set('/'+name.split('/').at(-1),outputText.replace(/@\/src\/(?:services|utils|types)\//g,'/'));
  }
  const origin = 'https://draft-fixture.invalid/';
  const browser = await puppeteer.launch({executablePath,pipe:true,headless:true,
    args:['--disable-background-networking','--disable-extensions','--disable-component-update','--disable-sync']});
  const connections = [];
  const calls = [];
  let activeSaves=0, maxSaves=0;
  const commands = new Map([['save','draft_save'],['get','draft_get'],['resolve-conflict','draft_resolve_conflict']]);
  async function tab(user, connected) {
    const db = await open();
    connections.push(db);
    await db.query("select set_config('test.actor',$1,false)",[user]);
    await db.query('set role authenticated');
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.setRequestInterception(true);
    page.on('request',request=>{
      const url = new URL(request.url());
      if (request.url()===origin) return request.respond({status:200,contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'});
      if (url.origin+'/'===origin && modules.has(url.pathname)) return request.respond({
        status:200,contentType:'text/javascript',body:modules.get(url.pathname),
      });
      return request.abort();
    });
    await page.exposeFunction('draftRpc',async(action,input)=>{
      assert(commands.has(action));
      assert.equal(input.owner_id,user);
      calls.push({user,action});
      if (action==='save') maxSaves=Math.max(maxSaves,++activeSaves);
      try {
        const { rows:[{ result }] }=await db.query('select public.'+commands.get(action)+'($1) result',[input]);
        assert(!result.error);
        return result;
      } finally { if (action==='save') activeSaves--; }
    });
    await page.goto(origin);
    await page.evaluate(async(id,online)=>{
      const {DraftSyncEngine}=await import('./syncEngine');
      const {draftIdentity}=await import('./identity');
      window.connected=online;
      window.editor=new DraftSyncEngine(draftIdentity(id,'update','browser-test'),{
        online:()=>window.connected,request:window.draftRpc,
      });
      await window.editor.start({resumeAccount:true});
    },user,connected);
    return page;
  }
  async function until(page, label, condition) {
    try {
      // A background tab may suspend animation frames while a peer has focus.
      await page.waitForFunction(condition, { polling: 50, timeout: 6000 });
    } catch {
      const state=await page.evaluate(()=>window.editor.snapshot());
      throw new Error(label+' (phase '+state.phase+', queued '+state.pending+', version '+state.cloud?.version+', writes '+calls.filter(call=>call.action==='save').length+')');
    }
  }
  try {
    const offline=await tab(owner,false);
    await offline.evaluate(()=>window.editor.update({area:40, rent:100, finalConsent:true}));
    assert.equal(await offline.evaluate(()=>window.editor.snapshot().phase),'offline');
    assert.equal(calls.length,0);
    await offline.close();
    const secondUser=await tab(other,true);
    assert.deepEqual(await secondUser.evaluate(()=>window.editor.snapshot().data),{});
    assert(!calls.some(call=>call.action==='save'));
    await secondUser.close();

    const a=await tab(owner,true);
    assert.deepEqual(await a.evaluate(()=>window.editor.snapshot().data),{area:40,rent:100});
    assert.equal(await a.evaluate(()=>window.editor.snapshot().phase),'saved');
    const b=await tab(owner,true);
    for(const page of [a,b]) await page.evaluate(()=>{window.connected=false;});
    await a.evaluate(()=>window.editor.update({area:45,rent:140}));
    await until(b,'First tab notification',()=>window.editor.snapshot().data.area===45);
    await b.evaluate(()=>window.editor.update({title:'示例',rent:160}));
    await until(a,'Second tab notification',()=>window.editor.snapshot().pending===2);
    await Promise.all([a,b].map(page=>page.evaluate(()=>{
      window.connected=true;
      window.dispatchEvent(new Event('online'));
    })));
    await Promise.all([a,b].map(page=>until(page,'Conflict delivery',()=>window.editor.snapshot().phase==='conflict')));
    const state=await a.evaluate(()=>window.editor.snapshot());
    assert.equal(state.pending,0);
    assert.deepEqual(state.data,{area:45,title:'示例',rent:140});
    assert.equal(state.cloud.conflicts[0].local_value,160);
    assert.equal(state.cloud.conflicts[0].cloud_value,140);
    await b.evaluate(async()=>{const editor=window.editor;await editor.resolve(editor.snapshot().cloud.conflicts[0].id,{resolution:'local'});});
    await until(a,'Resolution notification',()=>window.editor.snapshot().data.rent===160 && window.editor.snapshot().phase==='saved');
    assert.equal(maxSaves,1);
    assert.equal(calls.filter(call=>call.action==='save').length,3);
    console.log('PASS: Chrome IndexedDB reopen, owner isolation, BroadcastChannel single flight and conflict resolution against PostgreSQL');
  } finally {
    await browser.close();
    await Promise.all(connections.map(connection=>connection.end()));
  }
}
