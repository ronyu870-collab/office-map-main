import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { comparison, plan } from './phase6-fixtures.mjs';

const base=dirname(fileURLToPath(import.meta.url));
const cwd=process.cwd(), out='/tmp/colliers-overhaul-state/phase6-evidence';
mkdirSync(out,{recursive:true});
const load=createRequire(cwd+'/package.json');
const { build }=await import(load.resolve('vite'));
const chrome=load('puppeteer-core'),sharp=load('sharp');
const bundle=mkdtempSync(join(tmpdir(),'phase6-ui-'));
const user={id:'10000000-0000-4000-8000-000000000001'};
const session={role:'admin',user,sessionId:user.id,session:{access_token:'local-fixture',user}};
const stubs={
  '@/src/components/SessionProvider':`const state=${JSON.stringify({status:'authenticated',session})};export const useAppSession=()=>state`,
  '@/src/services/Auth':`export const getSessionFast=async()=>${'('+JSON.stringify(session)+')'}`,
  '@/src/lib/system-config/client':`import {adminPermissions} from '@/src/lib/permissions/testing';
    import {DEFAULT_SYSTEM_CONFIG} from '@/src/lib/system-config/defaults';
    export const usePermissionContext=()=>adminPermissions,useSystemConfig=()=>DEFAULT_SYSTEM_CONFIG`,
  '@/src/components/demo':'export const useIsDemo=()=>false',
  '@/src/utils/audit':'export const logAction=()=>{}',
  '@/src/utils/businessReadingAudit':'export const observeBusinessReading=()=>{}',
  '@/src/components/pitch-shared/PitchHandoffLink':'export const PitchHandoffLink=()=>null',
  '@/src/contexts/ImpersonationContext':'export const useImpersonation=()=>({isImpersonating:false})',
  '@/src/services/impersonationHeaders':'export const withImpersonationHeaders=h=>h,getImpersonationTargetUserId=()=>null,getImpersonationRequestHeaders=()=>({})',
  '@/src/services/compareSnapshot':'export const subscribeCompareInvalidation=()=>()=>{}',
  '@/src/services/mapDataClient':`export const fetchComparePayload=async()=> (${JSON.stringify(comparison)})`,
  '@/src/lib/media-library/use-media-catalog':'export const useMediaCatalog=()=>[]',
  '@/src/hooks/useBuildings':'const data={buildings:[],isLoading:false}; export const useBuildings=()=>data',
  '@/src/services/leaseTransactionSubmitService':'export const getAllBrokers=async()=>[],checkFuzzyDuplicate=()=>{},submitTransaction=()=>{},updateTransaction=()=>{}',
  '@/src/services/leaseTransactionDraftService':'export const readLeaseRecovery=()=>null,writeLeaseRecovery=()=>{},getLeaseTransactionDraft=async()=>null,deleteLeaseTransactionDraft=()=>{},saveLeaseTransactionDraft=()=>{}',
  '@/src/services/leaseCompanyLookupClient':'export const searchLeaseCompanies=async()=>({companies:[]}),readRecentCompanyDeals=async()=>[]',
  '@/src/services/supabaseClient':`const query={select:()=>query,eq:()=>query,order:()=>query,range:async()=>({data:[],count:0})};
    const channel={on:()=>channel,subscribe:()=>channel};
    export const supabase={channel:()=>channel,removeChannel:()=>{},from:()=>query,auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})}}`,
  'next/navigation':`const params=new URLSearchParams(location.search);export const useRouter=()=>({replace(){},push(path){location.assign(path)}}),useSearchParams=()=>params,usePathname=()=>location.pathname`,
  'next/link':"import React from 'react';export default function Link({prefetch,onNavigate,...props}){return React.createElement('a',props)}",
  'next/image':"import React from 'react';export default function Image({unoptimized,fill,priority,loader,...props}){return React.createElement('img',props)}",
  '../adminRequest':`export async function authFetch(){return {
    publications:[{id:'draft-1',quarterKey:'2026Q4',title:'2026 年第四季度北京写字楼市场报告',subtitle:'市场回顾与下一季展望',
      executiveSummary:'本季北京写字楼市场租金环比下降，金融街与中关村的空置率保持在一成以内。',
      commentaryMarkdown:'下一季重点跟踪核心商圈的租赁成交与新增供应。结合市场变化，持续关注企业续租、迁址与整合办公空间的需求。',
      coverImageUrl:'https://local.invalid/brand/colliers/arch-cbd-aerial.jpg',coverKind:'uploaded',hasCover:true,
      visibility:'draft',updatedAt:'2026-12-15T11:30:00Z',publishedAt:null}],
    availableQuarters:[{quarterKey:'2026Q4',publishedAt:'2026-12-15T11:30:00Z'}],
    staticEditions:[{quarterKey:'2026Q3',title:'北京写字楼市场季报 · 2026 Q3'}]}}`,
};

const paths={
  shares:'/intelligence/pitch/shares',
  compare:'/compare?buildingId='+plan.building.id+'&competitors='+comparison.buildings.slice(1,4).map(r=>r.id).join(','),
  company:'/lease-submission',quarterly:'/admin',stacking:'/stacking-plan/10',expiry:'/lease-submission/expiry',
};
let browser;
try {
  await build({configFile:false,root:cwd,publicDir:false,logLevel:'error',define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'isolated-inputs',enforce:'pre',resolveId(id){
      if(id==='preview.jsx'||Object.hasOwn(stubs,id))return '\0'+id;
      if(id==='./phase6-fixtures.mjs')return join(base,'phase6-fixtures.mjs');
      if(id.startsWith('@/'))return this.resolve(cwd+'/'+id.slice(2),undefined,{skipSelf:true});
    },load(id){
      if(id==='\0preview.jsx')return readFileSync(join(base,'phase6-ui-entry.jsx'),'utf8');
      if(id.startsWith('\0')&&stubs[id.slice(1)])return stubs[id.slice(1)];
    }}],
    build:{outDir:bundle,emptyOutDir:false,cssCodeSplit:false,rollupOptions:{input:'preview.jsx',output:{entryFileNames:'app.js',assetFileNames:'[name][extname]'}}}});
  const html='<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+readFileSync(join(bundle,'style.css'),'utf8')+'</style><div id="root"></div><script type="module" src="/app.js"></script>';
  browser=await chrome.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',pipe:true,headless:true,args:['--disable-background-networking']});
  const results=[];
  const { createJiti }=load('jiti');
  const jiti=createJiti(import.meta.url,{alias:{'@':cwd}});
  const {buildStackingImportTemplate}=jiti(resolve('src/lib/stacking-plan/initializationExcel.ts'));
  const template=buildStackingImportTemplate();
  const units=template.worksheets[0];
  units.getRow(2).values=(['B 座','8',1600,'801',850,'已租','启辰信息']);
  units.getRow(3).values=(['B 座','8',1600,'802',-1,'空置']);
  units.getRow(4).values=(['B 座','9',1600,'901',700,'空置']);
  const testFile=join(bundle,'楼层预检.xlsx');
  await template.xlsx.writeFile(testFile);
  const requested=process.argv.slice(2);
  for(const [key,path] of Object.entries(paths)) {
    if(requested.length&&!requested.includes(key))continue;
    for(const width of [1440,390,1920,2560]){
      const page=await browser.newPage();
      const errors=[];
      page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)});
      await page.setViewport({width,height:width===390?1010:980,deviceScaleFactor:1});
      await page.setRequestInterception(true);
      page.on('request',r=>{
        const url=new URL(r.url());
        if(url.origin!=='https://local.invalid')return r.abort();
        if(r.resourceType()==='document')return r.respond({contentType:'text/html',body:html});
        const root=url.pathname.endsWith('.js')?bundle:join(cwd,'public');
        const file=resolve(root,'.'+url.pathname);
        if(file.startsWith(root+'/')&&existsSync(file))return r.respond({contentType:file.endsWith('.js')?'text/javascript':'image/'+file.split('.').pop(),body:readFileSync(file)});
        return r.respond({status:404});
      });
      await page.goto('https://local.invalid'+path);
      const labels={company:'疑似企业全称',quarterly:'预览季报',shares:'王女士',stacking:'叠楼图空置单元',compare:'净有效租金',expiry:'云杉网络科技'};
      await page.waitForFunction(label=>document.body.innerText.includes(label),{timeout:12000},labels[key]);
      if(key==='company'){
        const selector='input[name="suspected_company_fullname"],input[aria-label="疑似企业全称"]';
        await page.waitForSelector(selector,{timeout:3000});
        await page.focus(selector);
        await page.keyboard.sendCharacter('云');
        await new Promise(resolve=>setTimeout(resolve,400));
        await page.keyboard.sendCharacter('杉');
        assert.deepEqual(await page.evaluate(()=>[document.activeElement.value,document.activeElement.selectionStart]),['云杉',2]);
        await page.waitForFunction(()=>document.body.innerText.includes('北京云杉'),{timeout:4000});
      }
      if(key==='expiry'){
        await page.waitForSelector('input[type=checkbox]',{timeout:4000});
        await page.evaluate(()=>document.querySelectorAll('input[type=checkbox]').forEach((n,i)=>{if(i<2)n.click()}));
      }
      await page.evaluate(()=>document.fonts.ready);
      await new Promise(resolve=>setTimeout(resolve,250));
      const measure=()=>page.evaluate(()=>{
        const shown=[...document.querySelectorAll('body *')].filter(n=>{
          const box=n.getBoundingClientRect();
          return box.width>1&&box.height>1&&getComputedStyle(n).visibility!=='hidden';
        });
        const text=shown.filter(n=>Array.from(n.childNodes).some(c=>c.nodeType===3&&c.textContent.trim())||n.matches('input,textarea,select'));
        const minFont=Math.min(...text.map(n=>parseFloat(getComputedStyle(n).fontSize)));
        const small=text.filter(n=>parseFloat(getComputedStyle(n).fontSize)<12).map(n=>n.textContent.slice(0,30));
        return {minFont,small,overflow:document.documentElement.scrollWidth-innerWidth,
          broken:shown.filter(n=>n.tagName==='IMG'&&(!n.complete||!n.naturalWidth)).length,
          text:document.body.innerText.slice(0,126)};
      });
      const check=await measure();
      const file=join(out,key+'-'+width+'.png');
      await page.screenshot({path:file});
      console.log(key,width,JSON.stringify(check));
      results.push({key,width,...check,errors});
      const extra=async name=>{
        // Wait for the dialog and its backdrop to settle before measuring or capturing.
        await page.evaluate(async()=>{
          await new Promise(requestAnimationFrame);
          const finite=document.getAnimations().filter(a=>a.effect?.getComputedTiming().endTime<=1200);
          await Promise.allSettled(finite.map(a=>a.finished));
        });
        await page.screenshot({path:join(out,name+'-'+width+'.png')});
        results.push({key:name,width,...await measure(),errors});
      };
      const button=async label=>page.evaluate(label=>{
        const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===label);
        if(!b||b.disabled)throw Error(label+' unavailable');
        b.click();
      },label);
      if(key==='shares'){
        const unread='button[aria-label="消息提醒，有未读"]';
        await page.waitForSelector(unread);
        await page.click(unread);
        await page.waitForSelector('a[href*="requestId="]');
        await Promise.all([page.waitForNavigation(),page.click('a[href*="requestId="]')]);
        await page.waitForFunction(()=>document.activeElement?.id==='tour-request-'+new URLSearchParams(location.search).get('requestId')
          &&document.activeElement.dataset.selected==='true'&&sessionStorage.getItem('read')==='1'&&document.querySelector('button[aria-label="消息提醒"]'));
        await extra('booking-highlight');
        await page.click('button[aria-label^="撤销链接"]');
        await page.waitForFunction(()=>document.body.innerText.includes('确认撤销'));
        await extra('share-revoke');
      }
      if(key==='stacking'){
        await button('新建楼座');
        await page.waitForSelector('dialog[open] input[name="tower"]');
        for(const [name,value] of Object.entries({tower:'B 座',start:'1',end:'18',area:'1600',skip:'4 / 14'})){
          await page.type('dialog input[name="'+name+'"]',value);
        }
        await extra('stacking-tower');
        await page.click('dialog button[aria-label="关闭"]');
        await button('批量导入');
        const pick=await page.waitForSelector('input[aria-label="选择楼层导入文件"]');
        await pick.uploadFile(testFile);
        await page.waitForFunction(()=>document.body.innerText.includes('2 行可导入')&&document.body.innerText.includes('1 行需修改'),{timeout:20000}).catch(async error=>{console.error(await page.evaluate(()=>document.querySelector('dialog')?.innerText));throw error});
        assert.equal(await page.$$eval('dialog [data-error=true]',rows=>rows.length),1);
        await extra('stacking-preview');
      }
      if(key==='compare'&&width<=1440){
        await page.evaluate(()=>{
          const save=URL.createObjectURL;
          URL.createObjectURL=blob=>{if(blob.type.includes('spreadsheetml'))window.bookSize=blob.size;return save.call(URL,blob)};
        });
        await button('导出对比表 Excel');
        await page.waitForFunction(()=>window.bookSize>1000,{timeout:20000});
      }
      await page.close();
    }
  }
  writeFileSync(join(out,requested.length?'ui-partial.json':'phase6-ui-audit.json'),JSON.stringify(results,null,2));
  assert.ok(results.every(r=>r.text.length>10&&!r.errors.length&&r.minFont>=12&&r.overflow===0&&!r.broken));
  if(!requested.length){
    const layers=[];
    const pairs=[['company','企业库录入'],['quarterly','季报发布管理'],['shares','分享外链与看房预约'],['booking-highlight','预约提醒定位'],['share-revoke','撤销分享链接'],['stacking','叠楼图初始化与互校'],['stacking-tower','新建楼座'],['stacking-preview','楼层单元导入预检'],['compare','楼宇对比'],['expiry','租约到期分派']];
    for(const [i,[key,label]] of pairs.entries()){
      const top=1100*i;
      layers.push({input:Buffer.from(`<svg width="1910" height="72"><text x="26" y="46" font-family="PingFang SC" font-size="27" fill="#203b57">${label}  ·  1440 px</text><text x="1492" y="46" font-size="24" fill="#203b57">390 px</text></svg>`),top,left:0});
      for (const width of [1440,390]) layers.push({input:join(out,key+'-'+width+'.png'),left:width===390?1490:26,top:top+72});
    }
    await sharp({create:{width:1910,height:1100*pairs.length,channels:3,background:'#e3ecf4'}}).composite(layers).png().toFile(join(out,'phase6-ui-1440-390-board.png'));
  }
}finally{await browser?.close();rmSync(bundle,{recursive:true,force:true})}
