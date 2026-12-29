import { expect, it } from 'vitest';
import { extractDeal, verifiedSuggestion, type Field } from '../dealExtraction';

const ctx = { buildings: [
  { id: 'a', name: '嘉里中心', former_names: ['嘉里'] },
  { id: 'b', name: '国贸中心三期', former_names: ['国贸三期', '国贸'] },
] };
const rows = (text: string) => extractDeal(text, ctx).values;
const values = (text: string) => Object.fromEntries(rows(text).map(i => [i.field, i.value]));
const item = (text: string, field: Field) => rows(text).find(i => i.field === field);

it('无标点长口述不丢字段、不串单位', () => {
  const text = '星河科技是民企从嘉里中心搬到国贸三期A座18层面积一千二百平面租每天八块五有效价每天七块八租期两年半免租两个月2027年3月起租';
  expect(values(text)).toMatchObject({
    company:'星河科技', enterprise_type:'民企', old_address:'嘉里中心', new_building:'国贸中心三期',
    demand_type:'搬迁', floor_info:'A座', floor:'18', area_sqm:1200, face_rent:8.5,
    effective_rent:7.8, lease_term_months:30, rent_free_months:2, lease_start_month:'2027-03',
  });
  expect(rows(text).filter(v=>v.unit).map(v=>v.unit)).toEqual(['daily','daily']);
});
it('连续改口以最终企业、面积、有效价为准', () => {
  const text = '企业：星海科技，不对，是星河科技，面积1200平，说错了，1500平，有效租金每天7.8，不对不对，是八块零五';
  expect(values(text)).toMatchObject({company:'星河科技',area_sqm:1500,effective_rent:8.05});
  expect(rows(text).filter(i=>i.unit)).toHaveLength(1);
});
it.each([['心租','新租'],['续组','续租'],['阔租','扩租'],['搬千','搬迁']])('语音错字 %s', (word, demand) => {
  expect(values(word+'，面基1.2k平，表免租今每天八块五，有校每天七块八，棉租两个月，装休一个月，起组2027年3月')).toMatchObject({
    demand_type:demand,area_sqm:1200,face_rent:8.5,effective_rent:7.8,rent_free_months:2,fit_out_months:1,lease_start_month:'2027-03',
  });
});
it.each([['国帽三期','国贸中心三期'],['加里中心','嘉里中心']])('口述楼名 %s', (name, building) => {
  expect(values('在'+name+'18F新租800平')).toMatchObject({new_building:building,floor:'18',area_sqm:800});
});
it.each([['一万二',12000],['一万零二百',10200],['两万零五百',20500],['一千零五十',1050],['两百五',250],['两千五',2500],['三点五万',35000],['0.8万',8000]] as const)('面积 %s', (raw,n) => {
  expect(values('面积'+raw+'平').area_sqm).toBe(n);
});
it.each([['面租每天八块五','face_rent',8.5],['面租每天八块零五','face_rent',8.05],['租期一年半','lease_term_months',18],['租期两年半','lease_term_months',30],['租期半年','lease_term_months',6],['45天免租','rent_free_months',1.5],['一个半月装修期','fit_out_months',1.5],['90天免租','rent_free_months',3]] as const)('租约 %s',(raw,field,n)=>{
  const row = item(raw,field);
  expect(row?.value).toBe(n);
  if (field.endsWith('_months') && !Number.isInteger(n)) expect(row?.confidence).not.toBe('high');
});
it.each(['两千出头','一千二百多','三四百平','800-1000平','大概两百六'])('约数不直填 %s', raw=>{
  const result = extractDeal('面积'+raw,ctx);
  expect(result.values.every(v=>v.confidence !== 'high')).toBe(true);
  expect([...result.notes,...result.values.map(v=>v.uncertainReason)].join('')).toMatch(/范围|约数/);
});
it.each([['10,000 sqft',10000],['一万平方英尺',10000],['5000尺',5000]] as const)('英尺 %s',(raw,n)=>{
  const row = item(raw,'area_sqm');
  expect(row?.value).toBeCloseTo(n/10.7639,2);
  expect(row?.confidence).toBe('medium');
  expect(row?.uncertainReason).toContain(String(n));
});
it.each(['1. 星河科技国贸800平 2. 天海商贸嘉里900平','星河科技签了国贸800平，天海商贸签了嘉里900平','企业\t面积\n星河\t800\n天海\t900','客户：星河，楼宇：嘉里\n客户：天海，国贸新租900平'])('阻断 %s',text=>{
  expect(extractDeal(text,ctx)).toMatchObject({scope:'multiple_deals',values:[]});
});
it.each([['从嘉里800平搬到国贸1500平','扩大面积'],['国贸新签1500平，原嘉里2000平缩租','缩减面积']])('搬迁方向 %s',(text,change)=>{
  expect(values(text)).toMatchObject({new_building:'国贸中心三期',old_address:'嘉里中心',area_sqm:1500,demand_type:'搬迁',relocation_area_change:change});
});
it('多人转发问答按单笔合并',()=>{
  const text = '老王 2026-12-28 14:20：哪家公司？\n小李 2026-12-28 14:21：星河科技在国贸三期新租\n老王 2026-12-28 14:22：多少平？\n小李 2026-12-28 14:23：1500平，面租每月260';
  expect(values(text)).toMatchObject({company:'星河科技',area_sqm:1500,face_rent:260,new_building:'国贸中心三期'});
  expect(values(text)).not.toHaveProperty('transaction_date');
});
it('连层且价格多轮谈判',()=>{
  expect(values('国贸18-19层合计2400平，报价300，还价240，成交价260')).toMatchObject({floor:'18-19',area_sqm:2400,face_rent:260});
});
it.each(['还在谈','意向','没签','预计下月签','黄了'])('未签 %s',status=>{
  const result = extractDeal('星河科技新租1200平，'+status,ctx);
  expect(result.scope).toBe('not_closed');
  expect(result.notes.join('')).toContain('成交');
  expect(result.values.every(i=>i.confidence!=='high')).toBe(true);
});
it.each(['之前以为黄了今天正式签约了','装修还在谈但租赁合同已签完'])('已签反转 %s',status=>{
  expect(item('面积1200平，'+status,'area_sqm')?.confidence).toBe('high');
});
it.each([8.5,260,38])('无单位不能洗白 %s',value=>{
  const sourceSnippet = '面租'+value;
  const result = extractDeal(sourceSnippet,ctx,[{field:'face_rent',value,unit:value<35?'daily':'monthly',confidence:'high',sourceSnippet}]);
  expect(result.values[0]).toMatchObject({confidence:'medium',uncertainReason:expect.stringContaining('日/月')});
});
it.each([['租金260含物业35',260],['300含税含物业',300]] as const)('附加费用 %s',(text,value)=>{
  expect(rows(text).filter(i=>i.unit)).toMatchObject([{field:'face_rent',value,uncertainReason:expect.stringContaining('物业')}]);
});
it('物业费不能作为有效租金证据',()=>{
  expect(verifiedSuggestion('租金260含物业35',{field:'effective_rent',unit:'monthly',value:35,sourceSnippet:'35',confidence:'high'},ctx)).toBeUndefined();
});
it('倒挂双项提醒',()=>{
  expect(rows('表面220有效260').filter(i=>i.unit)).toMatchObject([220,260].map(value=>({value,uncertainReason:expect.stringContaining('高于')})));
});
it.each(['月总租金30万','年租金360万','年租金360元','月总租金900元'])('总价不能写入单价 %s',text=>{
  expect(rows(text).filter(i=>i.unit)).toEqual([]);
});
it('到期月不作为成交依据',()=>{
  expect(verifiedSuggestion('2029年12月到期',{field:'transaction_year',value:2029,sourceSnippet:'2029',confidence:'high'},ctx)).toBeUndefined();
});
it('成交日期与年份季度相矛盾时三项全提醒',()=>{
  const dates=rows('成交日期2026-12-28，成交年份2025，成交季度Q1').filter(i=>i.field.startsWith('transaction_'));
  expect(dates).toHaveLength(3);
  expect(dates.every(i=>i.confidence!=='high' && i.uncertainReason)).toBe(true);
});

it('区间末端截短证据不能变成确定面积',()=>{
  const result = extractDeal('面积800-1000平',ctx,[{field:'area_sqm',value:1000,sourceSnippet:'1000平',confidence:'high'}]);
  expect(result.values.some(v=>v.confidence==='high')).toBe(false);
});
it('不能从总价中截取数字或把明确附加费塞进租金',()=>{
  for (const [text, sourceSnippet] of [['月总租金30万','30'],['年租金360万','360'],['含物业费每月40元','40元']]) {
    expect(verifiedSuggestion(text,{field:'face_rent',unit:'monthly',value:Number.parseFloat(sourceSnippet),sourceSnippet,confidence:'high'},ctx)).toBeUndefined();
  }
});
it('中文原址面积与 AI 旧证据不得覆盖新租面积',()=>{
  const text = '从嘉里八百平搬到国贸一千五百平';
  const result = extractDeal(text,ctx,[{field:'area_sqm',value:800,sourceSnippet:'八百平',confidence:'high'}]);
  expect(result.values.find(v=>v.field==='area_sqm')?.value).toBe(1500);
});
it('无标点租期后的单位租金不是年租金',()=>{
  expect(values('国贸新租800平租期三年租金每月260').face_rent).toBe(260);
});
it('先说免租后说装修时不能将免租天数搬给装修',()=>{
  expect(values('免租90天装修期一个半月')).toMatchObject({rent_free_months:3,fit_out_months:1.5});
});
it('同一笔连续改口时拒绝旧租金回填',()=>{
  const text = '有效租金每天七块八，说错了，是八块零五';
  const result = extractDeal(text,ctx,[{field:'effective_rent',value:7.8,unit:'daily',sourceSnippet:'每天七块八',confidence:'high'}]);
  expect(result.values.find(i=>i.field==='effective_rent')?.value).toBe(8.05);
});
it('报价和还价均不产生实签项',()=>{
  expect(rows('报价面租每月300，还价有效租金240').filter(v=>v.unit)).toEqual([]);
});
it('单笔改口与带楼宇、面积的原新址描述不构成第二笔',()=>{
  expect(extractDeal('企业：青川科技，面积800平，改为企业：山海科技，面积900平',ctx).scope).toBe('single_deal');
  expect(extractDeal('1. 原址嘉里800平 2. 新址国贸1500平，搬迁',ctx).scope).toBe('single_deal');
});

it('无标点跨字段改口仍采用最后一次确认',()=>{
  const result = values('企业星海科技不对是星河科技面积1200平不对是1500平有效租金每天7.8不对是8.05');
  expect(result).toMatchObject({company:'星河科技',area_sqm:1500,effective_rent:8.05});
});
it('以往报价、还价不能覆盖聊天中的最终成交价',()=>{
  expect(values('报价面租每月300还价240最终成交价260').face_rent).toBe(260);
});
it('搬迁面积做对比时区分新旧址相邻的简称与楼层',()=>{
  const result = values('企业星河科技从嘉里800平搬到国贸18-19层合计1500平');
  expect(result).toMatchObject({company:'星河科技',old_address:'嘉里中心',new_building:'国贸中心三期',floor:'18-19',area_sqm:1500,relocation_area_change:'扩大面积'});
});
it('不把意向变成既成事实，也不把公司名里的意向当谈判状态',()=>{
  expect(extractDeal('企业：意向科技，国贸新租1500平',ctx).scope).toBe('single_deal');
});
it('日期冲突不能被模型只确认其中一个季度冲掉',()=>{
  const result = extractDeal('2026年12月28日成交，成交季度Q1',ctx,[{field:'transaction_quarter',value:'Q1',sourceSnippet:'Q1',confidence:'high'}]);
  expect(result.values.filter(i=>i.field.startsWith('transaction_'))).toHaveLength(3);
  expect(result.values.filter(i=>i.field.startsWith('transaction_')).every(i=>i.confidence!=='high')).toBe(true);
});

it.each(['面租每月200～250元','面租每月200–250元','面租每月200—250元','面租每月200到两百五元','面租每月约260元','面租每月200至250元','面租每月260元左右','面积约八百平','面积八百到一千平'])('约数和区间不预选 %s',text=>{
  const field = text.startsWith('面租')?'face_rent':'area_sqm';
  const row = item(text,field);
  expect(row?.uncertainReason).toMatch(/约数|范围/);
  expect(row?.confidence).not.toBe('high');
  const merged = extractDeal(text,ctx,[{field,value:Number(row?.value),unit:row?.unit,sourceSnippet:text,confidence:'high'}]);
  expect(merged.values.find(v=>v.field===field)?.confidence).not.toBe('high');
});
it('无后缀不同主体必须阻断，改口和同一客户仍可识别',()=>{
  expect(extractDeal('星河新租800平，远洋续租900平，面租每月200',ctx)).toMatchObject({scope:'multiple_deals',values:[]});
  for (const text of ['星河新租800平，不对，改为远洋续租900平','星河新租800平，星河新租800平','从嘉里800平搬到国贸1500平'])
    expect(extractDeal(text,ctx).scope).toBe('single_deal');
});
it('取消、租赁已签和信息不足分别处理',()=>{
  expect(item('面积800平，取消','area_sqm')?.confidence).toBe('medium');
  expect(item('面积800平，装修还在谈，租赁已签','area_sqm')?.confidence).toBe('high');
  const result = extractDeal('星河科技新租800平',ctx,[],'insufficient');
  expect(result.values.length).toBeGreaterThan(0);
  expect(result.values.every(v=>v.confidence!=='high' && v.uncertainReason)).toBe(true);
  expect(result.notes.join('')).toContain('不足');
});
it('拒绝凭空补年份和截断数字',()=>{
  for (const [raw,sourceSnippet,field,value] of [
    ['新租1200平方米','新租','transaction_year',2026],['面积1200平','200平','area_sqm',200],
    ['面租每月1200元','200元','face_rent',200],['免租12个月','2个月','rent_free_months',2],
    ['面积1,200平','200平','area_sqm',200],['面积1200平','120','area_sqm',120],
  ] as const) expect(verifiedSuggestion(raw,{field,value,sourceSnippet,confidence:'high',unit:field==='face_rent'?'monthly':undefined},ctx)).toBeUndefined();
  expect(verifiedSuggestion('2026年成交',{field:'transaction_year',value:2026,sourceSnippet:'2026年',confidence:'high'},ctx)?.confidence).toBe('high');
});
it('无楼宇档案的搬迁只保留名称',()=>{
  const result=extractDeal('从嘉里800平搬到国贸1500平',{buildings:[]});
  expect(Object.fromEntries(result.values.map(i=>[i.field,i.value]))).toMatchObject({old_address:'嘉里',new_building:'国贸',area_sqm:1500});
});

it('千分位不拆散两笔成交的主体和面积',()=>{
  expect(extractDeal('星河新租1,200平，远洋续租900平，面租每月200',ctx))
    .toMatchObject({scope:'multiple_deals',values:[]});
});
it.each([
  ['装修期两个月已取消签约','not_closed'],['已取消签约','not_closed'],['取消签约','not_closed'],['租赁已签，装修还在谈','single_deal'],
  ['装修还在谈，租赁已签','single_deal'],['租赁未签，装修已签','not_closed'],
  ['租赁未签装修已签','not_closed'],['租赁已签装修还在谈','single_deal'],
] as const)('只以租赁状态判定 %s',(status,scope)=>{
  const result = extractDeal('面积800平，'+status,ctx);
  expect(result.scope).toBe(scope);
  expect(result.values.find(v=>v.field==='area_sqm')?.confidence).toBe(scope==='not_closed'?'medium':'high');
});
it.each([
  ['合同号120260','合同号120260'],['合同号120260','2026'],['面积2026平','2026'],['面积2026平','面积2026平'],
  ['合同号2026','2026'],['合同号120260Q1','合同号120260Q1'],
])('不把编号或面积当年份 %s %s',(raw,sourceSnippet)=>{
  expect(verifiedSuggestion(raw,{field:'transaction_year',value:2026,sourceSnippet,confidence:'high'},ctx)?.confidence).not.toBe('high');
  expect(item(raw,'transaction_year')?.confidence).not.toBe('high');
});
it.each(['2026年成交','2026Q2成交','2026-12成交','成交年份：2026'])('年份截取需有时间上下文 %s',raw=>{
  expect(verifiedSuggestion(raw,{field:'transaction_year',value:2026,sourceSnippet:'2026',confidence:'high'},ctx)?.confidence).toBe('high');
});

it.each(['～','–','—','到'])('证据只引租金区间的首端仍需核对 %s',separator=>{
  const raw = '面租每月200'+separator+'两百五元';
  expect(verifiedSuggestion(raw,{field:'face_rent',value:200,unit:'monthly',confidence:'high',sourceSnippet:'面租每月200'},ctx))
    .toMatchObject({confidence:'medium',uncertainReason:expect.stringMatching(/范围/)});
});

it.each(['但','但是','不过','可是','然而'])('装修方案后用%s转折时保留租房合同状态',word=>{
  const result = extractDeal('面积800平，装修方案已定'+word+'租房合同未签',ctx);
  expect(result.scope).toBe('not_closed');
  expect(result.values.find(v=>v.field==='area_sqm')?.confidence).toBe('medium');
});
it('装修洽谈不遮住转折后已签的租赁合同',()=>{
  expect(item('面积800平，装修还在谈，但租赁合同已签','area_sqm')?.confidence).toBe('high');
});
it.each(['合同编号2026-12-01','合同号：2026/12/01','编号 2026.12.01','单号2026年12月1日',
  '流水号2026Q4','项目号2026-12-01','编码：2026-12-01','成交年份：20260','成交年份：12026',
  '2026-12-011','12026-12-01'])('编号和长数字不能生成成交时间 %s',fragment=>{
  const result=rows('面积800平，'+fragment);
  expect(result.find(v=>v.field==='area_sqm')?.value).toBe(800);
  expect(result.filter(v=>v.field.startsWith('transaction_'))).toEqual([]);
});
it('编号与真实成交日期共存时只保留真实成交时间',()=>{
  expect(values('合同编号2026-12-01，成交日期2025-04-10，面积800平')).toMatchObject({
    transaction_date:'2025-04-10',transaction_year:2025,transaction_quarter:'Q2',
  });
});

it.each(['合同编号HT-2026-12-01','合同号BJ/2026-12-01','编号NO_20261201','单号2026-12-01',
  '流水号：BJ_A-2026Q4','项目号HT-2026-12-01/A','编码 BJ/2026-12-01','ID: NO_2026-12-01','IDHT-2026-12-01',
])('完整编号不贡献成交日期 %s',code=>{
  const result = rows('面积800平，'+code);
  expect(result.find(v=>v.field==='area_sqm')?.value).toBe(800);
  expect(result.filter(v=>v.field.startsWith('transaction_'))).toEqual([]);
});
it('排除完整合同编号后保留独立签约日期',()=>{
  expect(values('合同编号HT-2026-12-01，2026-12-15签约')).toMatchObject({
    transaction_date:'2026-12-15',transaction_year:2026,transaction_quarter:'Q4',
  });
});
