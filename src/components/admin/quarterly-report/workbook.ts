import { addSheet, createWorkbook, formats, safeDifferenceFormula, safePercentChangeFormula, safeDivideFormula,
  workbookBytes, writeFormulaCell, type ExcelRow, type RowRole, type Worksheet } from '@/src/lib/excel';
import { baselineGrade, gradeGroups, gradeLabels } from '@/src/lib/buildings/baselineSort';
import { difference, finite, METHOD_NOTE, periodLabel, rateChange, snapshotLabel, type Detail, type Period, type Report, type SupplyRow, type SupplySubmission } from './model';

const CHANGE = '+0.0%;-0.0%;0.0%';
const PP = '+0.0" pp";-0.0" pp";0.0" pp"';
const comparisonFormats = { 4: formats.decimal, 5: formats.decimal, 6: CHANGE, 7: formats.percent,
  8: formats.percent, 9: PP, 10: formats.decimal, 11: formats.decimal, 12: formats.decimal };
const detailFormats = { 4: formats.decimal, 5: formats.decimal, 6: formats.decimal, 7: formats.decimal,
  8: formats.decimal, 9: formats.decimal, 10: formats.decimal, 11: formats.percent };

function submittedAt(iso: string) {
  const fraction = iso.match(/:\d{2}\.(\d+)/)?.[1];
  return snapshotLabel(iso) + (fraction ? '.' + fraction : '');
}

function sequence(rows: {grade:string|null;submarket:string|null}[]) {
  let number = 0;
  return rows.map((r,i) => {
    const last = rows[i-1];
    if (!last || baselineGrade(r.grade) !== baselineGrade(last.grade) || r.submarket?.trim() !== last.submarket?.trim()) number = 0;
    return ++number;
  });
}

const guard = (test: string, expression: string) => 'IFERROR(IF(' + test + ',' + expression + ',""),"")';
const positive = (ref: string) => 'AND(ISNUMBER(' + ref + '),' + ref + '>0)';
function weight(sheet: Worksheet, n: number, col: string, area: string, metric: string, value: number|null, allowZero = false) {
  const valid = allowZero ? 'ISNUMBER(' + metric + n + ')' : positive(metric + n);
  writeFormulaCell(sheet.getCell(col + n), guard('AND(' + positive(area + n) + ',' + valid + ')',area + n),value);
}

function writeChanges(sheet: Worksheet, n: number, values: ExcelRow, area: boolean) {
  const cached = (i: number) => typeof values[i] === 'number' ? values[i] : null;
  writeFormulaCell(sheet.getCell(n, 6), safePercentChangeFormula('E' + n, 'D' + n), cached(5), CHANGE);
  writeFormulaCell(sheet.getCell(n, 9), safeDifferenceFormula('H' + n, 'G' + n, 100), cached(8), PP);
  if (area) writeFormulaCell(sheet.getCell(n, 12), safeDifferenceFormula('K' + n, 'J' + n), cached(11), formats.decimal);
}

function writeVacancy(sheet: Worksheet, n: number, cached: number|null) {
  const area = 'D'+n, vacant = 'J'+n;
  const valid = 'AND(' + positive(area) + ',ISNUMBER(' + vacant + '),' + vacant + '>=0,' + vacant + '<=' + area + ')';
  writeFormulaCell(sheet.getCell('K'+n),guard(valid,vacant+'/'+area),cached,formats.percent);
}

// Only contiguous baseline groups are passed here. Weight columns exclude missing
// observations independently so a missing rent never removes a valid vacancy.
function summary(sheet: Worksheet, n: number, source: string, start: number, areas: (number|null)[],
  areaColumns: [string,string], metrics: [string,string,string,number|null,string][]) {
  if (!areas.length) return;
  const range = (col: string) => "'" + source + "'!" + col + start + ':' + col + (start + areas.length - 1);
  const total = areas.reduce<number>((a,v) => a + (v ?? 0),0);
  const sum = 'SUMIF(' + range(areaColumns[0]) + ',">0")';
  writeFormulaCell(sheet.getCell(areaColumns[1]+n),guard(sum+'>0',sum),total || null,formats.integer);
  for (const [column,metric,weights,cached,format] of metrics) {
    const numerator = 'SUMPRODUCT(' + range(metric) + ',' + range(weights) + ')';
    writeFormulaCell(sheet.getCell(column+n),safeDivideFormula(numerator,'SUM('+range(weights)+')'),cached,format);
  }
}

export function buildWorkbook(report: Report) {
  const workbook = createWorkbook();
  const currentLabel = periodLabel(report.period), previousLabel = periodLabel(report.previous);
  const subtitle = '截至 ' + snapshotLabel(report.capturedAt) + '（北京时间）';
  const add = (name: string, title: string, headers: string[], data: ExcelRow[], widths: number[], comparison = false) => {
    const sheet = addSheet(workbook, name, [[title], [subtitle], [], headers, ...data], {
      roles: { 1: 'title', 2: 'note' }, widths, headerRow: 4, freezeColumns: 1,
      autoFilter: true, formats: comparison ? comparisonFormats : detailFormats,
    });
    for (const r of [1, 2]) sheet.mergeCells(r, 1, r, headers.length);
    return sheet;
  };
  const numbers = sequence(report.latest);
  const compareRows = report.latest.map((d,i) => {
    const c = d.values, p = d.previousValues;
    const change = difference(c.vacancy,p.vacancy);
    return [d.name, d.category, d.submarket, p.rent, c.rent, rateChange(c.rent,p.rent), p.vacancy, c.vacancy,
      change === null ? null : change*100, p.vacant, c.vacant, difference(c.vacant,p.vacant), numbers[i],
      [...d.checks,...(!d.previous ? ['上季无记录'] : p.issues.map(s=>'上季'+s))].join('；')];
  });
  const compare = add('01 季度环比',currentLabel + ' · 逐栋季度环比（租金元/㎡/月，面积㎡）',
    ['项目名称','类型','商圈',previousLabel+'净有效租金',currentLabel+'净有效租金','租金环比',previousLabel+'空置率',currentLabel+'空置率',
      '空置率变化',previousLabel+'空置面积',currentLabel+'空置面积','空置面积变化','组内编号','数据检查'],
    compareRows,[26,15,19,21,21,13,17,17,15,18,18,16,12,36],true);
  const headers = ['项目名称','类型','子市场','总面积(㎡)','报价租金(元/㎡/月)','物业费(元/㎡/月)','表面租金(元/㎡/月)','免租期(月)',
    '净有效租金(元/㎡/月)','空置面积(㎡)','空置率','归属负责人','提交时间（北京时间）','业主','物业公司','备注'];
  const widths = [26,15,19,16,18,18,18,12,20,16,12,16,29,26,26,36];
  const businessRow = (d: Detail) => {
    const s = d.source, rate = finite(s.vacancy_rate);
    return [d.name,d.category,d.submarket,finite(s.total_area),finite(s.asking_rent),finite(s.management_fee),finite(s.face_rent),
      finite(s.rent_free_period),finite(s.net_effective_rent),finite(s.vacant_area),rate === null ? null : rate/100,d.submitter,
      submittedAt(s.created_at),s.owner,s.property_management,s.notes];
  };
  const identities = (d: Detail) => [d.operator,d.source.submission_source === 'admin_override' ? '管理员修改' : '本人填报'];
  const latest = add('02 本季最新',currentLabel+' · 存量季度明细',[...headers,'数据检查','组内编号','实际修改人','提交来源','租金计入面积','空置率计入面积'],
    report.latest.map((d,i)=>[...businessRow(d),d.checks.join('；'),numbers[i],...identities(d),null,null]),[...widths,36,12,16,16,16,16]);
  add('03 原始记录',currentLabel+' · 全部提交版本',[...headers,'实际修改人','提交来源'],
    report.raw.map(d=>[...businessRow(d),...identities(d)]),[...widths,16,16]);
  const dashboard: ExcelRow[] = [[currentLabel+' · 存量季度汇总'],['净有效租金（元/㎡/月） · 面积（㎡） · '+subtitle],[METHOD_NOTE],[]];
  const roles: Record<number, RowRole> = {1:'title',2:'note',3:'note'};
  const merges = [1,2,3];
  const summaries: { n:number; current: Detail[]; prior: Detail[] }[] = [];
  for (const group of [{key:null,label:'北京',rows:[report.city]},...report.markets]) {
    roles[dashboard.length+1]='group';
    merges.push(dashboard.length+1);
    dashboard.push([group.key === 'A' ? gradeLabels.A : group.label]);
    roles[dashboard.length+1]='header';
    dashboard.push(['商圈','本季栋数','上季栋数',previousLabel+'租金',currentLabel+'租金','租金环比',previousLabel+'空置率',
      currentLabel+'空置率','变化(pp)','上季总面积','本季总面积']);
    for (const row of group.rows) {
      const match = (d: Detail) => !group.key || (d.grade === group.key && (row.total || d.submarket === row.name));
      const n = dashboard.length+1;
      summaries.push({ n, current: report.latest.filter(match), prior: report.prior.filter(match) });
      if (row.total) roles[n]='total';
      dashboard.push([row.name,row.current.count,row.previous.count,row.previous.rent,row.current.rent,row.rentChange,
        row.previous.vacancy,row.current.vacancy,row.vacancyChange === null ? null : row.vacancyChange*100,null,null]);
    }
    dashboard.push([]);
  }
  const sheet = addSheet(workbook,'04 市场看板',dashboard,{
    roles,freezeRows:3,widths:[22,12,12,17,17,13,18,18,14,18,18],formats:comparisonFormats,
  });
  for (const n of merges) sheet.mergeCells(n,1,n,11);
  // Previous-only buildings matter for the city and submarket denominators.
  const priorNumbers = sequence(report.prior);
  const prior = add('05 上季基数',previousLabel+' · 上季全部楼宇',
    ['项目名称','类型','商圈','总面积(㎡)','租金计入面积','空置率计入面积','组内编号','业主','净有效租金(元/㎡/月)','空置面积(㎡)','空置率'],
    report.prior.map((d,i)=>[d.name,d.category,d.submarket,d.values.area,null,null,priorNumbers[i],d.source.owner,d.values.rent,d.values.vacant,null]),
    [26,15,19,16,16,16,12,24,20,16,12]);
  for (const [source,rows,rentArea,vacancyArea] of [[latest,report.latest,'U','V'],[prior,report.prior,'E','F']] as const) {
    source.getColumn(rentArea).hidden = source.getColumn(vacancyArea).hidden = true;
    rows.forEach(({values:v},i)=>{
      writeVacancy(source,i+5,v.vacancy);
      weight(source,i+5,rentArea,'D','I',v.rent === null ? null : v.area);
      weight(source,i+5,vacancyArea,'D','K',v.vacancy === null ? null : v.area,true);
    });
  }
  const priorIndex = new Map(report.prior.map((d,i)=>[d.source.building_id,i+5]));
  report.latest.forEach((d,i)=>{
    const n = i+5, prev = priorIndex.get(d.source.building_id);
    for (const [col,source,index,cache] of [['G',prior.name,prev,d.previousValues.vacancy],['H',latest.name,n,d.values.vacancy]] as const) {
      if (!index) continue;
      const ref = "'" + source + "'!K" + index;
      writeFormulaCell(compare.getCell(col+n),guard('ISNUMBER('+ref+')',ref),cache,formats.percent);
    }
    writeChanges(compare,n,compareRows[i],true);
  });
  for (const {n,current,prior:before} of summaries) {
    const row = dashboard[n-1];
    summary(sheet,n,latest.name,report.latest.indexOf(current[0])+5,current.map(d=>d.values.area),['D','K'],
      [['E','I','U',finite(row[4]),formats.decimal],['H','K','V',finite(row[7]),formats.percent]]);
    summary(sheet,n,prior.name,report.prior.indexOf(before[0])+5,before.map(d=>d.values.area),['D','J'],
      [['D','I','E',finite(row[3]),formats.decimal],['G','K','F',finite(row[6]),formats.percent]]);
    writeChanges(sheet,n,row,false);
  }
  workbook.title = currentLabel+' 存量季度总表';
  workbook.created = new Date(report.capturedAt);
  workbook.views = [{ x:0,y:0,width:24000,height:14000,firstSheet:0,activeTab:3,visibility:'visible' }];
  return { workbook };
}

export interface FutureSupplyReport { period: Period; capturedAt: string; rows: SupplyRow[]; submissions?: SupplySubmission[] }
export function buildFutureSupplyWorkbook({period,capturedAt,rows,submissions}: FutureSupplyReport) {
  const workbook = createWorkbook();
  workbook.created = new Date(capturedAt);
  workbook.title = periodLabel(period)+' 未来供应表';
  const numbers = sequence(rows);
  const data = rows.map((p,i)=>{
    const s = p.submission, grade = baselineGrade(p.grade);
    const quarter = String(p.launch_quarter ?? '').trim().toUpperCase();
    const launch = [p.launch_year,/^[1-4]$/.test(quarter) ? 'Q'+quarter : quarter].filter(Boolean).join(' ');
    return [numbers[i],p.name,grade ? gradeLabels[grade] : '未分类',p.submarket,launch,finite(s ? s.total_area : p.total_area),
      finite(s?.asking_rent),finite(s?.net_effective_rent),s?.owner || p.owner,p.responsible,
      s ? '已提交' : '未提交',s?.actual_operator_name || s?.user_name,s && submittedAt(s.created_at),null,null];
  });
  const subtitle = '面积（㎡） · 租金（元/㎡/月） · 截至 '+snapshotLabel(capturedAt)+'（北京时间）';
  const groups = [null,...gradeGroups];
  const totals = addSheet(workbook,'供应汇总',[[workbook.title],[subtitle],['类型','项目数','合计面积','加权报价','加权净有效租金','已提交'],
    ...groups.map(g=>[g ? gradeLabels[g] : '北京合计',null,null,null,null,null])],{
    roles:{1:'title',2:'note',4:'total'},headerRow:3,widths:[24,14,22,20,22,14],
  });
  const detail = addSheet(workbook,'未来供应',[[workbook.title],[subtitle],['组内编号','项目名称','类型','商圈','预计入市','体量','报价','净有效租金',
    '业主','负责人','提交状态','实际修改人','提交时间（北京时间）','报价计入面积','租金计入面积'],...data],{
    roles:{1:'title',2:'note'},headerRow:3,freezeColumns:2,autoFilter:true,widths:[12,28,20,20,16,16,16,16,24,18,14,16,30,16,16],
    formats:{6:formats.integer,7:formats.decimal,8:formats.decimal},
  });
  for (const sheet of [totals,detail]) for (const n of [1,2]) sheet.mergeCells(n,1,n,sheet.columnCount);
  detail.getColumn('N').hidden = detail.getColumn('O').hidden = true;
  const areas = data.map(row=>{const a=finite(row[5]);return a !== null && a>0 ? a : null;});
  const rent = (i:number,j:number) => {const r = finite(data[i][j]); return r !== null && r>0 ? r : null;};
  data.forEach((_,i)=>{
    weight(detail,i+4,'N','F','G',rent(i,6) === null ? null : areas[i]);
    weight(detail,i+4,'O','F','H',rent(i,7) === null ? null : areas[i]);
  });
  groups.forEach((g,index)=>{
    const indices = rows.flatMap((p,i)=>!g || baselineGrade(p.grade) === g ? [i] : []);
    const n = index+4;
    totals.getCell('B'+n).value = indices.length;
    totals.getCell('F'+n).value = indices.filter(i=>!!rows[i].submission).length;
    const average = (j:number) => {
      let amount = 0, area = 0;
      for (const i of indices) {
        const r = rent(i,j), a = areas[i];
        if (r !== null && a !== null) { amount += r*a; area += a; }
      }
      return area ? amount/area : null;
    };
    summary(totals,n,detail.name,indices[0]+4,indices.map(i=>areas[i]),['F','C'],
      [['D','G','N',average(6),formats.decimal],['E','H','O',average(7),formats.decimal]]);
  });
  if (submissions?.length) {
    const order = new Map(rows.map((p,i)=>[p.id,i]));
    const raw = [...submissions].sort((a,b)=>(order.get(a.future_supply_id)??Infinity)-(order.get(b.future_supply_id)??Infinity)
      || b.created_at.localeCompare(a.created_at));
    addSheet(workbook,'原始记录',[
      ['项目名称','归属负责人','实际修改人','提交来源','提交时间（北京时间）','总面积(㎡)','报价租金','物业费','表面租金','免租期(月)','净有效租金','空置面积(㎡)','业主','物业公司','备注'],
      ...raw.map(s=>[rows[order.get(s.future_supply_id) ?? -1]?.name,s.owner_user_name || (s.submission_source==='admin_override'?'未分配':s.user_name),
        s.actual_operator_name || s.user_name,s.submission_source==='admin_override'?'管理员修改':'本人填报',submittedAt(s.created_at),
        ...[s.total_area,s.asking_rent,s.management_fee,s.face_rent,s.rent_free_period,s.net_effective_rent,s.vacant_area].map(finite),
        s.owner,s.property_management,s.notes]),
    ],{autoFilter:true,freezeColumns:1});
  }
  return { workbook };
}
export async function reportBytes(report: Report): Promise<Uint8Array> { return workbookBytes(buildWorkbook(report).workbook); }
export async function futureSupplyBytes(report: FutureSupplyReport) { return workbookBytes(buildFutureSupplyWorkbook(report).workbook); }
