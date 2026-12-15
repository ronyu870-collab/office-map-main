import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';
import type { PitchDeck, PitchSlide } from '@/src/lib/pitch-v2/types';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const comparison: Extract<PitchSlide, { kind: 'comparison' }> = {
  id: 'mobile-comparison', title: '备选楼宇对比', kind: 'comparison', variant: 'matrix-transposed',
  columns: [{ key: 'fee', label: '物业费', numeric: true }, { key: 'vacancy', label: '空置率', numeric: true }],
  options: [
    { name: '京东南商务中心', values: { fee: '28 元/㎡/月', vacancy: '8%' }, recommended: true },
    { name: '中央商务广场', values: { fee: '32 元/㎡/月', vacancy: '12%' } },
    { name: '金融街大厦', values: { fee: '35 元/㎡/月', vacancy: '9%' } },
  ],
};

function openMobileStudio(slide = comparison) {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query === '(max-width: 760px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  const initialDeck: PitchDeck = { ...createSampleSiteSelectionDeck(), slides: [slide] };
  const onDeckChange = vi.fn<(deck: PitchDeck) => void>();
  const { container } = render(<PitchStudioV2Preview initialDeck={initialDeck} navigation={<nav aria-label="制作步骤" />}
    onDeckChange={onDeckChange} />);
  return { container, onDeckChange };
}

it('手机按楼宇切换编辑，同一指标的其余楼宇值保持，删除与指标输入分区', () => {
  const { container, onDeckChange } = openMobileStudio();
  fireEvent.click(screen.getByRole('button', { name: '编辑本页' }));
  const card = within(container.querySelector<HTMLElement>('[data-comparison-editor]')!);
  const switcher = card.getByRole('group', { name: '切换楼宇' });
  expect(within(switcher).getByRole('button', { name: '京东南商务中心' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(switcher).getByRole('button', { name: '中央商务广场' }));
  expect(card.getByRole('textbox', { name: '楼宇名称 2' })).toHaveValue('中央商务广场');
  expect(card.queryByRole('textbox', { name: '京东南商务中心 · 物业费' })).toBeNull();
  fireEvent.change(card.getByRole('textbox', { name: '中央商务广场 · 物业费' }), { target: { value: '33 元/㎡/月' } });
  expect(onDeckChange.mock.lastCall?.[0].slides[0]).toMatchObject({
    options: [{ values: { fee: '28 元/㎡/月' } }, { values: { fee: '33 元/㎡/月' } }, { values: { fee: '35 元/㎡/月' } }],
  });
  expect(card.queryByRole('button', { name: /^删除/ })).toBeNull();
  fireEvent.click(screen.getByText('管理对比项', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '删除对比方案 2' }));
  expect(within(switcher).queryByRole('button', { name: '中央商务广场' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '删除列 空置率' }));
  expect(onDeckChange.mock.lastCall?.[0].slides[0]).toMatchObject({
    columns: [{ key: 'fee' }], options: [{ name: '京东南商务中心' }, { name: '金融街大厦' }],
  });
  expect(card.queryByRole('textbox', { name: /空置率/ })).toBeNull();
});

it('手机在幻灯片与可放大阅读之间切换，卡片读取当前楼宇数值', () => {
  const { container } = openMobileStudio();
  const slide = screen.getByRole('button', { name: '幻灯片' });
  const reading = screen.getByRole('button', { name: '卡片阅读' });
  expect(slide).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(reading);
  expect(reading).toHaveAttribute('aria-pressed', 'true');
  const card = container.querySelector<HTMLElement>('[data-pitch-card-reading]')!;
  expect(within(card).getByRole('heading', { name: '中央商务广场' })).toBeInTheDocument();
  expect(within(card).getByText('32 元/㎡/月')).toBeInTheDocument();
  expect(within(card).getByText('12%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '放大阅读' }));
  expect(card).toHaveAttribute('data-enlarged', 'true');
  fireEvent.click(screen.getByRole('button', { name: '还原字号' }));
  expect(card).toHaveAttribute('data-enlarged', 'false');
  fireEvent.click(slide);
  expect(container.querySelector('[data-pitch-card-reading]')).toBeNull();
});

it('旧稿手机阅读沿用画布的来源口径和季度', () => {
  const { container } = openMobileStudio({
    ...comparison, title: '高力国际正式季度数据', subtitle: '高力国际正式季度数据', sourceNote: '高力国际正式季度数据', sourcePeriods: ['2026Q3'],
  });
  fireEvent.click(screen.getByRole('button', { name: '卡片阅读' }));
  const card = container.querySelector('[data-pitch-card-reading]');
  expect(card).not.toHaveTextContent('高力国际正式季度数据');
  expect(card).toHaveTextContent('参考口径（非正式季度库） · 2026-Q3');
});
