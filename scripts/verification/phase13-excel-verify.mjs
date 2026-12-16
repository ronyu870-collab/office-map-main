// Run from the repository root. Only synthetic data is used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createJiti } from 'jiti';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';

const out = '/tmp/colliers-overhaul-state/phase13-evidence';
mkdirSync(out,{recursive:true});
const jiti = createJiti(import.meta.url,{alias:{'@':process.cwd()}});
const load = name => jiti(resolve('src/components/admin/quarterly-report/'+name+'.ts'));
const {buildReport,futureRows} = load('model');
const {reportBytes,futureSupplyBytes} = load('workbook');
const period = {year:2026,quarter:4}, capturedAt = '2026-12-15T00:00:00Z';
const buildings = [
  ['微空置楼','P','CBD',2,2000,10,0.5,250],['正常楼','A','CBD',1,1000,125,12.5,200],
  ['零面积楼','B','金融街',1,0,0,0,900],['缺失数字楼','BP','上地',1,null,null,null,null],
  ['部分缺失楼','A','金融街',1,3000,0,0,null],['上季独有楼','BP','上地',2,2500,0,0,150],
].map(([name,grade,submarket,sort_order,total_area,vacant_area,vacancy_rate,net_effective_rent],i)=>({
  name,id:String(i),grade,submarket,sort_order,total_area,vacant_area,vacancy_rate,net_effective_rent,
}));
const submissions = buildings.slice(0,5).map((b,i)=>({...b,building_id:b.id,record_year:period.year,record_quarter:4,
  created_at:capturedAt,asking_rent:b.net_effective_rent==null?null:320+i*3,owner:'合成业主',owner_user_name:'项目负责人'}));
const previousMetrics = [buildings[0],buildings[1],buildings[5]].map(b=>({...b,building_id:b.id,record_year:period.year,
  record_quarter:3,created_at:capturedAt,vacancy_rate:b.vacancy_rate/100,net_effective_rent:180}));
const stock = await reportBytes(buildReport({period,capturedAt,buildings,submissions,previousMetrics,users:[]}));
const projects = buildings.map((p,i)=>({...p,name:'供应项目'+p.name,launch_year:'2027',launch_quarter:String(i%4+1)}));
const supplied = submissions.map(s=>({...s,future_supply_id:s.building_id}));
const rows = futureRows(period,projects,supplied,[],[]);
const future = await futureSupplyBytes({period,capturedAt,rows,submissions:supplied});

// Independent parser for this export's classic Excel subset. Resolve references
// recursively from raw input cells only. Never read the producer's cached result.
function recalculate(book) {
  const visited = new Set(), memo = new Map();
  function read(sheet,address) {
    const cell = sheet.getCell(address);
    if (!cell.formula) return cell.value;
    const key = sheet.name+'!'+address;
    if (memo.has(key)) return memo.get(key);
    assert(!visited.has(key),'cycle '+key);
    visited.add(key);
    const tokens = cell.formula.match(/(?:'[^']+'!)?[A-Z]+\d+(?::[A-Z]+\d+)?|[A-Z]+|\d+(?:\.\d+)?|"[^"]*"|<>|>=|<=|[(),+*/=<>-]/g);
    assert.equal(tokens.join(''),cell.formula,key);
    let i = 0;
    const take = expected => assert.equal(tokens[i++],expected,key);
    function atom() {
      const token = tokens[i++];
      if (token==='(') {const result=expression(); take(')');return result;}
      if (/^\d/.test(token)) return Number(token);
      if (token.startsWith('"')) return token.slice(1,-1);
      const ref = token.match(/^(?:'([^']+)'!)?([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
      if (ref) {
        const target = ref[1]?book.getWorksheet(ref[1]):sheet;
        assert(target && Number(ref[3])<=target.rowCount,key+' invalid reference '+token);
        if (!ref[4]) return read(target,ref[2]+ref[3]);
        assert.equal(ref[2],ref[4]);
        return Array.from({length:Number(ref[5])-Number(ref[3])+1},(_,j)=>read(target,ref[2]+(Number(ref[3])+j)));
      }
      take('(');
      const values=[expression()];
      while (tokens[i]===',') {i++;values.push(expression());}
      take(')');
      const [a,b,c]=values;
      switch (token) {
        case 'IFERROR':return typeof a==='number' && !Number.isFinite(a)?b:a;
        case 'IF':return a?b:c;
        case 'AND':return values.every(Boolean);
        case 'ISNUMBER':return Number.isFinite(a);
        case 'SUM':return a.filter(Number.isFinite).reduce((s,x)=>s+x,0);
        case 'SUMIF':assert.equal(b,'>0');return a.filter(x=>Number.isFinite(x)&&x>0).reduce((s,x)=>s+x,0);
        case 'SUMPRODUCT':assert.equal(a.length,b.length);return a.reduce((s,x,j)=>s+(Number.isFinite(x)&&Number.isFinite(b[j])?x*b[j]:0),0);
        default:throw new Error(key+' unknown function '+token);
      }
    }
    function expression(level=0) {
      const precedence = {'<>':1,'>':1,'>=':1,'<=':1,'+':2,'-':2,'*':3,'/':3};
      let a=atom();
      while (precedence[tokens[i]]>level) {
        const op=tokens[i++], b=expression(precedence[op]);
        switch(op) {
          case '<>':a=a!==b;break;
          case '>':a=a>b;break;
          case '>=':a=a>=b;break;
          case '<=':a=a<=b;break;
          case '+':a+=b;break;
          case '-':a-=b;break;
          case '*':a*=b;break;
          case '/':a/=b;break;
        }
      }
      return a;
    }
    const result=expression();
    assert.equal(i,tokens.length,key);
    visited.delete(key);memo.set(key,result);return result;
  }
  return read;
}
const libreOffice = ['/Applications/LibreOffice.app/Contents/MacOS/soffice',...process.env.PATH.split(':').flatMap(p=>[join(p,'soffice'),join(p,'libreoffice')])].find(p=>existsSync(p));
const result = {libreOffice:libreOffice?'available':'not installed',files:[]};
const forbidden = /#(?:DIV\/0!|VALUE!|NAME\?|REF!|N\/A|NUM!|NULL!)|_xl(?:fn|ws)\./i;
async function verify(name,bytes,blanks) {
  const file=join(out,name);
  writeFileSync(file,bytes);
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(readFileSync(file));
  const recalc=recalculate(book),zip=await JSZip.loadAsync(bytes);
  const checks = {name,formulas:0,blankResults:0,blankInputs:0,sheets:[],mismatches:0};
  let libre;
  if (libreOffice) {
    const converted=join(out,'recalculated');
    mkdirSync(converted,{recursive:true});
    execFileSync(libreOffice,['--headless','-env:UserInstallation='+pathToFileURL(join(out,'lo-profile')).href,'--convert-to','xlsx','--outdir',converted,file]);
    libre=new ExcelJS.Workbook();
    await libre.xlsx.readFile(join(converted,name));
  }
  for (const sheet of book.worksheets) {
    const xml = await zip.file('xl/worksheets/sheet'+sheet.id+'.xml').async('string');
    assert.doesNotMatch(xml,forbidden);
    const doc = new JSDOM(xml,{contentType:'text/xml'}).window.document;
    const byAddress = new Map([...doc.querySelectorAll('c')].map(node=>[node.getAttribute('r'),node]));
    let count=0;
    sheet.eachRow(row=>row.eachCell(cell=>{
      const key=sheet.name+'!'+cell.address;
      if (!cell.formula) {assert.doesNotMatch(cell.text,forbidden);return;}
      const node=byAddress.get(cell.address);
      assert.equal(node.querySelector('f')?.textContent,cell.formula,key);
      assert.match(cell.formula,/^IFERROR\(/);
      const cache=node.querySelector('v');
      assert(cache,key+' no <v>');
      const numeric=cache.textContent===''?'':Number(cache.textContent);
      const calculated=recalc(sheet,cell.address);
      assert.equal(calculated,numeric,key);
      assert.equal(cell.result??'',numeric,key+' ExcelJS');
      if (libre) {
        const actual=libre.getWorksheet(sheet.name).getCell(cell.address).result??'';
        assert(actual===numeric || (typeof actual==='number' && typeof numeric==='number' && Math.abs(actual-numeric)<1e-10),key+' LibreOffice');
      }
      if (numeric==='') checks.blankResults++;
      count++;
    }));
    assert.equal(doc.querySelectorAll('f').length,count);
    for (const address of blanks[sheet.name]??[]) {
      assert.equal(sheet.getCell(address).value,null,sheet.name+'!'+address);
      assert(!byAddress.get(address)?.querySelector('v,f,is'));
      checks.blankInputs++;
    }
    checks.formulas+=count;checks.sheets.push({name:sheet.name,formulas:count});
  }
  assert(checks.formulas>0 && checks.blankInputs>0 && checks.blankResults>0);
  result.files.push(checks);
  return book;
}
const a=await verify('stock-quarterly-sample.xlsx',stock,{'02 本季最新':['D9','E9','I9','J9','I7'],'03 原始记录':['D9','K9']});
assert.equal(a.getWorksheet(2).getCell('K6').result,0.005);
assert.equal(a.getWorksheet(2).getCell('K5').result,0.125);
assert.equal(a.getWorksheet(4).getCell('K7').result,6000);
assert.equal(a.getWorksheet(4).getCell('E7').result,700000/3000);
assert.equal(a.getWorksheet(4).getCell('H7').result,135/6000);
assert.deepEqual([5,6,7,8,9].map(i=>a.getWorksheet(2).getCell('R'+i).value),[1,2,1,1,1]);
const b=await verify('future-supply-sample.xlsx',future,{'未来供应':['F8','G8','H8','G9','H9']});
assert.equal(b.getWorksheet(1).getCell('C4').result,8500);
assert.equal(b.getWorksheet(1).getCell('E4').result,700000/3000);
assert.equal(b.getWorksheet(2).getCell('K9').value,'未提交');
result.passed=true;
writeFileSync(join(out,'excel-verify.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
