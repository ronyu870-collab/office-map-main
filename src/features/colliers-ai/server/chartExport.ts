import 'server-only';
import path from 'node:path';
import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { buildOption, barLayout } from '../chartOptions';
import { commercialCellText, commercialColumnLabel, commercialUnitLabel } from './commercialLocale';

const colors: Record<string, string> = {
  '--cd-color-border': '#E5EDF2', '--cd-color-border-strong': '#CBD7E0', '--cd-color-surface-alt': '#FFFFFF',
};

const han = /\p{Script=Han}/u;

export function englishChartLabels(chart: ResultChart): ResultChart {
  const points = [...chart.points, ...(chart.series ?? []).flatMap(series => series.points),
    ...(chart.facets ?? []).flatMap(facet => facet.points)];
  const field = (axis: 'x' | 'y') => points.find(point => axis === 'x' ? point.xCell : point.yCell);
  const xField = field('x')?.xCell?.key ?? '';
  const yField = field('y')?.yCell?.key ?? '';
  const xLabel = chart.xLabel === '季度' ? 'Quarter' : commercialColumnLabel({ key: xField, label: chart.xLabel }, true);
  const yLabel = commercialColumnLabel({ key: yField, label: chart.yLabel }, true);
  const translate = (text: string, key: string, fallback = ''): string => {
    if (!han.test(text)) return text;
    const period = /^(\d{4})\s*年\s*第?\s*([一二三四1-4])\s*季(?:度)?$/.exec(text.trim());
    if (period) return `Q${'一二三四'.includes(period[2]) ? '一二三四'.indexOf(period[2]) + 1 : period[2]} ${period[1]}`;
    const parts = text.split(/\s+(?:\/|·)\s+/u);
    if (parts.length > 1) {
      const translations = parts.map(part => translate(part, key));
      if (translations.every(Boolean)) return translations.join(' / ');
    }
    return commercialCellText(text, key, true, fallback);
  };
  const categoryMap = new Map<string, string>();
  const usedLabels = new Set<string>();
  const labelMap = (key: string, category: string, label: string) => {
    if (!categoryMap.has(key)) {
      let english = translate(label, xField || 'name');
      if (chart.kind === 'histogram' && !english) english = /\[[^\p{Script=Han}]+[)\]]$/u.exec(label)?.[0] ?? '';
      const base = english || `${category} ${categoryMap.size + 1}`;
      let unique = base;
      for (let index = 2; usedLabels.has(unique); index++) unique = `${base} (${index})`;
      usedLabels.add(unique);
      categoryMap.set(key, unique);
    }
    return categoryMap.get(key)!;
  };
  const translatePoint = (point: ResultChart['points'][number]): ResultChart['points'][number] => {
    const category = chart.kind === 'histogram' ? 'Range' : xLabel === 'Quarter' ? 'Period' : 'Option';
    const label = labelMap(point.label, category, point.label);
    const xText = point.xText
      ? typeof point.x === 'number' ? (han.test(point.xText) ? point.x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : point.xText)
        : point.xText === point.label ? label : translate(point.xText, xField || 'name', label)
      : '';
    return { ...point, label, xText, x: typeof point.x === 'string' ? xText || label : point.x };
  };
  const group = ({ key, label, points }: NonNullable<ResultChart['series']>[number], index: number) => ({
    key, label: label === chart.yLabel ? yLabel : translate(label, 'name', `Series ${index + 1}`),
    points: points.map(translatePoint),
  });
  const defaultTitle = chart.kind === 'line' || chart.kind === 'faceted_line' ? `${yLabel} Trend`
    : chart.kind === 'scatter' ? `${yLabel} vs. ${xLabel}` : yLabel;
  return {
    ...chart, title: chart.title === chart.yLabel ? yLabel : translate(chart.title, 'title', defaultTitle),
    xLabel, yLabel, points: chart.points.map(translatePoint),
    ...(chart.series && { series: chart.series.map(group) }), ...(chart.facets && { facets: chart.facets.map(group) }),
  };
}

type ChartExportOptions = { footer?: string; english?: boolean; compact?: boolean };

// Only re-authorized server results reach this renderer. No browser-provided markup.
export async function renderChartSvg(original: ResultChart, options?: ChartExportOptions) {
  const { init } = await import('echarts');
  const english = options?.english ?? false;
  const compact = options?.compact ?? false;
  const chart = english ? englishChartLabels(original) : original;
  const footer = english && options?.footer ? commercialCellText(options.footer, 'source', true, '') : options?.footer;
  const width = compact ? 640 : 960;
  const height = Math.max(compact ? 370 : 410, (chart.kind === 'bar' ? barLayout(chart, width).height ?? 0 : 0) + 108);
  if (height > 6000) throw new Error('CHART_PNG_SIZE_LIMIT');
  const style = { fontFamily: 'Noto Sans SC', fontSize: compact ? 18 : 16, color: '#364f5c' };
  const instance = init(null, colliersTheme, { renderer: 'svg', ssr: true, width, height });
  try {
    const option = buildOption(chart, width, style, name => colors[name], english);
    const grid = Array.isArray(option.grid) ? option.grid[0] : option.grid;
    const legend = Array.isArray(option.legend) ? option.legend[0] : option.legend;
    const unit = commercialUnitLabel(chart.yUnit, english);
    // SSR measures the full label box, so adjacent short category names can be incorrectly suppressed.
    if (chart.kind === 'bar') {
      const axis = barLayout(chart, width).horizontal ? option.yAxis : option.xAxis;
      if (axis && !Array.isArray(axis) && axis.axisLabel) axis.axisLabel.hideOverlap = false;
    }
    instance.setOption({
      ...option,
      backgroundColor: '#FFFFFF',
      grid: { ...grid, top: Number(grid?.top ?? 0) + 64, bottom: Number(grid?.bottom ?? 0) + (footer ? 44 : 16) },
      legend: legend ? { ...legend, top: 60 } : undefined,
      title: [{ left: 16, top: 14, text: chart.title + (unit ? english ? ' (' + unit + ')' : '（' + unit + '）' : ''),
        textStyle: { ...style, color: '#102940', fontWeight: 700, fontSize: compact ? 22 : 20, width: width - 36, overflow: 'truncate' } },
      ...(footer ? [{ left: 16, bottom: 8, text: footer, textStyle: { ...style, color: '#5A7080', fontSize: 13.5 } }] : [])],
    });
    const svg = instance.renderToSVGString();
    if (Buffer.byteLength(svg) > 16 * 1024 * 1024) throw new Error('CHART_PNG_SOURCE_LIMIT');
    if (english && han.test(svg)) throw new Error('CHART_LANGUAGE_MISMATCH');
    return svg;
  } finally { instance.dispose(); }
}

export async function renderChartPng(chart: ResultChart, options?: ChartExportOptions) {
  const [{ renderAsync }, svg] = await Promise.all([import('@resvg/resvg-js'), renderChartSvg(chart, options)]);
  const image = await renderAsync(svg, { fitTo: { mode: 'zoom', value: 2 }, font: {
    loadSystemFonts: false, defaultFontFamily: 'Noto Sans SC',
    fontFiles: [path.join(process.cwd(), 'private/chart-fonts/NotoSansSC-Regular.otf')],
  } });
  return { bytes: new Uint8Array(image.asPng()), width: image.width, height: image.height };
}
