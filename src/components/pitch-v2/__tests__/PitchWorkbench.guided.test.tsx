import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pitchHandoffPrefix, readPitchHandoff, type PitchHandoffNavigation } from '@/src/lib/pitch-shared/handoff-navigation';
import { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import { pitchEntryInput } from '@/src/lib/pitch-v2/handoff';
import { pitchInterviewRequestSchema, type PitchInterviewRequest } from '@/src/lib/pitch-v2/interview';
import { interviewQuestion } from '@/src/lib/pitch-v2/interview-questions';
import { planRequestSchema, type PlanPitchRequest } from '@/src/lib/pitch-v2/outline-types';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { PitchWorkbench } from '../PitchWorkbench';
import { pitchRequest } from '../client';

vi.mock('../client', async original => ({ ...await original<typeof import('../client')>(), pitchRequest: vi.fn() }));

const api = vi.mocked(pitchRequest);
const account = 'guided-ppt';
const { plan, deck } = createPitchPreset('law-firm');
const question = (id: Parameters<typeof interviewQuestion>[0]) => interviewQuestion(id, 'zh');
const firstRound = [question('audience'), question('kpi-results')];
const secondRound = [question('page-count'), question('decision')];
const noMatch = { code: 'no-match', message: '当前范围暂无正式市场数据。' };
const ready = (input: PlanPitchRequest, round: 1 | 2 = 1) => ({ status: 'ready', round, questions: [], notices: [], planInput: input });
const brief = (options?: Partial<PlanPitchRequest>): PlanPitchRequest => ({
  prompt: '做个季度汇报', authoring: 'guided', scenario: 'executive-report', themeId: 'colliers-official', ...options,
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function setBrief(value = '做个季度汇报') {
  fireEvent.change(screen.getByRole('textbox', { name: '演示需求' }), { target: { value } });
}
async function renderStudio(handoff?: PitchHandoffNavigation) {
  const view = render(<PitchWorkbench userId={account} handoff={handoff} />);
  if (!handoff && !new URLSearchParams(window.location.search).has('draft')) {
    fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('统一需求入口无需选场景，资料齐备时查看蓝图并一键生成', async () => {
  const input = brief({ pageCount: 4 });
  api.mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  await renderStudio();
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toBeVisible();
  expect(screen.getByRole('group', { name: '制作模式' })).toBeVisible();
  expect(screen.getByRole('radio', { name: /AI 深度策划与润色/ })).toBeChecked();
  expect(screen.getByRole('radio', { name: /忠实原稿直排/ })).toBeDisabled();
  expect(screen.getByText('场景与示例').closest('details')).not.toHaveAttribute('open');
  fireEvent.click(screen.getByText('场景与示例'));
  expect(screen.getByRole('combobox', { name: '场景' }).querySelectorAll('option')).toHaveLength(8);
  fireEvent.click(screen.getByText('预览与更换模板'));
  expect(screen.getByRole('button', { name: '高力官方', pressed: true })).toBeVisible();
  expect(screen.getByText('更多模板').closest('details')).not.toHaveAttribute('open');
  setBrief();
  click('查看蓝图');
  expect(await screen.findByRole('heading', { name: '演示蓝图' })).toBeVisible();
  expect(calls()).toEqual(['interview', 'plan']);
  click('生成 PPT');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(deck.title);
  expect(calls()).toEqual(['interview', 'plan', 'generate']);
  expect(api.mock.calls[0][1]).toMatchObject({ prompt: input.prompt, themeId: 'colliers-official', round: 1, skip: false });
  expect(api.mock.calls[0][1]).not.toMatchObject({ scenario: expect.anything() });
  expect(api.mock.calls[1][1]).toEqual(input);
  click('蓝图');
  expect(await screen.findByRole('button', { name: '返回成稿' })).toBeEnabled();
  click('返回成稿');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(deck.title);
  expect(calls()).toHaveLength(3);
});

it('恢复两轮选择和补充，换风格保留答案并在最后一轮一步成稿', async () => {
  const store = createPitchDraftStore(account);
  const input = brief({ themeId: 'architectural-stone' });
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound, notices: [noMatch] })
    .mockResolvedValueOnce({ ...ready(input, 2), status: 'questions', questions: secondRound })
    .mockResolvedValueOnce(ready({ ...input, pageCount: 4 }, 2)).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  const opening = await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.click(screen.getByText('场景与示例'));
  fireEvent.change(screen.getByRole('combobox', { name: '场景' }), { target: { value: 'executive-report' } });
  click('填入示例需求');
  fireEvent.click(screen.getByText('预览与更换模板'));
  fireEvent.click(screen.getByText('更多模板', { selector: 'summary' }));
  click('律所大理石');
  click('查看蓝图');
  expect(await screen.findByText('第 1 轮 · 最多 2 轮')).toBeVisible();
  expect(screen.getByText(noMatch.message)).toBeVisible();
  click('管理层');
  click('财务与审批人');
  click('收入与目标完成率');
  click('交付进度与质量');
  const facts = screen.getByRole('textbox', { name: firstRound[1].prompt + ' 补充' });
  fireEvent.change(facts, { target: { value: '两个项目按期交付' } });
  await waitFor(async () => expect((await store.listDrafts())[0].interview?.answers).toHaveLength(2), { timeout: 2000 });
  opening.unmount();

  const next = await renderStudio();
  expect(await screen.findByRole('button', { name: '财务与审批人', pressed: true })).toBeVisible();
  expect(screen.getByRole('button', { name: '管理层', pressed: false })).toBeVisible();
  expect(screen.getByRole('textbox', { name: firstRound[1].prompt + ' 补充' })).toHaveValue('两个项目按期交付');
  click('继续');
  expect(await screen.findByText('第 2 轮 · 最多 2 轮')).toBeVisible();
  expect(api.mock.calls[1][1]).toMatchObject({ round: 2, themeId: 'architectural-stone', scenario: 'executive-report',
    askedQuestionIds: ['audience', 'kpi-results'], answers: [
      { questionId: 'audience', optionIds: ['finance'] },
      { questionId: 'kpi-results', optionIds: ['revenue', 'delivery'], text: '两个项目按期交付' },
    ],
  });
  click('4 页精简版');
  click('需求');
  fireEvent.click(screen.getByText('预览与更换模板'));
  expect(await screen.findByRole('button', { name: '律所大理石', pressed: true })).toBeVisible();
  click('高力官方');
  click('查看蓝图');
  expect(screen.getByRole('button', { name: '4 页精简版', pressed: true })).toBeVisible();
  await waitFor(async () => expect((await store.listDrafts())[0]).toMatchObject({
    step: 'interview', selectedScenario: 'executive-report', themeId: 'colliers-official', interview: { round: 2 },
  }), { timeout: 2000 });
  next.unmount();

  await renderStudio();
  expect(await screen.findByRole('button', { name: '4 页精简版', pressed: true })).toBeVisible();
  click('跳过直接生成');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(deck.title);
  expect(api.mock.calls[2][1]).toMatchObject({ round: 2, skip: true, themeId: 'colliers-official',
    answers: expect.arrayContaining([expect.objectContaining({ questionId: 'page-count', optionIds: ['4'] })]),
  });
  expect(calls()).toEqual(['interview', 'interview', 'interview', 'plan', 'generate']);
});

it('已答问题后新增附件，刷新仍保留选项和补充，下一次请求读取新资料', async () => {
  const input = brief();
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan)
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  const opening = await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '管理层' }));
  const answerLabel = firstRound[0].prompt + ' 补充';
  fireEvent.change(screen.getByRole('textbox', { name: answerLabel }), { target: { value: '华北区域经营例会' } });
  click('查看蓝图');
  await screen.findByRole('textbox', { name: '方案标题' });
  click('需求');
  const text = '本季按期交付两个项目';
  const bytes = new TextEncoder().encode(text);
  const file = Object.assign(new File([text], '补充纪要.txt'), { arrayBuffer: async () => bytes.buffer });
  fireEvent.change(screen.getByLabelText('选择资料'), { target: { files: [file] } });
  await screen.findByRole('button', { name: '移除资料 补充纪要.txt' });
  click('查看蓝图');
  await screen.findByText('第 1 轮 · 最多 2 轮');
  opening.unmount();
  await renderStudio();
  expect(await screen.findByRole('button', { name: '管理层', pressed: true })).toBeVisible();
  expect(screen.getByRole('textbox', { name: answerLabel })).toHaveValue('华北区域经营例会');
  click('跳过直接生成');
  await screen.findByRole('textbox', { name: '方案标题' });
  expect(api.mock.calls[3][1]).toMatchObject({ intake: { materials: [{ name: '补充纪要.txt', text }] },
    answers: [{ questionId: 'audience', optionIds: ['executives'], text: '华北区域经营例会' }],
  });
});

it('仅换色后蓝图保留手改标题，生成时使用新风格', async () => {
  const input = brief({ scenario: 'site-selection' });
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '查看蓝图' }));
  const title = await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.change(title, { target: { value: '手改后的管理层汇报' } });
  click('需求');
  fireEvent.click(screen.getByText('预览与更换模板'));
  click('暖石金画册');
  click('查看蓝图');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('手改后的管理层汇报');
  click('生成 PPT');
  await waitFor(() => expect(calls()).toEqual(['interview', 'interview', 'plan', 'generate']));
  expect(api.mock.calls[3][1]).toMatchObject({ plan: { title: '手改后的管理层汇报', themeId: 'warm-atelier' } });
});

it('蓝图原先规范化过的需求换色后仍复用手改大纲', async () => {
  api.mockResolvedValueOnce(ready(brief())).mockResolvedValueOnce({ ...plan, prompt: '写一份选址方案,包含通勤' });
  await renderStudio();
  fireEvent.change(screen.getByRole('textbox', { name: '演示需求' }), { target: { value: '写一份选址方案，包含通勤' } });
  click('查看蓝图');
  const title = await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.change(title, { target: { value: '手改的选址大纲' } });
  click('需求');
  fireEvent.click(screen.getByText('预览与更换模板'));
  click('国际咨询墨翠');
  click('查看蓝图');
  expect(screen.getByRole('textbox', { name: '方案标题' })).toHaveValue('手改的选址大纲');
  expect(calls()).toEqual(['interview', 'plan']);
});

it('第二轮可回改首轮，刷新后可返回第二轮并提交两轮最新回答', async () => {
  const input = brief();
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce({ ...ready(input, 2), status: 'questions', questions: secondRound })
    .mockResolvedValueOnce(ready(input, 2)).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  const opening = await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '管理层' }));
  click('继续');
  fireEvent.click(await screen.findByRole('button', { name: '4 页精简版' }));
  click('回到第 1 轮');
  expect(screen.getByRole('button', { name: '管理层', pressed: true })).toBeVisible();
  click('财务与审批人');
  fireEvent.change(screen.getByRole('textbox', { name: firstRound[0].prompt + ' 补充' }), { target: { value: '区域财务例会' } });
  const store = createPitchDraftStore(account);
  await waitFor(async () => expect((await store.listDrafts())[0].interview?.answers[1]?.text).toBe('区域财务例会'),
    { timeout: 2_000 });
  opening.unmount();
  await renderStudio();
  expect(await screen.findByRole('button', { name: '财务与审批人', pressed: true })).toBeVisible();
  click('返回第 2 轮');
  expect(screen.getByRole('button', { name: '4 页精简版', pressed: true })).toBeVisible();
  expect(calls()).toEqual(['interview', 'interview']);
  click('跳过直接生成');
  await screen.findByRole('textbox', { name: '方案标题' });
  expect(api.mock.calls[2][1]).toMatchObject({ round: 2, skip: true, answers: [
    { questionId: 'page-count', optionIds: ['4'] },
    { questionId: 'audience', optionIds: ['finance'], text: '区域财务例会' },
  ] });
});

it('引导附件按钮以可见文字作为辅助名称', async () => {
  await renderStudio();
  const control = await screen.findByRole('button', { name: '添加或拖入资料' });
  expect(control).toHaveTextContent('添加或拖入资料');
  expect(screen.queryByRole('button', { name: '添加资料' })).not.toBeInTheDocument();
});

it('动态追问记录选项与补充，可跳过其余问题进入蓝图', async () => {
  const input = brief();
  const decision = { id: 'decision', dynamic: true, prompt: '迟交部分要先处理哪一项？',
    options: [{ id: 'choice-1', label: '确认补交范围' }, { id: 'choice-2', label: '确认客户沟通口径' }] };
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: [decision] })
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan);
  await renderStudio();
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '确认客户沟通口径' }));
  expect(screen.getByRole('button', { name: '确认客户沟通口径', pressed: true })).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: decision.prompt + ' 补充' }), { target: { value: '先和客服团队核对' } });
  click('查看蓝图');
  expect(await screen.findByRole('heading', { name: '演示蓝图' })).toBeVisible();
  expect(api.mock.calls[1][1]).toMatchObject({ skip: true, answers: [{ questionId: decision.id,
    optionIds: ['choice-2'], recommendations: ['确认客户沟通口径'], text: '先和客服团队核对' }] });
  expect(calls()).toEqual(['interview', 'interview', 'plan']);
});

it('返回后换成英文重译当前问答，保留轮次与已选值', async () => {
  const input = brief();
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce(ready({ ...input, language: 'en' })).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '管理层' }));
  click('需求');
  fireEvent.change(screen.getByRole('combobox', { name: '提案语言' }), { target: { value: 'en' } });
  click('查看蓝图');
  expect(screen.getByText('第 1 轮 · 最多 2 轮')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Executive leadership', pressed: true })).toBeVisible();
  click('跳过直接生成');
  await screen.findByRole('textbox', { name: '方案标题' });
  expect(api.mock.calls[1][1]).toMatchObject({ language: 'en', round: 1, askedQuestionIds: ['audience', 'kpi-results'],
    answers: [{ questionId: 'audience', optionIds: ['executives'] }],
  });
});

it.each(['跳过直接生成', '查看蓝图'] as const)('%s 使用已答内容并进入正确界面', async action => {
  const input = brief({ intake: { materials: [], answers: [{ id: 'audience', value: '管理层' }] } });
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '管理层' }));
  click(action);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(action === '查看蓝图' ? plan.title : deck.title);
  expect(api.mock.calls[1][1]).toMatchObject({ skip: true, scenario: input.scenario, askedQuestionIds: ['audience', 'kpi-results'],
    answers: [{ questionId: 'audience', optionIds: ['executives'] }],
  });
  expect(api.mock.calls[2][1]).toEqual(input);
  expect(calls()).toEqual(action === '查看蓝图' ? ['interview', 'interview', 'plan'] : ['interview', 'interview', 'plan', 'generate']);
});

it('回看问题改答案后，返回蓝图会按新答案重新编排', async () => {
  const input = brief();
  const updated = brief({ intake: { materials: [], answers: [{ id: 'audience', value: '财务与审批人' }] } });
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan)
    .mockResolvedValueOnce(ready(updated)).mockResolvedValueOnce({ ...plan, title: '财务审批稿' });
  await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '管理层' }));
  click('查看蓝图');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(plan.title);
  click('需求');
  click('查看已答问题');
  click('财务与审批人');
  click('查看蓝图');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('财务审批稿');
  expect(calls()).toEqual(['interview', 'interview', 'plan', 'interview', 'plan']);
  expect(api.mock.calls[3][1]).toMatchObject({
    answers: [{ questionId: 'audience', optionIds: ['finance'] }],
  });
});

it('异常结果可重试，生成失败时刷新仍保留已答与准备结果', async () => {
  const input = brief({ intake: { materials: [], answers: [{ id: 'audience', value: '管理层' }] } });
  api.mockResolvedValueOnce({ status: 'questions', questions: [] })
    .mockResolvedValueOnce({ ...ready(input), status: 'questions', questions: firstRound })
    .mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan).mockRejectedValueOnce(new TypeError('network'))
    .mockResolvedValueOnce(plan).mockResolvedValueOnce(deck);
  const opening = await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  expect(await screen.findByRole('alert')).toHaveTextContent('未能读取返回内容，请重试');
  expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue('做个季度汇报');
  click('查看蓝图');
  fireEvent.click(await screen.findByRole('button', { name: '管理层' }));
  click('跳过直接生成');
  expect(await screen.findByRole('alert')).toHaveTextContent('检查网络后重试');
  expect(screen.getByRole('button', { name: '管理层', pressed: true })).toBeVisible();
  opening.unmount();

  await renderStudio();
  expect(await screen.findByRole('button', { name: '管理层', pressed: true })).toBeVisible();
  click('跳过直接生成');
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(deck.title);
  expect(calls()).toEqual(['interview', 'interview', 'interview', 'plan', 'generate', 'plan', 'generate']);
});

it('同批连点仅启动一次请求，取消、返回需求和新建会中止旧回复', async () => {
  const first = pendingReply(), second = pendingReply(), third = pendingReply();
  const input = brief();
  const result = { ...ready(input), status: 'questions', questions: firstRound };
  api.mockReturnValueOnce(first.reply).mockResolvedValueOnce(result).mockReturnValueOnce(second.reply)
    .mockReturnValueOnce(third.reply);
  await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  const button = screen.getByRole('button', { name: '查看蓝图' });
  act(() => { button.click(); button.click(); });
  expect(calls()).toEqual(['interview']);
  click('取消');
  expect(api.mock.calls[0][2]?.aborted).toBe(true);
  await act(async () => first.resolve(result));
  expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue(input.prompt);

  click('查看蓝图');
  await screen.findByText('第 1 轮 · 最多 2 轮');
  click('继续');
  click('需求');
  expect(api.mock.calls[2][2]?.aborted).toBe(true);
  await act(async () => second.resolve(ready(input, 2)));
  expect(calls()).toHaveLength(3);

  click('查看蓝图');
  click('跳过直接生成');
  click('新建演示');
  expect(api.mock.calls[3][2]?.aborted).toBe(true);
  await act(async () => third.resolve(ready(input)));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('');
  expect(calls()).toHaveLength(4);
});

it('切换到另一草稿会中止生成，迟到画布不能覆盖目标草稿', async () => {
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'other', title: '已保存的租户选址', prompt: '已保存的租户选址', scenario: 'site-selection', mode: 'guided', step: 'brief' });
  await store.setActiveDraftId(null);
  const final = pendingReply();
  api.mockResolvedValueOnce(ready(brief())).mockResolvedValueOnce(plan).mockReturnValueOnce(final.reply);
  await renderStudio();
  await screen.findByRole('textbox', { name: '演示需求' });
  setBrief();
  click('查看蓝图');
  await screen.findByRole('button', { name: '生成 PPT' });
  click('生成 PPT');
  click('取消生成');
  expect(api.mock.calls[2][2]?.aborted).toBe(true);
  click('PPT Studio 首页');
  fireEvent.click(await screen.findByRole('button', { name: '已保存的租户选址' }));
  await act(async () => final.resolve(deck));
  await waitFor(() => expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue('已保存的租户选址'));
  expect(screen.queryByRole('textbox', { name: '方案标题' })).not.toBeInTheDocument();
  expect(await store.getActiveDraftId()).toBe('other');
});

const buildingId = '11111111-1111-4111-8111-111111111111';
const aiEvidence = { kind: 'ai-evidence', conversationId: buildingId, evidenceId: 'ev1-' + 'b'.repeat(64), digest: 'a'.repeat(64) } as const;
const sources: { handoff: PitchHandoffNavigation; message: RegExp; fields: Partial<PitchInterviewRequest> }[] = [
  { handoff: { source: { kind: 'buildings', buildingIds: [buildingId] } }, message: /已带入选择的 1 栋楼/, fields: { pinnedBuildingIds: [buildingId] } },
  { handoff: { source: { kind: 'stacking-plan', buildingId, selection: { levelRange: [3, 5] } }, language: 'en' }, message: /已带入选择的 1 栋楼/, fields: { pinnedBuildingIds: [buildingId], language: 'en' } },
  { handoff: { source: aiEvidence }, message: /已带入 Colliers AI 查询结果/, fields: { aiEvidence } },
];
it.each(sources)('原有 $handoff.source.kind 交接可进入蓝图', async ({ handoff, message, fields }) => {
  const initial = pendingReply();
  const input = brief({ handoff, ...fields });
  api.mockReturnValueOnce(initial.reply).mockResolvedValueOnce(ready(input)).mockResolvedValueOnce(plan);
  const decoded = readPitchHandoff(pitchHandoffPrefix + encodeURIComponent(JSON.stringify(handoff)));
  expect(decoded).toEqual(handoff);
  await renderStudio(decoded ?? undefined);
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByRole('textbox', { name: '演示需求' })).not.toHaveValue('');
  click('查看蓝图');
  expect(api.mock.calls[0][1]).toMatchObject({ handoff, ...fields });
  expect(pitchInterviewRequestSchema.safeParse(api.mock.calls[0][1]).success).toBe(true);
  click('取消');
  click('查看蓝图');
  await screen.findByRole('button', { name: '生成 PPT' });
  expect(api.mock.calls[0][2]?.aborted).toBe(true);
  expect(api.mock.calls[1][1]).toMatchObject({ handoff, ...fields });
  expect(planRequestSchema.safeParse(api.mock.calls[2][1]).success).toBe(true);
});

it('从旧项目进入时沿用项目语言，访谈返回英文后规划也使用英文', async () => {
  const entry = pitchEntryInput(new URL('https://fixture.test/intelligence/pitch?fromProject=' + buildingId));
  const input = brief({ projectId: buildingId, language: 'en', scenario: 'site-selection' });
  const questions = firstRound.map(({ id }) => interviewQuestion(id, 'en'));
  api.mockResolvedValueOnce({ ...ready(input), status: 'questions', questions }).mockResolvedValueOnce(ready(input))
    .mockResolvedValueOnce({ ...plan, language: 'en' });
  render(<PitchWorkbench userId={account} projectId={entry.projectId} initialLanguage={entry.language} />);
  expect(await screen.findByRole('combobox', { name: '提案语言' })).toHaveDisplayValue('沿用项目语言');
  click('查看蓝图');
  expect(await screen.findByRole('button', { name: 'Executive leadership' })).toBeVisible();
  expect(api.mock.calls[0][1]).toMatchObject({ projectId: buildingId, language: undefined });
  click('查看蓝图');
  await screen.findByRole('textbox', { name: '方案标题' });
  expect(api.mock.calls[2][1]).toMatchObject({ projectId: buildingId, language: 'en' });
});

it('只拖入 Word 汇报资料也能进入蓝图，并保留经过脱敏的正文', async () => {
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + '<w:p><w:r><w:t>内部季度汇报，本季交付两个项目</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>邮箱：private@example.test</w:t></w:r></w:p></w:body></w:document>');
  const bytes = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  const file = Object.assign(new File([bytes], '部门季报.docx'), { arrayBuffer: async () => bytes });
  api.mockResolvedValueOnce(ready(brief())).mockResolvedValueOnce(plan);
  await renderStudio();
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.drop(field, { dataTransfer: { files: [file, file] } });
  expect(await screen.findByRole('button', { name: '移除资料 部门季报.docx' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('已合并重复资料');
  click('查看蓝图');
  await screen.findByRole('button', { name: '生成 PPT' });
  expect(calls()).toEqual(['interview', 'plan']);
  expect(api.mock.calls[0][1]).toMatchObject({ prompt: '', skip: false,
    intake: { materials: [{ name: '部门季报.docx', text: '内部季度汇报，本季交付两个项目' }] },
  });
  expect(JSON.stringify(api.mock.calls[0][1])).not.toContain('private@example.test');
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: '手工调整的季报大纲' } });
  click('需求');
  click('查看蓝图');
  expect(screen.getByRole('textbox', { name: '方案标题' })).toHaveValue('手工调整的季报大纲');
  expect(calls()).toHaveLength(2);
});

it('从首页保留已输入的简报并为校招带入叙事、主题与可撤销编辑', async () => {
  render(<PitchWorkbench userId={account} />);
  const quick = await screen.findByRole('textbox', { name: '快速开始' });
  fireEvent.change(quick, { target: { value: '策划技术团队秋季校招' } });
  fireEvent.click(screen.getByRole('button', { name: /HR 组织校招/ }));
  const field = await screen.findByRole('textbox', { name: '演示需求' });
  expect(field).toHaveValue('策划技术团队秋季校招');
  expect(screen.getByRole('combobox', { name: '场景', hidden: true })).toHaveValue('general-document');
  expect(screen.getByDisplayValue('从岗位需求、招聘转化讲到培养路径')).toBeInTheDocument();
  fireEvent.change(field, { target: { value: '增加研发导师培养计划' } });
  fireEvent.click(screen.getByRole('button', { name: '撤销修改' }));
  expect(field).toHaveValue('策划技术团队秋季校招');
  fireEvent.click(screen.getByRole('button', { name: '重做修改' }));
  expect(field).toHaveValue('增加研发导师培养计划');
});
