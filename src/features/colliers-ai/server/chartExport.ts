import 'server-only';
import path from 'node:path';
import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import type { ResultChart } from '@/src/lib/intelligence/query/charts';
import { buildOption, barLayout } from '../chartOptions';
import { formatUnitLabel } from '../client/types';

const colors: Record<string, string> = {
  '--cd-color-border': '#d3dfe0', '--cd-color-border-strong': '#91a8b1', '--cd-color-surface-alt': '#f8faf9',
};

// Only re-authorized server results reach this renderer. No browser-provided markup.
export async function renderChartPng(chart: ResultChart, options?: { footer?: string; english?: boolean }) {
  const [{ init }, { renderAsync }] = await Promise.all([import('echarts'), import('@resvg/resvg-js')]);
  const width = 960;
  const height = Math.max(410, (chart.kind === 'bar' ? barLayout(chart, width).height ?? 0 : 0) + 108);
  if (height > 6000) throw new Error('CHART_PNG_SIZE_LIMIT');
  const style = { fontFamily: 'Noto Sans SC', fontSize: 16, color: '#364f5c' };
  const instance = init(null, colliersTheme, { renderer: 'svg', ssr: true, width, height });
  try {
    const option = buildOption(chart, width, style, name => colors[name]);
    const grid = Array.isArray(option.grid) ? option.grid[0] : option.grid;
    const legend = Array.isArray(option.legend) ? option.legend[0] : option.legend;
    const unit = options?.english && chart.yUnit !== 'ratio' ? chart.yUnit?.replace('m2', 'm²') : formatUnitLabel(chart.yUnit);
    // SSR measures the full label box, so adjacent short category names can be incorrectly suppressed.
    if (chart.kind === 'bar') {
      const axis = barLayout(chart, width).horizontal ? option.yAxis : option.xAxis;
      if (axis && !Array.isArray(axis) && axis.axisLabel) axis.axisLabel.hideOverlap = false;
    }
    instance.setOption({
      ...option,
      grid: { ...grid, top: Number(grid?.top ?? 0) + 64, bottom: Number(grid?.bottom ?? 0) + (options?.footer ? 44 : 12) },
      legend: legend ? { ...legend, top: 62 } : undefined,
      title: [{ left: 16, top: 12, text: chart.title + (unit ? options?.english ? ' (' + unit + ')' : '（' + unit + '）' : ''),
        textStyle: { ...style, fontSize: 21, width: width - 48, overflow: 'truncate' } },
      ...(options?.footer ? [{ left: 16, bottom: 8, text: options.footer, textStyle: { ...style, fontSize: 14 } }] : [])],
    });
    const svg = instance.renderToSVGString();
    if (Buffer.byteLength(svg) > 16 * 1024 * 1024) throw new Error('CHART_PNG_SOURCE_LIMIT');
    const image = await renderAsync(svg, { fitTo: { mode: 'zoom', value: 2 }, font: {
      loadSystemFonts: false, defaultFontFamily: style.fontFamily,
      fontFiles: [path.join(process.cwd(), 'private/chart-fonts/NotoSansSC-Regular.otf')],
    } });
    return { bytes: new Uint8Array(image.asPng()), width: image.width, height: image.height };
  } finally { instance.dispose(); }
}
