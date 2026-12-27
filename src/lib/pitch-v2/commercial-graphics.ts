import { layoutProjectedLocation } from './location-projection';
import { normalizePitchChart } from './chart-safety';
import { plainPitchText } from './emphasis';
import { pitchCopy, type PitchLanguage } from './locale';
import { estimatePitchTextWidth } from './text-layout';
import type { PitchBox, PitchMark, PitchPage } from './themes';
import type { PitchChart, PitchSlide } from './types';

type GraphicMark = Extract<PitchMark, { kind: 'text' | 'line' | 'surface' | 'polygon' }>;
export type CommercialColors = Pick<PitchPage, 'palette' | 'chartColors' | 'highlightSoft' | 'language'>;
export type CommercialGraphicSlide = Extract<PitchSlide, { kind: 'cost-waterfall' | 'positioning-matrix' | 'location-schematic' | 'stacking-plan' }>;
export const commercialBody = 14;

function barLabelColor(fill: string) {
  const [r, g, b] = [1, 3, 5].map(start => {
    const value = parseInt(fill.slice(start, start + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b > .179 ? '#000000' : '#FFFFFF';
}
const format = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });
export const chartNumber = (amount: number) => format.format(amount);
export const signedChartNumber = (amount: number) => amount > 0 ? '+' + chartNumber(amount) : chartNumber(amount);
export const isNativeVectorChart = (chart: PitchChart) =>
  ['area', 'radar', 'bubble', 'scatter'].includes(chart.type) || Boolean(chart.changes || chart.budgetLabel || chart.labelStyle);
export const isAdvancedChart = (chart: PitchChart) => isNativeVectorChart(chart) || chart.type !== 'line' && chart.type !== 'bar';

export const pitchChartFocusTypes: readonly PitchChart['type'][] = ['bar', 'horizontal-bar', 'stacked-bar', 'combo', 'donut', 'scatter'];
export const supportsPitchChartFocus = (type: PitchChart['type']) => pitchChartFocusTypes.includes(type);

export function pitchBarSeriesColor(chart: PitchChart, { palette, chartColors }: CommercialColors, series: number) {
  if (chart.focusIndex !== undefined && series < 2) return series === 0 ? palette.ink : palette.secondary;
  return chartColors[series];
}

export function pitchChartPointColor(chart: PitchChart, colors: CommercialColors, category: number, series: number) {
  const { palette, chartColors } = colors;
  if (chart.type === 'donut') return category === (chart.focusIndex ?? 0)
    ? palette.accent : [palette.ink, chartColors[2], palette.line, palette.secondary][category % 4];
  if (chart.type === 'bar' || chart.type === 'horizontal-bar') {
    if (series === 0 && category === chart.focusIndex) return palette.accent;
    if (series === 0 && chart.type === 'horizontal-bar') return palette.ink;
    return pitchBarSeriesColor(chart, colors, series);
  }
  if (chart.focusIndex !== undefined && category !== chart.focusIndex) return series ? palette.line : chartColors[2];
  return series ? chartColors[series] : palette.ink;
}

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
const niceStep = (size: number) => {
  const base = Math.max(Number.MIN_VALUE, 10 ** Math.floor(Math.log10(size || 1)));
  return base * ([1, 2, 2.5, 5, 10].find(step => step * base >= size) ?? 10);
};
const finiteValue = (value: number) => Number.isFinite(value) ? value : 0;
const addWaterfallValue = (sum: number, value: number) => Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, sum + value));

const horizontalValueMinLane = 14;
const horizontalRowHeight = (height: number, categories: number) => (height - 40) / categories;
const horizontalLane = (rowHeight: number, series: number) => Math.min(19, (rowHeight - 3) / series);

export function horizontalChartShowsValues(height: number, categories: number, series: number) {
  return horizontalLane(horizontalRowHeight(height, categories), series) >= horizontalValueMinLane;
}

export function waterfallAxisCaption(language: PitchLanguage | undefined, floor: number, unit: string) {
  const start = chartNumber(floor);
  return pitchCopy(language, `纵轴从 ${start} ${unit} 起算`, `Axis starts at ${start} ${unit}`);
}

export function waterfallBudgetLabel(label: string, amount: number, unit: string) {
  return `${label} ${chartNumber(amount)} ${unit}`;
}

export function waterfallBudgetName(language?: PitchLanguage) {
  return pitchCopy(language, '预算上限', 'Budget cap');
}

export function waterfallChart(slide: Extract<PitchSlide, { kind: 'cost-waterfall' }>): PitchChart {
  const start = finiteValue(slide.start.value);
  const changes = slide.adjustments.map(item => finiteValue(item.value));
  return {
    type: 'waterfall', unit: slide.unit, budget: Number.isFinite(slide.budget) ? slide.budget : undefined,
    categories: [slide.start.label, ...slide.adjustments.map(item => item.label), slide.endLabel],
    series: [{ name: slide.unit, values: [start, ...changes, changes.reduce(addWaterfallValue, start)] }],
  };
}

export function waterfallScale(chart: PitchChart) {
  const values = chart.series[0]?.values ?? [];
  let running = finiteValue(values[0]);
  const steps = values.map((value, i) => {
    const amount = finiteValue(value);
    const boundary = i === 0 || i === values.length - 1;
    if (boundary) return { start: 0, end: amount, amount, boundary };
    const start = running;
    running = addWaterfallValue(running, amount);
    return { start, end: running, amount, boundary };
  });
  const levels = steps.flatMap(step => step.boundary ? [step.end] : [step.start, step.end]);
  if (chart.budget !== undefined && Number.isFinite(chart.budget)) levels.push(chart.budget);
  const low = levels.length ? Math.min(...levels) : 0;
  const high = levels.length ? Math.max(...levels) : 0;
  const spread = Math.max(1, Math.min(Number.MAX_VALUE, high - low));
  // Leave a continuous baseline under the shortest total bar and expose the actual起算值.
  const interval = 10 ** Math.floor(Math.log10(spread));
  const padding = Math.max(spread * .34, low * Number.EPSILON);
  const floor = low / spread > 2.5 ? Math.max(0, Math.floor((low - padding) / interval) * interval) : Math.min(low, 0);
  const ceiling = Math.min(Number.MAX_VALUE, Math.max(high + spread * .21, floor + 1));
  return { steps, floor, ceiling, broken: floor > 0, majorUnit: niceStep(ceiling / 4 - floor / 4) };
}

function painter(colors: CommercialColors) {
  const { palette } = colors;
  const marks: GraphicMark[] = [];
  return {
    marks,
    text(text: string, x: number, y: number, w: number, align: 'left' | 'center' | 'right' = 'left', bold = false, color = palette.ink, h = 20) {
      marks.push({ kind: 'text', text, box: { x, y, w, h }, size: commercialBody, color, align, bold });
    },
    line(x1: number, y1: number, x2: number, y2: number, color = palette.line, thickness = .75, dashed = false) {
      marks.push({ kind: 'line', x1, y1, x2, y2, color, thickness, dashed });
    },
    box(x: number, y: number, w: number, h: number, color: string) {
      if (w > 0 && h > 0) marks.push({ kind: 'surface', box: { x, y, w, h }, shape: 'rectangle', color });
    },
    dot(x: number, y: number, r: number, color: string) {
      marks.push({ kind: 'surface', box: { x: x - r, y: y - r, w: r * 2, h: r * 2 }, shape: 'circle', color });
    },
  };
}

export const stackedLegendColors = (colors: CommercialColors) => [colors.palette.ink, colors.chartColors[1]];

export function layoutChartGraphic(chart: PitchChart, box: PitchBox, colors: CommercialColors, showLegend = true): GraphicMark[] {
  chart = normalizePitchChart(chart);
  const { palette, chartColors } = colors;
  const { x, y, w, h } = box;
  if (chart.type === 'radar') return layoutRadar(chart, box, colors);
  if (chart.xAxis) return layoutPositionChart(chart, box, colors);
  const p = painter(colors);
  const axisWidth = 54;
  const left = x + axisWidth + 6;
  const right = x + w - (chart.type === 'combo' ? axisWidth + 5 : 10);
  const top = y + (showLegend ? 48 : 24);
  const waterfallLabelWidth = (right - left) / chart.categories.length;
  const longWaterfallLabels = chart.type === 'waterfall'
    && chart.categories.some(label => estimatePitchTextWidth(label, commercialBody) > waterfallLabelWidth - 2);
  const waterfallFooter = (w < 420 || longWaterfallLabels ? 89 : 59) + (colors.language === 'bilingual' ? 16 : 0);
  const bottom = y + h - (chart.type === 'waterfall' ? waterfallFooter : showLegend ? 51 : 33);
  const width = right - left;
  const plotHeight = bottom - top;
  const step = width / chart.categories.length;
  const center = (i: number) => left + (i + .5) * step;
  const scale = (minimum: number, maximum: number) => {
    const divisor = Number.isFinite(maximum - minimum) ? 1 : 2;
    const start = minimum / divisor;
    const range = maximum / divisor - start || 1;
    return (value: number) => bottom - (value / divisor - start) / range * plotHeight;
  };
  const ticks = (map: (value: number) => number, min: number, max: number, rightAxis = false) => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return;
    const maxTicks = 9;
    const interval = niceStep(max / 4 - min / 4);
    const first = Math.ceil(min / interval);
    const last = Math.floor(max / interval + 1e-8);
    const useNiceTicks = Number.isFinite(interval) && Number.isSafeInteger(first) && Number.isSafeInteger(last) && last >= first;
    const count = useNiceTicks ? Math.min(maxTicks, last - first + 1) : 5;
    let previous: number | undefined;
    for (let index = 0; index < count; index++) {
      const fraction = index / Math.max(1, count - 1);
      const value = useNiceTicks ? (first + index) * interval : min * (1 - fraction) + max * fraction;
      if (!Number.isFinite(value) || value === previous) continue;
      previous = value;
      const at = map(value);
      if (!rightAxis) p.line(left, at, right, at);
      p.text(chartNumber(value), rightAxis ? right + 5 : x, at - 9, axisWidth, rightAxis ? 'left' : 'right', false, palette.secondary);
    }
  };
  const labels = () => chart.categories.forEach((label, i) => {
    const pair = chart.type === 'waterfall' && colors.language === 'bilingual' && label.includes(' / ');
    p.text(pair ? label.replace(' / ', '\n') : label, center(i) - step / 2, bottom + 8, step, 'center', false, palette.ink, pair || longWaterfallLabels ? 56 : 20);
  });
  const legend = (names: string[]) => {
    if (!showLegend) return;
    const segment = w / names.length;
    names.forEach((name, i) => {
      const color = chart.type === 'combo' && i === names.length - 1 ? palette.accent : i === 0 ? palette.ink
        : chart.type === 'horizontal-bar' ? pitchBarSeriesColor(chart, colors, i) : chartColors[i];
      p.box(x + i * segment + 4, y + 6, 8, 8, color);
      p.text(name, x + i * segment + 17, y, segment - 17);
    });
  };

  if (chart.type === 'waterfall') {
    const { steps, floor, ceiling, broken } = waterfallScale(chart);
    const map = scale(floor, ceiling);
    const bar = step * .54;
    p.text(chart.unit, x + 3, y, w - 6, 'left', false, palette.secondary);
    p.line(left, top, left, bottom, palette.line);
    p.line(left, bottom, right, bottom, palette.line);
    ticks(map, floor, ceiling);
    if (broken) {
      [0, 5].forEach(offset => p.line(left - 5, bottom - 6 + offset, left + 5, bottom - 13 + offset, palette.ink, 1.3));
      p.text(waterfallAxisCaption(colors.language, floor, chart.unit), x + 3, y + h - 22, w - 6, 'left', false, palette.secondary);
    }
    if (chart.budget !== undefined && Number.isFinite(chart.budget)) {
      const at = map(chart.budget);
      p.line(left, at, right, at, palette.accent, 1, true);
      const labelWidth = w * .65;
      p.text(waterfallBudgetLabel(chart.budgetLabel ?? waterfallBudgetName(colors.language), chart.budget, chart.unit),
        x + w - labelWidth - 6, y, labelWidth, 'right', true, palette.accent);
    }
    steps.forEach((item, i) => {
      const cx = center(i);
      const hi = map(Math.max(floor, item.start, item.end));
      const lo = map(Math.max(floor, Math.min(item.start, item.end)));
      p.box(cx - bar / 2, hi, bar, lo - hi, item.boundary ? (i === steps.length - 1 ? palette.accent : palette.ink) : item.amount < 0 ? palette.accent : chartColors[2]);
      p.text(item.boundary ? chartNumber(item.amount) : signedChartNumber(item.amount), cx - step / 2, hi - 19, step, 'center', true);
      if (i < steps.length - 1) p.line(cx + bar / 2, map(item.end), center(i + 1) - bar / 2, map(item.end), palette.secondary, .75, true);
    });
    labels();
    return p.marks;
  }

  if (chart.type === 'donut') {
    const amounts = chart.series[0].values;
    const largest = Math.max(...amounts);
    const scaled = amounts.map(value => value / largest);
    const parts = total(scaled);
    const r = Math.min(w * .2, h * .43);
    const cx = x + w * .25;
    const cy = y + h / 2;
    let angle = -Math.PI / 2;
    scaled.forEach((part, i) => {
      const slice = part / parts * 2 * Math.PI;
      const count = Math.max(1, Math.ceil(slice / .1));
      const arc = (radius: number) => Array.from({ length: count + 1 }, (_, j) => ({
        x: cx + Math.cos(angle + j * slice / count) * radius, y: cy + Math.sin(angle + j * slice / count) * radius,
      }));
      const color = pitchChartPointColor(chart, colors, i, 0);
      if (slice > 0) p.marks.push({ kind: 'polygon', points: [...arc(r), ...arc(r * .62).reverse()], color });
      const row = y + (h - chart.categories.length * 23) / 2 + i * 23;
      p.box(x + w * .5, row + 6, 8, 8, color);
      p.text(chart.categories[i], x + w * .5 + 14, row, w * .30);
      p.text(chartNumber(part / parts * 100) + '%', x + w * .81, row, w * .18, 'right', true);
      angle += slice;
    });
    return p.marks;
  }

  if (chart.type === 'horizontal-bar') {
    const values = chart.series.flatMap(series => series.values);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const from = x + w * .32;
    const to = x + w - (chart.changes ? 138 : 68);
    const px = (value: number) => from + (value - min) / (max - min || 1) * (to - from);
    const rowHeight = horizontalRowHeight(h, chart.categories.length);
    p.line(px(0), y + 12, px(0), y + h - 27, palette.line);
    chart.categories.forEach((name, i) => {
      const row = y + 10 + i * rowHeight;
      const labelHeight = estimatePitchTextWidth(name, commercialBody) > from - x - 8 ? Math.min(rowHeight, 42) : 20;
      p.text(name, x, row + (rowHeight - labelHeight) / 2, from - x - 6, 'left', false, palette.ink, labelHeight);
      const lane = horizontalLane(rowHeight, chart.series.length);
      chart.series.forEach((series, j) => {
        const value = series.values[i];
        const end = px(value);
        const barY = row + (rowHeight - lane * chart.series.length) / 2 + j * lane;
        p.box(Math.min(px(0), end), barY + 1, Math.abs(px(0) - end), Math.max(2, lane - 3),
          pitchChartPointColor(chart, colors, i, j));
        if (lane >= horizontalValueMinLane) {
          p.text(chartNumber(value) + (chart.unit === '%' ? '%' : ''), to + 4, barY - 3, 61, 'right', true);
          if (chart.changes) {
            const change = chart.changes.values[i];
            p.text(signedChartNumber(change) + (chart.changes.unit === 'pct' || chart.changes.unit === '百分点' ? ' pp'
              : chart.changes.unit === '%' ? '%' : ''), to + 69, barY - 3, 69, 'right', false, change > 0 ? palette.accent : chartColors[2]);
          }
        }
      });
    });
    if (chart.changes) p.text(chart.changes.name, to + 69, y - 9, 69, 'right', false, palette.secondary);
    p.text(chartNumber(min), from - 14, y + h - 25, 53);
    if (max !== min) p.text(chartNumber(max), to - 42, y + h - 25, 70, 'right');
    if (chart.series.length > 1) legend(chart.series.map(series => series.name));
    return p.marks;
  }

  if (chart.type === 'area' || chart.type === 'line') {
    const values = chart.series.flatMap(series => series.values);
    const minVal = Math.min(...values);
    const maxVal = Math.max(1, ...values);
    const span = maxVal - minVal || maxVal;
    const low = chart.type === 'line' && minVal > 0 && minVal > maxVal * 0.45 ? Math.max(0, minVal - span * 0.35) : Math.min(0, minVal);
    const high = maxVal + span * 0.18;
    const map = scale(low, high);
    ticks(map, low, high);
    labels();
    chart.series.forEach((series, index) => {
      const color = index === 0 ? palette.accent : chartColors[index];
      const points = series.values.map((value, i) => ({ x: center(i), y: map(value) }));
      if (chart.type === 'area' && index === 0 && points.length > 1) {
        p.marks.push({ kind: 'polygon', color: index === 0 ? colors.highlightSoft : palette.soft,
          points: [...points, { x: points.at(-1)!.x, y: map(0) }, { x: points[0].x, y: map(0) }] });
      }
      points.forEach(({ x, y }, i) => {
        if (i) p.line(points[i - 1].x, points[i - 1].y, x, y, color, 2);
        p.dot(x, y, 3, color);
      });
    });
    const ends = chart.series.map((series, i) => ({ i, y: map(series.values.at(-1)!) })).sort((a, b) => a.y - b.y);
    const finalX = center(chart.categories.length - 1);
    const labelWidth = Math.max(...chart.series.map(series =>
      estimatePitchTextWidth(chartNumber(series.values.at(-1)!), commercialBody))) + 8;
    const side = ends.length > 1 && finalX + 7 + labelWidth <= x + w;
    ends.forEach((item, index) => {
      item.y = Math.max(top - 15 + index * 18, item.y - (side ? 9 : 21), index === 0 ? -Infinity : ends[index - 1].y + 18);
      p.text(chartNumber(chart.series[item.i].values.at(-1)!), side ? finalX + 7 : finalX - step / 2,
        Math.min(bottom - (ends.length - index) * 19, item.y), side ? labelWidth : step, side ? 'left' : 'center', true, item.i === 0 ? palette.accent : chartColors[item.i]);
    });
    legend(chart.series.map(series => series.name));
    return p.marks;
  }

  const isCombo = chart.type === 'combo';
  const groups = isCombo ? chart.series.slice(0, -1) : chart.series;
  const grouped = isCombo || chart.type === 'bar' && !chart.stacked;
  const lowValue = (values: number[]) => grouped ? Math.min(...values) : total(values);
  const highValue = (values: number[]) => grouped ? Math.max(...values) : total(values);
  const limits = chart.categories.flatMap((_, i) => [
    lowValue(groups.map(series => Math.min(series.values[i], 0))),
    highValue(groups.map(series => Math.max(series.values[i], 0))),
  ]);
  const minimum = Math.min(...limits, 0);
  const maximum = Math.max(...limits, 1);
  const interval = niceStep((maximum - minimum) / 4);
  const high = maximum + interval * .23;
  const low = Math.floor(minimum / interval) * interval;
  const map = scale(low, high);
  ticks(map, low, high);
  labels();
  const trend = isCombo ? chart.series.at(-1)!.values : undefined;
  const trendLow = trend ? Math.min(0, ...trend) : 0;
  const trendHigh = trend ? Math.max(...trend, trendLow + .001) : 0;
  const trendCeiling = trendHigh + (trendHigh - trendLow) * .21;
  const trendY = scale(trendLow, trendCeiling);
  chart.categories.forEach((_, i) => {
    let positive = 0;
    let negative = 0;
    const groupWidth = step * .76;
    const width = grouped ? groupWidth / groups.length : step * .52;
    let previousOutsideLabel = Infinity;
    groups.forEach((series, j) => {
      const value = series.values[i];
      const from = grouped ? 0 : value < 0 ? negative : positive;
      const to = from + value;
      const barX = grouped ? center(i) - groupWidth / 2 + j * width : center(i) - width / 2;
      const barTop = Math.min(map(from), map(to));
      const barHeight = Math.abs(map(to) - map(from));
      const color = pitchChartPointColor(chart, colors, i, j);
      p.box(barX + (grouped ? 1 : 0), barTop, width - (grouped ? 2 : 0), barHeight, color);
      if (!grouped && barHeight >= 24 && estimatePitchTextWidth(chartNumber(value), commercialBody) < width - 4) {
        p.text(chartNumber(value), barX, barTop + barHeight / 2 - 10, width, 'center', true, barLabelColor(color));
      }
      if (!grouped && chart.labelStyle && value !== 0 && barHeight < 24 && groups.length <= 4) {
        const labelY = Math.min(previousOutsideLabel - 19, Math.max(top - 11, barTop + barHeight / 2 - 10));
        previousOutsideLabel = labelY;
        p.text(chartNumber(value), barX + width + 2, labelY, step * .24 + 2, 'left', false, palette.secondary);
      }
      if (grouped && groups.length > 1 && i === chart.categories.length - 1 && barHeight > 26) {
        p.text(chartNumber(value), barX, barTop + 5, width, 'center', true, barLabelColor(color));
      }
      if (value < 0) negative = to;
      else positive = to;
    });
    if (!grouped || groups.length === 1) {
      const mainValue = positive || negative;
      let labelY = positive === 0 && negative < 0 ? map(negative) - 18 : map(positive) - 19;
      if (trend && Math.abs(labelY + 9 - trendY(trend[i])) < 17) labelY = trendY(trend[i]) - 24;
      p.text(chartNumber(mainValue), center(i) - step / 2, labelY, step, 'center', true);
    }
  });
  if (trend) {
    ticks(trendY, trendLow, trendCeiling, true);
    p.text(chart.secondaryUnit ?? '', x + w * .57, y + 22, w * .42, 'right', false, palette.secondary);
    trend.forEach((value, i) => {
      if (i) p.line(center(i - 1), trendY(trend[i - 1]), center(i), trendY(value), palette.accent, 2);
    });
    trend.forEach((value, i) => {
      p.dot(center(i), trendY(value), 3, palette.accent);
      const label = chartNumber(value);
      const labelW = Math.min(step, plainPitchText(label).length * 8 + 9);
      const labelY = trendY(value) + 5;
      p.box(center(i) - labelW / 2, labelY, labelW, 19, palette.canvas);
      p.text(label, center(i) - labelW / 2, labelY, labelW, 'center', true, palette.accent);
    });
  }
  legend(chart.series.map(series => series.name));
  return p.marks;
}

function layoutRadar(chart: PitchChart, { x, y, w, h }: PitchBox, colors: CommercialColors): GraphicMark[] {
  const { palette, chartColors } = colors;
  const p = painter(colors);
  const maximum = Math.max(...chart.series.flatMap(series => series.values), 1);
  const cap = Math.ceil(maximum / niceStep(maximum / 4)) * niceStep(maximum / 4);
  const cx = x + w / 2, cy = y + h / 2 + 15;
  const radius = Math.min(w * .29, (h - 79) / 2);
  const point = (i: number, value: number) => {
    const angle = 2 * Math.PI * i / chart.categories.length - Math.PI / 2;
    return { x: cx + Math.cos(angle) * radius * value / cap, y: cy + Math.sin(angle) * radius * value / cap };
  };
  function ring(points: { x: number; y: number }[], color: string, thickness: number, dashed = false) {
    points.forEach((item, i) => {
      const next = points[(i + 1) % points.length];
      p.line(item.x, item.y, next.x, next.y, color, thickness, dashed);
    });
  }
  const outlines = chart.series.map(series => series.values.map((value, i) => point(i, value)));
  p.marks.push({ kind: 'polygon', points: outlines[0], color: colors.highlightSoft });
  [1, .75, .5, .25].forEach(ratio => ring(chart.categories.map((_, i) => point(i, cap * ratio)), palette.line, .75));
  chart.categories.forEach((label, i) => {
    const edge = point(i, cap);
    p.line(cx, cy, edge.x, edge.y);
    const at = point(i, cap * 1.19);
    const width = Math.min(149, w * .28);
    const left = Math.max(x + 1, Math.min(x + w - width, at.x - width / 2));
    p.text(label, left, at.y - 9, width, 'center', true, palette.ink, 27);
  });
  outlines.forEach((points, i) => {
    const color = i === 0 ? palette.accent : chartColors[i];
    ring(points, color, i === 0 ? 2 : 1.4, i > 0);
    points.forEach(point => p.dot(point.x, point.y, 2.7, color));
    const available = w / chart.series.length;
    p.line(x + i * available, y + 8, x + i * available + 10, y + 8, color, 2, i > 0);
    p.text(chart.series[i].name, x + i * available + 15, y, available - 19);
  });
  const bound = point(0, cap);
  p.text(chartNumber(cap), bound.x + 8, bound.y + 3, 50, 'left', false, palette.secondary);
  return p.marks;
}

function layoutPositionChart(chart: PitchChart, { x, y, w, h }: PitchBox, colors: CommercialColors): GraphicMark[] {
  const { palette, chartColors } = colors;
  const p = painter(colors);
  const horizontal = chart.xAxis!;
  const vertical = chart.series[0];
  const xValues = horizontal.values, yValues = vertical.values;
  const labelsWidth = Math.min(136, w * .23);
  const left = x + 55, right = x + w - labelsWidth - 16;
  const top = y + 34, bottom = y + h - 54;
  const range = (values: number[]) => {
    const a = Math.min(...values), b = Math.max(...values);
    const padding = (b - a || Math.max(1, Math.abs(a) * .2)) * .23;
    return [a - padding, b + padding] as const;
  };
  const [xmin, xmax] = range(xValues), [ymin, ymax] = range(yValues);
  const px = (value: number) => left + (value - xmin) / (xmax - xmin) * (right - left);
  const py = (value: number) => bottom - (value - ymin) / (ymax - ymin) * (bottom - top);
  p.line(left, top, left, bottom, palette.secondary);
  p.line(left, bottom, right, bottom, palette.secondary);
  for (let i = 0; i <= 3; i++) {
    const vx = xmin + (xmax - xmin) * i / 3, vy = ymin + (ymax - ymin) * i / 3;
    p.line(px(vx), bottom, px(vx), bottom + 4, palette.secondary);
    p.text(Number(vx.toPrecision(3)).toLocaleString('en-US'), px(vx) - 30, bottom + 5, 60, 'center', false, palette.secondary);
    p.line(left - 4, py(vy), left, py(vy), palette.secondary);
    p.text(Number(vy.toPrecision(3)).toLocaleString('en-US'), x, py(vy) - 8, 47, 'right', false, palette.secondary);
  }
  p.text(`${vertical.name} · ${chart.unit}`, left, y, right - left, 'left', true);
  p.text(`${horizontal.name} · ${horizontal.unit}`, left, bottom + 28, right - left, 'center', true);
  if (chart.size) p.text(`${chart.size.name} · ${chart.size.unit}`, right + 15, y, labelsWidth, 'left', true);
  const sizes = chart.size?.values;
  const largest = sizes ? Math.max(...sizes, 1e-12) : 1;
  const step = Math.min(27, (h - 48) / chart.categories.length);
  const locations = chart.categories.map((_, i) => ({
    i, x: px(xValues[i]), y: py(yValues[i]), r: sizes ? Math.sqrt(sizes[i] / largest) * Math.min(24, (right - left) * .085) : 5,
  }));
  const drawn = locations.toSorted((a, b) => b.r - a.r);
  const focus = chart.focusIndex ?? 0;
  const others = chart.focusIndex === undefined ? chartColors : chartColors.filter(color => color !== palette.accent);
  for (const item of drawn) {
    const index = item.i < focus ? item.i : item.i - 1;
    const color = item.i === focus ? palette.accent : others[index % others.length] ?? palette.secondary;
    if (item.r > 0) p.dot(item.x, item.y, item.r, color);
    const labelY = top + item.i * step;
    p.text(`${item.i + 1}  ${chart.categories[item.i]}`, right + 15, labelY, labelsWidth, 'left', item.i === focus, color, step);
  }
  const annotation = new Map<string, number>();
  for (const item of drawn) {
    const cell = `${Math.round(item.x / 22)}-${Math.round(item.y / 20)}`;
    const index = annotation.get(cell) ?? 0;
    annotation.set(cell, index + 1);
    const labelY = Math.max(y + 20, Math.min(bottom - 18, item.y - (item.r > 11 ? 10 : 20) - index * 19));
    p.text(String(item.i + 1), item.x - 13, labelY, 26, 'center', true, item.r > 11 && !index ? palette.canvas : palette.ink);
  }
  return p.marks;
}

export const floorLabel = {
  available: '可租', negotiation: '在谈', target: '目标整层', leased: '已租', unconfirmed: '待核验',
} as const;

type DiagramPoint = { x: number; y: number };
type RouteSegment = readonly [DiagramPoint, DiagramPoint];
const labelWidth = (name: string) => Math.max(estimatePitchTextWidth(plainPitchText(name), commercialBody) + 2, commercialBody * Math.max(3,
  Math.ceil(Array.from(plainPitchText(name)).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? .6 : 1), .1))));
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const overlaps = (a: PitchBox, b: PitchBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function intersectsRoute([a, b]: RouteSegment, box: PitchBox) {
  const lo = box.y - 3;
  const hi = box.y + box.h + 3;
  if (Math.max(a.y, b.y) < lo || Math.min(a.y, b.y) > hi) return false;
  const segmentX = (vertical: number) => a.x + (b.x - a.x) * clamp((vertical - a.y) / (b.y - a.y), 0, 1);
  const ends = a.y === b.y ? [a.x, b.x] : [segmentX(lo), segmentX(hi)];
  return Math.max(...ends) >= box.x - 3 && Math.min(...ends) <= box.x + box.w + 3;
}

function mapLabel(p: ReturnType<typeof painter>, name: string, point: DiagramPoint, bounds: PitchBox, routes: RouteSegment[], occupied: PitchBox[], background: string) {
  const { x, y } = point;
  const w = Math.min(labelWidth(name), bounds.w / 3);
  const nearest = routes.map(([a, b]) => {
    const t = a.y === b.y ? clamp((x - a.x) / (b.x - a.x || 1), 0, 1) : clamp((y - a.y) / (b.y - a.y), 0, 1);
    const px = a.x + (b.x - a.x) * t;
    return { x: px, distance: Math.hypot(x - px, y - a.y - (b.y - a.y) * t) };
  }).sort((a, b) => a.distance - b.distance)[0];
  const away = nearest ? x < nearest.x : x >= bounds.x + bounds.w / 2;
  const candidates = [-19, 6, -30, 19, -43, 32].flatMap(offset => [away, !away].flatMap(left => {
    const tx = left ? x - w - 8 : x + 8;
    const ty = clamp(y + offset, bounds.y, bounds.y + bounds.h - 20);
    return tx >= bounds.x && tx + w <= bounds.x + bounds.w ? [{ x: tx, y: ty, w, h: 20, left }] : [];
  }));
  const clear = candidates.filter(box => routes.every(route => !intersectsRoute(route, box)));
  const box = clear.find(box => occupied.every(other => !overlaps(box, other))) ?? clear[0];
  if (box) {
    p.text(name, box.x, box.y, box.w, box.left ? 'right' : 'left', true);
    occupied.push(box);
    return;
  }
  // Dense, manually edited routes may leave no side free. A knockout keeps the name legible.
  const fallback = candidates[0] ?? { x: clamp(x + 8, bounds.x, bounds.x + bounds.w - w), y: clamp(y - 19, bounds.y, bounds.y + bounds.h - 20), w, h: 20 };
  p.box(fallback.x - 2, fallback.y, fallback.w + 4, fallback.h, background);
  p.text(name, fallback.x, fallback.y, fallback.w, 'left', true);
  occupied.push(fallback);
}

type StackingFloors = Extract<PitchSlide, { kind: 'stacking-plan' }>['floors'];

function contiguousFloorGroups(floors: StackingFloors) {
  const eligible = new Map<number, { floor: number; area?: number; indices: number[] }>();
  floors.forEach(({ label, status, area }, index) => {
    if (status !== 'available' && status !== 'target') return;
    const match = /^(?:L|F)?\s*(\d+)\s*(?:层|F)?$/i.exec(plainPitchText(label).trim());
    if (!match) return;
    const floor = Number(match[1]);
    const existing = eligible.get(floor);
    if (existing) existing.indices.push(index);
    else eligible.set(floor, { floor, area, indices: [index] });
  });
  const sorted = [...eligible.values()].sort((a, b) => a.floor - b.floor);
  const groups: (typeof sorted)[] = [];
  for (const item of sorted) {
    const group = groups.at(-1);
    if (group && item.floor === group.at(-1)!.floor + 1) group.push(item);
    else groups.push([item]);
  }
  return groups.filter(group => group.length > 1);
}

export function contiguousFloors(floors: StackingFloors) {
  const group = contiguousFloorGroups(floors).sort((a, b) => b.length - a.length)[0];
  if (!group) return;
  return {
    label: `${group[0].floor}–${group.at(-1)!.floor} 层`,
    area: group.every(item => item.area !== undefined) ? total(group.map(item => item.area!)) : undefined,
  };
}

export function stackingSplitIndex(floors: StackingFloors) {
  const groups = contiguousFloorGroups(floors).map(group => {
    const indices = group.flatMap(item => item.indices);
    return { first: Math.min(...indices), last: Math.max(...indices) };
  });
  const middle = floors.length / 2;
  return floors.slice(1).map((_, index) => index + 1)
    .filter(index => groups.every(({ first, last }) => index <= first || index > last))
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || b - a)[0];
}

export const stackingRowHeight = (height: number, rows: number, hasContinuous: boolean) =>
  Math.min(46, (height - (hasContinuous ? 83 : 60)) / rows);

export function layoutCommercialGraphic(slide: CommercialGraphicSlide, box: PitchBox, colors: CommercialColors): GraphicMark[] {
  const tr = (zh: string, en: string) => pitchCopy(colors.language, zh, en);
  const areaUnit = colors.language === 'en' ? ' m²' : ' ㎡';
  const statuses = { available: 'Available', negotiation: 'In talks', target: 'Target', leased: 'Leased', unconfirmed: 'Pending' };
  const historical = slide.kind === 'stacking-plan' && !!slide.stackingReference;
  const label = (status: keyof typeof statuses) => historical && status === 'available' ? tr('历史空置', 'Past vacancy')
    : historical && status === 'leased' ? tr('历史已租', 'Past occupancy') : tr(floorLabel[status], statuses[status]);
  const compactStatus = { target: 'Goal', available: 'Free', negotiation: 'Talks', leased: 'Let', unconfirmed: 'TBC' };
  if (slide.kind === 'cost-waterfall') return layoutChartGraphic(waterfallChart(slide), box, colors);
  const { palette, highlightSoft, chartColors } = colors;
  const { x, y, w, h } = box;
  const p = painter(colors);
  if (slide.kind === 'positioning-matrix') {
    const x0 = x + 20;
    const y0 = y + 43;
    const width = w - 40;
    const height = h - 89;
    const middleX = x0 + width / 2;
    const middleY = y0 + height / 2;
    p.box(slide.preferred.endsWith('right') ? middleX : x0, slide.preferred.startsWith('upper') ? y0 : middleY, width / 2, height / 2, highlightSoft);
    p.line(x0, middleY, x0 + width, middleY, palette.secondary);
    p.line(middleX, y0, middleX, y0 + height, palette.secondary);
    p.text(slide.axes.xLow, x0, middleY + 7, width / 2 - 5);
    p.text(slide.axes.xHigh, middleX + 5, middleY + 7, width / 2 - 5, 'right');
    p.text(slide.axes.yHigh, middleX - width / 4, y + 6, width / 2, 'center');
    p.text(slide.axes.yLow, middleX - width / 4, y + h - 31, width / 2, 'center');
    slide.points.forEach(point => {
      const px = x0 + point.x / 100 * width;
      const py = y0 + (1 - point.y / 100) * height;
      const leftHalf = point.x < 50;
      const lower = point.y < 50;
      const minX = leftHalf ? x + 5 : middleX + 7;
      const maxX = leftHalf ? middleX - 7 : x + w - 5;
      const labelW = Math.min(labelWidth(point.name), maxX - minX);
      const left = leftHalf ? px - 8 - labelW >= minX || px + 8 + labelW > maxX
        : px + 8 + labelW > maxX && px - 8 - labelW >= minX;
      const textX = clamp(left ? px - 8 - labelW : px + 8, minX, maxX - labelW);
      const textY = lower ? clamp(py + 7, middleY + 25, y0 + height - 22)
        : clamp(py - 17, y0 + 1, middleY - 23);
      const preferred = (point.y >= 50 ? 'upper' : 'lower') + '-' + (point.x >= 50 ? 'right' : 'left') === slide.preferred;
      p.dot(px, py, 4.5, preferred ? palette.accent : palette.ink);
      p.text(point.name, textX, textY, labelW, left ? 'right' : 'left', true);
    });
    return p.marks;
  }
  if (slide.kind === 'location-schematic') {
    const projected = layoutProjectedLocation(slide, box, colors);
    if (projected) return projected.marks;
    const left = x + 18;
    const top = y + 27;
    const dx = (v: number) => left + v * (w - 36) / 100;
    const dy = (v: number) => top + v * (h - 62) / 100;
    const routes: RouteSegment[] = [];
    const occupied: PitchBox[] = [];
    p.box(x, y, w, h, palette.soft);
    slide.routes.forEach((route, i) => {
      const color = i === 0 ? palette.accent : palette.secondary;
      route.points.forEach((station, j) => {
        const prior = route.points[j - 1];
        if (prior) {
          const a = { x: dx(prior.x), y: dy(prior.y) };
          const b = { x: dx(station.x), y: dy(station.y) };
          routes.push([a, b]);
          p.line(a.x, a.y, b.x, b.y, color, i === 0 ? 2.1 : 1.5);
        }
      });
      const legend = x + 10 + i * (w - 20) / slide.routes.length;
      p.line(legend, y + h - 14, legend + 11, y + h - 14, color, 2);
      p.text(route.name, legend + 15, y + h - 23, (w - 20) / slide.routes.length - 15);
    });
    slide.routes.forEach(route => route.points.forEach(station => {
      if (!station.station) return;
      const pinX = dx(station.x);
      p.dot(pinX, dy(station.y), 3, palette.surface);
      const labelW = Math.min(w - 16, Math.ceil(labelWidth(station.station) * 1.25) + 8);
      const labelY = clamp(dy(station.y) + 4, y + 5, y + h - 52);
      const positions = [pinX - labelW / 2, pinX + 7, pinX - labelW - 7].map((left, index) => ({
        x: clamp(left, x + 8, x + w - 8 - labelW), y: labelY, w: labelW, h: 20,
        align: (['center', 'left', 'right'] as const)[index],
      }));
      const position = positions.find(box => routes.every(route => !intersectsRoute(route, box)) && occupied.every(other => !overlaps(box, other)));
      const label = position ?? positions[0];
      if (!position) p.box(label.x, label.y, label.w, label.h, palette.soft);
      p.text(station.station, label.x, label.y, label.w, label.align);
      occupied.push(label);
    }));
    slide.properties.forEach((point, i) => {
      const px = dx(point.x);
      const py = dy(point.y);
      p.dot(px, py, 5, i ? palette.ink : palette.accent);
      mapLabel(p, point.name, { x: px, y: py }, { x: x + 8, y: y + 5, w: w - 16, h: h - 32 }, routes, occupied, palette.soft);
    });
    if (!slide.properties.length && !slide.routes.length) p.text(tr('待补充已核验点位', 'Verified sites pending'), x + 18, y + h / 2 - 10, w - 36, 'center');
    return p.marks;
  }
  const floors = slide.floors;
  const continuous = historical ? undefined : contiguousFloors(floors);
  p.text(tr('楼层', 'Floor'), x + 6, y + 6, w * .25, 'left', true);
  p.text(tr('单层面积', 'Area'), x + w * .38, y + 6, w * .29, 'right', true);
  p.text(tr('租赁状态', 'Status'), x + w * .70, y + 6, w * .28, 'right', true);
  if (!floors.length) {
    p.text(tr('待录入已获权的楼层销控', 'Verified floor schedule pending'), x + 6, y + 50, w - 12);
    return p.marks;
  }
  const statusColor = { target: palette.accent, available: chartColors[2], negotiation: palette.secondary, leased: palette.ink, unconfirmed: palette.line };
  const row = stackingRowHeight(h, floors.length, !!continuous);
  floors.forEach((floor, i) => {
    const top = y + 31 + i * row;
    const fill = floor.status === 'target' ? highlightSoft : floor.status === 'available' ? palette.soft : palette.canvas;
    p.box(x, top, w, row - 2, fill);
    p.line(x, top, x + w, top, palette.line);
    p.box(x, top, 5, row - 2, statusColor[floor.status]);
    const textY = top + (row - 18) / 2;
    p.text(floor.label, x + 7, textY, w * .30, 'left', floor.status === 'target');
    const statusStart = historical && colors.language === 'bilingual' ? .60 : .68;
    p.text(floor.area === undefined ? '—' : chartNumber(floor.area) + areaUnit, x + w * .33, textY, w * (statusStart - .34), 'right');
    p.text(label(floor.status), x + w * statusStart, textY, w * (.98 - statusStart), 'right', floor.status === 'target');
  });
  if (continuous) {
    const at = y + 37 + floors.length * row;
    p.text(`${tr('可核验连片', 'Contiguous')} · ${colors.language === 'en' ? continuous.label.replace(' 层', 'F') : continuous.label}`, x + 6, at, w * .62, 'left', true);
    if (continuous.area !== undefined) p.text(chartNumber(continuous.area) + areaUnit, x + w * .65, at, w * .33, 'right', true, palette.accent);
  }
  const statusKeys = ['target', 'available', 'negotiation', 'leased'] as const;
  const legendKeys = historical ? [...new Set(floors.map(floor => floor.status))] : floors.some(floor => floor.status === 'unconfirmed') ? [...statusKeys, 'unconfirmed' as const] : statusKeys;
  const segment = Math.min(w / legendKeys.length, historical ? w / legendKeys.length : colors.language === 'bilingual' ? 138 : 108);
  legendKeys.forEach((status, i) => {
    const left = x + 4 + i * segment;
    p.box(left, y + h - 12, 9, 9, statusColor[status]);
    p.text(colors.language === 'bilingual' && !historical ? tr(status === 'target' ? '目标' : floorLabel[status], compactStatus[status]) : label(status), left + 14, y + h - 17, segment - 14);
  });
  return p.marks;
}
