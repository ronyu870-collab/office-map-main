import * as React from 'react';
import { act,cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
const {request, readiness, deepSeekUsage}=vi.hoisted(()=>({request:vi.fn(), readiness:vi.fn(), deepSeekUsage:vi.fn()}));
vi.mock('@/src/services/aiManagementClient',async original=>({...await original<typeof import('@/src/services/aiManagementClient')>(),requestAiManagement:request,requestAiReadiness:readiness,requestDeepSeekUsage:deepSeekUsage}));
vi.mock('@/src/components/SessionProvider',()=>({useAppSession:()=>({session:null,status:'unauthenticated'})}));
vi.mock('@/src/contexts/ImpersonationContext',()=>({useImpersonation:()=>({isImpersonating:false,targetUserId:null})}));
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { ManagementConsole } from './AiManagementWorkspace';
import { defaultConfiguration } from './ControlConfiguration';
import { ManagementError } from '@/src/services/aiManagementClient';
const scope={actorId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sessionId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'},now='2026-11-26T00:00:00Z';
const read=()=>({allowed:true,capabilities:['operations:read'],state:{version:null,revision:crypto.randomUUID(),paused:false,disabled_providers:[],disabled_models:[],changed_at:now},models:[],config:null,drafts:[],environment:{models:[],limits:{tokens:60000,usd:.25,outputTokens:1800,timeoutMs:18000},providers:{deepseek:{credentials:false,enabled:false},openai:{credentials:false,enabled:false}},fallback:false}});
const overview=()=>({allowed:true,asOf:now,from:now,to:now,bucket:'hour',metrics:{requests:0,completed:0,partial:0,failed:0,cancelled:0,denied:0,clarification:0,running:0,possiblyInterrupted:0,p95Ms:null,formalResults:0,fileTasks:0,fileTasksCompleted:0},usage:{calls:0,notSent:0,unknownUsage:0,inputTokens:null,outputTokens:null,cachedInputTokens:null,reasoningTokens:null,estimatedUsd:null,reservedUnknownUsd:null,actualBilledUsd:null,billingStatus:'not_reconciled'},routes:[],models:[],trend:[],coverage:{firstProjectedAt:null,projectedRequests:0,auditRequests:0,missingEvents:0}});
const ready = {
  model: {
    chat: { tier: 'deepseek-flash' },
    deep: { state: 'fallback', reason: 'not-configured' },
    vision: 'not-configured',
    knowledge: 'local',
  },
  modules: {
    ai: { scope: 'limited', access: 'available', paidPaused: false, queryGate: 'open' },
    pitch: { enabled: true, access: 'available', teamAccess: 'available' },
    leaseReview: false,
    photoPreview: 'inline',
  },
};
const sampleUsage = () => ({
  asOf: now,
  from: now,
  to: now,
  bucket: 'hour' as const,
  usageSource: 'ledger' as const,
  balance: {
    status: 'connected' as const,
    isAvailable: true,
    balances: [{ currency: 'CNY', totalBalance: 168.5, toppedUpBalance: 150, grantedBalance: 18.5 }],
    fetchedAt: now,
    latencyMs: 120,
  },
  summary: {
    rangeUsd: 0.45,
    rangeCalls: 14,
    rangeDeepseekUsd: 0.45,
    rangeDeepseekCalls: 14,
    rangeInputTokens: 28000,
    rangeOutputTokens: 9000,
    rangeCachedTokens: 4000,
    rangeReasoningTokens: 0,
    todayUsd: 0.15,
    todayCalls: 5,
    monthUsd: 2.4,
    monthCalls: 80,
    last7dUsd: 1.2,
    last30dUsd: 2.4,
    activeUsers: 2,
    unsettledAttempts: 0,
  },
  budget: {
    kind: 'soft' as const,
    dailyUsd: 5,
    monthlyUsd: 50,
    warningPercent: [85],
    deepseekDailyUsd: null,
    deepseekMonthlyUsd: null,
    todayGlobalUsd: 0.15,
    monthGlobalUsd: 2.4,
    todayDeepseekUsd: 0.15,
    monthDeepseekUsd: 2.4,
  },
  users: [
    {
      userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      displayName: '林悦',
      email: 'lin.yue@colliers.example',
      role: 'editor',
      isOffboarded: false,
      rangeUsd: 0.32,
      rangeCalls: 10,
      rangeDeepseekUsd: 0.32,
      rangeDeepseekCalls: 10,
      rangeInputTokens: 20000,
      rangeOutputTokens: 6000,
      todayUsd: 0.10,
      todayCalls: 3,
      monthUsd: 1.60,
      monthCalls: 50,
      qaRuns: 6,
      pptRuns: 2,
      lastUsedAt: now,
      models: [{ provider: 'deepseek', model: 'deepseek-v4-pro', calls: 10, usd: 0.32, inputTokens: 20000, outputTokens: 6000 }],
    },
    {
      userId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      displayName: '陈晨',
      email: 'chen.chen@colliers.example',
      role: 'admin',
      isOffboarded: false,
      rangeUsd: 0.13,
      rangeCalls: 4,
      rangeDeepseekUsd: 0.13,
      rangeDeepseekCalls: 4,
      rangeInputTokens: 8000,
      rangeOutputTokens: 3000,
      todayUsd: 0.05,
      todayCalls: 2,
      monthUsd: 0.80,
      monthCalls: 30,
      qaRuns: 4,
      pptRuns: 0,
      lastUsedAt: now,
      models: [{ provider: 'deepseek', model: 'deepseek-flash', calls: 4, usd: 0.13, inputTokens: 8000, outputTokens: 3000 }],
    },
  ],
  models: [
    { provider: 'deepseek', model: 'deepseek-v4-pro', calls: 10, estimatedUsd: 0.32, inputTokens: 20000, outputTokens: 6000 },
    { provider: 'deepseek', model: 'deepseek-flash', calls: 4, estimatedUsd: 0.13, inputTokens: 8000, outputTokens: 3000 },
  ],
  trend: [{ at: now, calls: 14, deepseekCalls: 14, estimatedUsd: 0.45, inputTokens: 28000, outputTokens: 9000, activeUsers: 2 }],
});
beforeEach(()=>{readiness.mockResolvedValue(ready);deepSeekUsage.mockResolvedValue(sampleUsage());Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});request.mockImplementation(async(_scope,input)=>input.action==='read'?read():input.action==='overview'?overview():{allowed:true,asOf:now,totals:[],unsettledAttempts:0});});
afterEach(()=>{cleanup();vi.useRealTimers();vi.clearAllMocks();Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});});
describe('AI management workspace lifecycle and safe states',()=>{
 it('恢复紧急控制原因不恢复同意勾选，只读请求之外不得自动执行', async () => {
  const workspace = formHarness();
  try {
   workspace.seed(formDraft('aiEmergency'), { reason: '复查预算变更', confirmed: true, action: 'emergency', paused: true });
   request.mockImplementation(async (_scope, input) => {
    if (input.action === 'read') return { ...read(), capabilities: ['operations:read', 'emergency:write'] };
    return input.action === 'overview' ? overview() : { allowed: true, asOf: now, totals: [], unsettledAttempts: 0 };
   });
   render(<ManagementConsole scope={{ ...scope, actorId: workspace.owner }} />);
   await screen.findByText('AI 请求');
   expect(workspace.actions).toHaveLength(0);
   fireEvent.click(screen.getByRole('button', { name: '紧急控制' }));
   fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
   const reason = screen.getByPlaceholderText('请填写本次紧急操作的原因');
   await waitFor(() => expect(reason).toHaveValue('复查预算变更'));
   const confirm = screen.getByRole('checkbox', { name: '确认变更付费调用设置' });
   const pause = screen.getByRole('button', { name: '暂停新增付费调用' });
   expect(confirm).not.toBeChecked();
   expect(pause).toBeDisabled();
   fireEvent.click(confirm);
   expect(pause).toBeEnabled();
   fireEvent.change(reason, { target: { value: '复查预算变更和用量' } });
   expect(confirm).not.toBeChecked();
   expect(pause).toBeDisabled();
   expect(request.mock.calls.map(call => call[1].action)).toEqual(['read', 'overview', 'budget']);
  } finally {
   cleanup();
   workspace.restore();
  }
 });
 it('shows five primary views and a separate more control, shows unknown usage without fake model health, and reads operations only after authority',async()=>{
  render(<ManagementConsole scope={scope}/>);await screen.findByText('AI 请求');expect(screen.getByRole('navigation',{name:'AI 管理标签'}).querySelector('.cc-tabs')?.querySelectorAll('button')).toHaveLength(6);
  expect(screen.getByRole('button',{name:'追踪与差评复盘'})).toBeInTheDocument();
  expect(request.mock.calls.map(c=>c[1].action)).toEqual(['read','overview','budget']);expect(screen.getAllByText(/未配置/).length).toBeGreaterThan(0);expect(screen.queryByText('正常')).toBeNull();
 });
 it('renders the read-only status and role boundaries even without an operations grant', async () => {
  request.mockRejectedValue(new ManagementError('denied'));
  render(<ManagementConsole scope={scope}/>);
  expect(await screen.findByRole('heading', { name: 'AI 能力就绪体检' })).toBeVisible();
  expect(await screen.findByText('已就绪 · DeepSeek Flash')).toBeVisible();
  expect(screen.getByText('已回退常规档')).toBeVisible();
  expect(screen.getByText('未配置可用模型')).toBeVisible();
  expect(screen.getByText('本地关键词与同义词检索')).toBeVisible();
  expect(screen.getByRole('heading', { name: '全站功能开放状态总览' })).toBeVisible();
  expect(screen.getByText('管理员开放')).toBeVisible();
  expect(screen.getByText('管理权限已失效。')).toBeVisible();
 });
 it('does not fetch operational statistics for a model-only operator',async()=>{
  request.mockImplementation(async()=>({...read(),capabilities:['models:write']}));render(<ManagementConsole scope={scope}/>);
  await screen.findByText('需要独立运营读取资格。');expect(request.mock.calls.map(c=>c[1].action)).toEqual(['read']);
 });
 it('retains scoped data but stops polling while hidden; resumes with a fresh authority read',async()=>{
  vi.useFakeTimers();render(<ManagementConsole scope={scope}/>);await act(async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText('AI 请求')).toBeInTheDocument();const before=request.mock.calls.length;
  Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});fireEvent(document,new Event('visibilitychange'));
  expect(screen.getByText('AI 请求')).toBeInTheDocument();await act(async()=>{await vi.advanceTimersByTimeAsync(90000);});expect(request.mock.calls.length).toBe(before);
  Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});fireEvent(document,new Event('visibilitychange'));await act(async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();});expect(request.mock.calls[before][1].action).toBe('read');
 });
 it('clears cached management data on revocation, and cancels the outstanding scope on unmount',async()=>{
  const view=render(<ManagementConsole scope={scope}/>);await screen.findByText('AI 请求');request.mockRejectedValue(new ManagementError('denied'));
  fireEvent.click(screen.getByRole('button',{name:'刷新'}));await screen.findByText('管理权限已失效。');expect(screen.queryByText('AI 请求')).toBeNull();
  const signal=request.mock.calls.at(-1)![2] as AbortSignal;view.unmount();expect(signal.aborted).toBe(true);
 });
 it('navigates to task monitoring and uses server-side filters and bounded paging',async()=>{
  request.mockImplementation(async(_scope,input)=>input.action==='read'?read():input.action==='tasks'?{allowed:true,asOf:now,items:[],hasMore:false}:input.action==='overview'?overview():{allowed:true,asOf:now,totals:[],unsettledAttempts:0});
  render(<ManagementConsole scope={scope}/>);await screen.findByText('AI 请求');fireEvent.click(screen.getByRole('button',{name:'任务监控'}));await screen.findByText('当前与历史任务');
  fireEvent.change(screen.getByLabelText('状态'),{target:{value:'failed'}});fireEvent.click(screen.getByRole('button',{name:'应用筛选'}));await waitFor(()=>expect(request.mock.calls.some(c=>c[1].action==='tasks'&&c[1].state==='failed')).toBe(true));
 });
 it('a secondary tab reads once, retries only the lock, takes over polling and releases it when hidden',async()=>{
  vi.useFakeTimers();let available=false,released=false;
  const lock=vi.fn(async(_name:string,options:LockOptions,callback:(lock:object|null)=>Promise<void>)=>{
   if(options.ifAvailable&&options.signal)throw new DOMException('Incompatible lock options','NotSupportedError');
   await callback(available?{}:null);if(available)released=true;
  });
  Object.defineProperty(navigator,'locks',{value:{request:lock},configurable:true});
  render(<ManagementConsole scope={scope}/>);await act(async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();});
  const initial=request.mock.calls.length;expect(initial).toBe(3);
  await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});expect(request.mock.calls.length).toBe(initial);expect(lock).toHaveBeenCalledTimes(3);
  available=true;await act(async()=>{await vi.advanceTimersByTimeAsync(30000);});expect(request.mock.calls.length).toBe(initial+3);
  Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});fireEvent(document,new Event('visibilitychange'));await act(async()=>{await Promise.resolve();});expect(released).toBe(true);
 });
 it('keeps task filter focus, caret and Chinese composition across server results and empty pages',async()=>{
  let finish:(value:unknown)=>void=()=>{};
  const pending=new Promise(resolve=>{finish=resolve;});let delayed=false;
  request.mockImplementation(async(_scope,input)=>input.action==='read'?read():input.action==='tasks'?(delayed?pending:{allowed:true,asOf:now,items:[],hasMore:false}):input.action==='overview'?overview():{allowed:true,asOf:now,totals:[],unsettledAttempts:0});
  render(<ManagementConsole scope={scope}/>);await screen.findByText('AI 请求');
  fireEvent.click(screen.getByRole('button',{name:'任务监控'}));await screen.findByText('当前筛选无任务');
  const input=screen.getByLabelText('模型 ID') as HTMLInputElement;input.focus();
  fireEvent.change(input,{target:{value:'deep'}});input.setSelectionRange(2,2);
  delayed=true;fireEvent.click(screen.getByRole('button',{name:'应用筛选'}));
  await waitFor(()=>expect(request).toHaveBeenCalledWith(scope,expect.objectContaining({action:'tasks',model:'deep'}),expect.any(AbortSignal)));
  expect(input).toHaveFocus();expect(input.selectionStart).toBe(2);
  fireEvent.compositionStart(input);fireEvent.change(input,{target:{value:'de模型ep'}});input.setSelectionRange(4,4);
  await act(async()=>{finish({allowed:true,asOf:now,items:[],hasMore:false});});
  expect(screen.getByLabelText('模型 ID')).toBe(input);expect(input).toHaveFocus();expect(input).toHaveValue('de模型ep');expect(input.selectionStart).toBe(4);
  fireEvent.compositionEnd(input);fireEvent.change(input,{target:{value:'deepseek'}});input.setSelectionRange(8,8);
  expect(input).toHaveFocus();expect(input.selectionStart).toBe(8);
  fireEvent.change(input,{target:{value:''}});expect(input).toHaveFocus();expect(input).toHaveValue('');
 });

});

it('does not offer account-specific grants in AI management', async () => {
 request.mockResolvedValue({...read(),capabilities:[]});
 render(<ManagementConsole scope={scope}/>);
 await screen.findByRole('heading', { name: 'AI 能力就绪体检' });
 expect(screen.queryByRole('button',{name:'权限管理'})).toBeNull();
 expect(request.mock.calls.map(([,input])=>input)).toEqual([{action:'read'}]);
});

it('keeps both model tools and all three advanced tools reachable without adding primary tabs', async () => {
 request.mockImplementation(async(_scope,input)=>{
  if(input.action==='read')return read();
  if(input.action==='registry')return {allowed:true,models:[],tests:[]};
  if(input.action==='diagnostics')return {allowed:true,asOf:now,rules:[],alerts:[]};
  if(input.action==='evaluations')return {allowed:true,runs:[]};
  if(input.action==='history')return {allowed:true,versions:[]};
  return input.action==='overview'?overview():{allowed:true,asOf:now,totals:[],unsettledAttempts:0};
 });
 render(<ManagementConsole scope={scope}/>);
 await screen.findByText('AI 请求');
 expect(screen.queryByRole('button',{name:'故障诊断'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'模型与路由'}));
 expect(screen.getByRole('button',{name:'模型管理'})).toHaveAttribute('aria-pressed','true');
 await waitFor(()=>expect(request.mock.calls.some(([,input])=>input.action==='registry')).toBe(true));
 fireEvent.click(screen.getByRole('button',{name:'路由策略'}));
 expect(screen.getByRole('button',{name:'路由策略'})).toHaveAttribute('aria-pressed','true');
 fireEvent.click(screen.getByRole('button',{name:'更多设置'}));
 for(const [label,action] of [['故障诊断','diagnostics'],['评估测试','evaluations'],['配置记录','history']]){
  const tool=screen.getByRole('button',{name:label});
  fireEvent.click(tool);
  expect(tool).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('button',{name:`更多设置 · ${label}`})).toHaveAttribute('aria-expanded','true');
  await waitFor(()=>expect(request.mock.calls.some(([,input])=>input.action===action)).toBe(true));
  await waitFor(()=>expect(screen.getByRole('button',{name:'刷新'})).toBeEnabled());
 }
});

it('renders live DeepSeek account balance and per-user quota breakdown with search and drill-down', async () => {
 render(<ManagementConsole scope={scope}/>);
 expect(await screen.findByText('¥168.50')).toBeVisible();
 expect(screen.getByText('已实时直连 · 账户可用')).toBeVisible();
 expect(screen.getByText('林悦')).toBeVisible();
 expect(screen.getByText('陈晨')).toBeVisible();

 fireEvent.click(screen.getByRole('button', { name: /查看全部成员与趋势/ }));
 const search = await screen.findByLabelText('按成员姓名或邮箱筛选');
 fireEvent.change(search, { target: { value: '林悦' } });
 expect(screen.getByText('林悦')).toBeVisible();
 expect(screen.queryByText('陈晨')).toBeNull();

 fireEvent.click(screen.getByRole('button', { name: '展开 林悦 的模型消耗明细' }));
 expect(screen.getByText('林悦 的模型使用拆解')).toBeVisible();
 expect(screen.getAllByText('DeepSeek Pro').length).toBeGreaterThan(0);
});

it('preserves member quota search focus, caret and Chinese composition across filtering and empty matches', async () => {
 render(<ManagementConsole scope={scope} />);
 await screen.findByText('¥168.50');
 fireEvent.click(screen.getByRole('button', { name: /查看全部成员与趋势/ }));
 const search = (await screen.findByLabelText('按成员姓名或邮箱筛选')) as HTMLInputElement;
 search.focus();
 fireEvent.change(search, { target: { value: '林' } });
 search.setSelectionRange(1, 1);
 expect(search).toHaveFocus();
 expect(search.selectionStart).toBe(1);
 expect(screen.getByText('林悦')).toBeVisible();
 expect(screen.queryByText('陈晨')).toBeNull();

 fireEvent.compositionStart(search);
 fireEvent.change(search, { target: { value: '林不存在' } });
 search.setSelectionRange(4, 4);
 expect(search).toHaveFocus();
 expect(search.selectionStart).toBe(4);
 expect(screen.getByText('没有找到匹配的成员记录。')).toBeVisible();

 fireEvent.compositionEnd(search);
 fireEvent.change(search, { target: { value: '' } });
 expect(search).toHaveFocus();
 expect(screen.getByText('陈晨')).toBeVisible();
});

it('shows and submits vision capability in the model catalog', async () => {
 const flashModel = {
  id: 'ds-flash', provider: 'deepseek' as const, model: 'deepseek-flash', name: 'DeepSeek Flash', enabled: true,
  verification: 'verified' as const, verifiedAt: now, tools: true, structured: true, streaming: true, reasoning: true,
  continuation: true, vision: true, contextLimit: null, outputLimit: 8192, inputRate: .3, cachedInputRate: null,
  outputRate: 1.2, currency: 'USD' as const, priceSource: 'official', priceDate: '2026-12-17',
 };
 request.mockImplementation(async (_scope, input) => {
  if (input.action === 'read') return { ...read(), capabilities: ['operations:read', 'models:write'] };
  if (input.action === 'registry') return { allowed: true, models: [{ id: flashModel.id, definition: flashModel, revision: crypto.randomUUID(), updated_at: now }], tests: [] };
  if (input.action === 'catalog') return { allowed: true };
  return input.action === 'overview' ? overview() : { allowed: true, asOf: now, totals: [], unsettledAttempts: 0 };
 });
 render(<ManagementConsole scope={scope} />);
 await screen.findByText('AI 请求');
 fireEvent.click(screen.getByRole('button', { name: '模型与路由' }));
 expect(await screen.findByText(/识图 支持/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: '登记候选模型' }));
 fireEvent.change(screen.getByLabelText('内部稳定标识'), { target: { value: 'ds-vision' } });
 fireEvent.change(screen.getByLabelText('供应商 Model ID'), { target: { value: 'deepseek-flash' } });
 fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'DeepSeek Flash Vision' } });
 fireEvent.change(screen.getByLabelText('价格来源'), { target: { value: 'official' } });
 fireEvent.click(screen.getByLabelText('视觉识图'));
 fireEvent.change(screen.getByLabelText('变更原因'), { target: { value: '启用视觉识图' } });
 fireEvent.click(screen.getByLabelText(/已核实填写的能力/));
 fireEvent.click(screen.getByRole('button', { name: '保存候选（清除验证）' }));
 await waitFor(() => expect(request).toHaveBeenCalledWith(scope, expect.objectContaining({
  action: 'catalog',
  definition: expect.objectContaining({ id: 'ds-vision', model: 'deepseek-flash', vision: true }),
 }), expect.any(AbortSignal)));
});

it('preserves the task cursor after viewing details and polling, and resets it only when the query changes', async () => {
  vi.useFakeTimers();
  const first = { request_id: crypto.randomUUID(), received_at: now, updated_at: now,
    last_sequence: 0, metadata: {}, state: 'completed' };
  const second = { ...first, request_id: crypto.randomUUID() };
  const pageRequests = () => request.mock.calls.map(([, input]) => input).filter(input => input.action === 'tasks');
  request.mockImplementation(async (_scope, input) => {
    if (input.action === 'read') return read();
    if (input.action === 'tasks') return { allowed: true, asOf: now,
      items: [input.beforeId ? second : first], hasMore: !input.beforeId };
    if (input.action === 'detail') return { allowed: true, asOf: now, request: second, hasMore: false, events: [] };
    return input.action === 'overview' ? overview() : { allowed: true, asOf: now, totals: [], unsettledAttempts: 0 };
  });
  await act(async () => { render(<ManagementConsole scope={scope} />); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '任务监控' })); });
  await act(async () => { fireEvent.click(screen.getByText('下一页任务')); });
  expect(screen.getByText('第 2 页')).toBeVisible();
  expect(screen.getByText(second.request_id)).toBeVisible();
  const cursor = { beforeId: first.request_id, beforeTime: now };
  expect(pageRequests().at(-1)).toMatchObject(cursor);
  await act(async () => { fireEvent.click(screen.getByText(second.request_id)); });
  expect(screen.getByText('请求 ' + second.request_id)).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(pageRequests().slice(1)).toHaveLength(2);
  for (const input of pageRequests().slice(1)) expect(input).toMatchObject(cursor);
  expect(screen.getByText(second.request_id)).toBeVisible();
  expect(screen.getByText('第 2 页')).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByText('上一页任务')); });
  expect(screen.getByText(first.request_id)).toBeVisible();
  expect(screen.queryByText('请求 ' + second.request_id)).toBeNull();
  await act(async () => { fireEvent.click(screen.getByText('下一页任务')); });
  await act(async () => { fireEvent.change(screen.getByLabelText('统计范围'), { target: { value: '24h' } }); });
  expect(pageRequests().at(-1)).not.toHaveProperty('beforeId');
  expect(screen.getByText('第 1 页')).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByText('下一页任务')); });
  fireEvent.change(screen.getByLabelText('状态'), { target: { value: 'failed' } });
  await act(async () => { fireEvent.click(screen.getByText('应用筛选')); });
  expect(pageRequests().at(-1)).toMatchObject({ state: 'failed' });
  expect(pageRequests().at(-1)).not.toHaveProperty('beforeTime');
  expect(screen.getByText('第 1 页')).toBeVisible();
});

const editorModel = {
    id: 'ds-flash', provider: 'deepseek' as const, model: 'deepseek-flash', name: '测试模型', enabled: true,
    verification: 'verified' as const, verifiedAt: now, tools: true, structured: true, streaming: true,
    reasoning: true, continuation: true, contextLimit: null, outputLimit: 8192, inputRate: 1,
    cachedInputRate: null, outputRate: 1, currency: 'USD' as const, priceSource: 'synthetic', priceDate: null,
  };

it('keeps local configuration, in-flight saves and the validated draft when temporarily hidden', async () => {
  const model = editorModel;
  const config = defaultConfiguration(model);
  const result = { ...read(), config, models: [model], capabilities: ['operations:read', 'models:write', 'budgets:write'] };
  let finish!: (value: unknown) => void;
  const draft = new Promise(resolve => { finish = resolve; });
  const saved = { id: crypto.randomUUID(), actor_id: scope.actorId, base_revision: result.state.revision,
    updated_at: now, config: { ...config, budget: { ...config.budget, dailyUsd: 3 } } };
  let afterSave = false;
  request.mockImplementation(async (_scope, input) => {
    if (input.action === 'read') return afterSave ? { ...result, drafts: [saved] } : result;
    if (input.action === 'registry') return { allowed: true, models: [], tests: [] };
    if (input.action === 'validate') return { diff: [{ path: 'budget.dailyUsd', before: 1, after: 3 }] };
    if (input.action === 'draft') return draft;
    return input.action === 'overview' ? overview() : { allowed: true, asOf: now, totals: [], unsettledAttempts: 0 };
  });
  const visibility = (value: string) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    fireEvent(document, new Event('visibilitychange'));
  };
  render(<ManagementConsole scope={scope} />);
  await screen.findByText('AI 请求');
  fireEvent.click(screen.getByRole('button', { name: '模型与路由' }));
  fireEvent.click(screen.getByRole('button', { name: '路由策略' }));
  const daily = await screen.findByLabelText('日预算（USD）');
  await waitFor(() => expect(daily).toBeEnabled());
  fireEvent.change(daily, { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('发布原因'), { target: { value: '仅修改预算' } });
  for (const state of ['hidden', 'visible']) {
    visibility(state);
    expect(screen.getByLabelText('日预算（USD）')).toBe(daily);
    expect(daily).toHaveValue(3);
    expect(screen.getByLabelText('发布原因')).toHaveValue('仅修改预算');
  }
  await waitFor(() => expect(daily).toBeEnabled());
  fireEvent.click(screen.getByText('校验并预览'));
  await screen.findByText('校验通过');
  fireEvent.click(screen.getByText('保存草稿'));
  const signal = request.mock.calls.find(([, input]) => input.action === 'draft')?.[2] as AbortSignal;
  visibility('hidden');
  expect(signal.aborted).toBe(false);
  expect(daily).toBeDisabled();
  afterSave = true;
  await act(async () => { finish({ draft: saved }); });
  visibility('visible');
  await waitFor(() => expect(screen.getByText('发布配置')).toBeEnabled());
  expect(daily).toHaveValue(3);
  expect(screen.getByLabelText('发布原因')).toHaveValue('仅修改预算');
  request.mockRejectedValue(new ManagementError('denied'));
  visibility('hidden');
  visibility('visible');
  await screen.findByText('管理权限已失效。');
  expect(screen.queryByLabelText('发布原因')).toBeNull();
});

it('grants a budget-only editor independent access without reading operations, the registry or routing drafts', async () => {
  const config = defaultConfiguration(editorModel);
  const live = { ...read(), config, models: [editorModel], capabilities: ['budgets:write'] };
  const draft = { id: crypto.randomUUID(), actor_id: scope.actorId, base_revision: live.state.revision,
    updated_at: now, scope: 'full', config: { ...config, budget: { ...config.budget, dailyUsd: 99 } } };
  const snapshot = { ...live, drafts: [draft] };
  request.mockImplementation(async (_scope, input) => {
    if (input.action === 'read') return snapshot;
    if (input.action === 'validate') return { diff: [{ path: 'budget.dailyUsd', before: 1, after: 3 }] };
    throw new ManagementError('denied');
  });
  render(<ManagementConsole scope={scope} />);
  await screen.findByText('需要独立运营读取资格。');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '模型与路由' })); });
  expect(screen.getByText('当前账号没有模型目录查看权限。')).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '路由策略' })); });
  expect(screen.getByText(/当前账号仅可调整预算/)).toBeVisible();
  expect(screen.queryByLabelText('日预算（USD）')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '用量与预算' })); });
  const daily = screen.getByLabelText('日预算（USD）');
  expect(daily).toBeEnabled();
  expect(daily).toHaveValue(1);
  fireEvent.change(daily, { target: { value: '3' } });
  fireEvent.click(screen.getByText('校验并预览'));
  await screen.findByText('校验通过');
  const calls = request.mock.calls.map(([, input]) => input);
  expect(calls.filter(input => input.action !== 'read')).toHaveLength(1);
  expect(calls.at(-1)).toMatchObject({ scope: 'budget', action: 'validate', config: { budget: { dailyUsd: 3 } } });
  expect(calls.at(-1).config).not.toHaveProperty('disabledTools');
  expect(calls.at(-1).config.modes.quick).not.toHaveProperty('model');
  expect(deepSeekUsage).not.toHaveBeenCalled();
});

it('starts budget before overview resolves and polls only live data', async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<ReturnType<typeof overview>>();
  request.mockImplementation(async (_scope, input) => input.action === 'read' ? read()
    : input.action === 'overview' ? pending.promise : { allowed: true, asOf: now, totals: [], unsettledAttempts: 0 });
  await act(async () => { render(<ManagementConsole scope={scope} />); });
  expect(request.mock.calls.map(([, input]) => input.action)).toEqual(['read', 'overview', 'budget']);
  await act(async () => { pending.resolve(overview()); });
  request.mockClear();
  deepSeekUsage.mockClear();
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(request.mock.calls.map(([, input]) => input.action)).toEqual(['overview']);
  expect(deepSeekUsage).toHaveBeenCalledTimes(1);
});
