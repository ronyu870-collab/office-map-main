import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pitchHandoffPrefix, readPitchHandoff, type PitchHandoffNavigation } from '@/src/lib/pitch-shared/handoff-navigation';
import { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import { pitchEntryInput } from '@/src/lib/pitch-v2/handoff';
import { themeIds, designSpec } from '@/src/lib/shared-intelligence/design/spec';
import { classicOutline } from '@/src/lib/pitch-v2/classic-generation';
import { planRequestSchema, type PlanPitchRequest } from '@/src/lib/pitch-v2/outline-types';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { PitchWorkbench } from '../PitchWorkbench';
import { pitchRequest } from '../client';

vi.mock('../client', async original => ({ ...await original<typeof import('../client')>(), pitchRequest: vi.fn() }));

const api = vi.mocked(pitchRequest);
const account = 'guided-ppt';
const { plan, deck } = createPitchPreset('law-firm');

vi.mock('@/src/lib/pitch-v2/draft-cloud', async original=>({
  ...await original<typeof import('@/src/lib/pitch-v2/draft-cloud')>(),createPitchDraftCloud:()=>undefined,
}));
const visual = classicOutline(plan);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function setBrief(value = '做个季度汇报') {
  fireEvent.change(screen.getByRole('textbox', { name: '演示需求' }), { target: { value } });
}
async function renderStudio(handoff?: PitchHandoffNavigation) {
  const view = render(<PitchWorkbench userId={account} canManage handoff={handoff} />);
  if (!handoff && !new URLSearchParams(window.location.search).has('draft')) {
    await screen.findByRole('textbox', { name: '演示需求' });
  }
  return view;
}
const calls = () => api.mock.calls.map(([path]) => path);

function pendingReply() {
  let resolve!: (value: unknown) => void;
  const reply = new Promise<unknown>(done => { resolve = done; });
  return { reply, resolve };
}

beforeEach(() => { window.history.replaceState(null, '', '/intelligence/pitch'); localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('indexedDB', undefined); api.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });


async function outline() {
  api.mockResolvedValueOnce(visual);
  await renderStudio();
  setBrief('北京 CBD 办公选址');
  click('生成大纲');
  await screen.findByLabelText('第 1 页标题');
}

it.each([
  ['商办选址','site-selection'],['业主招商与单楼推介','landlord-leasing'],
  ['市场季度简报','quarterly-brief'],['通用商业 PPT','general-business'],
])('选择%s后直接规划，只有商办读取市场与楼宇资料',async(label,scenario)=>{
  await renderStudio();
  expect(within(screen.getByRole('group',{name:'场景'})).getAllByRole('button')).toHaveLength(4);
  expect(within(screen.getByRole('group',{name:'主题'})).getAllByRole('button')).toHaveLength(10);
  api.mockResolvedValueOnce({...visual,scenario});
  click(label);
  setBrief('请把资料整理给业务负责人');
  fireEvent.change(screen.getByLabelText('语言'),{target:{value:'bilingual'}});
  fireEvent.change(screen.getByLabelText('页数'),{target:{value:'15'}});
  click(designSpec.themes[themeIds[2]].name);
  click('生成大纲');
  await screen.findByLabelText('方案标题');
  expect(calls()).toEqual(['plan']);
  expect(planRequestSchema.parse(api.mock.calls[0][1])).toMatchObject({
    scenario,authoring:'guided',language:'bilingual',pageCount:15,themeId:themeIds[2],commercialSources:scenario!=='general-business',
  });
  expect(screen.queryByText('再确认几个细节')).toBeNull();
});

it.each([8,10,12,15])('%i 页默认参数可直接提交',async pageCount=>{
  await renderStudio();
  api.mockResolvedValueOnce(visual);
  setBrief('北京商办选址');
  fireEvent.change(screen.getByLabelText('页数'),{target:{value:String(pageCount)}});
  click('生成大纲');
  await screen.findByLabelText('方案标题');
  expect(api.mock.calls[0][1]).toMatchObject({pageCount,commercialSources:true});
});

it('连续搜索楼宇时在结果刷新后保留焦点和光标',async()=>{
  api.mockResolvedValueOnce({buildings:[{id:crypto.randomUUID(),name:'办公中心',submarket:'CBD'}]})
    .mockResolvedValueOnce({buildings:[{id:crypto.randomUUID(),name:'办公楼',submarket:'CBD'}]});
  const user=userEvent.setup();
  await renderStudio();
  await user.click(screen.getByRole('button',{name:'楼宇库'}));
  const search=screen.getByRole('searchbox',{name:'搜索楼宇'}) as HTMLInputElement;
  await user.click(search);
  await user.keyboard('办公');
  expect(await screen.findByRole('checkbox',{name:/办公中心/})).toBeVisible();
  expect(search).toHaveFocus();
  expect(search.selectionStart).toBe(2);

  await user.keyboard('楼');
  expect(await screen.findByRole('checkbox',{name:/办公楼/})).toBeVisible();
  expect(screen.queryByRole('checkbox',{name:/办公中心/})).not.toBeInTheDocument();
  expect(search).toHaveValue('办公楼');
  expect(search).toHaveFocus();
  expect(search.selectionStart).toBe(3);
  expect(calls()).toEqual(['办公','办公楼'].map(query=>'buildings?q='+encodeURIComponent(query)));
});

it('支持在没有需求文字时直接多选楼宇，删除后不再提交已去掉的楼宇',async()=>{
  const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
  api.mockResolvedValueOnce({buildings:ids.map((id,i)=>({id,name:'办公楼'+i,submarket:'CBD'}))}).mockResolvedValueOnce(visual);
  await renderStudio();
  click('楼宇库');
  fireEvent.change(screen.getByLabelText('搜索楼宇'),{target:{value:'办公楼'}});
  const rows=await screen.findAllByRole('checkbox');
  for(const row of rows) fireEvent.click(row);
  fireEvent.click(rows[1]);
  click('生成大纲');
  await screen.findByLabelText('方案标题');
  expect(api.mock.calls[1][1]).toMatchObject({scenario:'site-selection',pinnedBuildingIds:[ids[0],ids[2]],commercialSources:true});
});

it('可补充信息可留空，提交时保留手改结论、版式与新增页',async()=>{
  await outline();
  expect(screen.getByText('不填也可直接生成')).toBeVisible();
  expect(screen.getByLabelText('可补充信息')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('第 2 页标题'),{target:{value:'核心区交通便利'}});
  const layout=screen.getByLabelText('第 2 页版式');
  expect(within(layout).getAllByRole('option').length).toBeGreaterThanOrEqual(20);
  fireEvent.change(layout,{target:{value:'key-points'}});
  click('添加一页');
  const added=visual.slides.length+1;
  expect(screen.getByLabelText('第 '+added+' 页标题')).toHaveValue('新增要点');
  click('删除第 '+added+' 页');
  fireEvent.change(screen.getByLabelText('可补充信息'),{target:{value:'向区域总经理汇报'}});
  api.mockRejectedValueOnce(Error('本次逐页请求中断'));
  click('生成 PPT');
  await screen.findByRole('alert');
  expect(calls()).toEqual(['plan','generate-slide']);
  const sent=api.mock.calls[1][1] as {plan:typeof visual};
  expect(sent.plan.slides[1]).toMatchObject({title:'核心区交通便利',kind:'key-points',manualTitle:true});
  expect(sent.plan.intake?.answers).toContainEqual({id:'general-focus',value:'向区域总经理汇报'});
});

it.each(['上移','拖拽'])('%s调整大纲顺序，可撤销和重做',async mode=>{
  await outline();
  if(mode==='上移')click('上移第 2 页');
  else {
    const rows=screen.getAllByRole('listitem');
    const dataTransfer={setData:vi.fn()};
    fireEvent.dragStart(rows[1],{dataTransfer});
    fireEvent.dragOver(rows[0],{dataTransfer});
    fireEvent.drop(rows[0],{dataTransfer});
  }
  expect(screen.getByLabelText('第 1 页标题')).toHaveValue(visual.slides[1].title);
  click('撤销修改');
  expect(screen.getByLabelText('第 1 页标题')).toHaveValue(visual.slides[0].title);
  click('重做修改');
  expect(screen.getByLabelText('第 1 页标题')).toHaveValue(visual.slides[1].title);
});

it('仅改主题后保留所有手工编辑，无需再请求大纲',async()=>{
  await outline();
  fireEvent.change(screen.getByLabelText('第 1 页标题'),{target:{value:'本季度市场报告'}});
  click('需求');
  click(designSpec.themes[themeIds[1]].name);
  click('生成大纲');
  expect(await screen.findByLabelText('第 1 页标题')).toHaveValue('本季度市场报告');
  expect(calls()).toEqual(['plan']);
});

it('草稿刷新后保留手改标题与大纲位置',async()=>{
  await outline();
  fireEvent.change(screen.getByLabelText('方案标题'),{target:{value:'大中华区年度计划'}});
  const store=createPitchDraftStore(account);
  await waitFor(async()=>expect((await store.listDrafts())[0]?.plan?.title).toBe('大中华区年度计划'),{timeout:2500});
  cleanup();
  await renderStudio();
  expect(await screen.findByLabelText('方案标题')).toHaveValue('大中华区年度计划');
  expect(calls()).toEqual(['plan']);
});

it('异常大纲可以重试，取消后丢弃迟到的返回值',async()=>{
  const pending=pendingReply();
  api.mockResolvedValueOnce({invalid:true}).mockReturnValueOnce(pending.reply).mockResolvedValueOnce(visual);
  await renderStudio();
  setBrief();
  click('生成大纲');
  expect(await screen.findByRole('alert')).toHaveTextContent('草稿已保留');
  click('生成大纲');
  expect(screen.getByRole('button',{name:'正在整理大纲…'})).toBeDisabled();
  click('取消生成');
  click('生成大纲');
  await screen.findByLabelText('方案标题');
  await act(async()=>pending.resolve({...plan,title:'迟到的草稿'}));
  expect(screen.getByLabelText('方案标题')).toHaveValue(plan.title);
  expect(api.mock.calls[1][2]?.aborted).toBe(true);
});

it('切换近期草稿时取消正在生成的大纲并保护已有编辑',async()=>{
  const store=createPitchDraftStore(account);
  await store.saveDraft({id:'other',step:'brief',title:'原有草稿',prompt:'上一份需求',scenario:'site-selection'});
  const pending=pendingReply();
  api.mockReturnValueOnce(pending.reply);
  await renderStudio();
  setBrief();
  click('生成大纲');
  click('继续编辑 原有草稿');
  await screen.findByDisplayValue('上一份需求');
  await act(async()=>pending.resolve(plan));
  expect(api.mock.calls[0][2]?.aborted).toBe(true);
  expect(screen.queryByLabelText('方案标题')).toBeNull();
});

it('首页可重命名、复制、归档和恢复自己的草稿',async()=>{
  const store=createPitchDraftStore(account);
  await store.saveDraft({id:'old',step:'brief',title:'旧标题',prompt:'选址',scenario:'site-selection'});
  await renderStudio();
  const prompt = vi.spyOn(window,'prompt');
  vi.spyOn(window,'confirm').mockReturnValue(true);
  click('重命名 旧标题');
  fireEvent.change(await screen.findByRole('textbox',{name:/草稿名称/}),{target:{value:'改名后'}});
  click('保存名称');
  expect(prompt).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button',{name:'复制 改名后'}));
  await waitFor(async()=>expect(await store.listDrafts()).toHaveLength(2));
  click('归档 改名后');
  await waitFor(async()=>expect(await store.loadDraft('old')).toBeUndefined());
  expect(await store.listDrafts()).toHaveLength(1);
  click('已归档草稿');
  fireEvent.click(await screen.findByRole('button',{name:'恢复为副本'}));
  await waitFor(async()=>expect(await store.listDrafts()).toHaveLength(2));
  await waitFor(()=>expect(screen.getByRole('textbox',{name:'演示需求'})).toHaveValue('选址'));
});

it('最后一页保存后断线，重新打开可直接完成且不请求生成', async () => {
  const store = createPitchDraftStore(account);
  const small = { ...visual, slides: visual.slides.slice(0, 2) };
  const complete = { ...deck, slides: deck.slides.slice(0, 2),
    generation: { engineMode: 'structured' as const, targetPageCount: 2 } };
  await store.saveDraft({ id: 'last', title: '恢复草稿', prompt: '办公选址', scenario: 'site-selection',
    plan: small, generatedFrom: small, deck: complete, matchesPlan: false, step: 'outline' });
  window.history.replaceState(null, '', '/intelligence/pitch?draft=last');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await renderStudio();
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  await screen.findByRole('group', { name: '编辑工具' });
  expect(confirm).not.toHaveBeenCalled();
  expect(api).not.toHaveBeenCalled();
  await waitFor(async () => expect(await store.loadDraft('last')).toMatchObject({ step: 'deck', matchesPlan: true }));
});

it('错误页可以重新请求，已写完的页面不重复请求',async()=>{
  const small={...visual,slides:visual.slides.slice(0,2)};
  api.mockResolvedValueOnce(small).mockResolvedValueOnce({...deck,slides:[deck.slides[0]]})
    .mockRejectedValueOnce(Error('连接中断')).mockResolvedValueOnce({...deck,slides:[deck.slides[1]]});
  await renderStudio();
  setBrief('北京办公选址');
  click('生成大纲');
  fireEvent.click(await screen.findByRole('button',{name:'生成 PPT'}));
  fireEvent.click(await screen.findByRole('button',{name:'重试'}));
  await screen.findByRole('group',{name:'编辑工具'});
  expect(api.mock.calls.slice(1).map(([,body])=>(body as {index:number}).index)).toEqual([0,1,1]);
  expect(screen.queryByText(/综合交付分|五维检查|质检雷达/)).toBeNull();
  expect(screen.getByText('演示预览')).toBeVisible();
  fireEvent.click(screen.getByText('一键导出'));
  for(const option of ['PPTX','PDF','客户分享链接','内部版','客户版'])expect(screen.getByText(option)).toBeVisible();
});

const buildingId = '11111111-1111-4111-8111-111111111111';
const aiEvidence = { kind: 'ai-evidence', conversationId: buildingId, evidenceId: 'ev1-' + 'b'.repeat(64), digest: 'a'.repeat(64) } as const;
const sources: { handoff: PitchHandoffNavigation; message: RegExp; fields: Partial<PlanPitchRequest> }[] = [
  { handoff: { source: { kind: 'buildings', buildingIds: [buildingId] } }, message: /已带入选择的 1 栋楼/, fields: { pinnedBuildingIds: [buildingId] } },
  { handoff: { source: { kind: 'stacking-plan', buildingId, selection: { levelRange: [3, 5] } }, language: 'en' }, message: /已带入选择的 1 栋楼/, fields: { pinnedBuildingIds: [buildingId], language: 'en' } },
  { handoff: { source: aiEvidence }, message: /已带入 Colliers AI 查询结果/, fields: { aiEvidence } },
];
it.each(sources)('原有 $handoff.source.kind 交接可进入大纲', async ({ handoff, message, fields }) => {
  const initial = pendingReply();
  api.mockReturnValueOnce(initial.reply).mockResolvedValueOnce(plan);
  const decoded = readPitchHandoff(pitchHandoffPrefix + encodeURIComponent(JSON.stringify(handoff)));
  expect(decoded).toEqual(handoff);
  await renderStudio(decoded ?? undefined);
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByRole('textbox', { name: '演示需求' })).not.toHaveValue('');
  click('生成大纲');
  expect(api.mock.calls[0][1]).toMatchObject({ handoff, ...fields });
  expect(planRequestSchema.safeParse(api.mock.calls[0][1]).success).toBe(true);
  click('取消生成');
  click('生成大纲');
  await screen.findByRole('button', { name: '生成 PPT' });
  expect(api.mock.calls[0][2]?.aborted).toBe(true);
  expect(api.mock.calls[1][1]).toMatchObject({ handoff, ...fields });
  expect(planRequestSchema.safeParse(api.mock.calls[1][1]).success).toBe(true);
});


it('从旧项目进入时保留项目编号与返回的大纲语言', async () => {
  const entry=pitchEntryInput(new URL('https://fixture.test/intelligence/pitch?fromProject='+buildingId));
  api.mockResolvedValueOnce({...plan,language:'en'});
  render(<PitchWorkbench userId={account} projectId={entry.projectId} initialLanguage={entry.language}/>);
  fireEvent.click(await screen.findByRole('button',{name:'生成大纲'}));
  await screen.findByLabelText('方案标题');
  expect(api.mock.calls[0][1]).toMatchObject({projectId:buildingId,language:undefined});
  click('需求');
  expect(screen.getByLabelText('语言')).toHaveValue('en');
});

it('只拖入 Word 汇报资料也能进入大纲，并保留经过脱敏的正文', async () => {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + '<w:p><w:r><w:t>内部季度汇报，本季交付两个项目</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>邮箱：private@example.test</w:t></w:r></w:p></w:body></w:document>');
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  const file = Object.assign(new File([bytes], '部门季报.docx'), { arrayBuffer: async () => bytes });
  api.mockResolvedValueOnce(plan);
  await renderStudio();
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.drop(field, { dataTransfer: { files: [file, file] } });
  expect(await screen.findByRole('button', { name: '移除资料 部门季报.docx' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('已合并重复资料');
  click('生成大纲');
  await screen.findByRole('button', { name: '生成 PPT' });
  expect(calls()).toEqual(['plan']);
  expect(api.mock.calls[0][1]).toMatchObject({ prompt: '部门季报.docx',
    intake: { materials: [{ name: '部门季报.docx', text: '内部季度汇报，本季交付两个项目' }] },
  });
  expect(JSON.stringify(api.mock.calls[0][1])).not.toContain('private@example.test');
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: '手工调整的季报大纲' } });
  click('需求');
  click('生成大纲');
  expect(screen.getByRole('textbox', { name: '方案标题' })).toHaveValue('手工调整的季报大纲');
  expect(calls()).toHaveLength(1);
});

it('粘贴超过 280 字的多点商办选址需求时不误判为通用原文排版', async () => {
  api.mockResolvedValueOnce(visual);
  await renderStudio();
  const longOfficeBrief = [
    '客户是一家外资科技咨询公司，目前在北京国贸周边租用约 2,000 ㎡ 办公空间，租约将在 8 个月后到期。',
    '由于北京团队计划从 180 人扩编至 240 人，同时总部要求今年起新签办公室满足 ESG 绿色建筑认证，客户需要决定是在原商圈升级搬迁，还是争取条件留在原商圈换签。',
    '请制作一份面向客户中国区总裁与 CFO 的正式选址比选提案，重点解决以下问题：',
    '1. 结合当前北京甲级写字楼最新季度市场行情，判断现在是不是租户谈判的窗口期；',
    '2. 围绕 **CBD 核心区为主、望京或燕莎作为高性价比备选**，筛选 3 栋真实可落地的代表楼宇做横向比选（目标面积 2,600–3,000 ㎡，月预算控制在 280–340 元/㎡/月以内）；',
    '3. 测算 3 年租期的全口径净有效成本；',
    '4. 给出明确的顾问推荐结论与未来 6 个月推进时间轴。',
  ].join('\n');
  setBrief(longOfficeBrief);
  expect(screen.queryByRole('radio', { name: /保留原文排版/ })).toBeNull();
  click('生成大纲');
  await screen.findByLabelText('方案标题');
  expect(calls()).toEqual(['plan']);
  const submitted = planRequestSchema.parse(api.mock.calls[0][1]);
  expect(submitted).toMatchObject({
    scenario: 'site-selection',
    commercialSources: true,
    pageCount: 12,
  });
  expect(submitted.documentMode).toBeUndefined();
});

it('画布页型转换器支持单楼、多楼、摘要、时间轴与要点同族无损切换', async () => {
  const { classicSlideChoice } = await import('../slide-templates');
  const { createSampleSiteSelectionDeck } = await import('@/src/lib/pitch-v2/sample-deck');
  const sample = createSampleSiteSelectionDeck();
  const spotlight = sample.slides.find(s => s.kind === 'spotlight')!;
  expect(classicSlideChoice(spotlight, 'monograph-spread')?.kind).toBe('monograph-spread');
  expect(classicSlideChoice(spotlight, 'project-highlights')?.kind).toBe('project-highlights');
  const comparison = sample.slides.find(s => s.kind === 'comparison')!;
  expect(classicSlideChoice(comparison, 'dual-showcase')?.kind).toBe('dual-showcase');
  expect(classicSlideChoice(comparison, 'property-gallery')?.kind).toBe('property-gallery');
  const timeline = sample.slides.find(s => s.kind === 'timeline')!;
  expect(classicSlideChoice(timeline, 'process-flow')?.kind).toBe('process-flow');
  expect(classicSlideChoice(timeline, 'workstream-roadmap')?.kind).toBe('workstream-roadmap');
});

it('恢复旧版追问，继续输入后生成请求带上最后答案，直达大纲仍按原入口处理', async () => {
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'interview-old', title: '选址', mode: 'guided', prompt: '选址建议',
    scenario: 'site-selection', step: 'interview', interview: {
      round: 2, askedQuestionIds: ['audience'], notices: [],
      questions: [{ id: 'audience', prompt: '汇报给谁', options: [{ id: 'owner', label: '负责人' }] }],
      answers: [{ questionId: 'audience', text: '区域负责人' }],
    } });
  window.history.replaceState(null, '', '/intelligence/pitch?draft=interview-old');
  const input = planRequestSchema.parse({ prompt: '选址建议', intake: { answers: [{ id: 'audience', value: '项目负责人' }], materials: [] } });
  api.mockResolvedValueOnce({ status: 'ready', notices: [], questions: [], round: 2, planInput: input })
    .mockResolvedValueOnce(plan);
  await renderStudio();
  const field = await screen.findByLabelText('汇报给谁 补充');
  expect(field).toHaveValue('区域负责人');
  fireEvent.change(field, { target: { value: '项目负责人' } });
  click('查看大纲');
  await waitFor(() => expect(calls()).toEqual(['interview', 'plan']));
  expect(api.mock.calls[0][1]).toMatchObject({ answers: [{ questionId: 'audience', text: '项目负责人' }] });
  expect(api.mock.calls[1][1]).toEqual(input);
});
