import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import { createPitchPreset, createSampleSiteSelectionDeck, pitchPresets } from '@/src/lib/pitch-v2/sample-deck';
import { PitchWorkbench } from '../PitchWorkbench';
import { interviewQuestion } from '@/src/lib/pitch-v2/interview-questions';
import { pitchRequest } from '../client';

vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(),
  pitchRequest: vi.fn(),
}));

beforeEach(() => { vi.mocked(pitchRequest).mockReset(); window.history.replaceState(null, '', '/intelligence/pitch'); localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('indexedDB', undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function choosePreset(scenario: typeof pitchPresets[number]['scenario'], title: string) {
  await screen.findByRole('heading', { name: '我的演示' });
  const create = screen.getByRole('button', { name: '新建演示' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  fireEvent.click(await screen.findByText('场景与示例'));
  fireEvent.change(screen.getByRole('combobox', { name: '场景' }), { target: { value: scenario } });
  fireEvent.click(screen.getByRole('button', { name: new RegExp(title) }));
}

it.each(pitchPresets)('一键打开并保存 $title 预设', async preset => {
  const store = createPitchDraftStore('owner');
  const view = render(<PitchWorkbench userId="owner" />);
  await choosePreset(preset.scenario, preset.title);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(preset.title);
  expect(screen.getByRole('button', { name: '下载 PDF' })).toBeEnabled();
  const active = await store.getActiveDraftId();
  expect(active).toBeTruthy();
  expect(await store.loadDraft(active!)).toMatchObject({ title: preset.title, scenario: preset.scenario, step: 'deck' });
  view.unmount();
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(preset.title);
});

it('画布演讲备注加入自动保存并在重新打开后恢复', async () => {
  const store = createPitchDraftStore('owner');
  const view = render(<PitchWorkbench userId="owner" />);
  await choosePreset('site-selection', pitchPresets[0].title);
  await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.click(screen.getByText('演讲备注', { selector: 'summary' }));
  fireEvent.change(screen.getByLabelText('当前页演讲备注'), { target: { value: '口播：确认看楼名单' } });
  await waitFor(async () => {
    const active = await store.getActiveDraftId();
    expect((await store.loadDraft(active!))?.deck?.slides[0].speakerNotes).toBe('口播：确认看楼名单');
  }, { timeout: 1700 });
  view.unmount();
  render(<PitchWorkbench userId="owner" />);
  await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.click(screen.getByText('演讲备注', { selector: 'summary' }));
  expect(screen.getByLabelText('当前页演讲备注')).toHaveValue('口播：确认看楼名单');
});

it('需求编辑 800ms 后自动保存，刷新恢复，并在保存前保护当前页', async () => {
  const store = createPitchDraftStore('owner');
  const first = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  const prompt = await screen.findByRole('textbox', { name: '演示需求' });
  vi.useFakeTimers();
  fireEvent.change(prompt, { target: { value: '给国际律所做 1,500 平米选址' } });
  const unload = new Event('beforeunload', { cancelable: true });
  expect(window.dispatchEvent(unload)).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(799));
  expect(await store.listDrafts()).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByText('已自动保存')).toBeInTheDocument();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  first.unmount();
  vi.useRealTimers();
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('给国际律所做 1,500 平米选址');
  expect(screen.queryByRole('heading', { name: '继续草稿' })).not.toBeInTheDocument();
});

it('恢复成稿并保存编辑，地图导入另起草稿', async () => {
  const store = createPitchDraftStore('owner');
  const plan = { title: '已生成的提案', prompt: '现有需求', clientSummary: '原方案', themeId: 'warm-atelier' as const,
    assumptions: { areaSqm: 1500, termMonths: 36, fitOutPerSqm: 0, depositMonths: 3 }, candidates: [],
    slides: [{ id: 'cover', title: '封面', kind: 'cover' as const, variant: 'atelier-editorial', purpose: '汇报' }],
    dataNotes: [], engineMode: 'structured' as const };
  const deck = createSampleSiteSelectionDeck();
  const original = await store.saveDraft({ id: 'previous', title: deck.title, step: 'deck', prompt: plan.prompt,
    scenario: 'site-selection', plan, deck, generatedFrom: plan, matchesPlan: true });
  const before = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: deck.title }));
  const heading = await screen.findByRole('textbox', { name: '方案标题' });
  fireEvent.change(heading, { target: { value: '已修改的客户提案' } });
  await waitFor(() => expect(screen.getByText('已自动保存')).toBeInTheDocument(), { timeout: 1700 });
  before.unmount();
  render(<PitchWorkbench userId="owner" handoff={{ source: { kind: 'buildings', buildingIds: ['11111111-1111-4111-8111-111111111111'] } }} />);
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('请比较所选的 1 栋楼，整理租赁成本与带看建议。');
  await waitFor(async () => expect(await store.getActiveDraftId()).not.toBe(original.id), { timeout: 1700 });
  expect(await store.loadDraft(original.id)).toMatchObject({ deck: { title: '已修改的客户提案' } });
  expect(await store.listDrafts()).toHaveLength(2);
});

it('IndexedDB 不可用且浏览器存储已满时，继续新建、切预设及找回本页编辑', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('存储已满', 'QuotaExceededError'); });
  render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  const brief = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.change(brief, { target: { value: '手写需求' } });
  fireEvent.click(screen.getByRole('button', { name: 'PPT Studio 首页' }));
  await choosePreset('site-selection', pitchPresets[0].title);
  const title = await screen.findByRole('textbox', { name: '方案标题' });
  expect(screen.getByText(/草稿仅保留在当前页面/)).toBeInTheDocument();
  fireEvent.change(title, { target: { value: '手写律所标题' } });
  fireEvent.click(screen.getByRole('button', { name: '新建演示' }));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('');
  expect(screen.getByText(/草稿仅保留在当前页面/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'PPT Studio 首页' }));
  await choosePreset('site-selection', pitchPresets[1].title);
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(pitchPresets[1].title);
  fireEvent.click(screen.getByRole('button', { name: 'PPT Studio 首页' }));
  fireEvent.click(await screen.findByRole('button', { name: '手写律所标题' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('手写律所标题');
});

it.each(['brief', 'interview', 'outline', 'deck'] as const)('从 %s 一步回首页，重开后恢复所在阶段', async step => {
  const { plan, deck } = createPitchPreset('law-firm');
  const store = createPitchDraftStore('owner');
  const question = interviewQuestion('audience', 'zh');
  await store.saveDraft({
    id: 'resume-draft', title: '恢复位置的演示', prompt: '保留当前任务', mode: 'guided', scenario: 'site-selection', step,
    ...(step === 'interview' && { interview: { round: 1, questions: [question], askedQuestionIds: ['audience'],
      answers: [{ questionId: 'audience', optionIds: ['management'] }], notices: [] } }),
    ...(step === 'outline' || step === 'deck' ? { plan } : {}),
    ...(step === 'deck' && { deck: { ...deck, title: '恢复位置的演示' }, generatedFrom: plan, matchesPlan: true }),
  });
  render(<PitchWorkbench userId="owner" />);
  const home = screen.findByRole('heading', { name: '我的演示' });
  expect(await home).toBeVisible();
  const open = async () => fireEvent.click(await screen.findByRole('button', { name: '恢复位置的演示' }));
  const label = step === 'outline' ? '大纲' : step === 'deck' ? '成稿' : '需求';
  const check = async () => {
    const steps = within(await screen.findByRole('navigation', { name: '制作步骤' }));
    expect(steps.getByRole('button', { name: label, current: 'step' })).toBeVisible();
    if (step === 'interview') expect(screen.getByText(question.prompt)).toBeVisible();
  };
  await open();
  await check();
  fireEvent.click(screen.getByRole('button', { name: 'PPT Studio 首页' }));
  const homepage = await screen.findByRole('heading', { name: '我的演示' });
  await waitFor(() => expect(homepage).toHaveFocus());
  expect(screen.queryByRole('navigation', { name: '制作步骤' })).not.toBeInTheDocument();
  expect(new URLSearchParams(window.location.search).has('draft')).toBe(false);
  await open();
  await check();
  expect(pitchRequest).not.toHaveBeenCalled();
});

it('直接切换、返回主页再打开与刷新均保留选中页、原始材料和手动改稿', async () => {
  const store = createPitchDraftStore('owner');
  const { plan, deck } = createPitchPreset('law-firm');
  const source = {
    id: 'note-draft', title: deck.title, prompt: '# 办公方案\n## 现场核验\n逐项复勘', step: 'deck' as const,
    scenario: 'site-selection' as const, mode: 'guided' as const, plan: { ...plan, pageCount: 18 },
    deck, generatedFrom: plan, matchesPlan: true,
    attachments: [{ id: 'material', name: '复勘.md', material: { quotes: [], markets: [] }, text: '# 复勘\n核对消防验收' }],
  };
  await store.saveDraft(source);
  const view = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: deck.title }));
  const pages = within(await screen.findByRole('navigation', { name: '切换页面' }));
  fireEvent.click(pages.getByRole('button', { name: /^02/ }));
  expect(screen.getByRole('region', { name: '第 2 页' })).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: '方案标题' }), { target: { value: '手工定稿' } });
  fireEvent.click(screen.getByText('演讲备注', { selector: 'summary' }));
  fireEvent.change(screen.getByLabelText('当前页演讲备注'), { target: { value: '新讲稿：先核对消防，再谈进场。' } });

  fireEvent.click(within(screen.getByRole('navigation', { name: '制作步骤' })).getByRole('button', { name: '需求' }));
  expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue(source.prompt);
  expect(screen.getByRole('button', { name: '移除资料 复勘.md' })).toBeVisible();
  fireEvent.click(within(screen.getByRole('navigation', { name: '制作步骤' })).getByRole('button', { name: '大纲' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(plan.title);
  fireEvent.click(within(screen.getByRole('navigation', { name: '制作步骤' })).getByRole('button', { name: '成稿' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('手工定稿');
  expect(screen.getByRole('region', { name: '第 2 页' })).toBeVisible();
  expect(screen.getByRole('button', { name: '撤销' })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: 'PPT Studio 首页' }));
  fireEvent.click(await screen.findByRole('button', { name: '手工定稿' }));
  expect(await screen.findByRole('region', { name: '第 2 页' })).toBeVisible();
  const stored = await store.loadDraft(source.id);
  expect(stored).toMatchObject({ prompt: source.prompt, attachments: source.attachments, plan: { pageCount: 18 },
    step: 'deck', activeSlideId: deck.slides[1].id, deck: { title: '手工定稿' } });

  view.unmount();
  render(<PitchWorkbench userId="owner" />);
  expect(await screen.findByRole('region', { name: '第 2 页' })).toBeVisible();
  fireEvent.click(screen.getByText('演讲备注', { selector: 'summary' }));
  expect(screen.getByLabelText('当前页演讲备注')).toHaveValue('新讲稿：先核对消防，再谈进场。');
  expect(pitchRequest).not.toHaveBeenCalled();
});

it('浏览器前进和后退可在首页与草稿间切换，删除的草稿不会从历史复活', async () => {
  const store = createPitchDraftStore('owner');
  await store.saveDraft({ id: 'history-draft', title: '历史位置', prompt: '历史位置', mode: 'guided', step: 'brief', scenario: 'general-document' });
  render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByRole('button', { name: '历史位置' }));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('历史位置');
  await act(async () => { window.history.back(); });
  expect(await screen.findByRole('heading', { name: '我的演示' })).toBeVisible();
  await act(async () => { window.history.forward(); });
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('历史位置');

  fireEvent.click(screen.getByRole('button', { name: 'PPT Studio 首页' }));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(await screen.findByLabelText('草稿操作 · 历史位置'));
  fireEvent.click(await screen.findByRole('button', { name: '删除 · 历史位置' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '历史位置' })).not.toBeInTheDocument());
  await act(async () => { window.history.back(); });
  expect(await screen.findByRole('alert')).toHaveTextContent('未找到这份草稿');
  expect(screen.getByRole('heading', { name: '我的演示' })).toBeVisible();
  expect(await store.loadDraft('history-draft')).toBeUndefined();
});
