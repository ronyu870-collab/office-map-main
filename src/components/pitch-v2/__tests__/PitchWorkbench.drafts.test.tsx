import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import { createSampleSiteSelectionDeck, pitchPresets } from '@/src/lib/pitch-v2/sample-deck';
import { PitchWorkbench } from '../PitchWorkbench';

vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(),
  pitchRequest: vi.fn(),
}));

beforeEach(() => { localStorage.clear(); vi.stubGlobal('indexedDB', undefined); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(pitchPresets)('一键打开并保存 $title 预设', async preset => {
  const store = createPitchDraftStore('owner');
  const view = render(<PitchWorkbench userId="owner" />);
  fireEvent.click(await screen.findByText('从场景提案开始', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(preset.title) }));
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
  fireEvent.click(await screen.findByText('从场景提案开始', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: /国际律所 CBD 升级选址/ }));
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
  expect(screen.getByRole('heading', { name: '最近草稿' })).toBeInTheDocument();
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
  const brief = await screen.findByRole('textbox', { name: '演示需求' });
  fireEvent.change(brief, { target: { value: '手写需求' } });
  fireEvent.click(screen.getByText('从场景提案开始', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: /国际律所 CBD 升级选址/ }));
  const title = await screen.findByRole('textbox', { name: '方案标题' });
  expect(screen.getByText(/草稿仅保留在当前页面/)).toBeInTheDocument();
  fireEvent.change(title, { target: { value: '手写律所标题' } });
  fireEvent.click(screen.getByRole('button', { name: '新建 PPT' }));
  expect(await screen.findByRole('textbox', { name: '演示需求' })).toHaveValue('');
  expect(screen.getByText(/草稿仅保留在当前页面/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('从场景提案开始', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(pitchPresets[1].title) }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue(pitchPresets[1].title);
  fireEvent.click(screen.getByRole('button', { name: '新建 PPT' }));
  fireEvent.click(await screen.findByRole('button', { name: '手写律所标题' }));
  expect(await screen.findByRole('textbox', { name: '方案标题' })).toHaveValue('手写律所标题');
});
