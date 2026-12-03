'use client';

import { useEffect, useRef, useState } from 'react';
import type { EChartsType } from 'echarts/core';
import { chartBounds, lineAxisDomain, type ResultChart } from '@/src/lib/intelligence/query/charts';
import { formatUnitLabel } from './types';
import styles from './workspace.module.css';

const SERIES_PALETTE = ['#476985', '#527a73', '#876d52', '#776688', '#7b6c71', '#567385'];

async function mountTrend(container: HTMLDivElement, chart: ResultChart, signal: AbortSignal) {
  const [core, charts, components, renderers] = await Promise.all([
    import('echarts/core'), import('echarts/charts'), import('echarts/components'), import('echarts/renderers'),
  ]);
  signal.throwIfAborted();
  core.use([charts.LineChart, components.GridComponent, components.TooltipComponent,
    components.LegendComponent, renderers.CanvasRenderer]);
  const theme = getComputedStyle(container);
  const token = (name: string) => theme.getPropertyValue(name).trim();
  const textStyle = { fontSize: parseFloat(theme.fontSize) || 14, fontFamily: theme.fontFamily,
    color: token('--cd-color-text-secondary') };
  const groups = chart.facets ?? chart.series ?? [{ key: 'trend', label: chart.yLabel, points: chart.points }];
  const pointLabel = (point: ResultChart['points'][number]) => point.xText || point.label;
  // All V2 chart categories are quarters, ordered across groups even when one group has a gap.
  const categories = [...new Set(groups.flatMap(group => group.points.map(pointLabel)))].sort();
  const [min, max] = lineAxisDomain(chartBounds(chart, 'y'), chart.yUnit, chart.request.yAxis);
  const ratio = chart.yUnit === 'ratio';
  const instance = core.init(container, undefined, { renderer: 'canvas' });
  try {
    instance.setOption({
      animation: false, color: SERIES_PALETTE, textStyle,
      tooltip: { trigger: 'axis', renderMode: 'richText', confine: true,
        backgroundColor: token('--cd-color-surface-alt'), borderColor: token('--cd-color-border'), textStyle },
      legend: groups.length > 1 ? { type: 'scroll', top: 4, left: 8, right: 8, textStyle } : undefined,
      grid: { top: groups.length > 1 ? 54 : 28, right: 16, bottom: 32, left: 12, outerBoundsMode: 'same' },
      xAxis: { type: 'category', data: categories, axisTick: { show: false },
        axisLine: { lineStyle: { color: token('--cd-color-border-strong') } }, axisLabel: { ...textStyle, hideOverlap: true } },
      yAxis: { type: 'value', min, max, name: ratio ? undefined : formatUnitLabel(chart.yUnit), nameTextStyle: textStyle,
        axisLabel: { ...textStyle, formatter: ratio ? '{value}%' : undefined }, splitLine: { lineStyle: { color: token('--cd-color-border') } } },
      series: groups.map(group => {
        const points = new Map(group.points.map(point => [pointLabel(point), point]));
        return { name: group.label, type: 'line', connectNulls: false, symbolSize: 6,
          data: categories.map(category => {
            const point = points.get(category);
            return point?.state === 'valid' ? point.y : null;
          }) };
      }),
    });
  } catch (error) {
    instance.dispose();
    throw error;
  }
  return instance;
}

export function ColliersAiChart({ chart }: { chart: ResultChart }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const supported = chart.kind === 'line' || chart.kind === 'faceted_line';
  useEffect(() => {
    const element = container.current;
    if (!element || !supported) return;
    const controller = new AbortController();
    let observer: ResizeObserver | undefined;
    let instance: EChartsType | undefined;
    void mountTrend(element, chart, controller.signal).then(mounted => {
      if (controller.signal.aborted) { mounted.dispose(); return; }
      instance = mounted;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => mounted.resize());
        observer.observe(element);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      observer?.disconnect();
      instance?.dispose();
    };
  }, [chart, supported]);
  const unit = formatUnitLabel(chart.yUnit);
  return (
    <figure className={styles.result} aria-label={chart.title}>
      <figcaption>{chart.title}{unit && `（${unit}）`}</figcaption>
      {supported && !failed ? <div ref={container} className={styles.chart} aria-label={`${chart.xLabel}与${chart.yLabel}趋势图`} role="img" />
        : <p className={styles.muted}>图表暂不可用，请查看结果表。</p>}
      {chart.unknownCount > 0 && <p className={styles.muted}>{chart.unknownCount} 个样本点缺失，图中留空。</p>}
    </figure>
  );
}
