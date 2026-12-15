import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import type { EChartsOption } from 'echarts';
import { chartBounds, lineAxisDomain, type ResultChart } from '@/src/lib/intelligence/query/charts';
import { formatUnitLabel } from './client/types';

const SERIES_PALETTE = colliersTheme.color;
const DIVERGENT_ACCENT = '#B45309';

type ChartText = { fontSize: number; fontFamily: string; color: string };
type ChartToken = (name: string) => string;

function medianOf(values: readonly number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function formatAxisValue(value: number, unit: string | null) {
  if (unit === 'ratio') return `${Number(value.toFixed(1))}%`;
  const formatted = Number.isInteger(value) ? value.toLocaleString('zh-CN') : Number(value.toFixed(1)).toLocaleString('zh-CN');
  const label = formatUnitLabel(unit);
  return label ? `${formatted} ${label}` : formatted;
}

function barGroups(chart: ResultChart) {
  return chart.series?.length ? chart.series : [{ key: chart.yLabel, label: chart.yLabel, points: chart.points }];
}

export function barLayout(chart: ResultChart, width: number) {
  const groups = barGroups(chart);
  const categories = groups.flatMap(group => group.points.map(point => point.label));
  const labels = groups.length > 1 ? [...new Set(categories)] : categories;
  const longest = Math.max(1, ...labels.map(label => [...label].reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? .55 : 1), 0)));
  const horizontal = chart.orientation === 'horizontal' || longest * 15 > (width - 60) / labels.length;
  const labelWidth = Math.min(longest * 15 + 12, Math.floor(width * .34));
  const lines = Math.min(3, Math.ceil(longest * 15 / Math.max(labelWidth, 1)));
  const height = horizontal ? Math.max(240, labels.length * Math.max(44, lines * 19 + 8, groups.length * 24 + 12) + 60 + (groups.length > 1 ? 36 : 0)) : undefined;
  return { groups, labels, horizontal, labelWidth, height };
}

function barOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken): EChartsOption {
  const { groups, labels, horizontal, labelWidth } = barLayout(chart, width);
  const grouped = groups.length > 1;
  const ratio = chart.yUnit === 'ratio';
  const unit = formatUnitLabel(chart.yUnit);
  const data = groups.map(group => {
    if (!grouped) return group.points;
    const byName = new Map(group.points.map(point => [point.label, point]));
    return labels.map(label => byName.get(label));
  });
  const values = data.flat().map(point => point?.state === 'valid' ? point.y : null);
  const valueWidth = Math.max(38, ...data.flat().map(p => (p?.yText.length ?? 0) * 7.5 + 12));
  const showLabels = labels.length <= 20 && (horizontal ? width - labelWidth - valueWidth > 60 : width / labels.length / groups.length > valueWidth);
  const category = {
    type: 'category' as const, data: labels, inverse: horizontal,
    axisTick: { show: false }, axisLine: { lineStyle: { color: token('--cd-color-border-strong') } },
    axisLabel: { ...textStyle, width: horizontal ? labelWidth : Math.floor((width - 60) / labels.length),
      height: 57, lineHeight: 19, overflow: 'breakAll' as const, lineOverflow: 'truncate' as const, interval: 0, hideOverlap: true },
  };
  const tick = ratio ? '{value}%' : chart.yUnit === 'CNY' && values.some(n => Math.abs(n ?? 0) >= 100000)
    ? (n: number) => n ? (n / 10000).toLocaleString('zh-CN') + '万' : '0'
    : undefined;
  const value = {
    type: 'value' as const,
    min: Math.min(0, ...values.map(n => n ?? 0)),
    max: ratio ? Math.max(100, ...values.map(n => n ?? 0)) : undefined,
    splitNumber: horizontal && width < 420 ? 2 : 5,
    axisLabel: { ...textStyle, hideOverlap: true, formatter: tick },
    splitLine: { lineStyle: { color: token('--cd-color-border') } },
  };
  return {
    animation: false, color: SERIES_PALETTE, textStyle,
    legend: grouped ? { type: 'scroll', top: 4, left: 8, right: 8, textStyle } : undefined,
    grid: { top: (grouped ? 34 : 0) + (horizontal ? 8 : 28), right: showLabels && horizontal ? valueWidth : 20,
      bottom: 14, left: 12, outerBoundsMode: 'same' },
    tooltip: {
      trigger: 'axis', renderMode: 'richText', confine: true, axisPointer: { type: 'shadow' },
      backgroundColor: token('--cd-color-surface-alt'), borderColor: token('--cd-color-border'), textStyle,
      formatter: params => {
        const index = (Array.isArray(params) ? params[0] : params)?.dataIndex;
        const suffix = ratio ? '%' : unit ? ' ' + unit : '';
        return [labels[index], ...groups.map((group, i) => {
          const p = data[i][index];
          return group.label + '  ' + (p?.state === 'valid' ? p.yText + suffix : '—');
        })].join('\n');
      },
    },
    xAxis: horizontal ? value : category, yAxis: horizontal ? category : value,
    series: groups.map((group, i) => ({
      name: group.label, type: 'bar', barMaxWidth: 26, barGap: '25%',
      itemStyle: { borderRadius: 4 },
      data: data[i].map(p => p?.state === 'valid' ? p.y : null),
      labelLayout: { hideOverlap: true },
      label: showLabels ? {
        show: true, position: horizontal ? 'right' : 'top', color: textStyle.color, fontSize: 13,
        formatter: params => {
          const p = data[i][params.dataIndex];
          return p?.state === 'valid' ? p.yText + (ratio ? '%' : '') : '';
        },
      } : undefined,
    })),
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

function scatterOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken): EChartsOption {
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
    label: { show: false },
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
    legend: divergentData.length > 0 ? { type: 'scroll', top: 4, left: 8, right: 8, textStyle } : undefined,
    grid: { top: divergentData.length > 0 ? 76 : 40, right: 24, bottom: 38, left: 16, outerBoundsMode: 'same' },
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
      nameTextStyle: { ...textStyle, align: 'left' },
      axisLabel: { ...textStyle, hideOverlap: true, formatter: yRatio ? '{value}%' : undefined },
      splitLine: { lineStyle: { color: token('--cd-color-border') } },
    },
    series: [
      {
        name: '同向常规样本',
        type: 'scatter',
        symbolSize: 10,
        itemStyle: { color: SERIES_PALETTE[0] },
        label: { show: width >= 500 && valid.length <= 18 && valid.every(p => p.label.length < 10), position: 'top', formatter: '{b}', fontSize: 12, color: textStyle.color },
        labelLayout: { hideOverlap: true },
        data: normalData,
        markLine,
      },
      ...(divergentData.length > 0 ? [{
        name: '量价背离样本',
        type: 'scatter' as const,
        symbolSize: 11,
        itemStyle: { color: DIVERGENT_ACCENT },
        label: { show: width >= 500 && valid.every(p => p.label.length < 10), position: 'top' as const, formatter: '{b}', fontSize: 12, color: DIVERGENT_ACCENT },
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
    grid: { top: groups.length > 1 ? 70 : 38, right: 16, bottom: 32, left: 12, outerBoundsMode: 'same' },
    xAxis: { type: 'category', data: categories, axisTick: { show: false },
      axisLine: { lineStyle: { color: token('--cd-color-border-strong') } }, axisLabel: { ...textStyle, hideOverlap: true } },
    yAxis: { type: 'value', min, max, name: ratio ? undefined : unit, nameTextStyle: { ...textStyle, align: 'left' },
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

export function buildOption(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken): EChartsOption {
  if (chart.kind === 'bar') return barOptions(chart, width, textStyle, token);
  if (chart.kind === 'histogram') return histogramOptions(chart, width, textStyle, token);
  if (chart.kind === 'scatter') return scatterOptions(chart, width, textStyle, token);
  return trendOptions(chart, textStyle, token);
}
