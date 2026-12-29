import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { cleanup,fireEvent,render,screen,waitFor,within } from '@testing-library/react';
import { afterEach,expect,it,vi } from 'vitest';
import { ControlConfiguration,defaultConfiguration } from './ControlConfiguration';
import type { RegisteredModel } from '@/src/lib/intelligence/control/config';
import type { ManagementRead } from '@/src/lib/intelligence/control/managementView';
const model:RegisteredModel={id:'synthetic',provider:'deepseek',model:'deepseek-flash',name:'合成模型',enabled:true,verification:'environment_legacy',verifiedAt:null,tools:true,structured:true,streaming:true,reasoning:null,continuation:false,contextLimit:null,outputLimit:null,inputRate:.3,cachedInputRate:null,outputRate:1.2,currency:'USD',priceSource:'synthetic fixture',priceDate:'2026-11-25'};
const config=defaultConfiguration(model),revision=crypto.randomUUID();
const read:ManagementRead={allowed:true,capabilities:['models:write','budgets:write'],state:{version:null,revision,paused:false,disabled_providers:[],disabled_models:[],changed_at:new Date().toISOString()},config,models:[model],drafts:[]};
afterEach(cleanup);
it('requires validated preview, saved draft and reason; successful publication advances the edit revision',async()=>{
 const next=crypto.randomUUID(),draftId=crypto.randomUUID(),dirty=vi.fn(),act=vi.fn(async(input)=>input.action==='draft'?{draft:{id:draftId}}:input.action==='publish'?{state:{revision:next}}:{diff:[]});
 render(<ControlConfiguration read={read} initial={config} onDirty={dirty} act={act} busy={false}/>);
 expect(screen.getByRole('button',{name:'保存草稿'})).toBeDisabled();expect(screen.getByRole('button',{name:'发布配置'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'校验并预览'}));await waitFor(()=>expect(screen.getByRole('button',{name:'保存草稿'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'保存草稿'}));
 expect(screen.getByLabelText('发布原因')).toBeDisabled();
 await waitFor(()=>expect(screen.getByLabelText('发布原因')).toBeEnabled());
 fireEvent.change(screen.getByLabelText('发布原因'),{target:{value:'合成发布验证'}});
 await waitFor(()=>expect(screen.getByRole('button',{name:'发布配置'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'发布配置'}));
 await waitFor(()=>expect(screen.getByLabelText('发布原因')).toBeEnabled());
 expect(screen.getByRole('button',{name:'发布配置'})).toBeDisabled();expect(dirty).toHaveBeenCalledWith(false);
 expect(act).toHaveBeenCalledWith(expect.objectContaining({action:'draft',scope:'full',expectedDraftId:null}));
 expect(act).toHaveBeenCalledWith(expect.objectContaining({action:'publish',scope:'full',draftId}));
 fireEvent.change(screen.getAllByLabelText('最多模型尝试')[0],{target:{value:'3'}});fireEvent.click(screen.getByRole('button',{name:'校验并预览'}));
 await waitFor(()=>expect(act).toHaveBeenLastCalledWith(expect.objectContaining({action:'validate',expectedRevision:next})));
});
it('retains draft values and original revision on validation conflict and concurrent read refresh',async()=>{
 const act=vi.fn(async()=>{throw Error('synthetic conflict');}),props={initial:config,onDirty:vi.fn(),act,busy:false};
 const view=render(<ControlConfiguration {...props} read={read}/>);fireEvent.change(screen.getAllByLabelText('最多模型尝试')[0],{target:{value:'2'}});
 view.rerender(<ControlConfiguration {...props} read={{...read,state:{...read.state,revision:crypto.randomUUID()}}}/>);
 fireEvent.click(screen.getByRole('button',{name:'校验并预览'}));await waitFor(()=>expect(act).toHaveBeenCalled());
 expect(act).toHaveBeenLastCalledWith(expect.objectContaining({expectedRevision:revision}));expect(screen.getAllByLabelText('最多模型尝试')[0]).toHaveValue(2);expect(screen.getByRole('button',{name:'保存草稿'})).toBeDisabled();
});

it('filters models by provider and name while retaining selected, ineligible, caret and Chinese composition states',()=>{
 const alternate={...model,id:'openai-candidate',provider:'openai' as const,model:'gpt-synthetic',name:'合成备选',structured:false,tools:false};
 const unverified={...model,id:'not-verified',name:'待验证模型',verification:'unverified' as const};
 const props={read:{...read,models:[model,alternate,unverified]},initial:config,onDirty:vi.fn(),act:vi.fn(async()=>({})),busy:false};
 const view=render(<ControlConfiguration {...props}/>);
 const choices=screen.getAllByLabelText('模型')[0] as HTMLSelectElement;
 expect(within(choices).getByRole('option',{name:/待验证模型/})).toBeDisabled();
 expect(within(choices).getByRole('option',{name:/合成备选/})).toBeDisabled();
 expect(within(choices).getByRole('option',{name:/已选/})).toHaveValue('synthetic');
 fireEvent.click(screen.getByText('筛选可选模型'));
 const input=screen.getByLabelText('模型名称或 ID') as HTMLInputElement;input.focus();
 fireEvent.change(input,{target:{value:'合成备'}});input.setSelectionRange(1,1);
 fireEvent.change(screen.getByLabelText('模型供应商'),{target:{value:'openai'}});
 expect(within(choices).queryByRole('option',{name:/待验证模型/})).toBeNull();
 expect(within(choices).getByRole('option',{name:/已选/})).toHaveValue('synthetic');
 expect(input).toHaveFocus();expect(input.selectionStart).toBe(1);
 fireEvent.compositionStart(input);fireEvent.change(input,{target:{value:'合成备选'}});input.setSelectionRange(4,4);
 view.rerender(<ControlConfiguration {...props} read={{...props.read,state:{...read.state,revision:crypto.randomUUID()}}}/>);
 expect(screen.getByLabelText('模型名称或 ID')).toBe(input);expect(input).toHaveFocus();expect(input.selectionStart).toBe(4);
 fireEvent.compositionEnd(input);fireEvent.change(input,{target:{value:'无匹配'}});expect(within(choices).getAllByRole('option')).toHaveLength(1);
 fireEvent.change(input,{target:{value:''}});expect(input).toHaveFocus();expect(within(choices).getAllByRole('option')).toHaveLength(2);
 expect(props.act).not.toHaveBeenCalled();
});

it('groups every known tool and stages group changes without affecting other groups or unknown tools', async () => {
 const { COLLIERS_AI_TOOL_NAMES, TOOL_GROUPS } = await import('@/src/features/colliers-ai/tool-labels');
 expect(TOOL_GROUPS.flatMap(group => [...group.tools]).sort()).toEqual([...COLLIERS_AI_TOOL_NAMES].sort());
 const initial = { ...config, disabledTools: ['rank_buildings', 'future_tool'] };
 const availableTools = ['rank_buildings', 'search_buildings', 'search_vacant_units', 'query_market_metrics', 'future_tool'];
 const act = vi.fn(async () => ({}));
 const props = { initial, availableTools, onDirty: vi.fn(), act, busy: false };
 const view = render(<ControlConfiguration {...props} read={read} />);
 const summary = screen.getByText('可用工具（已启用 3 / 5）');
 fireEvent.click(summary);
 const site = within(screen.getByRole('group', { name: '楼宇与选址检索' }));
 expect(site.getByText('search_buildings')).toBeVisible();
 const vacant = site.getByRole('checkbox', { name: '跨楼空置房源检索' });
 expect(vacant).toBeChecked();
 expect(site.getByRole('checkbox', { name: '楼宇排名' })).not.toBeChecked();
 fireEvent.click(site.getByRole('button', { name: '本组全停' }));
 expect(summary).toHaveTextContent('已启用 1 / 5');
 expect(vacant).not.toBeChecked();
 expect(screen.getByRole('checkbox', { name: '季度行情' })).toBeChecked();
 fireEvent.click(site.getByRole('button', { name: '本组全开' }));
 expect(summary).toHaveTextContent('已启用 4 / 5');
 expect(vacant).toBeChecked();
 expect(within(screen.getByRole('group', { name: '其他工具' })).getByRole('checkbox', { name: 'future_tool' })).not.toBeChecked();
 fireEvent.click(screen.getByRole('button', { name: '校验并预览' }));
 await waitFor(() => expect(act).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ disabledTools: ['future_tool'] }) })));
 view.rerender(<ControlConfiguration {...props} read={{ ...read, capabilities: ['budgets:write'] }} />);
 expect(site.getByRole('button', { name: '本组全停' })).toBeDisabled();
 expect(site.getByRole('checkbox', { name: '楼宇筛选' })).toBeDisabled();
});

it('restores sparse model budgets without persisting empty objects or deleted model tombstones', async () => {
 const { mergeDraft }=await import('@/src/lib/drafts/conflictResolver');
 const { restoredControlConfiguration }=await import('./ControlConfiguration');
 const draft=mergeDraft({},{config});
 expect(draft.config).not.toHaveProperty('budget.modelLimits');
 expect(restoredControlConfiguration(draft.config as typeof config)).toEqual(config);
 const tombstone=mergeDraft(draft,{config:{budget:{modelLimits:{deleted:null}}}});
 expect(restoredControlConfiguration(tombstone.config as typeof config).budget.modelLimits).toEqual({});
 expect(()=>restoredControlConfiguration({} as typeof config)).toThrow();
});
it('compares a previously saved draft with live configuration and uses the server validation diff', async () => {
  const initial = { ...config, disabledTools: ['search_buildings'], budget: { ...config.budget, dailyUsd: 3 } };
  const act = vi.fn(async () => ({ expectedRevision: revision,
    diff: [{ path: 'budget.dailyUsd', before: 1, after: 3 }, { path: 'disabledTools', before: [], after: ['search_buildings'] }],
  }));
  render(<ControlConfiguration read={read} initial={initial} onDirty={vi.fn()} act={act} busy={false} />);
  expect(screen.getByText('变更预览 · 2 项')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '校验并预览' }));
  await screen.findByText('校验通过');
  expect(screen.getByText('budget.dailyUsd').closest('tr')).toHaveTextContent('budget.dailyUsd13');
  expect(screen.getByText('disabledTools').closest('tr')).toHaveTextContent('search_buildings');
});

it('submits only budget fields, preserves a trailing delimiter, and never carries over a routing draft', async () => {
  const draftId = crypto.randomUUID();
  const initial = {
    ...config, disabledTools: ['search_buildings'], purposes: { ...config.purposes, synthesis: 'shadow' },
    modes: { ...config.modes, quick: { ...config.modes.quick, model: 'shadow' } },
    budget: { ...config.budget, dailyUsd: 99 },
  };
  const act = vi.fn(async input => input.action === 'validate'
    ? { diff: [{ path: 'budget.warningPercent', before: [85], after: [60, 88] }], expectedRevision: revision }
    : input.action === 'draft' ? { draft: { id: draftId } } : { state: { revision: crypto.randomUUID() } });
  render(<ControlConfiguration read={read} initial={initial} onDirty={vi.fn()} act={act} busy={false} budgetOnly />);
  expect(screen.getByLabelText('日预算（USD）')).toHaveValue(1);
  expect(screen.getByText('变更预览 · 0 项')).toBeInTheDocument();
  const thresholds = screen.getByLabelText(/提醒阈值/);
  fireEvent.change(thresholds, { target: { value: '60,' } });
  expect(thresholds).toHaveValue('60,');
  fireEvent.change(thresholds, { target: { value: '60，88,' } });
  expect(thresholds).toHaveValue('60，88,');
  fireEvent.click(screen.getByRole('button', { name: '校验并预览' }));
  await screen.findByText('校验通过');
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(() => expect(screen.getByLabelText('发布原因')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('发布原因'), { target: { value: '修订预算提醒' } });
  fireEvent.click(screen.getByRole('button', { name: '发布配置' }));
  await waitFor(() => expect(screen.getByLabelText('发布原因')).toBeEnabled());
  const patch = {
    budget: { ...config.budget, warningPercent: [60, 88] },
    modes: Object.fromEntries(Object.entries(config.modes).map(([name, policy]) => [name, { limits: policy.limits }])),
  };
  expect(act.mock.calls.map(([input]) => input)).toEqual([
    { action: 'validate', scope: 'budget', expectedRevision: revision, config: patch },
    { action: 'draft', scope: 'budget', expectedRevision: revision, expectedDraftId: null, config: patch },
    { action: 'publish', scope: 'budget', draftId, expectedRevision: revision, reason: '修订预算提醒' },
  ]);
});

it('blocks invalid thresholds, double validation and edits during a request, then invalidates preview on edits', async () => {
  let finish!: (value: unknown) => void;
  const act = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  render(<ControlConfiguration read={read} initial={config} onDirty={vi.fn()} act={act} busy={false} />);
  const input = screen.getByLabelText(/提醒阈值/);
  const validate = screen.getByRole('button', { name: '校验并预览' });
  for (const value of ['', '0,40', '1,2,3,4,5,6', '20,120', '20,-3', 'abc']) {
    fireEvent.change(input, { target: { value } });
    expect(validate).toBeDisabled();
  }
  fireEvent.change(input, { target: { value: '20,40' } });
  fireEvent.click(validate);
  fireEvent.click(validate);
  expect(act).toHaveBeenCalledTimes(1);
  expect(input).toBeDisabled();
  expect(screen.getAllByLabelText('模型')[0]).toBeDisabled();
  expect(screen.getByLabelText('发布原因')).toBeDisabled();
  fireEvent.change(input, { target: { value: '99' } });
  finish({ diff: [{ path: 'budget.warningPercent', before: [85], after: [20, 40] }] });
  await waitFor(() => expect(screen.getByRole('button', { name: '保存草稿' })).toBeEnabled());
  expect(input).toHaveValue('20,40');
  fireEvent.change(input, { target: { value: '20,45' } });
  expect(screen.getByRole('button', { name: '保存草稿' })).toBeDisabled();
});

it('does not bootstrap or replace routing from the budget editor when there is no published configuration', () => {
  render(<ControlConfiguration read={{ ...read, config: null }} initial={config} onDirty={vi.fn()} act={vi.fn()} busy={false} budgetOnly />);
  expect(screen.getByText(/发布基础配置/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull();
});

it('restores only the budget draft, pins its ID and refuses to save a preview after a concurrent update', async () => {
  const budgetDraft = { id: crypto.randomUUID(), scope: 'budget' as const, actor_id: crypto.randomUUID(),
    base_revision: revision, updated_at: new Date().toISOString(),
    config: { ...config, disabledTools: ['shadow'], budget: { ...config.budget, dailyUsd: 7 } } };
  const live = { ...read, budgetDraft };
  const act = vi.fn(async () => ({ diff: [{ path: 'budget.dailyUsd', before: 1, after: 7 }], expectedRevision: revision }));
  const props = { initial: config, onDirty: vi.fn(), act, busy: false, budgetOnly: true };
  const view = render(<ControlConfiguration {...props} read={live} />);
  expect(screen.getByLabelText('日预算（USD）')).toHaveValue(7);
  expect(screen.queryByText('disabledTools')).toBeNull();
  fireEvent.click(screen.getByText('校验并预览'));
  await screen.findByText('校验通过');
  view.rerender(<ControlConfiguration {...props} read={{ ...live, budgetDraft: { ...budgetDraft, id: crypto.randomUUID() } }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('草稿已变更');
  expect(screen.getByText('保存草稿')).toBeDisabled();
  expect(screen.getByLabelText('日预算（USD）')).toHaveValue(7);
});

it('shows individual settings for the first publication, including inherited deployment defaults', () => {
  render(<ControlConfiguration initial={config} read={{ ...read, config: null }} act={vi.fn()} busy={false} onDirty={vi.fn()} />);
  expect(screen.getByText('modes.quick.model').closest('tr')).toHaveTextContent('沿用部署设置"synthetic"');
  expect(screen.getByText('budget.dailyUsd').closest('tr')).toHaveTextContent('沿用部署设置1');
});

it('预算草稿仅保存限额，恢复后重新校验且不沿用路由策略草稿', async () => {
  const ws = formHarness();
  const act = vi.fn(async () => ({ diff: [], expectedRevision: revision }));
  const open = () => render(<ControlConfiguration read={read} initial={config} onDirty={vi.fn()} act={act} busy={false} budgetOnly />);
  try {
    const first = open();
    const reason = screen.getByLabelText('发布原因');
    expect(ws.actions).toHaveLength(0);
    fireEvent.focus(reason);
    fireEvent.change(reason, { target: { value: '复核日预算' } });
    fireEvent.change(screen.getByLabelText('日预算（USD）'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText(/提醒阈值/), { target: { value: '72，91,' } });
    await waitFor(() => expect(ws.first()?.data.form).toMatchObject({
      reason: '复核日预算', thresholds: '72，91,', revision, config: { budget: { dailyUsd: 4 } },
    }), { timeout: 4000 });
    expect(ws.first().draft_id).toBe(formDraft('aiControl', 'budget').draftId);
    expect(ws.first().data.form).not.toHaveProperty('config.disabledTools');
    expect(ws.first().data.form).not.toHaveProperty('config.modes.quick.model');
    first.unmount();
    const second = open();
    fireEvent.focus(screen.getByLabelText('日预算（USD）'));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.getByLabelText('发布原因')).toHaveValue('复核日预算'));
    expect(screen.getByLabelText('日预算（USD）')).toHaveValue(4);
    expect(screen.getByLabelText(/提醒阈值/)).toHaveValue('72，91,');
    expect(screen.getByRole('button', { name: '保存草稿' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '发布配置' })).toBeDisabled();
    expect(act).not.toHaveBeenCalled();
    second.unmount();
  } finally { ws.restore(); }
});
