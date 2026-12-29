import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchDraftStore, type PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { generatePitchSlide } from '@/src/lib/pitch-v2/generator';
import { interviewQuestion } from '@/src/lib/pitch-v2/interview-questions';
import { plannedSlideRequest } from '@/src/lib/pitch-v2/per-slide-runner';
import { coreScenario } from '@/src/lib/pitch-v2/scenarios';
import { scenarioNames } from '../labels';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';
import { refinePitchDeck, type PitchRefineWritingPort, type RefinePitchRequest, type RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import { MAX_REFINE_CONTEXT_TURNS, type PersistedRefineTurn } from '@/src/lib/pitch-v2/refine-history';
import type { PitchDataPort } from '@/src/lib/pitch-v2/server-data';
import type { PitchDeck } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';
import { PitchWorkbench } from '../PitchWorkbench';
import { pitchRequest } from '../client';

vi.mock('../client', async original => ({ ...await original<typeof import('../client')>(), pitchRequest: vi.fn() }));

vi.mock('@/src/lib/pitch-v2/draft-cloud',async original=>({
  ...await original<typeof import('@/src/lib/pitch-v2/draft-cloud')>(),createPitchDraftCloud:()=>undefined,
}));
const api = vi.mocked(pitchRequest);
const account = 'chaos-fixture';
const draftKey = 'colliers-pitch-drafts:' + account;
const id = '11111111-1111-4111-8111-111111111111';
const details = '项目已完成本轮交付，保留原有管理层要求';
const attachment = { id: 'minutes', name: '交付纪要.txt', text: details, material: { markets: [], quotes: [] } };
const oldQuestion = interviewQuestion('audience', 'zh');
const secret = '990001-20000101-123X';
const email = 'chaos.contact@example.invalid';
const wechat = 'chaos_wechat_demo';
const notes = 'Private acquisition discussion';
const privateText = '身份证 ' + secret + '；WeChat ' + wechat + '；' + email;
const privatePattern = /990001|123X|chaos[._]contact|chaos_wechat_demo|Private acquisition discussion/i;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const changeRefine = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: '一句话改稿要求' }), { target: { value } });

beforeEach(() => {
  window.history.replaceState(null, '', '/intelligence/pitch');
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('indexedDB', undefined);
  api.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  ['site-selection', 'executive-report'],
  ['site-selection', 'project-review'],
  ['site-selection', 'single-building'],
  ['single-building', 'site-selection'],
] as const)('switches %s to %s without inheriting source or questions', async (from, to) => {
  const store = createPitchDraftStore(account);
  const prompt = '为区域管理层准备演示，保留交付日期和决策要求';
  const input: PitchDraftContent = {
    id: 'previous', title: '上一场景', prompt, scenario: from, selectedScenario: from, mode: 'guided', step: 'interview',
    attachments: [attachment], pinnedBuildingIds: [id], handoff: { source: { kind: 'buildings', buildingIds: [id] }, caseProject: id }, projectId: id,
    aiEvidence: { kind: 'ai-evidence', conversationId: id, evidenceId: 'ev1-' + 'a'.repeat(64), digest: 'b'.repeat(64) },
    interview: { scenario: from, round: 1, questions: [oldQuestion], notices: [], askedQuestionIds: ['audience'],
      answers: [{ questionId: 'audience', text: '旧楼带看组' }], prepared: { prompt, scenario: from, pinnedBuildingIds: [id] } },
  };
  await store.saveDraft(input);
  api.mockResolvedValue({...createPitchPreset('law-firm').plan,scenario: coreScenario(to)});
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 '+input.title }));
  // P1 resumes at the saved question. Check the unfinished answer before
  // returning to the requirement screen to switch scenarios.
  expect(await screen.findByDisplayValue('旧楼带看组')).toBeVisible();
  click('需求');
  await screen.findByDisplayValue(prompt);
  expect(screen.getByText('已带入 Colliers AI 查询结果')).toBeVisible();
  click(scenarioNames[coreScenario(to)]);
  expect(screen.getByRole('textbox', { name: '演示需求' })).toHaveValue(prompt);
  expect(screen.getByRole('button', { name: '移除资料 ' + attachment.name })).toBeVisible();
  expect(screen.queryByText(/已带入/)).toBeNull();
  await waitFor(async () => {
    const saved = await store.loadDraft(input.id);
    expect(saved).toMatchObject({ selectedScenario: coreScenario(to), attachments: [attachment] });
    expect(saved?.interview).toBeUndefined();
    expect(saved?.projectId).toBeUndefined();
  });
  click('生成大纲');
  await screen.findByRole('button',{name:'生成 PPT'});
  expect(screen.queryByText(oldQuestion.prompt)).toBeNull();
  expect(api).toHaveBeenCalledOnce();
  expect(api.mock.calls[0][1]).toMatchObject({
    scenario: coreScenario(to), prompt,
    pinnedBuildingIds: undefined, handoff: undefined, projectId: undefined, aiEvidence: undefined,
    intake: { materials: [{ name: attachment.name, text: details }] },
  });
});

it('drops a legacy internal draft’s inherited office sources before resuming it', async () => {
  await createPitchDraftStore(account).saveDraft({
    id: 'legacy', title: '内部会', mode: 'guided', step: 'brief', prompt: '部门汇报', scenario: 'executive-report',
    selectedScenario: 'executive-report', pinnedBuildingIds: [id], projectId: id, attachments: [attachment],
  });
  api.mockResolvedValueOnce({...createPitchPreset('law-firm').plan,scenario:'general-business'});
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 内部会' }));
  await screen.findByDisplayValue('部门汇报');
  click('生成大纲');
  await screen.findByRole('button',{name:'生成 PPT'});
  expect(screen.queryByText(oldQuestion.prompt)).toBeNull();
  expect(api.mock.calls[0][1]).toMatchObject({ scenario: 'general-business', projectId: undefined, pinnedBuildingIds: undefined });
});

it.each(['executive-report', 'project-review'] as const)('never reads handoff when a restored %s outline alone carries a project ID', async scenario => {
  const store = createPitchDraftStore(account);
  const ports = {
    searchBuildings: vi.fn(async () => []), getMarketTrends: vi.fn(async () => undefined),
    searchBrochureHighlights: vi.fn(async () => []), readAiReference: vi.fn(), readTopic: vi.fn(), readHandoff: vi.fn(),
  } satisfies PitchDataPort;
  const prompt = '营收：950 万元\n完成率：92.4%';
  const plan = await planPitchOutline({ prompt, scenario, pageCount: 4 }, ports);
  await store.saveDraft({ id: 'outline-only', title: '经营情况', scenario, prompt, step: 'outline',
    plan: { ...plan, scenario: undefined, projectId: id } });
  api.mockImplementation(async (endpoint, payload) => {
    expect(endpoint).toBe('generate-slide');
    const request = plannedSlideRequest.parse(JSON.parse(JSON.stringify(payload)));
    if (!('plan' in request)) throw new Error('Expected the restored outline');
    return generatePitchSlide(request.plan,request.pageId,ports);
  });

  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 经营情况' }));
  fireEvent.click(await screen.findByRole('button', { name: '生成 PPT' }));
  await waitFor(async () => {
    const saved = await store.loadDraft('outline-only');
    expect(saved?.step).toBe('deck');
  });
  expect(api).toHaveBeenCalledTimes(plan.slides.length);
  expect(ports.readHandoff).not.toHaveBeenCalled();
  expect(api.mock.calls[0][1]).toMatchObject({ plan: { scenario:'general-business' } });
  expect(api.mock.calls[0][1]).not.toHaveProperty('plan.projectId');
  const saved = await store.loadDraft('outline-only');
  expect(saved?.deck?.scenario).toBe('general-business');
  expect(saved?.plan?.projectId).toBeUndefined();
  expect(saved?.generatedFrom?.projectId).toBeUndefined();
});

it.each(['broken JSON', 'malformed record'] as const)('recovers %s, keeps valid drafts and dismisses the status', async kind => {
  const store = createPitchDraftStore(account);
  const valid = await store.saveDraft({ id: 'valid', title: '有效草稿', prompt: '仍要保留这份汇报', scenario: 'project-review',
    step: 'brief', mode: 'guided', attachments: [attachment] });
  localStorage.setItem(draftKey, kind === 'broken JSON' ? '{"revision":'
    : JSON.stringify({ revision: valid.updatedAt + 1, active: 'damaged', drafts: [valid, { ...valid, id: 'damaged', step: 'deck', deck: 'broken' }] }));
  const workbench = render(<PitchWorkbench userId={account} />);
  expect(await screen.findByText('已重置无法读取的本地草稿记录')).toBeVisible();
  const reopened = createPitchDraftStore(account);
  expect(await reopened.getActiveDraftId()).toBeNull();
  if (kind === 'malformed record') {
    expect(await reopened.listDrafts()).toEqual([expect.objectContaining({ id: valid.id })]);
    expect(JSON.parse(localStorage.getItem(draftKey)!).drafts).toHaveLength(1);
    click('继续编辑 有效草稿');
    expect(await screen.findByDisplayValue(valid.prompt)).toBeVisible();
  } else {
    expect(localStorage.getItem(draftKey)).toBeNull();
  }
  click('关闭提示');
  expect(screen.queryByText('已重置无法读取的本地草稿记录')).toBeNull();
  workbench.unmount();
  render(<PitchWorkbench userId={account} />);
  await screen.findByRole('heading', { name: '这次要做什么演示？' });
  expect(screen.queryByText('已重置无法读取的本地草稿记录')).toBeNull();
});

it('reports discarded refinement history while retaining the active draft', async () => {
  const valid = await createPitchDraftStore(account).saveDraft({ id: 'history', title: '交付纪要', prompt: '保留交付纪要',
    scenario: 'project-review', step: 'brief', mode: 'guided', attachments: [attachment] });
  localStorage.setItem(draftKey, JSON.stringify({ revision: valid.updatedAt, active: valid.id,
    drafts: [{ ...valid, refineHistory: [{ instruction: 'Rewrite', affectedPages: -1 }] }] }));

  render(<PitchWorkbench userId={account} />);
  expect(await screen.findByText('已重置无法读取的本地草稿记录')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑 '+valid.title }));
  expect(await screen.findByDisplayValue(valid.prompt)).toBeVisible();
  expect(screen.getByRole('button', { name: `移除资料 ${attachment.name}` })).toBeVisible();
  const restored = await createPitchDraftStore(account).restoreDrafts();
  expect(restored).toMatchObject({ activeId: valid.id, recovered: false });
  expect(restored.drafts[0].refineHistory).toBeUndefined();
  expect(localStorage.getItem(draftKey)).not.toContain('refineHistory');
});

function file(name: string, content: string, read?: () => Promise<ArrayBuffer>) {
  const bytes = new TextEncoder().encode(content);
  return Object.assign(new File([content], name), { arrayBuffer: read ?? (async () => bytes.buffer) });
}

it('rejects garbled attachments, retries only failed reads, and keeps exactly one copy of each valid source', async () => {
  render(<PitchWorkbench userId={account} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建演示' }));
  await screen.findByRole('textbox', { name: '演示需求' });
  const read = vi.fn(async () => new TextEncoder().encode('交付条件须经业主确认').buffer)
    .mockRejectedValueOnce(new DOMException('Read interrupted', 'NotReadableError'));
  const legal = file('交付纪要.txt', details);
  const temporarilyUnavailable = file('业主回复.txt', '交付条件须经业主确认', read);
  const corrupt = file('损坏.txt', '租赁\uFFFD'.repeat(20));
  const pick = screen.getByLabelText('选择资料');
  fireEvent.change(pick, { target: { files: [legal, corrupt, temporarilyUnavailable] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('损坏.txt · 文本包含乱码或二进制内容');
  expect(screen.getByRole('button', { name: '移除资料 交付纪要.txt' })).toBeVisible();
  click('重试读取失败的资料');
  expect(await screen.findByRole('button', { name: '移除资料 业主回复.txt' })).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
  fireEvent.change(pick, { target: { files: [legal, temporarilyUnavailable] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('已合并重复资料');
  expect(screen.getAllByRole('button', { name: /^移除资料/ })).toHaveLength(2);
  api.mockResolvedValueOnce({...createPitchPreset('law-firm').plan,scenario:'general-business'});
  click('生成大纲');
  await screen.findByRole('button',{name:'生成 PPT'});
  expect(screen.queryByText(oldQuestion.prompt)).toBeNull();
  expect(api.mock.calls[0][1]).toMatchObject({ intake: { materials: [
    { name: legal.name, text: details }, { name: temporarilyUnavailable.name, text: '交付条件须经业主确认' },
  ] } });
});

const initialDeck: PitchDeck = {
  title: 'Delivery steering committee', scenario: 'executive-report', language: 'en', themeId: 'colliers-official',
  slides: Array.from({ length: 9 }, (_, index) => ({
    id: 'page-' + index, title: 'Delivery review', kind: 'freeform', variant: 'two-column-story',
    sections: [{ heading: 'Acceptance', body: 'Confirm the acceptance criteria.' }, { heading: 'Next steps', body: 'Agree the next review.' }],
    ...(index === 0 && { speakerNotes: notes }),
  })),
};

function lateResult(input: RefinePitchRequest): RefinePitchResult {
  return { mode: 'ai', summary: 'Late reply ' + privateText, changes: ['Old edit'], focusSlideId: input.activeSlideId,
    deck: { ...input.deck, slides: input.deck.slides.map(slide => ({ ...slide, title: 'Stale response' })) } };
}

it('runs twelve atomic refinements across three batches, discards stale replies and keeps bounded private history through undo/redo', async () => {
  let round = 0;
  const instructions: Parameters<PitchRefineWritingPort>[0][] = [];
  const snapshots = [initialDeck];
  const persisted = vi.fn<(turns: PersistedRefineTurn[]) => void>();
  const onDeckChange = vi.fn<(deck: PitchDeck) => void>();
  const writer: PitchRefineWritingPort = async request => {
    instructions.push(request);
    return Object.fromEntries(request.slots.filter(slot => slot.path.endsWith('.title'))
      .map(slot => [slot.path, 'Handover review ' + String.fromCharCode(65 + round)]));
  };
  const onRefine = vi.fn(async (input: RefinePitchRequest, signal: AbortSignal): Promise<RefinePitchResult> => {
    const result = await refinePitchDeck(input, { write: writer, signal });
    return { ...result, summary: result.summary + '；' + privateText };
  });
  const firstHistory: PersistedRefineTurn[] = [{
    instruction: 'Use a concise tone; ' + privateText, summary: notes + ' · ' + email, scope: 'deck', slideId: 'page-0', affectedPages: 9,
  }];
  render(<PitchStudioV2Preview initialDeck={initialDeck} onRefine={onRefine} onDeckChange={onDeckChange}
    initialRefineHistory={firstHistory} onRefineHistoryChange={persisted} />);
  click('改整套');
  let finishCanceled!: (result: RefinePitchResult) => void;
  onRefine.mockImplementationOnce(() => new Promise(done => { finishCanceled = done; }));
  changeRefine('Rewrite the titles; more concise');
  const form = screen.getByRole('textbox', { name: '一句话改稿要求' }).closest('form')!;
  act(() => { fireEvent.submit(form); fireEvent.submit(form); fireEvent.submit(form); });
  expect(onRefine).toHaveBeenCalledOnce();
  click('取消改稿');
  expect(onRefine.mock.calls[0][1].aborted).toBe(true);
  expect(screen.getByRole('textbox', { name: '一句话改稿要求' })).toHaveFocus();

  for (round = 0; round < 12; round++) {
    if (round > 0) changeRefine('Rewrite the titles; more concise');
    click('调整');
    const preview = await screen.findByRole('region', { name: '改稿预览' });
    if (round === 0) await act(async () => finishCanceled(lateResult(onRefine.mock.calls[0][0])));
    expect(preview).toHaveTextContent('影响 9 页');
    expect(preview.textContent).not.toMatch(privatePattern);
    click('应用改动');
    const next = onDeckChange.mock.lastCall![0];
    expect(next.slides.map(slide => slide.title)).toEqual(Array(9).fill('Handover review ' + String.fromCharCode(65 + round)));
    snapshots.push(next);
    const buttons = within(screen.getByRole('navigation', { name: '切换页面' })).getAllByRole('button', { name: /Handover review/ });
    fireEvent.click(buttons[(round + 1) % buttons.length]);
  }

  expect(instructions).toHaveLength(36);
  expect(instructions.some(input => input.history?.length === MAX_REFINE_CONTEXT_TURNS)).toBe(true);
  expect(instructions.every(input => (input.history?.length ?? 0) <= MAX_REFINE_CONTEXT_TURNS)).toBe(true);
  expect(onRefine.mock.calls.at(-1)![0].history).toHaveLength(MAX_REFINE_CONTEXT_TURNS);
  expect(JSON.stringify(instructions)).not.toMatch(privatePattern);
  expect(JSON.stringify(onRefine.mock.calls.map(([request]) => request.history))).not.toMatch(privatePattern);

  for (let turn = 11; turn >= 0; turn--) {
    click('撤销');
    expect(onDeckChange.mock.lastCall?.[0]).toEqual(snapshots[turn]);
  }
  expect(persisted.mock.lastCall?.[0].slice(1).every(turn => turn.undone)).toBe(true);
  for (let turn = 1; turn <= 12; turn++) {
    click('重做');
    expect(onDeckChange.mock.lastCall?.[0]).toEqual(snapshots[turn]);
  }
  const turns = persisted.mock.lastCall![0];
  expect(turns).toHaveLength(13);
  expect(turns.some(turn => turn.undone)).toBe(false);
  expect(JSON.stringify(turns)).not.toMatch(privatePattern);
  const store = createPitchDraftStore(account);
  await store.saveDraft({ id: 'refined', title: initialDeck.title, scenario: 'executive-report', step: 'brief',
    prompt: 'Deliver the operational review', deck: snapshots.at(-1), refineHistory: turns });
  expect((await createPitchDraftStore(account).loadDraft('refined'))?.refineHistory).toEqual(turns);
  expect(localStorage.getItem(draftKey)).not.toMatch(/990001|chaos_wechat_demo|chaos[._]contact/);
}, 30_000);

it('isolates pending or late replies at 390px and returns keyboard focus to the correct control', async () => {
  const previousWidth = window.innerWidth;
  window.innerWidth = 390;
  const keyboard = userEvent.setup();
  let complete!: (result: RefinePitchResult) => void;
  const onRefine = vi.fn(async (input: RefinePitchRequest, signal: AbortSignal) => {
    signal.throwIfAborted();
    return { ...lateResult(input), summary: 'New preview', deck: { ...input.deck, slides: input.deck.slides.map(slide =>
      slide.id === input.activeSlideId ? { ...slide, title: 'Updated handover' } : slide) } };
  });
  try {
    render(<PitchStudioV2Preview initialDeck={{ ...initialDeck, slides: initialDeck.slides.slice(0, 3) }} onRefine={onRefine} />);
    changeRefine('Rewrite the title');
    click('调整');
    expect(await screen.findByRole('region', { name: '改稿预览' })).toBeVisible();

    const directory = screen.getByRole('button', { name: /目录 ·/ });
    directory.focus();
    await keyboard.keyboard('{Enter}');
    const nav = screen.getByRole('navigation', { name: '切换页面' });
    const next = within(nav).getByRole('button', { name: /^02\s*Delivery review/ });
    next.focus();
    await keyboard.keyboard('{Enter}');
    expect(directory).toHaveFocus();
    expect(next).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('region', { name: '改稿预览' })).toBeNull();

    onRefine.mockImplementationOnce(() => new Promise(done => { complete = done; }));
    changeRefine('Rewrite the second page');
    click('调整');
    await keyboard.keyboard('{Enter}');
    const first = within(nav).getByRole('button', { name: /^01\s*Delivery review/ });
    first.focus();
    await keyboard.keyboard('{Enter}');
    expect(onRefine.mock.lastCall?.[1].aborted).toBe(true);
    await act(async () => complete(lateResult(onRefine.mock.lastCall![0])));
    expect(screen.queryByRole('region', { name: '改稿预览' })).toBeNull();
    expect(first).toHaveAttribute('aria-current', 'page');
    expect(directory).toHaveFocus();
    await keyboard.keyboard('{Enter}');
    first.focus();
    await keyboard.keyboard('{ArrowDown}');
    expect(next).toHaveFocus();
    await keyboard.keyboard('{Escape}');
    expect(directory).toHaveFocus();
    expect(directory).toHaveAttribute('aria-expanded', 'false');
  } finally {
    window.innerWidth = previousWidth;
  }
});
