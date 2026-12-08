'use client';

import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EChartsType } from 'echarts/core';
import type { EChartsOption } from 'echarts';
import { chartBounds, lineAxisDomain, type ResultChart } from '@/src/lib/intelligence/query/charts';
import { formatUnitLabel } from './types';
import styles from './workspace.module.css';

const SERIES_PALETTE = ['#476985', '#527a73', '#876d52', '#776688', '#7b6c71', '#567385'];
const DIVERGENT_ACCENT = '#B45309';

type ChartText = { fontSize: number; fontFamily: string; color: string };
type ChartToken = (name: string) => string;

function medianOf(values: readonly number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function formatAxisValue(value: number, unit: string | null) {
  if (unit === 'ratio') return `${Number(value.toFixed(1))}%`;
  const formatted = Number.isInteger(value) ? value.toLocaleString('zh-CN') : Number(value.toFixed(1)).toLocaleString('zh-CN');
  const label = formatUnitLabel(unit);
  return label ? `${formatted} ${label}` : formatted;
}

function barOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken): EChartsOption {
  const horizontal = chart.orientation === 'horizontal';
  const ratio = chart.yUnit === 'ratio';
  const unit = formatUnitLabel(chart.yUnit);
  const points = chart.points;
  const showLabels = points.length <= 15;
  const category = {
    type: 'category' as const, data: points.map(point => point.label), inverse: horizontal,
    axisTick: { show: false }, axisLine: { lineStyle: { color: token('--cd-color-border-strong') } },
    axisLabel: {
      ...textStyle, width: Math.max(horizontal ? 72 : 52, Math.floor(width * (horizontal ? .43 : .8 / points.length))),
      overflow: 'breakAll' as const, interval: horizontal ? 0 : 'auto' as const, hideOverlap: !horizontal,
    },
  };
  const value = {
    type: 'value' as const,
    min: Math.min(0, ...points.map(point => point.y ?? 0)),
    max: ratio ? 100 : undefined,
    splitNumber: horizontal && width < 420 ? 3 : 5,
    axisLabel: { ...textStyle, hideOverlap: true, formatter: ratio ? '{value}%' : undefined },
    splitLine: { lineStyle: { color: token('--cd-color-border') } },
  };
  return {
    animation: false, color: SERIES_PALETTE, textStyle,
    grid: { top: showLabels && !horizontal ? 28 : 14, right: showLabels && horizontal ? 56 : 16, bottom: 14, left: 12, outerBoundsMode: 'same' },
    tooltip: {
      trigger: 'axis', renderMode: 'richText', confine: true, axisPointer: { type: 'shadow' },
      backgroundColor: token('--cd-color-surface-alt'), borderColor: token('--cd-color-border'), textStyle,
      formatter: params => {
        const index = (Array.isArray(params) ? params[0] : params)?.dataIndex;
        const point = points[index];
        if (!point) return '';
        const suffix = ratio ? '%' : unit ? ` ${unit}` : '';
        return `${point.label}\n${chart.yLabel}  ${point.yText}${suffix}`;
      },
    },
    xAxis: horizontal ? value : category,
    yAxis: horizontal ? category : value,
    series: [{
      name: chart.yLabel,
      type: 'bar',
      barMaxWidth: 28,
      data: points.map(point => point.y),
      label: showLabels ? {
        show: true,
        position: horizontal ? 'right' : 'top',
        color: textStyle.color,
        fontSize: 12,
        formatter: params => {
          const point = points[params.dataIndex];
          if (!point || point.state !== 'valid') return '';
          return ratio ? `${point.yText}%` : point.yText;
        },
      } : undefined,
    }],
  };
}

function histogramOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken): EChartsOption {
  const points = chart.points;
  const shortLabel = (point: ResultChart['points'][number]) => {
    const match = point.label.match(/\[(.+)[)\]]$/);
    return match ? match[1].replace(', ', '–') : (point.xText || point.label);
  };
  const labels = points.map(shortLabel);
  return {
    animation: false,
    color: SERIES_PALETTE,
    textStyle,
    grid: { top: 28, right: 16, bottom: 18, left: 12, outerBoundsMode: 'same' },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      axisPointer: { type: 'shadow' },
      backgroundColor: token('--cd-color-surface-alt'),
      borderColor: token('--cd-color-border'),
      textStyle,
      formatter: params => {
        const index = (Array.isArray(params) ? params[0] : params)?.dataIndex;
        const point = points[index];
        if (!point) return '';
        return `${point.label}\n${chart.yLabel}  ${point.yText} 栋`;
      },
    },
    xAxis: {
      type: 'category',
      data: labels,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: token('--cd-color-border-strong') } },
      axisLabel: {
        ...textStyle,
        width: Math.max(56, Math.floor(width * .82 / Math.max(1, points.length))),
        overflow: 'breakAll',
        hideOverlap: true,
      },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      name: '栋',
      nameTextStyle: textStyle,
      axisLabel: { ...textStyle, hideOverlap: true },
      splitLine: { lineStyle: { color: token('--cd-color-border') } },
    },
    series: [{
      name: chart.yLabel,
      type: 'bar',
      barMaxWidth: 44,
      data: points.map(point => point.y),
      label: {
        show: points.length <= 15,
        position: 'top',
        color: textStyle.color,
        fontSize: 12,
        formatter: params => {
          const point = points[params.dataIndex];
          return point && point.y !== null ? `${point.yText} 栋` : '';
        },
      },
    }],
  };
}

function scatterOptions(chart: ResultChart, textStyle: ChartText, token: ChartToken): EChartsOption {
  const valid = chart.points.filter((point): point is typeof point & { x: number; y: number } =>
    point.state === 'valid' && typeof point.x === 'number' && typeof point.y === 'number');
  const xRatio = chart.xUnit === 'ratio';
  const yRatio = chart.yUnit === 'ratio';
  const xMedian = valid.length >= 3 ? medianOf(valid.map(point => point.x)) : undefined;
  const yMedian = valid.length >= 3 ? medianOf(valid.map(point => point.y)) : undefined;
  const isDivergent = (point: { x: number; y: number }) =>
    xMedian !== undefined && yMedian !== undefined
    && ((point.x > xMedian && point.y > yMedian) || (point.x < xMedian && point.y < yMedian));
  const normalData = valid.filter(point => !isDivergent(point)).map(point => ({
    value: [point.x, point.y],
    name: point.label,
    xText: point.xText,
    yText: point.yText,
  }));
  const divergentData = valid.filter(isDivergent).map(point => ({
    value: [point.x, point.y],
    name: point.label,
    xText: point.xText,
    yText: point.yText,
  }));
  const markLine = xMedian !== undefined && yMedian !== undefined ? {
    silent: true,
    symbol: 'none',
    lineStyle: { type: 'dashed' as const, color: token('--cd-color-border-strong'), width: 1 },
    label: { color: textStyle.color, fontSize: 12, formatter: '{b}' },
    data: [
      { xAxis: xMedian, name: `中位${chart.xLabel}` },
      { yAxis: yMedian, name: `中位${chart.yLabel}` },
    ],
  } : undefined;
  const xUnitLabel = formatUnitLabel(chart.xUnit);
  const yUnitLabel = formatUnitLabel(chart.yUnit);
  const tooltipFmt = (params: unknown) => {
    const item = (params as { data?: { name?: string; xText?: string; yText?: string } })?.data;
    if (!item?.name) return '';
    const xSuffix = xRatio ? '%' : xUnitLabel ? ` ${xUnitLabel}` : '';
    const ySuffix = yRatio ? '%' : yUnitLabel ? ` ${yUnitLabel}` : '';
    return `${item.name}\n${chart.xLabel}  ${item.xText}${xSuffix}\n${chart.yLabel}  ${item.yText}${ySuffix}`;
  };
  return {
    animation: false,
    textStyle,
    legend: divergentData.length > 0 ? { top: 4, left: 8, textStyle } : undefined,
    grid: { top: divergentData.length > 0 ? 44 : 24, right: 24, bottom: 38, left: 16, outerBoundsMode: 'same' },
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      confine: true,
      backgroundColor: token('--cd-color-surface-alt'),
      borderColor: token('--cd-color-border'),
      textStyle,
      formatter: tooltipFmt,
    },
    xAxis: {
      type: 'value',
      scale: true,
      name: xRatio ? `${chart.xLabel} (%)` : xUnitLabel ? `${chart.xLabel}（${xUnitLabel}）` : chart.xLabel,
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: textStyle,
      axisLabel: { ...textStyle, hideOverlap: true, formatter: xRatio ? '{value}%' : undefined },
      splitLine: { lineStyle: { color: token('--cd-color-border') } },
    },
    yAxis: {
      type: 'value',
      scale: !yRatio,
      min: yRatio ? 0 : undefined,
      max: yRatio ? 100 : undefined,
      name: yRatio ? chart.yLabel : yUnitLabel ? `${chart.yLabel}（${yUnitLabel}）` : chart.yLabel,
      nameTextStyle: textStyle,
      axisLabel: { ...textStyle, hideOverlap: true, formatter: yRatio ? '{value}%' : undefined },
      splitLine: { lineStyle: { color: token('--cd-color-border') } },
    },
    series: [
      {
        name: '同向常规样本',
        type: 'scatter',
        symbolSize: 10,
        itemStyle: { color: SERIES_PALETTE[0] },
        label: { show: valid.length <= 18, position: 'top', formatter: '{b}', fontSize: 12, color: textStyle.color },
        labelLayout: { hideOverlap: true },
        data: normalData,
        markLine,
      },
      ...(divergentData.length > 0 ? [{
        name: '量价背离样本',
        type: 'scatter' as const,
        symbolSize: 11,
        itemStyle: { color: DIVERGENT_ACCENT },
        label: { show: true, position: 'top' as const, formatter: '{b}', fontSize: 12, color: DIVERGENT_ACCENT },
        labelLayout: { hideOverlap: true },
        data: divergentData,
      }] : []),
    ],
  };
}

function trendOptions(chart: ResultChart, textStyle: ChartText, token: ChartToken): EChartsOption {
  const groups = chart.facets ?? chart.series ?? [{ key: 'trend', label: chart.yLabel, points: chart.points }];
  const labelTotals = new Map<string, number>();
  for (const group of groups) labelTotals.set(group.label, (labelTotals.get(group.label) ?? 0) + 1);
  const labelSeen = new Map<string, number>();
  const displayLabels = groups.map(group => {
    const count = labelTotals.get(group.label) ?? 1;
    if (count <= 1) return group.label;
    const seq = (labelSeen.get(group.label) ?? 0) + 1;
    labelSeen.set(group.label, seq);
    return `${group.label}（${seq}）`;
  });
  const pointLabel = (point: ResultChart['points'][number]) => point.xText || point.label;
  // All V2 chart categories are quarters, ordered across groups even when one group has a gap.
  const categories = [...new Set(groups.flatMap(group => group.points.map(pointLabel)))].sort();
  const [min, max] = lineAxisDomain(chartBounds(chart, 'y'), chart.yUnit, chart.request.yAxis);
  const ratio = chart.yUnit === 'ratio';
  const unit = formatUnitLabel(chart.yUnit);
  const byGroup = new Map(groups.map(group => [group.key, new Map(group.points.map(point => [pointLabel(point), point]))]));
  return {
    animation: false, color: SERIES_PALETTE, textStyle,
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      backgroundColor: token('--cd-color-surface-alt'),
      borderColor: token('--cd-color-border'),
      textStyle,
      formatter: params => {
        const items = Array.isArray(params) ? params : [params];
        const axisLabel = (items[0] as { axisValueLabel?: string; name?: string } | undefined)?.axisValueLabel
          ?? (items[0] as { name?: string } | undefined)?.name ?? '';
        const lines = items.map(entry => {
          const seriesIndex = (entry as { seriesIndex?: number }).seriesIndex;
          const group = typeof seriesIndex === 'number' ? groups[seriesIndex] : undefined;
          const displayName = typeof seriesIndex === 'number' ? displayLabels[seriesIndex] : String((entry as { seriesName?: string }).seriesName ?? '');
          const point = group ? byGroup.get(group.key)?.get(axisLabel) : undefined;
          if (!point || point.state !== 'valid') return `${displayName}  ${point?.yText === '未查询' ? '未查询' : '—'}`;
          const suffix = ratio ? '%' : unit ? ` ${unit}` : '';
          return `${displayName}  ${point.yText}${suffix}`;
        });
        return [axisLabel, ...lines].filter(Boolean).join('\n');
      },
    },
    legend: groups.length > 1 ? { type: 'scroll', top: 4, left: 8, right: 8, textStyle } : undefined,
    grid: { top: groups.length > 1 ? 54 : 28, right: 16, bottom: 32, left: 12, outerBoundsMode: 'same' },
    xAxis: { type: 'category', data: categories, axisTick: { show: false },
      axisLine: { lineStyle: { color: token('--cd-color-border-strong') } }, axisLabel: { ...textStyle, hideOverlap: true } },
    yAxis: { type: 'value', min, max, name: ratio ? undefined : unit, nameTextStyle: textStyle,
      axisLabel: { ...textStyle, formatter: ratio ? '{value}%' : undefined }, splitLine: { lineStyle: { color: token('--cd-color-border') } } },
    series: groups.map((group, index) => {
      const points = byGroup.get(group.key)!;
      return { name: displayLabels[index], type: 'line', connectNulls: false, symbolSize: 6,
        data: categories.map(category => {
          const point = points.get(category);
          return point?.state === 'valid' ? point.y : null;
        }) };
    }),
  };
}

function buildOption(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken): EChartsOption {
  if (chart.kind === 'bar') return barOptions(chart, width, textStyle, token);
  if (chart.kind === 'histogram') return histogramOptions(chart, width, textStyle, token);
  if (chart.kind === 'scatter') return scatterOptions(chart, textStyle, token);
  return trendOptions(chart, textStyle, token);
}

let echartsModulesPromise: Promise<[
  typeof import('echarts/core'),
  typeof import('echarts/charts'),
  typeof import('echarts/components'),
  typeof import('echarts/renderers'),
]> | null = null;

function loadEchartsModules() {
  return echartsModulesPromise ??= Promise.all([
    import('echarts/core'), import('echarts/charts'), import('echarts/components'), import('echarts/renderers'),
  ]);
}

async function mountChart(container: HTMLDivElement, chart: ResultChart, signal: AbortSignal) {
  const [core, charts, components, renderers] = await loadEchartsModules();
  signal.throwIfAborted();
  const extensions = [
    charts.LineChart,
    charts.BarChart,
    ...(chart.kind === 'scatter' ? [charts.ScatterChart] : []),
    components.GridComponent,
    components.TooltipComponent,
    components.LegendComponent,
    ...(chart.kind === 'scatter' ? [components.MarkLineComponent] : []),
    renderers.CanvasRenderer,
  ].filter(Boolean);
  core.use(extensions);
  const theme = getComputedStyle(container);
  const token = (name: string) => theme.getPropertyValue(name).trim();
  const textStyle = { fontSize: parseFloat(theme.fontSize) || 14, fontFamily: theme.fontFamily,
    color: token('--cd-color-text-secondary') };
  const instance = core.init(container, undefined, { renderer: 'canvas' });
  let width = container.clientWidth;
  const resize = () => {
    instance.resize();
    if ((chart.kind === 'bar' || chart.kind === 'histogram') && width !== container.clientWidth) {
      width = container.clientWidth;
      instance.setOption(buildOption(chart, width, textStyle, token));
    }
  };
  try {
    instance.setOption(buildOption(chart, width, textStyle, token));
  } catch (error) {
    instance.dispose();
    throw error;
  }
  return { instance, resize };
}

function chartAriaLabel(chart: ResultChart) {
  if (chart.kind === 'bar') return `${chart.title}柱状图`;
  if (chart.kind === 'histogram') return `${chart.title}分布图`;
  if (chart.kind === 'scatter') return `${chart.title}散点图`;
  return `${chart.xLabel}与${chart.yLabel}趋势图`;
}

export function ColliersAiChart({ chart, charts, onDownloadPng, visible = true }: {
  chart: ResultChart;
  charts?: ResultChart[];
  onDownloadPng?: (chartIndex: number, signal: AbortSignal) => Promise<void>;
  visible?: boolean;
}) {
  const options = charts && charts.length > 1 ? charts : [chart];
  const [selectedIndex, setSelectedIndex] = useState(0);
  const active = options[selectedIndex] ?? options[0];
  const container = useRef<HTMLDivElement>(null);
  const downloadAbort = useRef<AbortController | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [failedChart, setFailedChart] = useState<ResultChart | null>(null);
  const failed = failedChart === active;
  const bar = active.kind === 'bar';
  const supported = bar || active.kind === 'line' || active.kind === 'faceted_line' || active.kind === 'scatter' || active.kind === 'histogram';
  const height = bar && active.orientation === 'horizontal'
    ? Math.max(240, active.points.length * 44 + 52)
    : active.kind === 'scatter' ? 320 : undefined;

  useEffect(() => () => downloadAbort.current?.abort(), []);

  useEffect(() => {
    const element = container.current;
    if (!element || !supported || !visible) return;
    const controller = new AbortController();
    let observer: ResizeObserver | undefined;
    let instance: EChartsType | undefined;
    void mountChart(element, active, controller.signal).then(({ instance: mounted, resize }) => {
      if (controller.signal.aborted) { mounted.dispose(); return; }
      instance = mounted;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(resize);
        observer.observe(element);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailedChart(active); });
    return () => {
      controller.abort();
      observer?.disconnect();
      instance?.dispose();
    };
  }, [active, supported, visible]);

  async function downloadPng() {
    if (!onDownloadPng || downloadAbort.current) return;
    const controller = new AbortController();
    downloadAbort.current = controller;
    setDownloading(true);
    setDownloadError('');
    try {
      await onDownloadPng(selectedIndex, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setDownloadError(error instanceof Error && error.message ? error.message : '图片下载失败，请稍后重试。');
      }
    } finally {
      downloadAbort.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  const unit = formatUnitLabel(active.yUnit);
  const stats = active.kind === 'histogram' ? active.distribution?.stats : null;
  const distUnit = active.distribution?.unit ?? active.xUnit;
  return (
    <figure className={styles.result} aria-label={active.title}>
      <div className={styles.chartHeader}>
        <figcaption>{active.title}{unit && active.kind !== 'histogram' && `（${unit}）`}</figcaption>
        <div className={styles.chartTools}>
          {options.length > 1 && <div className={styles.chartTabs} role="tablist" aria-label="切换图表指标">
            {options.map((item, index) => (
              <button key={`${item.title}-${index}`} type="button" role="tab" aria-selected={index === selectedIndex}
                className={index === selectedIndex ? styles.chartTabActive : styles.chartTab}
                onClick={() => setSelectedIndex(index)}>{item.yLabel}</button>
            ))}
          </div>}
          {supported && !failed && onDownloadPng && (
            <button type="button" className={styles.chartDownload} disabled={downloading} onClick={() => void downloadPng()}>
              <Download aria-hidden />{downloading ? '正在生成图片…' : '下载图片'}
            </button>
          )}
        </div>
      </div>
      {downloadError && <p className={styles.muted} role="alert">{downloadError}</p>}
      {stats && active.distribution && <p className={styles.chartStats}>
        P25 {formatAxisValue(stats.q1.numeric * (distUnit === 'ratio' ? 100 : 1), distUnit)} ·
        中位数 {formatAxisValue(stats.median.numeric * (distUnit === 'ratio' ? 100 : 1), distUnit)} ·
        P75 {formatAxisValue(stats.q3.numeric * (distUnit === 'ratio' ? 100 : 1), distUnit)}（有效样本 {active.distribution.validCount} 栋）
      </p>}
      {supported && !failed
        ? <div ref={container} className={styles.chart} style={height ? { height } : undefined} role="img" aria-label={chartAriaLabel(active)} />
        : <p className={styles.muted}>图表暂未渲染，请直接查看下方数据表。</p>}
      {active.unknownCount > 0 && <p className={styles.muted}>{active.unknownCount} 个样本点缺失，图中留空。</p>}
    </figure>
  );
}
