import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutlineBuildingCandidate, PitchOutlinePlan } from '@/src/lib/pitch-v2/outline-types';
import { OutlineEditor } from '../OutlineEditor';

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../client', () => ({ pitchRequest: requestMock }));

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

function Harness() {
  const [plan, setPlan] = useState<PitchOutlinePlan>(basePlan);
  return <OutlineEditor plan={plan} onChange={setPlan} />;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OutlineEditor building search focus', () => {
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
