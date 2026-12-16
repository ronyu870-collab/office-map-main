import { safeTextWidth } from '@/src/lib/shared-intelligence/design/spec';
import { COLLIERS_LOGO_PATH, colliersIconIds, colliersIconPath } from '@/src/lib/presentation/colliers-brand';
import { clientInteractionSchema } from './client-interactions';
import { tourBuildingSchema } from './client-share';
import { fitCompletePitchText, estimatePitchTextWidth } from './text-layout';
import { plainPitchText } from './emphasis';
import { pitchMediaSchema, pitchClientLogoSchema } from './types';
import { pitchLanguageSchema } from './locale';
import { z } from 'zod';
import { isAdvancedChart, layoutChartGraphic } from './commercial-graphics';
import { layoutPitchPage, pitchChartScale, type PitchBox, type PitchMark, type PitchPage } from './themes';
import type { PitchDeck } from './types';

const officialArtwork = new Set([COLLIERS_LOGO_PATH,
  ...colliersIconIds.flatMap(id => [colliersIconPath(id, 'cobalt'), colliersIconPath(id, 'ink')])]);
const color = z.string().regex(/^#[\da-f]{6}$/i);
const number = z.number();
const box = z.object({ x: number, y: number, w: number, h: number });
const mark = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), box, text: z.string(), size: number, color,
    align: z.enum(['left', 'center', 'right']), balanced: z.boolean().optional(), fixedLines: z.boolean().optional(), bold: z.boolean(), serif: z.boolean().optional(), emphasisColor: color.optional() }),
  z.object({ kind: z.literal('surface'), box, color, shape: z.enum(['rectangle', 'circle']).optional(), opacity: number.optional(), stroke: color.optional() }),
  z.object({ kind: z.literal('line'), x1: number, y1: number, x2: number, y2: number, color, thickness: number.optional(), dashed: z.boolean().optional() }),
  z.object({ kind: z.literal('polygon'), color, points: z.array(z.object({ x: number, y: number })).max(240) }),
  z.object({ kind: z.literal('image'), box, media: pitchMediaSchema.extend({ alt: z.string() }), logo: z.literal([true, 'outlined']).optional(),
    background: color.optional(), shade: color.optional(), shadeDirection: z.literal('horizontal').optional(),
    shadeStops: z.array(z.tuple([z.number().min(0).max(100), z.number().min(0).max(1)]).readonly()).max(12).readonly().optional() }),
  z.object({ kind: z.literal('table'), box, columns: z.array(z.object({ label: z.string(), width: number, numeric: z.boolean().optional() })),
    rows: z.array(z.array(z.string())), rowHeight: number, showHeader: z.boolean().optional(), highlightRows: z.array(number).optional() }),
]).superRefine((value, ctx) => {
  if (value.kind === 'image' && value.logo && !officialArtwork.has(value.media.src)
    && !pitchClientLogoSchema.shape.src.safeParse(value.media.src).success) {
    ctx.addIssue({ code: 'custom', path: ['media', 'src'], message: '客户标志无效' });
  }
});
export const presenterDeckSchema = z.object({
  format: z.literal('pitch-v2-presentation/1'),
  title: z.string(),
  language: pitchLanguageSchema.optional(),
  tourBuildings: z.array(tourBuildingSchema).min(1).max(30).optional(),
  slides: z.array(z.object({ id: z.string(), title: z.string(), palette: z.object({ canvas: color, ink: color, accent: color, line: color, soft: color }),
    hasVisual: z.boolean().optional(),
    reading: z.array(z.union([
      z.object({ text: z.string().max(6000) }),
      z.object({ columns: z.array(z.string()).max(13), rows: z.array(z.array(z.string()).max(13)).max(30) }),
    ])).max(150).optional(),
    interaction: clientInteractionSchema.optional(), marks: z.array(mark).max(650) })).min(1),
});
export const presentationDeckSchema = presenterDeckSchema.extend({ slides: presenterDeckSchema.shape.slides.max(50) });
export type PresentationDeck = z.infer<typeof presenterDeckSchema>;

type Mark = z.infer<typeof mark>;

function legacyChartMarks({ chart, box }: Extract<PitchMark, { kind: 'chart' }>, { palette, chartColors }: PitchPage): Mark[] {
  const { min, max, unit } = pitchChartScale(chart);
  const x0 = box.x + 48;
  const top = box.y + 10;
  const bottom = box.y + box.h - 62;
  const width = box.w - 58;
  const step = width / chart.categories.length;
  const x = (i: number) => x0 + (i + .5) * step;
  const y = (value: number) => bottom - (bottom - top) * (value - min) / (max - min);
  const marks: Mark[] = [];
  const text = (text: string, x: number, y: number, w: number, align: 'left' | 'center' | 'right') =>
    marks.push({ kind: 'text', box: { x, y, w, h: 24 }, text, align, size: 14, color: palette.ink, bold: false });
  const rule = (x1: number, y1: number, x2: number, y2: number, color: string, thickness = .75) =>
    marks.push({ kind: 'line', x1, y1, x2, y2, color, thickness });
  const fill = (box: PitchBox, color: string, shape: 'rectangle' | 'circle' = 'rectangle') =>
    marks.push({ kind: 'surface', box, color, shape });
  const format = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
  for (let i = 0; i <= Math.round((max - min) / unit); i++) {
    const value = min + i * unit;
    rule(x0, y(value), x0 + width, y(value), palette.line);
    text(format.format(value), box.x - 6, y(value) - 8, 47, 'right');
  }
  chart.categories.forEach((label, i) => text(label, x(i) - step / 2, bottom + 7, step, 'center'));
  if (chart.type === 'line') {
    chart.series.forEach(({ values }, j) => values.forEach((value, i) => {
      if (i) rule(x(i - 1), y(values[i - 1]), x(i), y(value), chartColors[j], 2.1);
      fill({ x: x(i) - 2.8, y: y(value) - 2.8, w: 5.6, h: 5.6 }, chartColors[j], 'circle');
      if (chart.categories.length <= 4 && chart.series.length <= 2) {
        const near = j === 1 && Math.abs(y(chart.series[0].values[i]) - y(value)) < 20;
        text(format.format(value), x(i) - step / 2, y(value) + (near ? 5 : -20), step, 'center');
      }
    }));
  } else {
    const group = step * .64;
    const w = chart.stacked ? group : group / chart.series.length;
    chart.categories.forEach((_, i) => {
      let positive = 0;
      let negative = 0;
      chart.series.forEach(({ values }, j) => {
        const value = values[i];
        const from = chart.stacked ? (value < 0 ? negative : positive) : 0;
        const end = from + value;
        if (value) fill({ x: x(i) - group / 2 + (chart.stacked ? 0 : w * j),
          y: Math.min(y(from), y(end)), w, h: Math.abs(y(end) - y(from)) }, chartColors[j]);
        if (value < 0) negative += value;
        else positive += value;
      });
    });
  }
  const legendWidth = box.w / chart.series.length;
  chart.series.forEach(({ name }, i) => {
    const left = box.x + legendWidth * i + 8;
    fill({ x: left, y: box.y + box.h - 19, w: 9, h: 8 }, chartColors[i]);
    text(name, left + 14, box.y + box.h - 24, legendWidth - 22, 'left');
  });
  return marks;
}

export function presentationPageFromSlide(deck: PitchDeck, index: number, slide = deck.slides[index],
  customChart?: (mark: Extract<PitchMark, { kind: 'chart' }>) => boolean,
  page = layoutPitchPage(deck, slide, index)) {
  return { id: slide.id, title: plainPitchText(slide.title), palette: page.palette, marks: page.marks.flatMap<Mark>(item => {
    if (item.kind === 'text' && item.complete) {
      const { size } = fitCompletePitchText(item.text, safeTextWidth(item.box.w), item.box.h,
        item.size, estimatePitchTextWidth, item.balanced, item.minSize ?? Math.min(12, item.size));
      return [{ ...item, size }];
    }
    if (item.kind !== 'chart') return [item];
    if (customChart?.(item)) return [];
    return isAdvancedChart(item.chart) ? layoutChartGraphic(item.chart, item.box, page, item.showLegend) : legacyChartMarks(item, page);
  }) };
}

/** Only the marks presented on the page cross the customer boundary. */
export function presentationFromDeck(deck: PitchDeck): PresentationDeck {
  return {
    format: 'pitch-v2-presentation/1',
    title: plainPitchText(deck.title),
    ...(deck.language && { language: deck.language }),
    slides: deck.slides.map((_, index) => presentationPageFromSlide(deck, index)),
  };
}
