'use client';

import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EChartsType } from 'echarts/core';
import { barLayout, buildOption, formatAxisValue } from '../chartOptions';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { commercialUnitLabel } from '../deliveryUnits';
import styles from './workspace.module.css';

let echartsModulesPromise: Promise<[
  typeof import('echarts/core'),
  typeof import('echarts/charts'),
  typeof import('echarts/components'),
  typeof import('echarts/renderers'),
  typeof import('echarts/features'),
]> | null = null;

function loadEchartsModules() {
  return echartsModulesPromise ??= Promise.all([
    import('echarts/core'), import('echarts/charts'), import('echarts/components'), import('echarts/renderers'), import('echarts/features'),
  ]);
}

async function mountChart(container: HTMLDivElement, chart: ResultChart, signal: AbortSignal, english: boolean) {
  const [core, charts, components, renderers, features] = await loadEchartsModules();
  signal.throwIfAborted();
  const extensions = [
    charts.LineChart,
    charts.BarChart,
    charts.ScatterChart,
    components.GridComponent,
    components.TooltipComponent,
    components.LegendComponent,
    components.MarkLineComponent,
    features.LabelLayout, renderers.CanvasRenderer,
  ].filter(Boolean);
  core.use(extensions);
  const theme = getComputedStyle(container);
  const token = (name: string) => theme.getPropertyValue(name).trim();
  const textStyle = { fontSize: Math.max(12, parseFloat(theme.fontSize) || 14), fontFamily: theme.fontFamily,
    color: token('--cd-color-text-secondary') };
  const fitHeight = (width: number) => {
    if (chart.kind !== 'bar') return;
    const height = barLayout(chart, width).height;
    container.style.height = height ? height + 'px' : '';
  };
  let width = container.clientWidth || 760;
  fitHeight(width);
  const instance = core.init(container, colliersTheme, { renderer: 'canvas' });
  const resize = () => {
    const nextWidth = container.clientWidth || width;
    if (nextWidth !== width) {
      width = nextWidth;
      fitHeight(width);
      instance.resize();
      instance.setOption(buildOption(chart, width, textStyle, token, english), { notMerge: true });
    } else instance.resize();
  };
  try {
    instance.setOption(buildOption(chart, width, textStyle, token, english));
  } catch (error) {
    instance.dispose();
    throw error;
  }
  return { instance, resize };
}

function chartAriaLabel(chart: ResultChart, english: boolean) {
  if (english) return chart.title;
  if (chart.kind === 'bar') return `${chart.title}柱状图`;
  if (chart.kind === 'histogram') return `${chart.title}分布图`;
  if (chart.kind === 'scatter') return `${chart.title}散点图`;
  return `${chart.xLabel}与${chart.yLabel}趋势图`;
}

export function ColliersAiChart({ chart, charts, onDownloadPng, visible = true, english = false }: {
  chart: ResultChart;
  charts?: ResultChart[];
  onDownloadPng?: (chartIndex: number, signal: AbortSignal) => Promise<void>;
  visible?: boolean;
  english?: boolean;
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
    let fallbackResize: (() => void) | undefined;
    let instance: EChartsType | undefined;
    void mountChart(element, active, controller.signal, english).then(({ instance: mounted, resize }) => {
      if (controller.signal.aborted) { mounted.dispose(); return; }
      instance = mounted;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(resize);
        observer.observe(element);
      } else {
        fallbackResize = resize;
        window.addEventListener('resize', resize);
      }
    }).catch(() => { if (!controller.signal.aborted) setFailedChart(active); });
    return () => {
      controller.abort();
      observer?.disconnect();
      if (fallbackResize) window.removeEventListener('resize', fallbackResize);
      instance?.dispose();
    };
  }, [active, supported, visible, english]);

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
        setDownloadError(english ? 'Could not download the chart. Please try again.'
          : error instanceof Error && error.message ? error.message : '图片下载失败，请稍后重试。');
      }
    } finally {
      downloadAbort.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  const unit = commercialUnitLabel(active.yUnit, english);
  const stats = active.kind === 'histogram' ? active.distribution?.stats : null;
  const distUnit = active.distribution?.unit ?? active.xUnit;
  const download = downloading ? english ? 'Preparing image…' : '正在生成图片…' : english ? 'Download chart' : '下载图片';
  const statistic = (value: number) => formatAxisValue(value * (distUnit === 'ratio' ? 100 : 1), distUnit, english);
  const displayedUnknownCount = (() => {
    if (active.kind === 'line' || active.kind === 'faceted_line') {
      const rawGroups = active.facets ?? active.series;
      if (rawGroups?.length) {
        const nonEmpty = rawGroups.filter(group => group.points.some(point => point.state === 'valid' && point.y !== null));
        if (nonEmpty.length > 0) {
          return nonEmpty.reduce((count, group) => count + group.points.filter(point => point.state !== 'valid' || point.y === null).length, 0);
        }
      }
    }
    return active.unknownCount;
  })();
  return (
    <figure className={styles.result} aria-label={active.title}>
      <div className={styles.chartHeader}>
        <figcaption>{active.title}{unit && active.kind !== 'histogram' && (english ? ` (${unit})` : `（${unit}）`)}</figcaption>
        <div className={styles.chartTools}>
          {options.length > 1 && <div className={styles.chartTabs} role="tablist" aria-label={english ? 'Chart metrics' : '切换图表指标'}>
            {options.map((item, index) => (
              <button key={`${item.title}-${index}`} type="button" role="tab" aria-selected={index === selectedIndex}
                className={index === selectedIndex ? styles.chartTabActive : styles.chartTab}
                onClick={() => setSelectedIndex(index)}>{item.request.kind === 'bar' && item.request.field === 'totalTermCost'
                  ? english ? 'Total cost' : '总成本' : item.yLabel}</button>
            ))}
          </div>}
          {supported && !failed && onDownloadPng && (
            <button type="button" className={styles.chartDownload} aria-label={download} disabled={downloading} onClick={() => void downloadPng()}>
              <Download aria-hidden /><span>{download}</span>
            </button>
          )}
        </div>
      </div>
      {downloadError && <p className={styles.muted} role="alert">{downloadError}</p>}
      {stats && active.distribution && <p className={styles.chartStats}>
        P25 {statistic(stats.q1.numeric)} · {english ? 'Median' : '中位数'} {statistic(stats.median.numeric)} ·
        P75 {statistic(stats.q3.numeric)}{english ? ` (${active.distribution.validCount} buildings)` : `（有效样本 ${active.distribution.validCount} 栋）`}
      </p>}
      {supported && !failed
        ? <div key={selectedIndex} ref={container} className={styles.chart} style={height ? { height } : undefined} role="img" aria-label={chartAriaLabel(active, english)} />
        : <p className={styles.muted}>{english ? 'Chart unavailable.' : '图表暂时无法显示。'}</p>}
      {displayedUnknownCount > 0 && <p className={styles.muted}>
        {english ? `Missing observations: ${displayedUnknownCount}` : `${displayedUnknownCount} 个样本点缺失，图中留空。`}
      </p>}
    </figure>
  );
}
