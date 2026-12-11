import assert from 'node:assert/strict';

export async function verifyBubbleScope(page,{width,base}) {
  const rows=[['a','筛选甲楼',100,.1],['b','筛选乙楼',300,.3]].map(([id,name,rent,vacancy],index)=>({
    id:`scope-${id}`,name,submarket:'CBD',district:'朝阳区',grade:'A',leed_certification:'Gold',
    location_lng:116.46+index*.01,location_lat:39.91,
    building_metrics:[{id:`scope-metric-${id}`,building_id:`scope-${id}`,is_locked:true,is_draft:false,record_year:2026,record_quarter:3,
      net_effective_rent:rent,vacancy_rate:vacancy,total_area:100000,vacant_area:vacancy*100000}],
  }));
  await page.route('**/api/map/data?*',route=>{
    const mode=new URL(route.request().url()).searchParams.get('mode');
    return mode==='future'?route.fulfill({json:{future_supplies:[]}}):mode==='map'?route.fulfill({json:{buildings:rows,display_overrides:[]}}):route.fallback();
  });
  await page.goto(new URL('/map',base).href);
  await page.waitForFunction(()=>window.__workspaceMap);
  await page.evaluate(()=>{const map=window.__workspaceMap,c=map.getCenter();map.setZoomAndCenter(11,[c.lng,c.lat]);});
  const count=expected=>page.waitForFunction(value=>document.querySelectorAll('.map-live-stats .map-metric-number')[2]?.textContent===String(value),expected);
  const bubbleSelector='#map-container .map-submarket-bubble';
  const circleSelector=`${bubbleSelector}[data-submarket="CBD"]`;
  const bubble=async(count,rent,vacancy)=>{
    await page.waitForFunction(({selector,count,rent,vacancy})=>{
      const circle=document.querySelector(selector);
      if (!circle || circle.hidden) return false;
      const style=getComputedStyle(circle);
      const { width, height }=circle.getBoundingClientRect();
      return style.visibility==='visible' && width===(innerWidth <= 640 ? 108 : 116) && height===width && style.borderRadius==='50%' &&
        (count === 1 ? !circle.querySelector('.map-submarket-bubble__metrics')
          : circle.querySelector('.map-submarket-bubble__primary')?.textContent===`¥${rent}.0` &&
            circle.querySelector('.map-submarket-bubble__secondary')?.textContent===`${vacancy}.0%`) &&
        circle.querySelector('.map-submarket-bubble__count')?.textContent===`甲级 ${count} 个` &&
        circle.title.includes(`${rent}.0元/平方米/月`) &&
        circle.title.includes(`空置率${vacancy}.0%`);
    },{selector:circleSelector,count,rent,vacancy});
  };
  await count(2);await bubble(2,200,20);
  const search=page.getByRole('searchbox',{name:'搜索楼宇、子市场、业主或物业',exact:true});
  const candidates=page.getByRole('region',{name:'项目搜索候选',exact:true});
  const list=page.getByRole('region',{name:'项目列表',exact:true});
  const compact=await page.locator('.map-workspace-layout[data-compact]').count()===1;
  const waitForDrawerExit=()=>page.locator('.map-workspace-layout [data-exiting]').waitFor({state:'detached'});
  const searchOnMap=async keyword=>{
    await search.fill(keyword);
    await candidates.getByRole('button',{name:'收起',exact:true}).click();
    await waitForDrawerExit();
  };
  for (const [name,other,rent,vacancy] of [
    ['筛选甲楼','筛选乙楼',100,10],
    ['筛选乙楼','筛选甲楼',300,30],
  ]) {
    await searchOnMap(name);
    await count(1);await bubble(1,rent,vacancy);
    await page.getByRole('button',{name:'项目列表',exact:true}).click();
    await list.getByRole('button',{name:new RegExp(`^${name}`)}).waitFor();
    assert.equal(await list.getByRole('button',{name:new RegExp(`^${other}`)}).count(),0);
    // Compact drawers reserve the map for the selected region. Keyword filters
    // update the CBD bubble's inventory without selecting the region.
    if (compact) await page.locator(`${circleSelector}[hidden]`).waitFor({state:'attached'});
    else await bubble(1,rent,vacancy);
    if (rent===100) {
      await waitForDrawerExit();
      await page.screenshot({animations:'disabled',path:`/tmp/map-bubble-scope-filtered-${width}.png`});
    }
    await list.getByRole('button',{name:'关闭列表',exact:true}).click();
    await waitForDrawerExit();
    if (compact) await bubble(1,rent,vacancy);
  }
  await searchOnMap('完全无结果');
  await count(0);
  await page.locator(bubbleSelector).waitFor({state:'detached'});
  await search.fill('');await count(2);await bubble(2,200,20);
  await page.screenshot({animations:'disabled',path:`/tmp/map-bubble-scope-restored-${width}.png`});
  return {width,default:{count:2,rent:200,vacancy:20},filteredA:{count:1,rent:100,vacancy:10},filteredB:{count:1,rent:300,vacancy:30},emptyRemovedBubble:true,clearRestoredOverview:true,mapListTopAgree:true};
}
