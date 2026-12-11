import { Profiler, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutlineBuildingCandidate, PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { snapshotMediaPrefix } from '@/src/lib/media-library/urls';
import { OutlineEditor } from '../OutlineEditor';
import { illustrateSlideTemplates } from '../slide-templates';

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../client', () => ({ pitchRequest: requestMock }));
vi.mock('../slide-templates', async original => {
  const templates = await original<typeof import('../slide-templates')>();
  return { ...templates, illustrateSlideTemplates: vi.fn(templates.illustrateSlideTemplates) };
});

const basePlan: PitchOutlinePlan = {
  title: '北京办公选址方案',
  prompt: '比较国贸与望京写字楼',
  clientSummary: '重点商圈 CBD，约 1,500 ㎡。',
  themeId: 'warm-editorial',
  assumptions: { areaSqm: 1500, termMonths: 36, fitOutPerSqm: 0, depositMonths: 3 },
  candidates: [
    {
      id: 'b-1',
      name: '金融中心',
      submarket: 'CBD',
      grade: 'A',
      effectiveRent: 240,
      totalArea: 80000,
      vacantArea: 6000,
      vacancyRate: 0.08,
      matchStatus: 'matched',
      matchReason: '符合已填写的筛选条件。',
    },
  ],
  slides: [
    { id: 'opening', kind: 'cover', variant: 'full-bleed-hero', title: '北京办公选址方案', purpose: '给出建议推进对象。' },
  ],
  dataNotes: [],
  engineMode: 'structured',
};

function Harness({ initialPlan = basePlan }: { initialPlan?: PitchOutlinePlan } = {}) {
  const [plan, setPlan] = useState<PitchOutlinePlan>(initialPlan);
  return <OutlineEditor plan={plan} onChange={setPlan} />;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('OutlineEditor building search focus', () => {
  it('keeps 12-page typing and Chinese composition immediate while deferring catalog ranking', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const rank = vi.mocked(illustrateSlideTemplates);
    const slides = Array.from({ length: 12 }, (_, i) => ({ ...basePlan.slides[0], id: `cover-${i}` }));
    const durations: number[] = [];
    render(<Profiler id="outline" onRender={(_id, phase, duration) => { if (phase === 'update') durations.push(duration); }}>
      <Harness initialPlan={{ ...basePlan, slides }} />
    </Profiler>);
    expect(rank).toHaveBeenCalledTimes(1);
    expect(rank.mock.calls[0][1]).toHaveLength(320);
    const title = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '第 1 页标题' });
    const purpose = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '第 1 页要点' });
    act(() => title.focus());
    for (const value of ['西', '西城', '西城区', '西城区选址', '西城区选址建议']) {
      fireEvent.change(title, { target: { value } });
      expect(title).toHaveValue(value);
      expect(title).toHaveFocus();
      act(() => vi.advanceTimersByTime(100));
    }
    act(() => purpose.focus());
    fireEvent.compositionStart(purpose);
    fireEvent.change(purpose, { target: { value: '核对交付条件' } });
    purpose.setSelectionRange(3, 3);
    act(() => vi.advanceTimersByTime(1000));
    expect(rank).toHaveBeenCalledTimes(1);
    expect(purpose).toHaveFocus();
    expect(purpose.selectionStart).toBe(3);
    fireEvent.compositionEnd(purpose, { data: '条件' });
    const typingDurations = durations.slice();
    act(() => vi.advanceTimersByTime(300));
    expect(rank).toHaveBeenCalledTimes(2);
    expect(rank.mock.lastCall?.[3]?.get('cover-0')).toBe('西城区选址建议 核对交付条件');
    expect(screen.getByRole('textbox', { name: '第 1 页要点' })).toBe(purpose);
    expect(purpose).toHaveFocus();
    expect(purpose.selectionStart).toBe(3);
    if (process.env.PITCH_OUTLINE_PROFILE === '1') {
      typingDurations.sort((a, b) => a - b);
      console.info('Outline edit render median (ms)', typingDurations[Math.floor(typingDurations.length / 2)].toFixed(2));
    }
  });
  it('renders distinct cloud thumbnails for the same template and uses local art on image error', () => {
    const first = basePlan.slides[0];
    const plan = { ...basePlan, slides: [first, { ...first, id: 'cover-2', title: '望京选址建议' }] };
    render(<OutlineEditor plan={plan} onChange={vi.fn()} />);
    const thumbs = screen.getAllByRole('img', { name: /版式预览/ });
    const images = thumbs.map(thumb => thumb.querySelector('img')!);
    for (const image of images) expect(image.src).toContain(`${snapshotMediaPrefix}cover-hero/`);
    expect(images[0].src).not.toBe(images[1].src);
    fireEvent.error(images[0]);
    expect(new URL(images[0].src).pathname).toMatch(/^\/pitch-studio\/.*\.webp$/);
  });
  it('retains AI provenance while marking edited deck and page titles as manual', () => {
    const onChange = vi.fn();
    const plan = { ...basePlan, engineMode: 'ai' as const,
      slides: [{ ...basePlan.slides[0], copySource: 'ai' as const }] };
    render(<OutlineEditor plan={plan} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('方案标题'), { target: { value: '2027 年选址计划' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ title: '2027 年选址计划', manualTitle: true, engineMode: 'ai' }));
    fireEvent.change(screen.getByLabelText('第 1 页标题'), { target: { value: '2027 年启动安排' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ slides: [
      expect.objectContaining({ title: '2027 年启动安排', manualTitle: true, copySource: 'ai' }),
    ] }));
  });

  it('preserves explicitly edited points and counts source sheets separately from body pages', () => {
    const onChange = vi.fn();
    const evidence = Array.from({ length: 32 }, (_, index) => ({
      ...basePlan.slides[0], id: `source-${index}`, handoffEvidence: true as const,
    }));
    const view = render(<OutlineEditor plan={{ ...basePlan, slides: [...basePlan.slides, ...evidence] }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('第 1 页要点'), { target: { value: '请核对现场移交的参加单位' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ slides: expect.arrayContaining([
      expect.objectContaining({ id: 'opening', purpose: '请核对现场移交的参加单位', manualPurpose: true }),
    ]) }));
    expect(screen.getByRole('button', { name: '＋ 加一页' })).toBeEnabled();
    const body = Array.from({ length: 30 }, (_, index) => ({ ...basePlan.slides[0], id: `body-${index}` }));
    view.rerender(<OutlineEditor plan={{ ...basePlan, slides: [...body, ...evidence] }} onChange={onChange} />);
    expect(screen.getByRole('button', { name: '＋ 加一页' })).toBeDisabled();
  });

  it('omits commercial search and estimate fields for an internal scenario', () => {
    render(<OutlineEditor plan={{ ...basePlan, scenario: 'project-review' }} onChange={vi.fn()} />);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('租赁面积（㎡）')).not.toBeInTheDocument();
    expect(screen.queryByText('目标商圈')).not.toBeInTheDocument();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('marks the headcount estimate and lets the reviewer confirm the displayed area', () => {
    const onChange = vi.fn();
    render(<OutlineEditor plan={{ ...basePlan, areaEstimate: { headcount: 150, sqmPerPerson: 10 } }} onChange={onChange} />);
    expect(screen.getByText('估算面积')).toBeVisible();
    fireEvent.click(screen.getByText('配色与测算条件'));
    fireEvent.click(screen.getByRole('button', { name: '确认估算面积' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ confirmedCostFields: ['areaSqm'], assumptions: basePlan.assumptions }));
  });

  it('keeps outline instructions focused through Chinese composition, pending edits, and failed revisions', async () => {
    let fail!: (error: Error) => void;
    requestMock.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    render(<Harness />);
    const input = screen.getByRole('textbox', { name: '一句话 AI 调大纲' }) as HTMLInputElement;
    input.focus();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '把案例提前' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(requestMock).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    input.setSelectionRange(1, 3);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(requestMock).toHaveBeenCalledWith('outline-edit', expect.objectContaining({ instruction: '把案例提前' }), expect.any(AbortSignal));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(3);
    await act(async () => fail(new Error('offline')));
    expect(screen.getByRole('alert')).toHaveTextContent('原大纲已保留');
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(3);
    expect(screen.getByLabelText('第 1 页标题')).toHaveValue('北京办公选址方案');
  });

  it('shows a visual blueprint and applies the revised order while keeping source rows protected', async () => {
    const source = { ...basePlan.slides[0], id: 'source', title: '正式季报原页', handoffEvidence: true as const };
    function Outline() {
      const [plan, onChange] = useState({ ...basePlan, slides: [...basePlan.slides, source] });
      return <OutlineEditor plan={plan} onChange={onChange} />;
    }
    requestMock.mockResolvedValueOnce({ slides: [{ id: 'flow', kind: 'process-flow', variant: 'stage-sequence',
      title: '先访谈再评估', purpose: '把风险筛查放在方案前', coreClaim: '先确认执行约束' }, source] });
    render(<Outline />);
    expect(screen.getByRole('img', { name: '第 1 页版式预览' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: '删除第 2 页' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: '一句话 AI 调大纲' }), { target: { value: '把首张换成流程图' } });
    fireEvent.click(screen.getByRole('button', { name: '调整大纲' }));
    await waitFor(() => expect(screen.getByLabelText('第 1 页标题')).toHaveValue('先访谈再评估'));
    expect(screen.getByText('先确认执行约束')).toBeVisible();
    expect(screen.getByLabelText('第 2 页标题')).toHaveValue(source.title);
    expect(screen.getByRole('img', { name: '第 1 页版式预览' }).querySelectorAll('rect').length).toBeGreaterThan(4);
  });

  it('keeps a manual change when an older AI revision arrives', async () => {
    let deliver!: (result: { slides: PitchOutlinePlan['slides'] }) => void;
    requestMock.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve; }));
    render(<Harness />);
    fireEvent.change(screen.getByRole('textbox', { name: '一句话 AI 调大纲' }), { target: { value: '改写首张标题' } });
    fireEvent.click(screen.getByRole('button', { name: '调整大纲' }));
    const heading = screen.getByRole('textbox', { name: '第 1 页标题' });
    fireEvent.change(heading, { target: { value: '手改的选址方案' } });
    await act(async () => deliver({ slides: [{ ...basePlan.slides[0], title: '已过期版本' }] }));
    expect(heading).toHaveValue('手改的选址方案');
    expect(screen.getByRole('alert')).toHaveTextContent('按当前版本重试');
  });

  it('preserves building search focus, caret and Chinese composition across delayed, empty and added results', async () => {
    const found: OutlineBuildingCandidate = {
      id: 'b-2',
      name: '国贸大厦A座',
      submarket: 'CBD',
      grade: 'P',
      effectiveRent: 320,
      totalArea: 90000,
      vacantArea: 4500,
      vacancyRate: 0.05,
      matchStatus: 'pinned',
      matchReason: '手动加入候选清单。',
    };
    let resolveDelayed!: (value: { buildings: OutlineBuildingCandidate[] }) => void;
    requestMock
      .mockImplementationOnce(() => new Promise<{ buildings: OutlineBuildingCandidate[] }>(resolve => { resolveDelayed = resolve; }))
      .mockResolvedValueOnce({ buildings: [] });

    render(<Harness />);
    const input = screen.getByPlaceholderText('输入楼名或商圈') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '国贸' } });
    input.setSelectionRange(1, 1);

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('正在查找…'));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    fireEvent.compositionStart(input);
    resolveDelayed({ buildings: [found] });
    await waitFor(() => expect(screen.getByText('国贸大厦A座')).toBeInTheDocument());
    expect(screen.getByPlaceholderText('输入楼名或商圈')).toBe(input);
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    fireEvent.change(input, { target: { value: '国贸大' } });
    input.setSelectionRange(3, 3);
    fireEvent.compositionEnd(input);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('没有找到可加入的楼宇。'));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(3);

    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveFocus();
    expect(input.value).toBe('');
  });
});
