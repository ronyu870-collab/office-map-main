import { color, type EChartsCoreOption } from 'echarts/core';
import { niceMarketStep } from '@/src/app/map/model/marketAssetAnalytics';
import {
  compareTrendQuarters, marketTrendAxisDensity, marketTrendLabels, type MarketTrendPresentation,
} from '@/src/app/map/model/marketTrendPresentation';
import { marketTrendChangeText, marketTrendValueText } from '@/src/app/map/model/marketTrendText';
import { researchNumber } from '@/src/app/map/model/submarketResearch';
import { trendCoverage, trendSamples, trendValue, type MarketTrendMetric } from '@/src/app/map/model/submarketTrendDigest';

function buildTooltip(presentation: MarketTrendPresentation, index: number, brief: boolean) {
  const { axis, observations, metric } = presentation;
  const quarter = axis[index];
  if (!quarter) return '';
  const value = trendValue(quarter.point, metric);
  const { name } = marketTrendLabels[metric];
  if (value == null) return `${quarter.period}\n${name}：未收录`;
  if (brief) return `${quarter.period}\n${name} ${marketTrendValueText(value, metric)}`;
  const coverage = trendCoverage(quarter.point, metric);
  const previous = observations.findLast(row => row.key < quarter.key);
  const change = compareTrendQuarters(metric, quarter, previous);
  return [
    quarter.period,
    `${name} ${marketTrendValueText(value, metric)}`,
    change && marketTrendChangeText(change, metric),
    `${trendSamples(quarter.point, metric)} 个有效样本${coverage == null ? '' : ` · 面积覆盖 ${researchNumber(coverage * 100)}%`}`,
    quarter.point?.source === 'building_metrics' ? '已发布季度记录' : '季度观测',
  ].filter(Boolean).join('\n');
}

export function marketTrendTheme(css: CSSStyleDeclaration, metric: MarketTrendMetric) {
  const local = (name: string) => css.getPropertyValue(`--sm-${name}`).trim();
  const token = (name: string, shared: string, fallback: string) =>
    local(name) || css.getPropertyValue(`--cd-color-${shared}`).trim() || fallback;
  const editorial = !!local('surface');
  const fontSize = parseFloat(local('detail-size')) || parseFloat(css.fontSize) || 14;
  return {
    editorial,
    surface: token('surface', 'surface', '#FFFFFF'),
    ink: token('ink', 'text-primary', '#172033'),
    subtle: token('ink-muted', 'text-secondary', '#667085'),
    border: token('rule', 'border', '#D9E0E8'),
    grid: token('chart-rule', 'border', '#D9E0E8'),
    mark: metric === 'rent' ? token('brand', 'brand', '#003E7E') : token('teal', 'market-vacancy', '#326A78'),
    fontFamily: local('font') || css.fontFamily,
    fontSize,
    axisLabelSize: editorial ? 13 : fontSize,
  };
}

export function buildMarketTrendChartOptions(
  presentation: MarketTrendPresentation, width: number, theme: ReturnType<typeof marketTrendTheme>, brief = false,
): EChartsCoreOption {
  const { axis, kind, metric, latest } = presentation;
  const { name, unit } = marketTrendLabels[metric];
  const density = marketTrendAxisDensity(width, axis.length);
  const values = axis.map(row => trendValue(row.point, metric));
  const observed = values.filter(value => value != null);
  const min = Math.min(...observed), max = Math.max(...observed);
  // Use a minimum domain span so small movements don't occupy the entire plot.
  const padding = Math.max((max - min) * 0.25, metric === 'rent' ? (max + min) / 20 : 2, 1);
  const step = niceMarketStep(Math.max(1, (max - min + 2 * padding) / density.splitNumber));
  const lower = Math.max(0, Math.floor((min - padding) / step) * step);
  const upper = Math.ceil((max + padding) / step) * step;
  const marker = metric === 'rent' ? 'circle' : 'diamond';
  return {
    animation: false,
    color: [theme.mark],
    textStyle: { fontFamily: theme.fontFamily, fontSize: theme.fontSize, color: theme.ink },
    grid: { left: density.left, right: density.right, top: 18, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis', triggerOn: 'mousemove|click', confine: true, renderMode: 'richText',
      transitionDuration: 0, hideDelay: 0,
      axisPointer: { type: 'line', snap: true, lineStyle: { color: theme.subtle, type: 'dashed' } },
      backgroundColor: theme.surface, borderColor: theme.border, padding: 8,
      textStyle: { color: theme.ink, fontFamily: theme.fontFamily, fontSize: theme.fontSize },
      formatter: (params: unknown) => {
        const entries = Array.isArray(params) ? params : [params];
        const param = entries[0];
        return param ? buildTooltip(presentation, Number(param.dataIndex), brief) : '';
      },
    },
    xAxis: {
      type: 'category', boundaryGap: true, data: axis.map(row => row.period),
      axisLine: { lineStyle: { color: theme.border } }, axisTick: { show: false },
      axisLabel: {
        color: theme.subtle, fontSize: theme.axisLabelSize, hideOverlap: true, showMinLabel: true, showMaxLabel: true, margin: 8,
        interval: (index: number) => index === 0 || index === axis.length - 1
          || axis[index].key === latest?.key
          || (index % density.interval === 0 && index < axis.length - density.interval),
      },
    },
    yAxis: {
      type: 'value', min: lower, max: metric === 'vacancyPct' ? Math.min(100, upper) : upper,
      splitNumber: density.splitNumber, interval: step,
      axisLabel: {
        color: theme.subtle, fontSize: theme.axisLabelSize,
        formatter: (value: number) => `${value.toLocaleString('zh-CN')}${unit === '%' ? '%' : ''}`,
      },
      axisLine: { show: false }, axisTick: { show: false },
      splitLine: { lineStyle: { color: theme.grid, type: theme.editorial ? 'dashed' : 'solid' } },
    },
    series: [{
      name, id: metric, type: kind, data: values.map((value, index) =>
        value != null && axis[index].key === latest?.key
          ? { value, symbolSize: 9, ...(theme.editorial && { itemStyle: { borderWidth: 2, borderColor: theme.surface } }) }
          : value),
      symbol: marker, symbolSize: kind === 'scatter' ? 6 : 4,
      ...(kind === 'line' && {
        showSymbol: true, showAllSymbol: true, connectNulls: false, smooth: false,
        lineStyle: { width: theme.editorial ? 2.25 : 2 },
        ...(theme.editorial && { areaStyle: {
          opacity: 1,
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: color.modifyAlpha(theme.mark, 0.13) },
              { offset: 1, color: color.modifyAlpha(theme.mark, 0) },
            ],
          },
        } }),
      }),
      itemStyle: { color: theme.mark, opacity: 1 },
      emphasis: { scale: kind === 'scatter' ? 1.45 : true, itemStyle: { borderWidth: 1, borderColor: theme.surface } },
    }],
  };
}
