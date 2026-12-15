import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyMapPitchHandoff } from './colliers-ai-pitch-scenarios.mjs';

const sizes = [[2560,1440],[1920,1080],[1440,900],[390,844]];
const question = '介绍选中的楼宇';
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

export async function verifyHomeMigration({boot,pageFor,owner,other,building,ask,until,basic,mapProfile,mapRank,assertModelTable,sql}) {
  const mapParams = new URLSearchParams({aiIntent:'profile',aiBuilding:building});
  const known = (await sql.query('select name from public.buildings where id=$1',[building])).rows[0]?.name;
  let server = await boot(owner.id,{});
  const {app} = server;
  const home=app+'/';
  const page = await pageFor(app,owner);
  page.setDefaultTimeout(16000);
  let current = '首页发起新会话';
  try {
    await page.goto(home);
    const field = page.getByRole('textbox',{name:'输入研究问题'});
    await field.waitFor();
    await capture(page,'home');
    await field.fill(basic[0]);
    const submitted = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v2/ai/chat');
    await page.getByRole('button',{name:'发送问题',exact:true}).click();
    const reply = await submitted;
    assert.equal(reply.status(),200);
    assert.ok(reply.headers()['x-colliers-conversation-id']);
    assert.equal(new URL(page.url()).pathname,'/ai');
    await reply.finished();
    await capture(page,'new-session');
    current = '地图选区';
    await page.goto(app+'/ai?new=1&'+mapParams);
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
    async function assertClosed(view) {
      await view.goto(home);
      await view.getByRole('link',{name:'季度数据填报'}).waitFor();
      await view.waitForLoadState('networkidle');
      assert.equal(await view.locator('#home-query').count(),0);
      assert.equal(await view.getByRole('textbox',{name:'输入研究问题'}).count(),0);
    }
    await assertClosed(outside);
    await outside.close();
    current = '暂停服务';
    await server.close();
    server = await boot(owner.id,{COLLIERS_AI_V2_PAUSED:'true'});
    await assertClosed(page);
    await capture(page,'paused');
  } catch (error) {
    throw new Error(current+' · '+error.message);
  } finally { await page.close(); await server.close(); }
}
