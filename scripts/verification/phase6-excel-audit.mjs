// Run with node scripts/verification/phase6-excel-audit.mjs from the application root.
// The evaluator reads only source cells. It never uses caches as formula inputs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { comparison, plan, leasePage } from './phase6-fixtures.mjs';

const load = createRequire(resolve('package.json'));
const { createJiti } = load('jiti');
const { JSDOM } = load('jsdom');
const JSZip = load('jszip');
const jiti = createJiti(import.meta.url, { alias: { '@':process.cwd() } });
const { workbookBytes, assertWpsCompatibleFormula } = jiti(resolve('src/lib/excel/index.ts'));
const { buildCompareWorkbook } = jiti(resolve('src/lib/compare/exportCompareExcel.ts'));
const { buildLeaseExpiryWorkbook } = jiti(resolve('src/lib/leaseExpiry/exportLeaseExpiryExcel.ts'));
const { buildStackingWorkbook } = jiti(resolve('src/components/stacking-plan/stackingPlanExcel.ts'));
const out = '/tmp/colliers-overhaul-state/phase6-evidence';
mkdirSync(out,{recursive:true});
const errors = /#(?:DIV\/0!|VALUE!|N\/A|NAME\?|REF!|NUM!|NULL!)|_xl(?:fn|ws)\./i;
const sum = numbers => numbers.filter(Number.isFinite).reduce((a,b)=>a+b,0);
const match = (v,criterion) => criterion === '>0' ? Number.isFinite(v) && v > 0 : v === criterion;

function evaluator(book) {
  const memo = new Map(), visiting = new Set();
  function read(sheet,address) {
    const key = sheet.name+'!'+address;
    if(memo.has(key))return memo.get(key);
    const cell = sheet.getCell(address);
    if(!cell.formula)return cell.value;
    assert(!visiting.has(key),'Circular reference '+key);
    visiting.add(key);
    const tokens = cell.formula.match(/(?:'[^']+'!)?[A-Z]+\d+(?::[A-Z]+\d+)?|[A-Z]+|\d+(?:\.\d+)?|"[^"]*"|<>|>=|<=|[(),+*/=<>-]/g);
    assert.equal(tokens.join(''),cell.formula,key);
    let i = 0;
    const take = t=>assert.equal(tokens[i++],t,key);
    function atom() {
      const token = tokens[i++];
      if(token==='('){const x=expr();take(')');return x;}
      if(token==='-'){const x=atom();return Array.isArray(x)?x.map(n=>-n):-x;}
      if(/^\d/.test(token))return Number(token);
      if(token.startsWith('"'))return token.slice(1,-1);
      const ref = token.match(/^(?:'([^']+)'!)?([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
      if(ref){
        const target = ref[1]?book.getWorksheet(ref[1]):sheet;
        assert(target&&Number(ref[3])<=target.rowCount,key);
        if(!ref[4])return read(target,ref[2]+ref[3]);
        const first=target.getCell(ref[2]+ref[3]),last=target.getCell(ref[4]+ref[5]);
        assert(first.row===last.row||first.col===last.col,key);
        const result=[];
        for(let r=first.row;r<=last.row;r++)for(let c=first.col;c<=last.col;c++)result.push(read(target,target.getCell(r,c).address));
        return result;
      }
      take('(');
      const args=[expr()];
      while(tokens[i]===','){i++;args.push(expr());}
      take(')');
      const [a,b,c,d]=args;
      const numbers=args.flat().filter(Number.isFinite);
      switch(token){
        case 'IFERROR':return typeof a==='number'&&!Number.isFinite(a)?b:a;
        case 'IF':return a?b:c;
        case 'AND':return args.every(Boolean);
        case 'OR':return args.some(Boolean);
        case 'ISNUMBER':return Array.isArray(a)?a.map(Number.isFinite):Number.isFinite(a);
        case 'COUNT':return numbers.length;
        case 'COUNTA':return args.flat().filter(x=>x!=null).length;
        case 'SUM':return sum(numbers);
        case 'MIN':return Math.min(...numbers);
        case 'MAX':return Math.max(...numbers);
        case 'AVERAGE':return sum(numbers)/numbers.length;
        case 'COUNTIF':return a.filter(x=>match(x,b)).length;
        case 'COUNTIFS':return a.filter((x,j)=>match(x,b)&&match(c[j],d)).length;
        case 'SUMIF':return sum(c.filter((_,j)=>match(a[j],b)));
        case 'SUMPRODUCT':return sum(a.map((v,j)=>Number.isFinite(v)&&Number.isFinite(b[j])?v*b[j]:0));
        default:throw Error('Unexpected function '+token+' at '+key);
      }
    }
    function expr(level=0) {
      const prec={'<>':1,'=':1,'>':1,'+':2,'-':2,'*':3,'/':3};
      let a=atom();
      while(prec[tokens[i]]>level){
        const op=tokens[i++],b=expr(prec[op]);
        switch(op){
          case '<>':a=a!==b;break;
          case '=':a=a===b;break;
          case '>':a=a>b;break;
          case '+':a+=b;break;
          case '-':a-=b;break;
          case '*':a*=b;break;
          case '/':a/=b;break;
        }
      }
      return a;
    }
    const result=expr();
    assert.equal(i,tokens.length,key);
    visiting.delete(key);
    memo.set(key,result);
    return result;
  }
  return read;
}

async function audit(name,workbook,blanks,emptyCaches={}) {
  const path=join(out,name);
  const bytes=await workbookBytes(workbook);
  if(name)writeFileSync(path,bytes);
  const input=name?readFileSync(path):bytes;
  const zip=await JSZip.loadAsync(input),book=new (load('exceljs').Workbook)();
  await book.xlsx.load(input);
  const calc=evaluator(book);
  const result={name,sheets:[],formulas:0,caches:0,recalculated:0,blankResults:0,blankInputs:0};
  for(const sheet of book.worksheets){
    const xml=await zip.file('xl/worksheets/sheet'+sheet.id+'.xml').async('string');
    assert.doesNotMatch(xml,errors);
    const dom=new JSDOM(xml,{contentType:'text/xml'});
    const doc=dom.window.document;
    const cells=new Map([...doc.querySelectorAll('c')].map(node=>[node.getAttribute('r'),node]));
    let count=0;
    sheet.eachRow(row=>row.eachCell(cell=>{
      const key=sheet.name+'!'+cell.address;
      if(!cell.formula){assert.doesNotMatch(String(cell.value??""),errors);return;}
      const node=cells.get(cell.address);
      assert.equal(node.querySelector('f')?.textContent,cell.formula,key);
      assert.match(cell.formula,/^IFERROR\(/);
      assertWpsCompatibleFormula(cell.formula);
      const cache=node.querySelector('v');
      assert(cache,key+' absent cache');
      result.caches++;
      const value=cache.textContent===''?'':Number(cache.textContent);
      const expected=calc(sheet,cell.address);
      assert(value===expected||(typeof value==='number'&&typeof expected==='number'&&Math.abs(value-expected)<1e-9),
        key+' expected '+expected+' but got '+value);
      assert.equal(cell.result??'',value,key+' ExcelJS');
      if(value===''){result.blankResults++;assert.equal(node.getAttribute('t'),'str',key);}
      result.recalculated++;
      count++;
    }));
    assert.equal(doc.querySelectorAll('f').length,count);
    assert.equal(doc.querySelectorAll('c[t="e"]').length,0);
    for(const address of blanks[sheet.name]??[]){
      assert.equal(sheet.getCell(address).value,null,sheet.name+'!'+address);
      assert(!cells.get(address)?.querySelector('v,f,is'));
      result.blankInputs++;
    }
    for(const address of emptyCaches[sheet.name]??[]){
      assert.equal(cells.get(address)?.querySelector('v')?.textContent,'',sheet.name+'!'+address);
    }
    result.formulas+=count;
    result.sheets.push({name:sheet.name,formulas:count});
    dom.window.close();
  }
  assert(result.formulas>0);
  return result;
}

const stacked=structuredClone(plan);
stacked.floors[1].floor_area_sqm=null;
stacked.floors[2].floor_area_sqm=0;
stacked.spaces[6].area_sqm=null;
stacked.spaces[0].lease_steps=[{start:'2025-01-01',end:'2027-12-31',face_rent_monthly:225}];
const input={...stacked,projectName:plan.building.name,sourceDate:'2026-12-01',sourceTitle:'慧谷中心租赁清单',
  originalArchived:false,scope:'all',filter:'all',search:''};
const compare=buildCompareWorkbook(comparison.buildings.slice(0,4).map((b,i)=>({
  name:b.name,metricPeriod:'2026 Q3',values:{...b,...comparison.brochures[i],...b.building_metrics[0],
    vacancy_rate:b.building_metrics[0].vacancy_rate*100},
})));
const feeRow=compare.worksheets[0].getColumn(1).values.findIndex(v=>String(v).startsWith('物业费'));
assert(feeRow>0);
const page=structuredClone(leasePage);
page.items[3].details.area_sqm=0;
page.items[4].details.area_sqm=null;
const files=[
  await audit('stacking-plan-summary.xlsx',buildStackingWorkbook(input),{'楼层汇总':['G3'],'空间租赁明细':['I8']},{'楼层汇总':['P3','P4','P5']}),
  await audit('building-compare.xlsx',compare,{'楼宇对比':['D'+feeRow]},{'楼宇对比':['J'+feeRow]}),
  await audit('lease-expiry-leads.xlsx',buildLeaseExpiryWorkbook(page),{'到期线索':['D6','C7','C8']}),
];
const zeroWeights=await audit('',buildLeaseExpiryWorkbook({...page,items:page.items.slice(3)}),{'到期线索':['C4','C5']},{'到期线索':['C8','D8']});
const filtered=await audit('',buildStackingWorkbook({...input,scope:'visible',filter:'vacant'}),{});
const report={passed:true,fixture:'synthetic',verification:'ExcelJS readback, OOXML caches, independent calculation and classic Excel/WPS function validation',
  files,zeroWeights,filtered,errors:[]};
writeFileSync(join(out,'phase6-excel-audit.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
