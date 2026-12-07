import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutlineBuildingCandidate } from '@/src/lib/pitch-v2/outline-types';
import type { RefinePitchResult } from '@/src/lib/pitch-v2/refine';
import type { PitchDeck } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../client', async original => ({
  ...await original<typeof import('../client')>(),
  pitchRequest: requestMock,
}));

const candidates: OutlineBuildingCandidate[] = [
  {
    id: '11111111-1111-4111-8111-111111111111', name: '宝钢大厦', submarket: 'CBD', grade: 'A',
    effectiveRent: 157.5, rentPerSqmDay: 10.85, managementFee: 34, totalArea: 47000, vacantArea: 1800, vacancyRate: 0.0383,
    quarterLabel: '2026-Q2', matchStatus: 'matched', matchReason: '符合筛选条件。',
  },
];

const deck: PitchDeck = {
  title: '北京办公选址工作台测试',
  themeId: 'warm-editorial',
  slides: [
    {
      id: 'spot-1', kind: 'spotlight', variant: 'photo-left', title: '宝钢大厦｜重点核验',
      buildingName: '宝钢大厦',
      facts: [{ label: '净有效租金', value: '157.5555 元/㎡/月' }],
      highlights: [{ heading: '现场核验', body: '核对连续可租面积与交付日期。' }],
    },
    {
      id: 'cmp-1', kind: 'comparison', variant: 'matrix-table', title: '候选楼宇对比',
      columns: [{ key: 'market', label: '商圈' }, { key: 'custom', label: '看房备注' }],
      options: [
        { name: '宝钢大厦', values: { market: 'CBD', custom: '交通便利' } },
        { name: '艾维克大厦', values: { market: 'CBD', custom: '待看' } },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PitchStudioV2Preview Stage 3 interactions', () => {
  it('preserves workbench building search focus, caret and Chinese composition across delayed and empty results', async () => {
    const found: OutlineBuildingCandidate = {
      id: '22222222-2222-4222-8222-222222222222', name: '国贸大厦A座(三期)', submarket: 'CBD', grade: 'P',
      effectiveRent: 351.33, rentPerSqmDay: 19.73, managementFee: 49, totalArea: 98000, vacantArea: 9800, vacancyRate: 0.1,
      quarterLabel: '2026-Q2', matchStatus: 'pinned', matchReason: '手动加入候选清单。',
    };
    let resolveDelayed!: (value: { buildings: OutlineBuildingCandidate[] }) => void;
    requestMock
      .mockImplementationOnce(() => new Promise<{ buildings: OutlineBuildingCandidate[] }>(resolve => { resolveDelayed = resolve; }))
      .mockResolvedValueOnce({ buildings: [] });

    render(
      <PitchStudioV2Preview
        initialDeck={deck}
        candidates={candidates}
        onSyncBuildings={async d => ({ deck: d, summary: '已同步方案。' })}
      />,
    );

    fireEvent.click(screen.getByText(/候选楼宇 \(1\)/));
    const input = screen.getByPlaceholderText('搜楼名或商圈') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '国贸' } });
    input.setSelectionRange(1, 1);

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('正在查找…'));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    fireEvent.compositionStart(input);
    resolveDelayed({ buildings: [found] });
    await waitFor(() => expect(screen.getByText('国贸大厦A座(三期)')).toBeInTheDocument());
    expect(screen.getByPlaceholderText('搜楼名或商圈')).toBe(input);
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);

    fireEvent.change(input, { target: { value: '无此楼' } });
    input.setSelectionRange(3, 3);
    fireEvent.compositionEnd(input);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('没有找到可加入的楼宇。'));
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(3);

    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveFocus();
  });

  it('supports visual audit auto-fix, undo/redo, custom column removal and one-sentence refine preview', async () => {
    render(<PitchStudioV2Preview initialDeck={deck} />);

    // 1. Visual audit catches missing-photo + long-decimal on slide 1, and auto-fix cleans both
    fireEvent.click(screen.getByText(/处排版可优化/));
    fireEvent.click(screen.getByRole('button', { name: '一键优化' }));
    expect(screen.queryByText(/处排版可优化/)).toBeNull();
    expect(screen.getByDisplayValue('157.56 元/㎡/月')).toBeInTheDocument();

    // 2. Undo restores previous state, redo reapplies
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(screen.getByDisplayValue('157.5555 元/㎡/月')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(screen.getByDisplayValue('157.56 元/㎡/月')).toBeInTheDocument();

    // 3. Bottom one-sentence refine previews adding a slide, applies cleanly, and can be undone
    fireEvent.change(screen.getByLabelText('一句话改稿要求'), { target: { value: '加一页讲周边商业配套' } });
    fireEvent.click(screen.getByRole('button', { name: '调整' }));
    await waitFor(() => expect(screen.getByRole('region', { name: '改稿预览' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '应用改动' }));
    expect(screen.getByText('3 页')).toBeInTheDocument();

    // 4. Switch to comparison slide and remove custom column
    fireEvent.click(screen.getByRole('button', { name: /候选楼宇对比/ }));
    fireEvent.click(screen.getByRole('button', { name: '删除列 看房备注' }));
    expect(screen.queryByRole('button', { name: '删除列 看房备注' })).toBeNull();
  });

  it.each([true, false])('手改发生在 AI 返回前为 %s 时，旧预览不可应用', async editWhileWaiting => {
    let resolveRefine!: (result: RefinePitchResult) => void;
    const onRefine = vi.fn(() => new Promise<RefinePitchResult>(resolve => { resolveRefine = resolve; }));
    const onDeckChange = vi.fn();
    render(<PitchStudioV2Preview initialDeck={deck} onRefine={onRefine} onDeckChange={onDeckChange} />);
    const title = screen.getByRole('textbox', { name: '方案标题' });
    const edit = () => {
      fireEvent.change(title, { target: { value: '手改方案标题' } });
      fireEvent.change(screen.getByLabelText('页面标题'), { target: { value: '手改画布标题' } });
    };

    fireEvent.click(screen.getByRole('button', { name: '精简文字' }));
    expect(onRefine).toHaveBeenCalledWith(expect.objectContaining({ deck }), expect.any(AbortSignal));
    if (editWhileWaiting) edit();
    resolveRefine({ deck: { ...deck, title: '过期 AI 稿', slides: [{ ...deck.slides[0], title: '旧画布' }, deck.slides[1]] },
      summary: '已精简', changes: ['调整标题'], mode: 'ai' });
    await screen.findByRole('region', { name: '改稿预览' });
    if (!editWhileWaiting) {
      expect(screen.getByRole('button', { name: '应用改动' })).toBeEnabled();
      edit();
    }
    expect(screen.getByText('稿件已更新，请重新生成预览')).toBeInTheDocument();
    const apply = screen.getByRole('button', { name: '应用改动' });
    expect(apply).toBeDisabled();
    fireEvent.click(apply);
    expect(onDeckChange).toHaveBeenLastCalledWith(expect.objectContaining({ title: '手改方案标题', slides: [
      expect.objectContaining({ title: '手改画布标题' }), deck.slides[1],
    ] }));
  });
});
