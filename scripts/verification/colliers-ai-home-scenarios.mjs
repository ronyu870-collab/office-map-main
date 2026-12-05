import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyMapPitchHandoff } from './colliers-ai-pitch-scenarios.mjs';

const sizes = [[2560,1440],[1920,1080],[1440,900],[390,844]];
const question = '介绍选中的楼宇';
const oldInput = page => page.getByRole('textbox', {name:'向 Colliers AI 提问'});
const start = page => page.getByRole('link',{name:'进入工作台'});
const v2Input = page => page.getByRole('textbox',{name:'输入问题'});

async function capture(page,state) {
  const dir = process.env.COLLIERS_HOME_SCREENSHOTS;
  if (!dir) return;
  await mkdir(dir,{recursive:true});
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    await page.screenshot({path:join(dir,state+'-'+width+'.png'), animations:'disabled'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),state+' '+width);
  }
  await page.setViewportSize({width:1440,height:900});
}

async function legacySubmit(page) {
  const posted = page.waitForResponse(r=>new URL(r.url()).pathname === '/api/intelligence/query' && r.request().method()==='POST');
  await page.getByRole('button',{name:'发送问题',exact:true}).click();
  const response = await posted;
  const data = await response.json();
  assert.equal(response.status(),200,JSON.stringify([data.status,data.reason,data.failureCode,data.error]));
  assert.equal(data.status,'ready',JSON.stringify([data.reason,data.failureCode,data.message,data.error]));
  assert.equal(data.historySaved,true,'旧查询应写入历史');
  return data;
}

export async function verifyHomeMigration({boot,pageFor,owner,other,building,ask,until,basic,mapProfile,mapRank,assertModelTable,sql}) {
  const mapParams = new URLSearchParams({aiIntent:'profile',aiBuilding:building});
  const known = (await sql.query('select name from public.buildings where id=$1',[building])).rows[0]?.name;
  let server = await boot('',{});
  const {app} = server;
  const home=app+'/', oldMap=home+'?'+mapParams+'#colliers-ai';
  const page = await pageFor(app,owner);
  page.setDefaultTimeout(16000);
  let current = '旧查询';
  try {
    await page.goto(oldMap);
    await page.waitForFunction(()=>document.querySelector('#home-query')?.value==='介绍选中的楼宇');
    const original = await legacySubmit(page);
    const firstRow = original.result.table.rows.find(row=>row.entityId===building);
    assert.ok(firstRow && known);
    await page.waitForLoadState('networkidle');
    await page.goto('about:blank');
    console.log('PASS 旧查询已保存');
    await server.close();
    server = await boot(owner.id,{});
    current = '灰度与旧历史';
    await page.goto(home);
    await start(page).waitFor();
    await page.getByRole('textbox',{name:'输入研究问题'}).waitFor();
    assert.equal(await start(page).getAttribute('href'),'/ai');
    assert.equal(await page.getByRole('button',{name:'历史记录',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'使用旧版查询',exact:true}).count(),0);
    await capture(page,'home');
    await start(page).click();
    await v2Input(page).waitFor();
    assert.equal(new URL(page.url()).pathname,'/ai');
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('button',{name:'会话历史',exact:true}).click();
    await page.getByRole('link',{name:'查看旧版历史',exact:true}).click();
    await oldInput(page).waitFor();
    const entry = page.getByRole('button',{name:/打开对话/}).first();
    const openedReply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/intelligence/query/history'
      && r.request().postDataJSON()?.action === 'open');
    await entry.click();
    const opened = (await (await openedReply).json()).opened;
    assert.equal(opened.selected.requestId, original.requestId);
    assert.equal(opened.selected.reply.result.resultId, original.result.resultId);
    assert.ok(opened.selected.reply.result.table.rows.some(row => row.entityId === building));
    await oldInput(page).waitFor();
    assert.equal(new URL(page.url()).pathname,'/');
    await page.locator('[data-result-id="'+original.result.resultId+'"]').waitFor();
    assert.equal(await page.getByRole('dialog',{name:'历史记录侧栏'}).count(),0,'手机打开旧记录后应收起抽屉');
    await capture(page,'old-restored');
    await page.getByRole('button',{name:'新对话',exact:true}).first().click();
    await v2Input(page).waitFor();
    assert.equal(new URL(page.url()).pathname,'/ai');
    assert.equal(await page.getByRole('article',{name:'Colliers AI 回答'}).count(),0);
    await capture(page,'new-session');
    const turn = await ask(page,basic);
    assert.ok(turn.submitted.conversationId);
    console.log('PASS 原历史恢复并从新对话进入 /ai');
    current = '地图选区';
    await page.goto(app+'/map?'+new URLSearchParams({aiRequest:original.requestId,aiResult:original.result.resultId,aiBuilding:building}));
    await page.getByText('继续分析此项目',{exact:true}).click();
    await page.getByRole('link',{name:'分析该项目',exact:true}).click();
    await page.getByRole('heading',{name:'分析地图所选楼宇'}).waitFor();
    assert.equal(await v2Input(page).inputValue(),question);
    await page.getByRole('status').filter({hasText:known}).waitFor();
    await capture(page,'map-question');
    const result = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v2/ai/chat');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    const response = await result;
    assert.equal(response.request().postDataJSON().dataClassification,'internal');
    assert.deepEqual(response.request().postDataJSON().buildingSelection,{ids:[building],intent:'profile'});
    assert.equal(response.status(),200);
    const table = page.getByRole('cell',{name:known,exact:true}).first();
    await table.waitFor();
    const pitchLink = page.getByRole('link',{name:'地图所选楼宇 · 加入提案'});
    await pitchLink.waitFor();
    await pitchLink.scrollIntoViewIfNeeded();
    await capture(page,'map-answer');
    const id = response.headers()['x-colliers-conversation-id'];
    const history = await page.request.get(app+'/api/v2/ai/conversations/'+id,{headers:{authorization:'Bearer '+owner.token}});
    const saved = await history.json();
    const part = saved.messages.at(-1).parts.find(p=>p.type==='tool-query_map_selection');
    assert.deepEqual(part.output.table.rows.map(row=>row.entityId),[building]);
    assertModelTable(mapProfile,'query_map_selection',part.output,[known]);
    await page.getByText('地图选区 · '+known,{exact:true}).waitFor();
    const custom = await ask(page,mapRank);
    const persisted = await page.request.get(app+'/api/v2/ai/conversations/'+custom.submitted.conversationId,{headers:{authorization:'Bearer '+owner.token}});
    const scoped = (await persisted.json()).messages.at(-1).parts.find(p=>p.type==='tool-rank_buildings');
    assert.deepEqual(scoped.output.table.rows.map(row=>row.entityId),[building],'自定义提问保留选区，覆盖模型建议的其他楼宇');
    assertModelTable(mapRank,'rank_buildings',scoped.output,[known]);
    assert.equal(custom.submitted.conversationId,id,'追问应保留原选区会话');
    const rejected = await page.request.post(app+'/api/v2/ai/map-selection',{headers:{authorization:'Bearer '+owner.token},
      data:{ids:[building,'eeeeeeee-0000-4000-8000-000000000009'],intent:'compare'}});
    assert.equal(rejected.status(),403);
    assert.ok(!(await rejected.text()).includes(known));
    console.log('PASS 地图实际选区、自定义提问与授权回读');
    current = '地图结果转交提案';
    await verifyMapPitchHandoff({ app, owner, sql, until, page, link: pitchLink, receipt: part.output.evidence[0],
      known, capture: view => capture(view,'map-pitch-review') });
    current = '未命中账号';
    const outside = await pageFor(app,other);
    await outside.goto(oldMap);
    await outside.waitForFunction(()=>document.querySelector('#home-query')?.value==='介绍选中的楼宇');
    assert.equal(await start(outside).count(),0);
    await legacySubmit(outside);
    await outside.close();
    await page.waitForLoadState('networkidle');
    current = '灰度关闭';
    await server.close();
    server = await boot(owner.id,{COLLIERS_AI_V2_PAUSED:'true'});
    await v2Input(page).fill(basic[0]);
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByRole('link',{name:'使用旧版查询',exact:true}).click();
    await oldInput(page).waitFor();
    await oldInput(page).fill('CBD有哪些楼');
    const posted = page.waitForResponse(r=>/^\/api\/intelligence\/query(?:\/agent(?:\/stream)?)?$/.test(new URL(r.url()).pathname) && r.request().method()==='POST');
    await page.getByRole('button',{name:'发送问题',exact:true}).click();
    const legacy = await posted;
    assert.equal(legacy.status(),200);
    await page.waitForFunction(() => !!document.querySelector('[data-result-id]'), undefined, {timeout:18000});
    await capture(page,'rollback');
    await page.goto(oldMap);
    await page.waitForFunction(()=>document.querySelector('#home-query')?.value==='介绍选中的楼宇');
    const after = await legacySubmit(page);
    assert.ok(after.result.table.rows.some(row=>row.entityId===building));
    assert.notEqual(after.requestId,original.requestId);
    console.log('PASS 未命中账号和暂停后的原账号均可继续查数');
  } catch (error) {
    throw new Error(current+' · '+error.message);
  } finally { await page.close(); await server.close(); }
}
