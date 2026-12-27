import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SalesMaterialsPanel from '../components/sales-materials/SalesMaterialsPanel';
import { XLSX_MIME, DOCX_MIME, type MaterialAccess, type SalesMaterial } from '@/src/lib/sales-materials/model';
vi.mock('../components/sales-materials/SalesPdfViewer',()=>({default:({url,title}:{url:string;title:string})=><div aria-label={`${title} PDF`} data-url={url}/> }));
const mocks=vi.hoisted(()=>({list:vi.fn(),access:vi.fn()}));
vi.mock('@/src/services/salesMaterialsClient',()=>({salesMaterialReader:{list:mocks.list,access:mocks.access}}));
const buildingId='749e53a6-9d2e-40f0-8d36-e42a6e6ad36d';
const id='22222222-2222-4222-8222-222222222222';
const row:SalesMaterial={id,title:'空置面积表',document_date:null,source:'中海商务',notes:'不应显示的技术备注',original_name:'raw-file.png',mime_type:'image/png',file_size:1024,created_at:'2026-10-23T01:00:00Z'};
const access:MaterialAccess={provenance:{document_date_evidence:'',received:null,version_recorded_at:row.created_at,source_sha256:'a'.repeat(64)},preview_url:'https://synthetic.invalid/original',download_url:'https://synthetic.invalid/download',details:[{floor_unit:'6、7层连层',area_sqm:4996.77,orientation:'均有',delivery_time:'随时交付',delivery_condition:'遗留装修',asking_rent:350,rent_basis:'month',management_fee:33,price_note:'含税不含物业费',notes:''}]};
beforeEach(()=>{vi.clearAllMocks();mocks.list.mockResolvedValue({records:[row],count:1});mocks.access.mockResolvedValue(access);});
const open=(props?:{includeCommission?:boolean})=>render(<SalesMaterialsPanel buildingId={buildingId} buildingName="中建财富国际中心" onClose={vi.fn()} {...props}/>);
describe('极简只读销控',()=>{
  it('hides commission policies on the building detail sales control panel by default',async()=>{
    const second={...row,id:'44444444-4444-4444-8444-444444444444',series_key:'premium',scope_label:'臻选房源',mime_type:'application/pdf',content_types:['availability','commission'] as const};
    const commissionOnly={...row,id:'55555555-5555-4555-8555-555555555555',series_key:'comm',scope_label:'仅佣金',content_types:['commission'] as const};
    mocks.list.mockResolvedValue({records:[{...row,series_key:'standard',scope_label:'普通房源'},second,commissionOnly],count:3});
    mocks.access.mockResolvedValue(access);
    open();
    expect(await screen.findAllByRole('region',{name:'可租房源'})).toHaveLength(2);
    expect(screen.queryByRole('button',{name:'佣金政策'})).not.toBeInTheDocument();
    expect(screen.queryByText(/佣金/)).not.toBeInTheDocument();
  });
  it('shows complementary series together and leaves policy validity independent of data dates',async()=>{
    const second={...row,id:'44444444-4444-4444-8444-444444444444',series_key:'premium',scope_label:'臻选房源',mime_type:'application/pdf',content_types:['availability','commission'] as const};
    mocks.list.mockResolvedValue({records:[{...row,series_key:'standard',scope_label:'普通房源'},second],count:2});
    const policy={key:'agency',title:'代理佣金',scope:'臻选房源',summary:'1.5个月起',basis:'合同签约表面租金',valid_from:'2026-09-01',valid_until:'2027-02-28',validity_note:'',settlement:'',rules:[{kind:'base',label:'基础佣金',reward:'1.5个月起',condition:'',applicability:'stated'}],source_ref:'PDF第3页',notes:['原件：仅供参考，实际以签字/盖章版为准。']};
    mocks.access.mockImplementation((_building:string,material:string)=>Promise.resolve(material===id?access:{...access,details:[{...access.details[0],floor_unit:'3E',asking_rent:null}],commission_policies:[policy,{...policy,key:'retail',title:'商业佣金',source_ref:'PDF第4页'}],provenance:{...access.provenance,as_of:{value:'2026-10-13',evidence:'Hang Yu 确认'}}}));
    open({includeCommission:true});expect(await screen.findByRole('article',{name:'3E'})).toBeInTheDocument();expect(screen.getByRole('article',{name:'6、7层连层'})).toBeInTheDocument();
    expect(screen.getByText('未提供报价')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'佣金政策'}));
    expect(await screen.findByRole('article',{name:'代理佣金'})).toHaveTextContent('2026-09-01 — 2027-02-28');
    expect(screen.queryByText(/非现行政策/)).not.toBeInTheDocument();
    expect(screen.getAllByText('数据截至 2026.10.13')).toHaveLength(1);
    for (const note of screen.getAllByText(/仅供参考/)) expect(note).not.toBeVisible();
    expect(screen.queryByText('PDF第3页')).not.toBeInTheDocument();expect(screen.queryByText('PDF第4页')).not.toBeInTheDocument();
    expect(screen.queryByText('标准、奖励与适用条件')).not.toBeInTheDocument();
    expect(screen.queryByText('时间来源')).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'查看政策原件'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'数据截至 2026.10.13'}));
    expect(screen.getByText('依据：Hang Yu 确认')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'数据截至 2026.10.13'}));
    fireEvent.click(screen.getByRole('button',{name:'查看原件'}));expect(await screen.findByLabelText('空置面积表 PDF')).toHaveAttribute('data-url',`${access.preview_url}#page=3`);
  });
  it('shows availability immediately, with no management UI or explanatory copy',async()=>{
    open();expect(await screen.findByRole('region',{name:'可租房源'})).toBeInTheDocument();
    expect(screen.getByRole('article',{name:'6、7层连层'})).toHaveTextContent('4,996.77㎡');expect(screen.getByRole('article',{name:'6、7层连层'})).toHaveTextContent('350元/㎡/月');expect(screen.getByText('33 元/㎡/月')).toBeInTheDocument();
    expect(screen.getByText('含税不含物业费')).toBeInTheDocument();
    expect(screen.queryByText('上传业主资料')).not.toBeInTheDocument();expect(screen.queryByText('维护明细')).not.toBeInTheDocument();
    expect(screen.queryByText(/不应显示的技术备注/)).not.toBeInTheDocument();expect(screen.queryByText('raw-file.png')).not.toBeInTheDocument();expect(screen.getByText('业主日期未注明')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
  it('reveals each row’s time evidence without presenting ingestion as an owner update',async()=>{
    open({includeCommission:true});await screen.findByRole('region',{name:'可租房源'});
    expect(screen.queryByText('时效未核实')).not.toBeInTheDocument();
    expect(screen.queryByText('解析入库')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'业主日期未注明'}));
    expect(screen.getAllByText('接收时间未记录')).toHaveLength(1);
    expect(screen.getAllByText('未记录业主确认')).toHaveLength(1);
    expect(screen.getAllByText(/此时间不代表业主更新或确认/)).toHaveLength(1);
    expect(screen.getAllByText(/2026\/10\/23 09:00:00/)).toHaveLength(1);
    fireEvent.click(screen.getAllByRole('button',{name:'查看对应原件'})[0]);
    expect(await screen.findByRole('img')).toHaveAttribute('src',access.preview_url);
  });
  it('uses the user-provided data date in the header and each row while preserving its source',async()=>{
    const evidence="Hang Yu 本次会话答复‘10月15日’，按当前年份记为2026-10-15；原图未印日期。";
    mocks.access.mockResolvedValue({...access,details:[
      {...access.details[0],source_row_ref:'原图第1行',timing:{as_of:{value:'2026-10-15',evidence},confirmed:null}},
      {...access.details[0],floor_unit:'25层',source_row_ref:'原图第2行',timing:{as_of:{value:'2026-10-15',evidence},confirmed:null}},
    ]});
    open({includeCommission:true});await screen.findByRole('region',{name:'可租房源'});
    expect(screen.getByText('数据截至 2026.10.15')).toBeInTheDocument();
    expect(screen.queryByText('业主日期未注明')).not.toBeInTheDocument();
    expect(screen.queryByText('时效未核实')).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'6、7层连层 · 时间来源'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'数据截至 2026.10.15'}));
    expect(screen.getAllByText(`依据：${evidence}`)).toHaveLength(1);
    expect(screen.getAllByText('未记录业主确认')).toHaveLength(1);
    expect(screen.getByText('原图第1行；原图第2行')).toBeInTheDocument();
  });
  it('shares timing evidence across matching rows and keeps mixed dates individually traceable',async()=>{
    const event={value:'2026-10-13',evidence:'Hang Yu 确认10月13日'};
    const nextEvent={value:'2026-10-15',evidence:'业主另行确认10月15日'};
    mocks.access.mockResolvedValue({...access,provenance:{...access.provenance,as_of:event},details:[
      {...access.details[0],timing:{as_of:event,confirmed:null}},
      {...access.details[0],floor_unit:'25层',timing:{as_of:nextEvent,confirmed:null}},
    ]});
    open({includeCommission:true});await screen.findByRole('region',{name:'可租房源'});
    expect(screen.getByRole('button',{name:'数据日期见各房源'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'25层 · 时间来源'}));
    expect(screen.getByText(`依据：${nextEvent.evidence}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'25层 · 时间来源'}));
    fireEvent.click(screen.getByRole('button',{name:'数据日期见各房源'}));
    expect(screen.getByText(`依据：${event.evidence}`)).toBeInTheDocument();
    expect(screen.getByText(`依据：${nextEvent.evidence}`)).toBeInTheDocument();
  });
  it('shows project values without repeated page references and retains the date and original entries',async()=>{
    mocks.list.mockResolvedValue({records:[{...row,content_types:['brochure']}],count:1});
    mocks.access.mockResolvedValue({...access,details:[],project_facts:[{label:'净高',value:'2.8米',source_ref:'PDF第9页基本参数'},{label:'空调',value:'VAV系统',source_ref:'PDF第9页'}],provenance:{...access.provenance,as_of:{value:'2026-10-13',evidence:'Hang Yu 确认'}}});
    open();expect(await screen.findByText('2.8米')).toBeInTheDocument();
    expect(screen.getByText('VAV系统')).toBeInTheDocument();
    expect(screen.queryByText(/PDF第9页/)).not.toBeInTheDocument();
    expect(screen.queryByText('解析入库')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'数据截至 2026.10.13'}));
    expect(screen.getByText('依据：Hang Yu 确认')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'查看原件'}));
    expect(await screen.findByRole('img')).toHaveAttribute('src',access.preview_url);
  });
  it('keeps the preview visible but disables downloading when the API returns a read-only result', async () => {
    mocks.access.mockResolvedValue({ ...access, can_download: false, download_url: null });
    open();
    await screen.findByRole('region', { name: '可租房源' });
    fireEvent.click(screen.getByRole('button', { name: '查看原件' }));
    expect(await screen.findByRole('img')).toHaveAttribute('src', access.preview_url);
    expect(screen.getByRole('button', { name: '只读，不能下载原件' })).toBeDisabled();
  });
  it('renders stored workbook cells without an original URL in a read-only preview', async () => {
    mocks.list.mockResolvedValue({ records: [{ ...row, mime_type: XLSX_MIME }], count: 1 });
    mocks.access.mockResolvedValue({ ...access, can_download: false, download_url: null, preview_url: null,
      workbook_preview: { sheets: [{ name: '楼座', rows: [['合成单元']] }] } });
    open();
    await screen.findByRole('region', { name: '可租房源' });
    fireEvent.click(screen.getByRole('button', { name: '查看原件' }));
    expect(await screen.findByText('合成单元')).toBeVisible();
    expect(screen.getByRole('button', { name: '只读，不能下载原件' })).toBeDisabled();
  });
  it('explains the absence of a download-only document during simulation', async () => {
    sessionStorage.setItem('__impersonation_state', JSON.stringify({ targetUserId: 'employee', sessionId: 'session' }));
    try {
      mocks.list.mockResolvedValue({ records: [{ ...row, mime_type: DOCX_MIME }], count: 1 });
      mocks.access.mockResolvedValue({ ...access, can_download: false, download_url: null, preview_url: null });
      open();
      await screen.findByRole('region', { name: '可租房源' });
      expect(screen.getByText('模拟期间不提供原件下载')).toBeVisible();
      expect(screen.queryByRole('button', { name: /下载原件|查看原件/ })).toBeNull();
    } finally { sessionStorage.removeItem('__impersonation_state'); }
  });
  it('opens the stored original, zooms and returns to the same availability',async()=>{
    open({includeCommission:true});await screen.findByRole('region',{name:'可租房源'});fireEvent.click(screen.getByRole('button',{name:'查看原件'}));
    expect(await screen.findByRole('img')).toHaveAttribute('src',access.preview_url);
    fireEvent.click(screen.getByRole('button',{name:'放大原件'}));expect(screen.getByText('125%')).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'下载原件'})).not.toHaveAttribute('href');
    fireEvent.click(screen.getByRole('button',{name:'返回房源'}));expect(screen.getByRole('region',{name:'可租房源'})).toBeInTheDocument();
  });
  it('only offers version selection when another version exists and guards stale data',async()=>{
    const nextId='44444444-4444-4444-8444-444444444444';mocks.list.mockResolvedValue({records:[row,{...row,id:nextId,title:'历史版',created_at:'2026-10-22T01:00:00Z'}],count:2});
    let resolveNext!:(value:MaterialAccess)=>void;
    mocks.access.mockImplementation((_building:string,material:string)=>material===id?Promise.resolve(access):new Promise(resolve=>{resolveNext=resolve;}));
    open({includeCommission:true});await screen.findByRole('region',{name:'可租房源'});fireEvent.change(screen.getByLabelText('资料版本'),{target:{value:nextId}});
    await waitFor(()=>expect(screen.queryByRole('region',{name:'可租房源'})).not.toBeInTheDocument());
    await act(async()=>resolveNext({...access,details:[{...access.details[0],floor_unit:'历史房源'}]}));
    expect(await screen.findByRole('article',{name:'历史房源'})).toBeInTheDocument();
  });
  it('shows a concise empty state without dummy inventory',async()=>{
    mocks.list.mockResolvedValue({records:[],count:0});open();expect(await screen.findByText('暂无销控资料')).toBeInTheDocument();expect(mocks.access).not.toHaveBeenCalled();
  });
  it('retries a failed real read',async()=>{
    mocks.list.mockRejectedValueOnce(new Error('读取失败'));open();expect(await screen.findByRole('alert')).toHaveTextContent('读取失败');
    fireEvent.click(screen.getByRole('button',{name:'重试'}));expect(await screen.findByRole('region',{name:'可租房源'})).toBeInTheDocument();
  });
  it('renders the stored PDF without extra instructions',async()=>{
    mocks.list.mockResolvedValue({records:[{...row,mime_type:'application/pdf'}],count:1});open();await screen.findByRole('region',{name:'可租房源'});fireEvent.click(screen.getByRole('button',{name:'查看原件'}));
    expect(await screen.findByLabelText('空置面积表 PDF')).toHaveAttribute('data-url',access.preview_url);expect(screen.getByRole('button',{name:'下载原件'})).toBeInTheDocument();
  });
});

 describe('历史资料无需在线原件',()=>{
  it('shares one historical period while preserving each original source',async()=>{
    const period='历史资料；未注明的资料日期保持未知';
    const first={...row,series_key:'tower-a',scope_label:'A座原文',content_types:['brochure'] as const,historical_context:{period_label:period,evidence:'原件未注明日期',not_current:true as const}};
    const second={...first,id:'33333333-3333-4333-8333-333333333333',series_key:'tower-b',scope_label:'B座原文'};
    mocks.list.mockResolvedValue({records:[first,second],count:2});
    mocks.access.mockImplementation((_building:string,material:string)=>Promise.resolve({...access,details:[],preview_url:null,download_url:null,project_facts:[{label:'层高口径',value:material===id?'A座保留原文':'B座保留原文',source_ref:material===id?'原件第3页':'原件第8页'}]}));
    open();await screen.findByText('B座保留原文');
    expect(screen.getByRole('button',{name:period})).toBeVisible();
    expect(screen.getAllByText(period,{exact:true,selector:'button, span'})).toHaveLength(1);
    for(const [scope,source] of [['A座原文','原件第3页'],['B座原文','原件第8页']]) {
      const section=screen.getByRole('region',{name:scope});
      fireEvent.click(within(section).getByText('资料来源',{exact:true}));
      expect(within(section).getByText(`层高口径：${source}`)).toBeVisible();
    }
  });
  it('keeps each material date in a mixed historical and current view',async()=>{
    const historical={...row,series_key:'historical',scope_label:'历史范围',content_types:['brochure'] as const,historical_context:{period_label:'2023年；日期未知',evidence:'历史归档',not_current:true as const}};
    const current={...row,id:'33333333-3333-4333-8333-333333333333',series_key:'current',scope_label:'当前范围',document_date:'2026-10-13',content_types:['brochure'] as const};
    mocks.list.mockResolvedValue({records:[historical,current],count:2});
    mocks.access.mockResolvedValue({...access,details:[],project_facts:[{label:'参数',value:'原文参数',source_ref:'对应原件'}]});
    open();const historicalSection=await screen.findByRole('region',{name:'历史范围'});
    expect(within(historicalSection).getByText('历史资料 · 2023年；日期未知')).toBeVisible();
    expect(within(screen.getByRole('region',{name:'当前范围'})).getByText('资料日期 2026.10.13')).toBeVisible();
    expect(screen.getByRole('button',{name:'数据日期见各份资料'})).toBeVisible();
  });
  it('shows extracted policies and source conditions without preview controls',async()=>{
    const historical={period_label:'2023年；日期未知',evidence:'历史归档',not_current:true as const};
    mocks.list.mockResolvedValue({records:[{...row,historical_context:historical,content_types:['commission']}],count:1});
    mocks.access.mockResolvedValue({...access,preview_url:null,download_url:null,details:[],commission_policies:[{key:'history',title:'历史佣金条款',scope:'指定单元',summary:'基础2个月',basis:'净租金',valid_from:null,valid_until:null,validity_note:'起止未知',settlement:'原页未注明',rules:[{kind:'base',label:'基础',reward:'2个月',condition:'指定单元',applicability:'stated'}],source_ref:'历史楼书.pdf 第12页',notes:['奖励不能叠加']} ]});
    open({includeCommission:true});expect(await screen.findByRole('article',{name:'历史佣金条款'})).toBeInTheDocument();
    expect(screen.getByRole('heading',{name:'历史佣金 · 非现行政策'})).toBeVisible();
    expect(screen.queryByRole('button',{name:'查看原件'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('佣金明细'));
    expect(screen.getByText('奖励不能叠加')).toBeVisible();expect(screen.getByText('来源：历史楼书.pdf 第12页')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'历史资料 · 2023年；日期未知'}));
    expect(screen.getByText('原件已本地归档')).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'查看对应原件'})).not.toBeInTheDocument();
  });
  it('labels several historical policies once without applying the label to current materials',async()=>{
    const historical_context={period_label:'2023年',evidence:'历史归档',not_current:true as const};
    const second={...row,id:'33333333-3333-4333-8333-333333333333',scope_label:'历史资料二',historical_context};
    const current={...row,id:'44444444-4444-4444-8444-444444444444',scope_label:'当前资料'};
    const records=[{...row,scope_label:'历史资料一',historical_context},second,current].map(material=>({...material,content_types:['commission']}));
    mocks.list.mockResolvedValue({records,count:records.length});
    mocks.access.mockImplementation((_building:string,material:string)=>Promise.resolve({
      ...access,details:[],commission_policies:[{key:'policy',title:`佣金条款 ${material}`,scope:'指定单元',summary:'基础2个月',basis:'净租金',valid_from:null,valid_until:null,rules:[],notes:[],source_ref:'原件第1页'}],
    }));
    open({includeCommission:true});
    const history=await screen.findByRole('region',{name:'历史佣金 · 非现行政策'});
    expect(within(history).getAllByRole('article')).toHaveLength(2);
    expect(screen.getAllByText(/非现行政策/)).toHaveLength(1);
    expect(within(screen.getByRole('region',{name:'当前资料'})).getByRole('article')).toBeVisible();
  });
 });
it('keeps a return control when changing from a cloud original to a locally archived version',async()=>{
  const local={...row,id:'33333333-3333-4333-8333-333333333333',content_types:['commission'],historical_context:{period_label:'历史',evidence:'合成',not_current:true}};
  mocks.list.mockResolvedValue({records:[row,local],count:2});
  mocks.access.mockImplementation((_building:string,material:string)=>Promise.resolve(material===id?access:{...access,preview_url:null,download_url:null,details:[]}));
  open({includeCommission:true});await screen.findByRole('region',{name:'可租房源'});
  fireEvent.click(screen.getByRole('button',{name:'查看原件'}));
  fireEvent.change(screen.getByRole('combobox',{name:'资料版本'}),{target:{value:local.id}});
  expect(await screen.findByText('原件已本地归档，暂无在线预览。')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'返回房源'}));
  expect(await screen.findByRole('region',{name:'可租房源'})).toBeInTheDocument();
});

it('distinguishes equally titled unknown-date versions by their original filenames',async()=>{
  const first={...row,title:'项目历史参数',historical_context:{period_label:'历史日期未知',evidence:'合成来源',not_current:true},content_types:['brochure'],original_name:'项目介绍_推介版.pdf'};
  const second={...first,id:'33333333-3333-4333-8333-333333333333',original_name:'项目介绍_早期版.pdf'};
  mocks.list.mockResolvedValue({records:[first,second],count:2});mocks.access.mockResolvedValue({...access,details:[],preview_url:null,download_url:null,project_facts:[{label:'楼层口径',value:'系统快照building_floors=42、floors_above=38，不能视为直接矛盾。',source_ref:'楼书第19页'},{label:'关联依据',value:'名称与位置一致，保留候选系统关联，生产写入前复核。',source_ref:'楼书第5页'}]});
  open();expect(await screen.findByRole('option',{name:/项目介绍_推介版.pdf/})).toBeInTheDocument();expect(screen.getByRole('option',{name:/项目介绍_早期版.pdf/})).toBeInTheDocument();
  expect(await screen.findAllByText(/系统记录楼层=42、地上实际楼层=38/)).toHaveLength(2);
  expect(screen.queryByText(/building_floors|floors_above|保留候选系统关联|生产写入前复核/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox',{name:'资料版本'}),{target:{value:second.id}});
  await waitFor(()=>expect(screen.getAllByText(/系统记录楼层=42/)).toHaveLength(1));
});
it('renders business-ready notes while preserving source conflicts and unknown deadlines',async()=>{
 mocks.list.mockResolvedValue({records:[{...row,content_types:['brochure']}],count:1});
 mocks.access.mockResolvedValue({...access,details:[],project_facts:[{label:'楼层',value:'系统快照building_floors=42、floors_above=38；966㎡与996㎡冲突，待核。',source_ref:'原页19'},{label:'说明',value:'名称与位置一致，保留候选系统关联，生产写入前复核。年份未知，valid_until留空。',source_ref:'原页5'}]});
 open();expect(await screen.findByText(/系统记录楼层=42、地上实际楼层=38；966㎡与996㎡冲突，待核/)).toBeInTheDocument();
 expect(screen.getByText(/名称与位置一致。年份未知，有效截止日期未知/)).toBeInTheDocument();
 expect(screen.queryByText(/building_floors|floors_above|valid_until|候选系统关联|写入前复核/)).not.toBeInTheDocument();
});
