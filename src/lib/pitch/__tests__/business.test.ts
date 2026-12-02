import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {businessProfileSchema,assistedInputSchema,recipeSchema,dynamicParametersSchema} from '../business/protocol';
import {assertBusinessScope,buildBusinessPages,caseDisplay,validateBusinessProfile,type BusinessAsset} from '../business/content';
import {quarterPlans,resultContent} from '../business/adapter';
import {resultViewSchema} from '@/src/lib/intelligence/query/presentation';
import {BUSINESS_RECIPES,DYNAMIC_CAPABILITIES} from '../business/recipes';
import {PROTOCOL,type SlideContent} from '../contracts/content';
const scope={organizationId:'test',region:'region',city:'city',businessLine:'office'},id=randomUUID();
const content:SlideContent={protocol:PROTOCOL,locale:'zh',title:'隔离资料',dataAsOf:'2025-12-31',disclosure:'internal',isTestData:true,sources:[{id,kind:'synthetic',label:'隔离测试',locator:'test',version:'1',dataAsOf:'2025-12-31'}],blocks:[{kind:'paragraph',text:'明确标记隔离测试，非真实业务事实',sourceIds:[id]}]};
function corporate():BusinessAsset{return {id:randomUUID(),version:1,scope,content,profile:businessProfileSchema.parse({kind:'corporate',coverage:'global',fallbackFor:[],brief:{zh:'确认的短版本'},detailed:{zh:'完整详细版本'},metrics:[{label:{zh:'未知规模'},value:null,unit:'人'},{label:{zh:'真实零值'},value:0,unit:'组'}],capabilities:[],honors:[],photos:[]})};}
const recipe=(id:string)=>recipeSchema.parse({...BUSINESS_RECIPES.find(r=>r.id===id),revision:1,categoryId:randomUUID(),enabled:true});
const dynamic=()=>dynamicParametersSchema.parse({templateId:'rent-trend',buildingIds:[],submarkets:['CBD'],inventory:'tracked',period:{year:2026,quarter:3},start:{year:2026,quarter:1},end:{year:2026,quarter:3},fields:['netEffectiveRent'],direction:'desc',chart:'line',from:'2026-01-01',to:'2026-12-31',leaseSource:'combined',measure:'count'});
describe('Business assets preserve confirmed meaning and source scope',()=>{
 it('requires explicit exact-scope global fallback and never substitutes a wrong language or region',()=>{const a=corporate(),other={...scope,city:'other'};expect(()=>assertBusinessScope(a,other,'zh',true)).toThrow();if(a.profile.kind!=='corporate')throw Error();a.profile.fallbackFor=[other];expect(()=>assertBusinessScope(a,other,'zh',false)).toThrow();expect(()=>assertBusinessScope(a,other,'zh',true)).not.toThrow();expect(()=>assertBusinessScope(a,other,'en',true)).toThrow();});
 it('uses approved brief/detail variants and preserves numeric zero separately from unknown',()=>{const a=corporate();const brief=buildBusinessPages(recipe('corporate-overview'),[a],'zh','brief','standard');expect(brief[0].content.blocks[0]).toMatchObject({text:'确认的短版本'});const full=buildBusinessPages(recipe('corporate-overview'),[a],'zh','detailed','standard');expect(full[0].content.blocks[0]).toMatchObject({text:'完整详细版本'});const metrics=buildBusinessPages(recipe('corporate-metrics'),[a],'zh','detailed','standard');expect(metrics[0].content.blocks).toMatchObject([{value:null},{value:0}]);});
 it('excludes private case fields, source names, originals and metadata from anonymous display',()=>{const profile=businessProfileSchema.parse({kind:'case',project:{zh:'内部项目'},city:'城市',submarket:null,propertyType:'办公',serviceType:'服务',clientIndustry:'行业',clientType:'类型',scale:{value:null,unit:'㎡'},background:{zh:'内部事实'},challenge:{zh:'内部挑战'},strategy:{zh:'内部策略'},process:{zh:'内部过程'},outcome:{zh:'内部结果'},occurredOn:'2025-12-31',buildingId:null,teamAssetIds:[],photos:[],disclosureMode:'anonymous',internalClientName:'绝密客户',displayApproved:true,display:{...content,sources:content.sources.map(s=>({...s,label:'绝密客户文件',version:'绝密客户版本'}))}});const a={...corporate(),content:profile.kind==='case'?{...content,sources:profile.display.sources}:content,profile};const safe=caseDisplay(a);expect(JSON.stringify(safe)).not.toContain('绝密客户');expect(JSON.stringify(safe)).not.toContain('内部项目');if(profile.kind==='case'){profile.display.title='绝密客户';expect(()=>validateBusinessProfile(profile,a.content)).toThrow();}});
 it('paginates seven members without losing members or attaching unrelated sources to a page',()=>{
  const assets:BusinessAsset[]=Array.from({length:7},(_,i)=>{const sourceId=randomUUID();return {...corporate(),content:{...content,sources:[{...content.sources[0],id:sourceId}],blocks:[{kind:'paragraph',text:'隔离资料',sourceIds:[sourceId]}]},profile:businessProfileSchema.parse({kind:'team',employeeAccountId:null,name:{zh:'测试成员'+i},position:{zh:'测试角色'},team:'隔离团队',expertise:[],experience:{zh:'已确认经历'},qualifications:[],representativeProjects:[],projectRole:{zh:'测试分工'},reportsToAssetId:null,caseAssetIds:[],photo:null})};});
  const pages=buildBusinessPages(recipe('team-multiple'),assets,'zh','brief','standard');expect(pages).toHaveLength(3);expect(pages.flatMap(p=>p.content.blocks.flatMap(b=>b.kind==='team'?b.members:[]))).toHaveLength(7);expect(pages.map(p=>p.content.sources.length)).toEqual([3,3,1]);expect(pages[2].content.sources[0].id).toBe(assets[6].content.sources[0].id);
 });
 it('does not accept invented language, future protocol, external code or unbound AI insight input',()=>{expect(assistedInputSchema.safeParse({protocol:'pitch-assisted/1',facts:[randomUUID()],draft:content,status:'requires-independent-authorization'}).success).toBe(false);expect(recipeSchema.safeParse({...recipe('custom-content'),execute:'SQL'}).success).toBe(false);});
 it('routes metric plans and keeps capabilities without a source unavailable',()=>{const p=dynamic();expect(quarterPlans(p)[0]).toMatchObject({operation:'trend',metric:'rent',mode:'per_period'});expect(quarterPlans({...p,templateId:'vacancy-trend'})[0]).toMatchObject({metric:'vacancy'});expect(()=>quarterPlans({...p,templateId:'project-comparison'})).toThrow();expect(DYNAMIC_CAPABILITIES.filter(d=>d.status==='unavailable').map(d=>d.id)).toEqual(['lease-area-distribution']);});
 it('keeps all grouped columns in the authorized review while omitting audit counters from the generated slide', () => {
  const date = '2026-09-30', period = { year: 2026, quarter: 3 };
  const columns = [
    ['name', '子市场'], ['period', '期间'], ['value', '净有效租金'], ['usedCount', '有效样本'],
    ['denominator', '有效面积分母'], ['coverage', '候选覆盖'], ['vacancy_value', '空置率'],
    ['vacancy_coverage', '空置率 · 候选覆盖'],
  ].map(([key, label]) => ({ key, label, unit: null }));
  const result = resultViewSchema.parse({
    resultId: randomUUID(), snapshotId: 'test-snapshot', createdAt: date + 'T00:00:00Z', dataVersion: 'v1',
    scopeFingerprint: 'scope', registryVersion: '1', operation: 'group_aggregate', parameters: {}, analysis: {},
    limitations: [], sources: [{ id: 'record', table: 'building_metrics', recordId: 'record', field: 'rent',
      entityId: 'building', recordVersion: '1', rawValue: 95, unit: 'CNY/m2/month', period, recordedAt: null,
      businessAsOf: date, verification: 'database_only', original: null }],
    table: { id: 'test-table', columns, rows: ['CBD', '燕莎'].map(entityId => ({ entityId,
      cells: Object.fromEntries(columns.map(column => [column.key, { kind: 'text',
        value: column.key.endsWith('coverage') ? '缺失 0、无效 0' : column.key === 'name' ? entityId : column.label,
        sourceIds: ['record'] }])) })) },
  });
  const submarkets = ['CBD', '燕莎'];
  const p = dynamicParametersSchema.parse({ ...dynamic(), templateId: 'quarter-market-summary', chart: 'table', fields: [], submarkets,
    analysisResult: { requestId: randomUUID(), resultId: result.resultId,
      plan: { operation: 'group_aggregate', groupBy: 'submarket', metric: 'rent', scope: { inventory: 'tracked', submarkets }, period } } });
  const reviewed = resultContent(result, p, 'zh', date, 0, 'review');
  const tables = reviewed.blocks.flatMap(block => block.kind === 'table' ? [block] : []);
  expect(tables).toHaveLength(2);
  expect(tables.every(block => block.columns.length <= 6 && block.rows.length === 2
    && block.columns.slice(0, 2).join('/') === '子市场/期间')).toBe(true);
  expect(tables.flatMap(block => block.columns)).toEqual(expect.arrayContaining(columns.map(column => column.label)));
  expect(JSON.stringify(resultContent(result, p, 'zh', date, 0).blocks)).not.toMatch(/候选覆盖|缺失 0、无效 0/);
 });

 it('rejects empty rent-comparison samples with PITCH_DATA_UNAVAILABLE instead of failing chart schema validation',()=>{
  const p=dynamicParametersSchema.parse({...dynamic(),templateId:'rent-comparison',buildingIds:[randomUUID(),randomUUID()],chart:'bar'});
  const empty=resultViewSchema.parse({resultId:randomUUID(),snapshotId:'snap-1',createdAt:'2026-09-30T00:00:00Z',dataVersion:'v1',scopeFingerprint:'f'.repeat(64),registryVersion:'1',operation:'list',parameters:{},analysis:null,limitations:[],sources:[{id:'src-1',table:'building_metrics',recordId:'rec-1',field:'net_effective_rent',entityId:'ent-1',recordVersion:'1',rawValue:null,unit:'CNY/m2/month',period:{year:2026,quarter:3},recordedAt:null,businessAsOf:'2026-09-30',verification:'database_only',original:null}],table:{id:'tbl-1',columns:[{key:'name',label:'楼宇',unit:null}],rows:[]}});
  expect(()=>resultContent(empty,p,'zh','2026-09-30',0)).toThrow('PITCH_DATA_UNAVAILABLE');
 });
});
