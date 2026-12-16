import { TOOL_LABELS } from '@/src/features/colliers-ai/tool-labels';
import { pitchEvidenceSourceKind, type AiEvidenceSource } from '../../pitch-shared/contracts/ai-evidence';
import { dynamicParametersSchema } from './protocol';
import { randomUUID } from 'node:crypto';
import { parseQueryPlan, type QueryPlan } from '@/src/lib/business-core/queries/plan';
import { readQuerySnapshots } from '@/src/lib/business-core/queries/snapshotReader';
import { executeQueryPlan } from '@/src/lib/business-core/queries/executePlan';
import { comparisonQuarters, quarterComparisons, quarterLabel } from './quarter-comparison';
import { aggregateQuarter } from '@/src/lib/business-core/queries/analytics';
import { loadDataAuthority } from '@/src/lib/business-core/authority/serverAuthority';
import { resultViewSchema, cellText, units, type QueryResultView } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { buildResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { loadLeaseSnapshot, buildLeaseResult, authorizeLeasePlan } from '@/src/lib/intelligence/lease/research';
import { leasePlanSchema } from '@/src/lib/intelligence/lease/protocol';
import { slideContentSchema, type SlideContent } from '../contracts/content';
import { digest, pitchRpc, type PitchContext } from '../../pitch-shared/data/store';
import { DocumentError } from '@/src/lib/intelligence/knowledge/safeArchive';
import { comparisonResultKey } from '../../pitch-shared/comparison';
import { FIELD_MAP } from '@/src/lib/comparisonFields';
import { readQuarterlyResearchSnapshot } from './quarterly-research';
import { analysisPlanAtPeriod, readAnalysisPlan } from './analysis-source';
import { quarterKey } from '@/src/lib/business-core/queries/contracts';
import { slideMethod, slideResultColumns } from './slide-method';
import { DYNAMIC_CAPABILITIES } from './recipes';
import type { DynamicParameters } from './protocol';
export type DataBinding = { domain: 'quarter'|'lease'; permissionRevision: string; policyVersion: string };
export type PitchDataSnapshot = { adapter: 'pitch-data/1'; binding: DataBinding; parameters: DynamicParameters; plans: unknown[];
  capturedAt: string; dataAsOf: string | null; dataVersion: string; results: QueryResultView[]; content: SlideContent[] };
const rejected=(detail:string):never=>{throw new DocumentError('PITCH_DATA_UNAVAILABLE',detail);};
const hash=(v:unknown)=>digest(new TextEncoder().encode(JSON.stringify(v)));
export async function searchPitchBuildings(ctx:PitchContext,q:string,offset:number) {
  await pitchRpc(ctx,{action:'catalog'});
  const authority=await loadDataAuthority(ctx.client,ctx.identity,ctx.signal,'pitch');
  const plan=parseQueryPlan({operation:'list',scope:{inventory:'all_authorized'},fields:[],period:null});
  const snapshots=await readQuerySnapshots(ctx.client,ctx.identity,authority,plan,ctx.signal);
  const rows=executeQueryPlan(plan,snapshots).table.rows.filter(r=>r.cells.name?.kind==='text'&&r.cells.name.value.normalize('NFKC').toLowerCase().includes(q.normalize('NFKC').toLowerCase()));
  const fresh=await loadDataAuthority(ctx.client,ctx.identity,ctx.signal,'pitch');if(fresh.permissionRevision!==authority.permissionRevision)throw new Error('QUERY_DENIED');
  return {items:rows.slice(offset,offset+30).map(r=>({id:r.entityId,name:r.cells.name.kind==='text'?r.cells.name.value:''})),next:rows.length>offset+30?offset+30:null};
}
/** A reviewed adapter owns every query/metric. Business templates receive only SlideContent and an immutable receipt. */
function comparedGroups(p: DynamicParameters) {
  const groups = new Map<string, string[]>();
  p.comparison?.periods.forEach((period, index) => {
    const key = period ?? quarterKey(p.period);
    groups.set(key, [...(groups.get(key) ?? []), p.buildingIds[index]]);
  });
  return [...groups].map(([key, buildingIds]) => ({ buildingIds,
    period: { year: Number(key.slice(0, 4)), quarter: Number(key.at(-1)) } }));
}
export function pitchQuarterAuthoritySource(p: DynamicParameters): 'pitch' | undefined {
  return p.researchScope || p.researchView || p.analysisResult || p.aiEvidence ? undefined : 'pitch';
}

export function quarterPlans(p: DynamicParameters): QueryPlan[] {
  if (p.researchScope) return rejected('季度研究的城市样本须由服务端读取。');
  if (p.analysisResult) return [analysisPlanAtPeriod(p.analysisResult.plan, p.period)];
  const scope={inventory:p.inventory,...(p.submarkets.length?{submarkets:p.submarkets}:{}),...(p.buildingIds.length?{buildingIds:p.buildingIds}:{})};
  const list=(fields:string[])=>parseQueryPlan({operation:'list',scope,fields,period:p.period});
  if(['building-profile','project-comparison'].includes(p.templateId)) {
    if(!p.buildingIds.length || p.templateId==='building-profile'&&p.buildingIds.length!==1)rejected('请选择明确的项目；概况模板只接受一个项目。');
    if (p.comparison) return comparedGroups(p).map(group => parseQueryPlan({ operation: 'list',
      scope: { ...scope, buildingIds: group.buildingIds }, fields: p.fields, period: group.period }));
    if(!p.fields.length)rejected('请选择需要披露的参数。');return [list(p.fields)];
  }
  if(['rent-comparison','vacancy-comparison'].includes(p.templateId)) {
    if(p.buildingIds.length<2)rejected('对比需要至少两个明确项目。');
    return p.templateId==='rent-comparison'?[list(['netEffectiveRent']),parseQueryPlan({operation:'aggregate',scope,period:p.period,metric:'rent'})]:[list(['vacantArea','totalArea']),parseQueryPlan({operation:'aggregate',scope,period:p.period,metric:'vacancy'})];
  }
  if(['rent-trend','vacancy-trend'].includes(p.templateId))return [parseQueryPlan({operation:'trend',scope,metric:p.templateId==='rent-trend'?'rent':'vacancy',start:p.start,end:p.end,mode:'per_period'})];
  if (p.templateId === 'quarter-market-summary') {
    if (!p.buildingIds.length && !p.submarkets.length) return rejected('请选择已确认的楼宇或子市场范围。');
    const metrics = p.aggregateMetrics ?? ['rent','vacancy'];
    return [parseQueryPlan({ operation: 'aggregate', scope, period: p.period, metric: metrics[0], filter: p.aggregateFilter,
      ...(metrics.length > 1 ? { metrics } : {}) })];
  }
  if(p.templateId==='building-submarket') {
    if(!p.targetBuildingId||p.submarkets.length!==1)rejected('需要一个目标项目和一个已确认子市场。');
    return [parseQueryPlan({operation:'aggregate',scope:{...scope,buildingIds:[p.targetBuildingId]},period:p.period,metric:'rent',metrics:['rent','vacancy']}),parseQueryPlan({operation:'aggregate',scope:{inventory:p.inventory,submarkets:p.submarkets},period:p.period,metric:'rent',metrics:['rent','vacancy']})];
  }
  return rejected('此模板没有受控季度数据适配器。');
}
function quarterDate(year:number,quarter:number) {return new Date(Date.UTC(year,quarter*3,0)).toISOString().slice(0,10);}

function analysisTables({ rows }: QueryResultView['table'], columns: QueryResultView['table']['columns'],
  sourceIds: string[]): SlideContent['blocks'] {
  if (!rows.length || rows.length > 200 || !columns.length)
    return rejected('获权分析没有可展示的结果，或行数超出文档容量。');
  const identityKeys = new Set(['name', 'submarket', 'grade', 'period']);
  const fixed = columns.filter((column, index) => index === 0 || identityKeys.has(column.key));
  const remaining = columns.filter(column => !fixed.includes(column));
  // The standard Pitch table renderer fits six columns. Keep row identifiers
  // on each continuation and include every source column and every value.
  const capacity = 6 - fixed.length;
  const columnSets = columns.length <= 6 ? [columns] : Array.from({ length: Math.ceil(remaining.length / capacity) },
    (_, index) => [...fixed, ...remaining.slice(index * capacity, (index + 1) * capacity)]);
  return columnSets.map(group => ({ kind: 'table',
    columns: group.map(column => column.label + (column.unit ? ` (${units[column.unit] ?? column.unit})` : '')),
    rows: rows.map(row => group.map(column => cellText(row.cells[column.key], column.unit))), sourceIds }));
}

export function resultContent(r: QueryResultView, p: DynamicParameters, language: 'zh'|'en', asOf:string, index:number, projection: 'slide' | 'review' = 'slide'): SlideContent {
  const compared = p.comparison;
  const comparisonPeriod = compared ? comparedGroups(p)[index]?.period : undefined;
  if (comparisonPeriod) asOf = quarterDate(comparisonPeriod.year, comparisonPeriod.quarter);
  const capability=DYNAMIC_CAPABILITIES.find(c=>c.id===p.templateId)!;
  const sourceId=randomUUID(), sourceIds=[sourceId];
  const marketSummary = p.templateId === 'quarter-market-summary';
  const researchTitle = language === 'en' ? 'Beijing Grade A office indicators' : '北京甲级写字楼季度指标';
  const title = p.analysisResult ? (language === 'en' ? 'Authorized analysis results' : '已授权分析结果')
    : p.researchScope ? researchTitle : language === 'en' ? (marketSummary ? 'Quarterly market indicators' : p.templateId) : capability.name;
  const provenance={id:sourceId,kind:'record' as const,label:'已授权正式数据库 · '+[...new Set(r.sources.map(s=>s.table))].join(' / '),recordId:r.resultId,locator:`结果 ${r.resultId}`,version:r.dataVersion.slice(0,100),dataAsOf:asOf};
  const columns=projection === 'review' ? r.table.columns : slideResultColumns(r);
  const rows=[...r.table.rows];
  if(['rent-comparison','vacancy-comparison'].includes(p.templateId)&&index===0) {
    if(!rows.length)return rejected('当前授权范围内没有可生成的样本；未创建空页。');
    const key=p.templateId==='rent-comparison'?'netEffectiveRent':'vacancyRatio';
    const get=(row:typeof rows[number])=>{const value=row.cells[key];return value?.kind==='number'?value.value.numeric*(p.templateId==='vacancy-comparison'?100:1):null;};
    rows.sort((a,b)=>{const x=get(a),y=get(b);return x===null?y===null?0:1:y===null?-1:(p.direction==='asc'?1:-1)*(x-y);});
    const labels=rows.map(row=>{const cell=row.cells.name;return (cell?.kind==='text'?cell.value:row.entityId)+(row.entityId===p.targetBuildingId?(language==='en'?' (Target)':'（目标）'):'');});
    const values=rows.map(get);
    const unit=p.templateId==='rent-comparison'?'元/㎡/月':'%';
    return slideContentSchema.parse({protocol:'colliers-pitch/1',locale:language,title,subtitle:p.period.year+' Q'+p.period.quarter,dataAsOf:asOf,disclosure:'internal',isTestData:false,sources:[provenance],blocks:p.chart==='table'?[{kind:'table',columns:['项目',p.templateId==='rent-comparison'?'净有效租金（'+unit+'）':'空置率（%）'],rows:labels.map((v,i)=>[v,values[i]]),sourceIds}]:[{kind:'chart',chartType:p.chart==='line'?'column':p.chart,categories:labels,series:[{name:p.templateId==='rent-comparison'?'净有效租金':'空置率',values,unit}],sourceIds}]});
  }
  const trend=r.operation==='trend';
  const blocks:SlideContent['blocks']=[];
  if (compared) {
    const english = language === 'en';
    const role = (id: string) => id === compared.targetId ? (english ? 'Target' : '目标楼')
      : compared.targetId ? (english ? 'Comparable' : '竞品') : (english ? 'Candidate' : '候选');
    const sorted = rows.sort((a,b) => p.buildingIds.indexOf(a.entityId) - p.buildingIds.indexOf(b.entityId));
    const ordered = sorted.map(row => {
      const cell = row.cells.name;
      return cell?.kind === 'text' ? { ...row, cells: { ...row.cells,
        name: { ...cell, value: role(row.entityId) + ' · ' + cell.value } } } : row;
    });
    const wanted = new Set(['name', ...compared.fields.map(comparisonResultKey)]);
    blocks.push(...analysisTables({ ...r.table, rows: ordered }, columns.filter(column => wanted.has(column.key)), sourceIds));
  } else if (p.analysisResult && r.operation !== 'aggregate') {
    blocks.push(...analysisTables(r.table, columns, sourceIds));
  } else if (marketSummary) {
    if (rows.length !== 1 || !p.analysisResult && columns.length > 12) return rejected('季度汇总超出页面容量，请缩小范围。');
    const labels = language === 'en' ? ['Metric and coverage', 'Quarter result'] : ['指标与口径', '本期结果'];
    blocks.push({ kind: 'table', columns: labels, rows: columns.map(column => [
      column.label + (column.unit ? ` (${units[column.unit] ?? column.unit})` : ''),
      cellText(rows[0].cells[column.key], column.unit),
    ]), sourceIds });
  } else if(p.templateId==='lease-industry-distribution'&&p.chart!=='table') {
    const chart=buildResultChart(r,{kind:'bar',field:p.measure});
    blocks.push({kind:'chart',chartType:p.chart==='line'?'column':p.chart,categories:chart.points.map(v=>v.label),series:[{name:p.measure==='area'?'成交面积（㎡）':'成交笔数',values:chart.points.map(v=>v.y),unit:p.measure==='area'?'㎡':'笔'}],sourceIds});
  }else if(trend&&p.chart!=='table') {
    const chart=buildResultChart(r,{kind:'time_series'});
    blocks.push({kind:'chart',chartType:p.chart,categories:chart.points.map(v=>v.label),series:[{name:chart.yLabel,values:chart.points.map(v=>v.y),unit:units[chart.yUnit]??chart.yUnit}],sourceIds});
  }else {
    if(!rows.length)rejected('当前授权范围内没有可生成的样本；未创建空页。');
    // Keep every supported column and every unknown reason; no fabricated zero.
    if(columns.length>12||rows.length>200)rejected('查询结果超出本次页面容量，请缩小范围。');
    blocks.push({kind:'table',columns:columns.map(c=>c.label+(c.unit?` (${units[c.unit]??c.unit})`:'')),rows:rows.map(row=>columns.map(c=>cellText(row.cells[c.key],c.unit))),sourceIds});
  }
  const analysisPlan = p.analysisResult && analysisPlanAtPeriod(p.analysisResult.plan, p.period);
  const analysisStart = analysisPlan && ('base' in analysisPlan ? analysisPlan.base : 'start' in analysisPlan ? analysisPlan.start : null);
  const analysisPeriod = analysisPlan && [analysisStart && quarterKey(analysisStart), quarterKey(p.period)].filter(Boolean).join(' – ');
  const data:SlideContent={protocol:'colliers-pitch/1',locale:language,title:index && !compared ? title+' · 参考统计':title,subtitle:comparisonPeriod ? quarterKey(comparisonPeriod) : analysisPeriod || (trend?`${p.start.year} Q${p.start.quarter} – ${p.end.year} Q${p.end.quarter}`:
    marketSummary ? [`${p.period.year} Q${p.period.quarter}`, p.researchScope &&
      (language === 'en' ? 'Authorized tracked buildings' : '获权跟踪样本')].filter(Boolean).join(' · ') : undefined),dataAsOf:asOf,disclosure:'internal',isTestData:false,sources:[provenance],blocks};
  return slideContentSchema.parse(data);
}
export async function aiPitchSnapshot(ctx: PitchContext, ref: AiEvidenceSource, language: 'zh' | 'en') {
  const { readAiPitchEvidence } = await import('@/src/features/colliers-ai/server/pitchEvidence');
  const read = await readAiPitchEvidence(ctx, ref);
  const { result, dataAsOf, binding, domain } = read;
  // The legacy form requires query dates even for fixed evidence, which does
  // not run a dynamic query. Only the receipt supplies displayed business dates.
  const period = read.period ?? { year: 2000, quarter: 1 };
  const parameters = dynamicParametersSchema.parse({
    templateId: domain === 'lease' ? 'lease-representatives' : 'quarter-market-summary', aiEvidence: ref,
    buildingIds: [], submarkets: [], inventory: 'all_authorized', fields: [], period, start: period, end: period,
    from: read.from ?? '2000-01-01', to: dataAsOf ?? '2000-01-01', chart: 'table', direction: 'asc', leaseSource: 'combined', measure: 'count',
  });
  const sourceKind = pitchEvidenceSourceKind(read.tool);
  const sourceLabels = language === 'en' ? {
    economics: 'Lease economics estimate (non-official quote model)',
    brochure: 'Brochure clause excerpts', lease: 'Lease transaction records', market: 'Market research data',
  } : {
    economics: '报价试算口径（非正式季度市场数据）',
    brochure: '楼书条款核对资料', lease: '成交记录', market: '市场研究数据',
  };
  const sources = read.evidence.map(item => ({
    id: randomUUID(), kind: 'record' as const,
    label: item.sourceType === 'quarterly-source-coverage'
      ? (language === 'en' ? 'Formal sample coverage' : '正式样本覆盖依据') : sourceLabels[sourceKind],
    recordId: item.evidenceId, sha256: item.digest, locator: 'Colliers AI · ' + item.metric,
    version: item.sourceVersion, dataAsOf, readAt: item.observedAt ?? undefined,
  }));
  const sourceIds = sources.map(source => source.id);
  const content = slideContentSchema.parse({ protocol: 'colliers-pitch/1', locale: language,
    title: language === 'en' ? (sourceKind === 'economics' ? 'Lease economics estimate' : 'Research results') : TOOL_LABELS[read.tool],
    subtitle: read.periodLabel, sources, dataAsOf, disclosure: domain === 'lease' ? 'restricted' : 'internal',
    isTestData: false, blocks: analysisTables(result.table, result.table.columns, sourceIds),
  });
  const notes = sourceKind === 'economics' ? result.limitations : slideMethod(result, language === 'en');
  const pages = [content];
  if (read.chart) {
    const chart = read.chart;
    const scatter = chart.kind === 'scatter';
    const chartType = scatter ? 'scatter' : chart.kind === 'bar' ? 'bar' : chart.kind === 'histogram' ? 'column' : 'line';
    const groups = chart.facets ?? chart.series ?? [{ label: chart.yLabel, points: chart.points }];
    for (const group of groups) {
      if (!group.points.some(point => point.y !== null)) continue;
      const xValues = group.points.map(point => point.x).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
      if (scatter && xValues.length !== group.points.length) continue;
      const xAxis = scatter ? { label: chart.xLabel, unit: units[chart.xUnit ?? ''] ?? chart.xUnit ?? '', values: xValues } : undefined;
      pages.push(slideContentSchema.parse({ ...content, title: group.label + ' · ' + content.title,
        blocks: [{ kind: 'chart', chartType, categories: group.points.map(point => point.label),
          ...(xAxis && { xAxis }),
          series: [{ name: chart.yLabel, unit: units[chart.yUnit] ?? chart.yUnit, values: group.points.map(point => point.y) }], sourceIds }] }));
    }
  }
  if (notes.length) pages.push({ ...content, title: language === 'en' ? 'Methodology' : '数据口径',
    blocks: [{ kind: 'paragraph', text: notes.join(' '), sourceIds }] });
  const snapshot: PitchDataSnapshot = { adapter: 'pitch-data/1', parameters, binding, plans: [ref],
    capturedAt: new Date().toISOString(), dataAsOf, dataVersion: hash([result.dataVersion]), results: [result], content: pages };
  return { snapshot, periodKey: read.periodKey };
}

export async function runPitchDataAdapter(ctx:PitchContext,p:DynamicParameters,language:'zh'|'en', compareOutline = false,
  verifiedAnalysisPlan?: QueryPlan):Promise<PitchDataSnapshot> {
  if (p.aiEvidence) {
    const { snapshot } = await aiPitchSnapshot(ctx, p.aiEvidence, language);
    if (compareOutline || JSON.stringify(snapshot.parameters) !== JSON.stringify(p)) throw new Error('PITCH_HANDOFF_CHANGED');
    return snapshot;
  }
  const capability=DYNAMIC_CAPABILITIES.find(c=>c.id===p.templateId);
  if(capability?.status!=='available')return rejected(capability?.reason??'模板不存在。');
  const results:QueryResultView[]=[],plans:unknown[]=[];let binding:DataBinding;
  const lease=p.templateId.startsWith('lease-');
  const asOf=lease?p.to:quarterDate((p.templateId.endsWith('-trend')?p.end:p.period).year,(p.templateId.endsWith('-trend')?p.end:p.period).quarter);
  if(lease) {
    const plan=leasePlanSchema.parse({source:p.leaseSource,from:p.from,to:p.to,mode:p.templateId==='lease-representatives'?'details':'aggregate',groupBy:p.templateId==='lease-representatives'?'total':'industry',...(p.buildingIds.length?{buildingIds:p.buildingIds}:{}),...(p.submarkets.length?{submarkets:p.submarkets}:{}),...(p.templateId==='lease-representatives'?{fields:['building','industry','period','precision','area']}:{}),sort:p.templateId==='lease-representatives'||p.measure==='area'?'area':'count',direction:p.direction});
    const snapshot=await loadLeaseSnapshot(ctx.client,ctx.identity,ctx.signal,plan.source);if(!snapshot.export)throw new Error('QUERY_DENIED');
    authorizeLeasePlan(plan,snapshot);plans.push(plan);results.push(resultViewSchema.parse(buildLeaseResult(snapshot,plan)));
    binding={domain:'lease',permissionRevision:snapshot.permission_revision,policyVersion:'lease-research/1'};
    const fresh=await loadLeaseSnapshot(ctx.client,ctx.identity,ctx.signal,plan.source);if(!fresh.export||fresh.permission_revision!==binding.permissionRevision)throw new Error('QUERY_DENIED');
  }else {
    const source=pitchQuarterAuthoritySource(p);
    const authority=await loadDataAuthority(ctx.client,ctx.identity,ctx.signal,source);if(!authority.grants.includes('export:internal'))throw new Error('QUERY_DENIED');
    if (p.analysisResult) {
      const plan = verifiedAnalysisPlan ?? (await readAnalysisPlan(ctx, p.analysisResult.requestId, p.analysisResult.resultId)).plan;
      if (compareOutline || JSON.stringify(plan) !== JSON.stringify(p.analysisResult.plan)) throw new Error('PITCH_HANDOFF_CHANGED');
    }
    if (p.researchView) {
      if (compareOutline || !authority.grants.includes('query:quarter')) throw new Error('QUERY_DENIED');
    } else if (p.researchScope) {
      if (compareOutline) throw new Error('PITCH_INVALID');
      const { plan, snapshots } = await readQuarterlyResearchSnapshot(ctx, authority, p.period);
      plans.push(plan);
      results.push(resultViewSchema.parse(executeQueryPlan(plan, snapshots)));
    } else if (compareOutline) {
      const { previous, priorYear } = comparisonQuarters(p.period);
      const scope = { inventory: p.inventory, buildingIds: p.buildingIds };
      // Fetch the three periods from one DB snapshot so current values cannot drift between comparisons.
      const capture = parseQueryPlan({ operation: 'trend', scope, metric: 'rent', metrics: ['rent', 'vacancy'],
        mode: 'per_period', start: priorYear, end: p.period });
      const snapshots = await readQuerySnapshots(ctx.client, ctx.identity, authority, capture, ctx.signal);
      plans.push(capture);
      for (const period of [p.period, previous, priorYear]) {
        const plan = parseQueryPlan({ operation: 'list', scope, period, fields: p.fields });
        const snapshot = snapshots.find(s => s.period && quarterLabel(s.period) === quarterLabel(period));
        if (!snapshot) throw new Error('PITCH_OUTLINE_DATA_CHANGED');
        results.push(resultViewSchema.parse(executeQueryPlan(plan, [snapshot])));
      }
    } else for(const plan of quarterPlans(p.comparison ? { ...p, fields: p.fields.filter(field =>
      authority.fields.includes(field) && (!['height','floors','parking'].includes(field) || authority.grants.includes('query:brochure'))) } : p)){
      plans.push(plan);const snapshots=await readQuerySnapshots(ctx.client,ctx.identity,authority,plan,ctx.signal);
      let result=resultViewSchema.parse(executeQueryPlan(plan,snapshots));
      if(p.templateId==='vacancy-comparison'&&plan.operation==='list') {
        const snapshot=snapshots[0];
        result={...result,table:{...result.table,columns:[...result.table.columns,{key:'vacancyRatio',label:'空置率',unit:'ratio'}],rows:result.table.rows.map(row=>{
          const fact=snapshot.rows.find(f=>f.id===row.entityId)!;
          const computed=aggregateQuarter({...snapshot,rows:[fact],expectedCount:1},'vacancy');
          const cell=computed.value?{kind:'number' as const,value:computed.value,sourceIds:computed.contributions.flatMap(c=>c.sourceIds)}:{kind:'unknown' as const,state:'invalid' as const,reason:computed.excluded[0]?.reason??'missing',sourceIds:computed.excluded.flatMap(c=>c.sourceIds)};
          return {...row,cells:{...row.cells,vacancyRatio:cell}};
        })}};
      }
      results.push(resultViewSchema.parse(result));
    }
    binding={domain:'quarter',permissionRevision:authority.permissionRevision,policyVersion:authority.policyVersion};
    const fresh=await loadDataAuthority(ctx.client,ctx.identity,ctx.signal,source);if(fresh.permissionRevision!==binding.permissionRevision||!fresh.grants.includes('export:internal'))throw new Error('QUERY_DENIED');
  }
  if (p.researchView) {
    const { quarterlyViewSlides } = await import('./quarterly-view');
    const { slides, version } = await quarterlyViewSlides(ctx,p.period,p.researchView,asOf,language);
    return {adapter:'pitch-data/1',binding,parameters:p,plans,capturedAt:new Date().toISOString(),dataAsOf:asOf,dataVersion:version,results,content:slides};
  }
  const core = compareOutline ? results.slice(0, 1) : results;
  const content=core.map((r,i)=>resultContent(r,p,language,asOf,i));
  for (const [index, result] of core.entries()) {
    const base = content[index];
    const available = new Set(result.table.columns.map(column => column.key));
    const focus = p.comparison?.fields;
    const labels = (keys: string[]) => keys.map(key => FIELD_MAP.get(key)?.label).join('、');
    const reported = labels(focus?.filter(key => available.has(comparisonResultKey(key))) ?? []);
    const pending = labels(focus?.filter(key => !available.has(comparisonResultKey(key))) ?? []);
    const focusNote = focus && [
      reported && (language === 'en' ? 'Included in this table: ' : '本表列示：') + reported,
      pending && (language === 'en' ? 'Requires separate verification: ' : '须另行核验：') + pending,
    ].filter(Boolean).join('。');
    content.push({ ...base, title: base.title + (language === 'en' ? ' · Methodology' : ' · 统计口径'),
      blocks: [{ kind: 'paragraph', text: [focusNote, ...slideMethod(result, language === 'en')].filter(Boolean).join(' '), sourceIds: base.sources.map(source => source.id) }] });
  }
  if (compareOutline) {
    const baseline = comparisonQuarters(p.period);
    const sources = [p.period, baseline.previous, baseline.priorYear].map((period, i) => ({
      id: randomUUID(), kind: 'record' as const,
      label: quarterLabel(period) + (language === 'en' ? ' · Official database' : ' · 已授权正式数据库'),
      recordId: results[i].resultId, version: results[i].dataVersion, locator: `结果 ${results[i].resultId}`,
      dataAsOf: quarterDate(period.year, period.quarter),
    }));
    const sourceIds = sources.map(source => source.id);
    for (const { metric, columns, rows, note } of quarterComparisons(results, p.period, p.buildingIds, language))
      content.push(slideContentSchema.parse({
        ...content[0], title: metric,
        subtitle: `${metric} · ${language === 'en' ? 'QoQ / YoY' : '环比 / 同比'}`, sources,
        blocks: [{ kind: 'table', columns, rows, sourceIds }, { kind: 'paragraph', text: note, sourceIds }],
      }));
  }
  return {adapter:'pitch-data/1',binding,parameters:p,plans,capturedAt:new Date().toISOString(),dataAsOf:asOf,dataVersion:hash(results.map(r=>r.dataVersion)),results,content};
}

export { loadUnifiedPitchContext, loadPitchDemoContext } from "./unified-context";
export { requestFromProposalBrief } from "./unified-context-protocol";
export type { PitchDemo, UnifiedPitchContext, UnifiedPitchRequest } from "./unified-context-protocol";
