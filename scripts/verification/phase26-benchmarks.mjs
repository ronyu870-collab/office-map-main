import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createJiti } from 'jiti';
import puppeteer from 'puppeteer-core';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import { forbidden } from './copy-hygiene-scan.mjs';

const out = '/tmp/colliers-overhaul-state/phase26-benchmarks';
mkdirSync(out, { recursive: true });
const save = (name, content) => writeFileSync(join(out, name), content);
const json = (name, data) => save(name, JSON.stringify(data, null, 2));
const load = createJiti(import.meta.url, { fsCache: false });
const { wysiwygPdf, findChrome } = await load.import('../../src/lib/pdf/wysiwygPdf.ts');
const excel = await load.import('../../src/lib/excel/index.ts');
const { designSpec, fontStack, fitsLayout, safeOfficeFonts } = await load.import('../../src/lib/shared-intelligence/design/spec.ts');
const { canvas, ink, accent, soft } = designSpec.themes['pine-editorial'];
const muted = '#485D55', rule = '#C8D8CE';
const source = join(out, '../phase08-evidence/research.md');
const research = readFileSync(source, 'utf8');
assert.match(research, /北京甲级写字楼市场 2026Q3/);
const markets = [...research.matchAll(/^\|\s*([^|\n]+?)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)%\s*\|/gm)]
  .map(([,name,rent,vacancy]) => ({ name, rent: Number(rent), vacancy: Number(vacancy) }));
const market = name => markets.find(row => row.name === name);
const [city, cbd, lize, wang, finance] = ['全市','CBD','丽泽','望京-酒仙桥','金融街'].map(market);
const [, absorption, supply] = research.match(/净吸纳([\d.]+)万平方米，新增供应约([\d.]+)万平方米/);
const shortlist = [cbd, wang, lize];
const area = 2000, months = 36;
const total = row => row.rent * area * months / 10000;
const saving = (total(cbd) - total(lize)).toFixed(1);
assert.equal(markets.length,10);
assert.equal(saving,'643.7');
const text = (x,y,w,label,opts={}) => ({ x,y,w,label,size:24,color:ink,...opts });
const rect = (x,y,w,h,color) => ({x,y,w,h,color});
const slides = [];
function page(kind,title,subtitle,body) {
  assert(fitsLayout(kind,title,[subtitle]), title);
  const marks = [
    text(78,62,1120,title,{size:42,bold:true}), text(80,140,1120,subtitle,{color:muted}),
    ...body, rect(80,624,1120,2,rule),
    text(80,642,850,'高力国际  /  北京甲级写字楼  ·  2026 年第三季度',{color:muted}),
    text(1080,642,120,String(slides.length+1).padStart(2,'0')+' / 08',{align:'right',color:muted}),
  ];
  slides.push({kind,marks});
}
function bars(rows, key, ceiling, format, focus) {
  const rowHeight = Math.floor(330 / rows.length);
  return rows.flatMap((row,i) => {
    const y = 232 + i*rowHeight, w = 760*row[key]/ceiling;
    const active = row.name === focus;
    return [
      text(80,y,204,row.name,{bold:active}),
      rect(296,y+6,w,24,active ? accent : '#91ADA0'),
      text(310+w,y,138,format(row[key]),{bold:active}),
    ];
  });
}
function rentSlide() {
  page('chart-insight','丽泽月租比 CBD 每平方米低 89.4 元','商圈平均租金  ·  元/平方米/月',
    bars([finance,cbd,city,wang,lize],'rent',365,n=>n.toFixed(2),'丽泽'));
}
function render(marks) {
  return '<section>'+marks.map(m => {
    const style = 'left:'+m.x+'px;top:'+m.y+'px;width:'+m.w+'px;';
    if (!m.label) return '<i style="'+style+'height:'+m.h+'px;background:'+m.color+'"></i>';
    return '<div style="'+style+'color:'+m.color+';text-align:'+(m.align || 'left')+';font-weight:'+(m.bold?600:400)+';font-size:'+m.size+'px">'+m.label+'</div>';
  }).join('')+'</section>';
}
const boardHtml = () => '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;padding:24px;display:grid;grid-template-columns:repeat(2,1280px);gap:24px;background:#D1DBD4;font-family:'+fontStack+'}section{position:relative;width:1280px;height:720px;background:'+canvas+'}section>*{position:absolute;white-space:nowrap;line-height:1.35}</style>'+slides.map(s=>render(s.marks)).join('');
async function preview(single=false) {
  const browser = await puppeteer.launch({executablePath:await findChrome(),headless:true,pipe:true,args:['--disable-background-networking']});
  try {
    const tab = await browser.newPage();
    await tab.setViewport({width:2632,height:3000,deviceScaleFactor:1.5});
    await tab.setContent(boardHtml());
    const violations = await tab.evaluate(async () => {
      await document.fonts.ready;
      return [...document.querySelectorAll('section')].flatMap((s,i)=>{
        const frame=s.getBoundingClientRect();
        const labels=[...s.querySelectorAll('div')];
        return [...s.children].flatMap(el=>{
          const b=el.getBoundingClientRect();
          const overlap=labels.some(other=>{
            if(el===other)return false;
            const a=other.getBoundingClientRect();
            return a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
          });
          return !b.width || !b.height || b.left<frame.left || b.top<frame.top || b.right>frame.right || b.bottom>frame.bottom
            || el.scrollWidth>el.clientWidth+1 || overlap ? [String(i+1)+' '+el.textContent] : [];
        });
      });
    });
    assert.deepEqual(violations,[]);
    if(!single) await tab.screenshot({path:join(out,'benchmark-deck-board.png'),fullPage:true});
    for(const [i,el] of (await tab.$$('section')).entries())
      await el.screenshot({path:join(out,single?'representative.png':'slide-'+(i+1)+'.png')});
  } finally { await browser.close(); }
}
if (process.argv.includes('--representative')) {
  rentSlide();
  await preview(true);
  process.exit(0);
}
function narrative(rows) {
  return rows.flatMap(([label,body],i) => [
    rect(80,222+i*120,1120,2,rule),
    text(80,254+i*120,280,label,{bold:true,color:accent}),
    text(365,254+i*120,834,body),
  ]);
}
function table(rows) {
  const xs = [80,334,562,835], ws = [245,190,232,365];
  return rows.flatMap((row,i)=>[rect(80,222+i*88,1120,2,rule), ...row.map((v,j) =>
    text(xs[j],248+i*88,ws[j],v,{align:j?'right':'left',bold:!i || i===3,color:i===3?accent:ink}))]);
}

page('cover','北京总部选址，先看丽泽和望京','三处备选商圈  ·  2,000 平方米办公室  ·  三年租期',[
  text(78,270,1030,'丽泽比 CBD 三年少付 '+saving+' 万元',{size:42,bold:true,color:accent}),
  text(80,364,1080,'丽泽的租金最低，望京可提供更多看房选择。'),
  text(80,424,1080,'保留 CBD 作为比较基准，核对核心客户的到访需求。'),
]);
page('executive-summary','新增供应超过净吸纳，先询价再定预算','北京甲级写字楼市场  ·  第三季度供需',narrative([
  ['新增供应约 '+supply+' 万㎡','新交付项目集中入市，询价时可以要求业主列出可选楼层。'],
  ['净吸纳 '+absorption+' 万㎡','需求增长尚未消化新增供应，两者相差约 '+(supply-absorption).toFixed(1)+' 万平方米。'],
  ['全市空置率 '+city.vacancy+'%','先确定可连续使用的楼层，再谈免租期和装修进场时间。'],
]));
rentSlide();
page('chart-insight','望京空置率较高，可多看几处备选房源','商圈空置率  ·  %',
  bars([wang,cbd,city,lize,finance],'vacancy',32,n=>n.toFixed(1)+'%','望京-酒仙桥'));
page('comparison','丽泽三年租金约 934 万元','2,000 ㎡ × 36 个月，不含物业费及装修',
  table([['商圈','月租金（元/㎡）','三年租金（万元）','比 CBD 少付（万元）'],
    ...shortlist.map(row=>[row.name,row.rent.toFixed(2),total(row).toFixed(1),row===cbd?'—':(total(cbd)-total(row)).toFixed(1)])]));
page('cost-model','望京与丽泽的租金差可用来衡量搬迁成本','以丽泽为基准  ·  三年租金差额',[
  text(80,233,1050,(total(wang)-total(lize)).toFixed(1)+' 万元',{size:42,bold:true,color:accent}),
  text(80,321,1100,'若选丽泽需要增加的装修、搬迁和班车费用超过这一金额，'),
  text(80,367,1100,'望京的三年总支出就可能更低。'),
  rect(80,467,1120,2,rule),
  text(80,510,1115,'下一轮请两地业主分别列明交付标准、免租期和物业费。',{bold:true}),
]);
page('key-points','首轮带看要确认三个问题','比较同一面积、相近交付日期的房源',narrative([
  ['丽泽','能否提供连续楼层？请业主带上平面图并标明可交付日期。'],
  ['望京-酒仙桥','能否保留现有装修？列出可复用的会议室和机电设备。'],
  ['CBD','客户来访是否依赖核心区？核对主要客户的实际通行时间。'],
]));
page('timeline','拿到书面报价后，再决定复看名单','建议首轮工作安排  ·  行政、财务与顾问共同确认',narrative([
  ['第 1 天　行政','确定员工通勤起点、客户到访频率与搬迁最晚日期。'],
  ['第 2 至 3 天　顾问','安排丽泽与望京实勘，同步取得 CBD 可比房源书面报价。'],
  ['第 4 天　财务','汇总租金、物业与一次性投入，选出两处总成本较低的房源。'],
]));

async function deck() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = '高力国际';
  pptx.title = '北京总部选址建议';
  pptx.theme = {headFontFace:designSpec.fonts[0],bodyFontFace:designSpec.fonts[0],lang:'zh-CN'};
  for (const {marks} of slides) {
    const slide=pptx.addSlide();
    slide.background={color:canvas.slice(1)};
    for (const m of marks) {
      const box={x:m.x/96,y:m.y/96,w:m.w/96,h:(m.h || m.size*1.4)/96};
      if (!m.label) slide.addShape(pptx.ShapeType.rect,{...box,fill:{color:m.color.slice(1)},line:{transparency:100}});
      else slide.addText(m.label,{...box,fontFace:designSpec.fonts[0],fontSize:m.size*.75,color:m.color.slice(1),
        bold:m.bold||false,align:m.align||'left',margin:0,wrap:false,valign:'middle',paraSpaceAfter:0,paraSpaceBefore:0});
    }
  }
  const zip = await JSZip.loadAsync(await pptx.write({outputType:'nodebuffer'}));
  // PptxGenJS ships a multilingual Office default theme. Restrict every XML font reference.
  const fonts = new Set(designSpec.fonts);
  for (const entry of zip.file(/^ppt\/.*\.xml$/)) {
    const xml = await entry.async('string');
    const normalized = safeOfficeFonts(xml);
    if (normalized!==xml) zip.file(entry.name,normalized);
  }
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  save('benchmark-deck.pptx',bytes);
  const file=await JSZip.loadAsync(readFileSync(join(out,'benchmark-deck.pptx')),{checkCRC32:true});
  const pages=file.file(/^ppt\/slides\/slide\d+\.xml$/);
  assert.equal(pages.length,8);
  const used=new Set(), counts=[];
  for (const entry of file.file(/^ppt\/.*\.xml$/)) {
    const xml=await entry.async('string');
    for (const [,font] of xml.matchAll(/typeface="([^"]*)"/g)) { assert(fonts.has(font),font); used.add(font); }
    if(!pages.includes(entry))continue;
    const runs=[...xml.matchAll(/<a:t>([^<]+)<\/a:t>/g)].map(m=>m[1].trim());
    assert.doesNotMatch(runs.join('\n'),forbidden);
    assert(runs.length>=7 && runs.join('').length>70,entry.name);
    const index=Number(entry.name.match(/slide(\d+)/)[1])-1;
    assert.deepEqual(runs,slides[index].marks.filter(m=>m.label).map(m=>m.label));
    counts.push(runs.length);
  }
  assert(used.size>0);
  json('pptx-check.json',{pages:counts.length, textRuns:counts, fonts:[...used],theme:'pine-editorial',reserve:designSpec.reserve,forbidden:0,overflow:0});
}
async function brief() {
  const html = '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:18px/1.62 '+fontStack+';color:'+ink+';background:'+canvas+'}main{padding:16mm 17mm;height:296mm}header,footer,.bar{display:flex;align-items:center;justify-content:space-between}header{font-weight:600;color:'+accent+';border-bottom:2px solid '+accent+';padding-bottom:14px}h1{font-size:34px;line-height:1.3;margin:40px 0 16px}h2{font-size:20px;color:'+accent+';margin:35px 0 12px}p{margin:10px 0}table{width:100%;border-collapse:collapse;text-align:right;font-variant-numeric:tabular-nums}th,td{padding:10px 0;border-bottom:1px solid '+rule+'}th:first-child,td:first-child{text-align:left}tr:last-child td{color:'+accent+';font-weight:600}.bar{height:40px}.bar b{width:145px;font-weight:400}.bar i{height:18px;margin-right:auto}.bar span{width:100px;text-align:right}footer{border-top:1px solid '+rule+';padding-top:15px;margin-top:40px;color:'+muted+';font-size:16px}</style>'+
    '<main><header><span>Colliers　高力国际</span><span>北京办公楼市场　2026 年第三季度</span></header>'+
    '<h1>总部选址建议先看丽泽和望京</h1><p>北京甲级写字楼本季新增供应约 '+supply+' 万平方米，净吸纳 '+absorption+' 万平方米，全市空置率为 '+city.vacancy+'%。丽泽租金更低，望京的备选空间更充足。</p>'+
    '<h2>商圈平均租金　元/平方米/月</h2>'+[cbd,city,wang,lize].map(row=>'<div class="bar"><b>'+row.name+'</b><i style="background:'+(row===lize?accent:'#91ADA0')+';width:'+row.rent*1.85+'px"></i><span>'+row.rent.toFixed(2)+'</span></div>').join('')+
    '<h2>三年租金测算　按 2,000 平方米、36 个月计算</h2><table><tr><th>商圈</th><th>空置率</th><th>租金总额（万元）</th><th>比 CBD 少付（万元）</th></tr>'+
    shortlist.map(row=>'<tr><td>'+row.name+'</td><td>'+row.vacancy+'%</td><td>'+total(row).toFixed(1)+'</td><td>'+(row===cbd?'—':(total(cbd)-total(row)).toFixed(1))+'</td></tr>').join('')+
    '</table><h2>先核对交付条件，再确定复看名单</h2><p>按商圈均租计算，丽泽比 CBD 少付 '+saving+' 万元，比望京少付 '+(total(wang)-total(lize)).toFixed(1)+' 万元。若搬到丽泽增加的装修和通勤成本超过后一项差额，望京可能更合算。</p>'+
    '<p>请业主提供平面图，并在报价中写明免租期、物业费和进场日期。</p><footer><span>数据来源　高力国际北京甲级写字楼市场研究，2026 年第三季度</span><span>01</span></footer></main>';
  const bytes=await wysiwygPdf(html,{adapter:'local_chrome'});
  save('benchmark-brief.pdf',bytes);
  const doc=await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(),1);
  const {width,height}=doc.getPage(0).getSize();
  assert(Math.abs(width-595)<2 && Math.abs(height-842)<2);
  const file=join(out,'benchmark-brief.pdf');
  const copy=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
  assert.match(copy,/数据来源/); assert(copy.includes(saving)); assert.doesNotMatch(copy,forbidden);
  execFileSync('pdftoppm',['-r','180','-png','-singlefile',file,join(out,'benchmark-brief-page1')]);
  json('pdf-check.json',{pages:1,width,height,bytes:bytes.length});
}

async function comparison() {
  const {createWorkbook,addSheet,writeFormulaCell,safeDivideFormula,safeDifferenceFormula,
    safePercentChangeFormula,safeWeightedAverageFormula,formats,workbookBytes} = excel;
  const book=createWorkbook();
  const sheet=addSheet(book,'商圈租金比较',[
    ['北京总部选址　｜　三年租金比较'],
    ['高力国际　2026 年第三季度商圈均租，面积与租期为测算假设。金额未计物业费、免租期及装修。'],
    ['商圈','空置率','租金（元/㎡/月）','面积（㎡）','租期（月）','租金总额（万元）','较 CBD 节省（万元）','较 CBD 租金差幅'],
    ...shortlist.map(row=>[row.name,row.vacancy/100,row.rent,area,months,null,null,null]),
  ],{roles:{1:'title',2:'note'},headerRow:3,freezeRows:3,freezeColumns:1,widths:[22,14,22,15,15,24,26,22],
    formats:{2:formats.percent,3:formats.currency,4:formats.integer,5:formats.integer,6:formats.currency,7:formats.currency,8:formats.percent}});
  for(const n of [1,2])sheet.mergeCells('A'+n+':H'+n);
  for(const [i,row] of shortlist.entries()) {
    const r=i+4;
    const cost='IFERROR(IF(AND(ISNUMBER(C'+r+'),ISNUMBER(D'+r+'),D'+r+'>0,ISNUMBER(E'+r+'),E'+r+'>0),C'+r+'*D'+r+'*E'+r+'/10000,""),"")';
    writeFormulaCell(sheet.getCell('F'+r),cost,total(row),formats.currency);
    writeFormulaCell(sheet.getCell('G'+r),safeDifferenceFormula('$F$4','F'+r),total(cbd)-total(row),formats.currency);
    writeFormulaCell(sheet.getCell('H'+r),safePercentChangeFormula('C'+r,'$C$4'),row.rent/cbd.rent-1,formats.percent);
  }
  sheet.eachRow((row,i)=>{
    row.height=i===1?46:38;
    row.eachCell({includeEmpty:true},c=>{
      c.font={...c.font,size:i===1?16:12,color:{argb:'FF'+(i===6?accent:ink).slice(1)},bold:i===1||i===3||i===6};
      c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF'+(i===3?soft:canvas).slice(1)}};
    });
  });
  sheet.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:1};
  // Exercise missing values without inserting fake candidate properties in the comparison.
  const guardSheet=addSheet(book,'计算校验',[
    ['月租金','面积','月租单价','加权均租'],
    [20000,100,null,null],[18000,0,null,null],[null,50,null,null],[20000,null,null,null],
  ]);
  guardSheet.state='hidden';
  for(const r of [2,3,4,5]) writeFormulaCell(guardSheet.getCell('C'+r),safeDivideFormula('A'+r,'B'+r),r===2?200:null,formats.currency);
  writeFormulaCell(guardSheet.getCell('D2'),safeWeightedAverageFormula('C2:C5','B2:B5'),200,formats.currency);
  writeFormulaCell(guardSheet.getCell('D3'),safeWeightedAverageFormula('C3:C5','B3:B5'),null,formats.currency);
  const bytes=await workbookBytes(book);
  save('benchmark-comparison.xlsx',bytes);
  const check=new ExcelJS.Workbook();
  await check.xlsx.readFile(join(out,'benchmark-comparison.xlsx'));
  const [main,edge]=check.worksheets;
  const zip=await JSZip.loadAsync(bytes,{checkCRC32:true});
  const checks=[];
  for (const [index,ws] of [main,edge].entries()) {
    const xml=await zip.file('xl/worksheets/sheet'+(index+1)+'.xml').async('string');
    assert.doesNotMatch(xml,/#DIV\/0!|#VALUE!|#REF!|#N\/A|_xlfn|t="e"/);
    for (const [,addr,body] of xml.replace(/<c [^>]*\/>/g,"").matchAll(/<c r="([A-Z]+\d+)"[^>]*>([^]*?)<\/c>/g)) {
      if(!body.includes('<f>')) continue;
      const c=ws.getCell(addr);
      assert(c.formula?.startsWith('IFERROR(IF('),addr);
      assert.match(c.formula,/ISNUMBER/);
      assert.match(body,/<v(?:\/>|>[^<]*<\/v>)/);
      const r=c.row;
      const read=(col,n=r)=>ws.getCell(col+n).value;
      let expected;
      if(index===0){
        const subtotal=n=>read('C',n)*read('D',n)*read('E',n)/10000;
        expected=addr[0]==='F'?subtotal(r):addr[0]==='G'?subtotal(4)-subtotal(r):(read('C')-read('C',4))/read('C',4);
        if(addr[0]==='F')assert(c.formula.includes('C'+r+'*D'+r+'*E'+r+'/10000'));
        if(addr[0]==='G')assert(c.formula.includes('($F$4)-(F'+r+')'));
        if(addr[0]==='H')assert(c.formula.includes('(C'+r+')-($C$4)'));
      } else {
        const valid=n=>typeof read('A',n)==='number' && read('B',n)>0;
        if(addr[0]==='C') {
          assert(c.formula.includes('(B'+r+')<>0'));
          expected=valid(r)?read('A')/read('B'):null;
        } else {
          assert(c.formula.includes('SUMPRODUCT(--ISNUMBER(C'+r+':C5),B'+r+':B5)'));
          const rows=[2,3,4,5].filter(n=>n>=r && valid(n));
          const sum=col=>rows.reduce((v,n)=>v+read(col,n),0);
          expected=rows.length?sum('A')/sum('B'):null;
        }
      }
      if(expected===null)assert(c.result==null||c.result==='',addr);
      else assert(typeof c.result==='number' && Math.abs(c.result-expected)<1e-8,addr);
      checks.push({sheet:ws.name,addr,expected,cache:c.result??'',formula:c.formula});
    }
  }
  assert.equal(checks.length,15);
  json('excel-check.json',{pass:true,formulas:checks.length,zeroArea:edge.getCell('B3').value,emptyInputs:['A4','B5'],checks});
}

await comparison();
await brief();
await preview();
await deck();
console.log('通过：A4 简报、15 项 Excel 公式与缓存、8 页 PPTX 字体和内容、Chrome 版面。');

