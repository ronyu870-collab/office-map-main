import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import { pitchThemes } from '@/src/lib/pitch-v2/themes';
import { SlideCanvas } from '../SlideCanvas';
import { publicationView } from '@/src/lib/quarterly-research/readingView';
import { buildQuarterlyFallbackTable } from '@/src/lib/pitch-v2/quarterly-chart';

it('moves the focused column in the editable canvas without changing the old palette', () => {
  const themeId = 'colliers-official';
  const slide: Extract<PitchSlide, { kind: 'chart-insight' }> = {
    id: 'chart', kind: 'chart-insight', variant: 'wide-chart', title: '季度交付复核',
    insights: [{ heading: '核对安排', body: '复核交付记录' }],
    chart: { type: 'bar', categories: ['第一季度', '第二季度'], unit: '件', series: [{ name: '验收批次', values: [12, 18] }] },
  };
  const canvas = (focusIndex?: number) => <SlideCanvas slide={{ ...slide, chart: { ...slide.chart, focusIndex } }}
    themeId={themeId} deckTitle="交付复核" pageNumber={1} onChange={() => undefined} />;
  const view = render(canvas());
  const fills = () => Array.from(view.container.querySelectorAll('svg rect[fill]'), bar => bar.getAttribute('fill'));
  expect(fills()).toEqual([pitchThemes[themeId].chart[0], pitchThemes[themeId].chart[0]]);
  view.rerender(canvas(0));
  expect(fills()).toEqual(['var(--slide-accent)', 'var(--slide-ink)']);
  view.rerender(canvas(1));
  expect(fills()).toEqual(['var(--slide-ink)', 'var(--slide-accent)']);
});

it('单图回退到对照表时，工作台保留缺值横线和真实零值', () => {
  const slide = buildQuarterlyFallbackTable({
    edition: '2026Q3', view: publicationView('supply'), title: '全市两期供需', sourceLabel: '季度报告',
    chart: { chartType: 'column', categories: ['2026Q2', '2026Q3'],
      series: [{ name: '新增供应', unit: '万㎡', values: [null, 0] }] },
  });
  const page = render(<SlideCanvas slide={slide} themeId="colliers-official" deckTitle="季度报告"
    pageNumber={1} onChange={() => undefined} />);
  expect(page.getByLabelText('2026Q2 · 新增供应（万㎡）')).toHaveValue('—');
  expect(page.getByLabelText('2026Q3 · 新增供应（万㎡）')).toHaveValue('0');
});
