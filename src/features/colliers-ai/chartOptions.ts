import { colliersTheme } from '@/src/lib/charts/colliersTheme';
import type { EChartsOption } from 'echarts';
import { chartBounds, lineAxisDomain, type ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { commercialUnitLabel } from './deliveryUnits';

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

export function formatAxisValue(value: number, unit: string | null, english = false) {
  if (unit === 'ratio') return `${Number(value.toFixed(1))}%`;
  const formatted = value.toLocaleString(english ? 'en-US' : 'zh-CN', { maximumFractionDigits: 1 });
  const label = commercialUnitLabel(unit, english);
  return label ? `${formatted} ${label}` : formatted;
}

function valueTick(unit: string | null, english: boolean, values: readonly (number | null)[]) {
  if (unit === 'ratio') return '{value}%';
  if (english && /^CNY(?:\/|$)/.test(commercialUnitLabel(unit, true))) return (value: number) => {
    const magnitude = Math.abs(value);
    const [divisor, suffix] = magnitude >= 1_000_000 ? [1_000_000, 'M'] : magnitude >= 1_000 ? [1_000, 'K'] : [1, ''];
    return (value / divisor).toLocaleString('en-US', { maximumFractionDigits: suffix ? 2 : 6 }) + suffix;
  };
  if (unit === 'CNY' && values.some(value => Math.abs(value ?? 0) >= 100_000)) {
    return (value: number) => value ? (value / 10_000).toLocaleString('zh-CN') + '万' : '0';
  }
}

function pointValue(text: string, value: number | null, unit: string | null, english: boolean) {
  if (value === null) return '—';
  const numericText = english && /\p{Script=Han}/u.test(text)
    ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : text;
  return unit === 'ratio' ? numericText.replace(/\s*%$/, '') + '%' : numericText;
}

function valueWithUnit(text: string, value: number | null, unit: string | null, english: boolean) {
  if (value === null) return '—';
  const label = commercialUnitLabel(unit, english);
  return pointValue(text, value, unit, english) + (label && unit !== 'ratio' ? ' ' + label : '');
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
  const labelWidth = Math.min(longest * 15 + 16, Math.floor(width * .36));
  const lines = Math.min(3, Math.ceil(longest * 15 / Math.max(labelWidth, 1)));
  const height = horizontal ? Math.max(240, labels.length * Math.max(46, lines * 20 + 12, groups.length * 24 + 14) + 64 + (groups.length > 1 ? 36 : 0)) : undefined;
  return { groups, labels, horizontal, labelWidth, height };
}

function barOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken, english: boolean): EChartsOption {
  const { groups, labels, horizontal, labelWidth } = barLayout(chart, width);
  const grouped = groups.length > 1;
  const ratio = chart.yUnit === 'ratio';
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
    axisTick: { show: false }, axisLine: { lineStyle: { color: '#CBD7E0' } },
    axisLabel: horizontal
      ? { ...textStyle, color: '#334B5D', width: labelWidth, lineHeight: 19, overflow: 'break' as const, interval: 0, hideOverlap: false }
      : { ...textStyle, color: '#334B5D', width: Math.floor((width - 60) / labels.length),
          height: 57, lineHeight: 19, overflow: 'break' as const, lineOverflow: 'truncate' as const, interval: 0, hideOverlap: true },
  };
  const value = {
    type: 'value' as const,
    min: Math.min(0, ...values.map(n => n ?? 0)),
    max: ratio ? Math.max(100, ...values.map(n => n ?? 0)) : undefined,
    splitNumber: horizontal && width < 420 ? 2 : 5,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { ...textStyle, color: '#5A7080', hideOverlap: true, formatter: valueTick(chart.yUnit, english, values) },
    splitLine: { lineStyle: { color: '#E6EEF3', type: 'dashed' as const } },
  };
  return {
    animation: false, color: SERIES_PALETTE, textStyle,
    legend: grouped ? { type: 'scroll', top: 4, left: 8, right: 8, icon: 'roundRect', itemWidth: 11, itemHeight: 8, itemGap: 16, textStyle } : undefined,
    grid: { top: (grouped ? 36 : 0) + (horizontal ? 10 : 28), right: showLabels && horizontal ? valueWidth + 6 : 22,
      bottom: 14, left: 12, outerBoundsMode: 'same' },
    tooltip: {
      trigger: 'axis', renderMode: 'richText', confine: true, axisPointer: { type: 'shadow' },
      backgroundColor: '#FFFFFF', borderColor: '#D6E2EA', textStyle: { ...textStyle, color: '#142A3D' },
      formatter: params => {
        const index = (Array.isArray(params) ? params[0] : params)?.dataIndex;
        return [labels[index], ...groups.map((group, i) => {
          const p = data[i][index];
          return group.label + '  ' + (p?.state === 'valid' ? valueWithUnit(p.yText, p.y, chart.yUnit, english) : '—');
        })].join('\n');
      },
    },
    xAxis: horizontal ? value : category, yAxis: horizontal ? category : value,
    series: groups.map((group, i) => ({
      name: group.label, type: 'bar', barMaxWidth: 24, barGap: '28%',
      itemStyle: { borderRadius: horizontal ? [0, 5, 5, 0] : [5, 5, 0, 0] },
      data: data[i].map(p => p?.state === 'valid' ? p.y : null),
      labelLayout: { hideOverlap: true },
      label: showLabels ? {
        show: true, position: horizontal ? 'right' : 'top', distance: 6, color: '#1A3448', fontSize: 12.5, fontWeight: 600,
        formatter: params => {
          const p = data[i][params.dataIndex];
          return p?.state === 'valid' ? pointValue(p.yText, p.y, chart.yUnit, english) : '';
        },
      } : undefined,
    })),
  };
}

function histogramOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken, english: boolean): EChartsOption {
  const points = chart.points;
  const countUnit = english ? 'buildings' : '栋';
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
        return `${point.label}\n${chart.yLabel}  ${pointValue(point.yText, point.y, chart.yUnit, english)} ${countUnit}`;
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
      name: countUnit,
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
          return point && point.y !== null ? `${pointValue(point.yText, point.y, chart.yUnit, english)} ${countUnit}` : '';
        },
      },
    }],
  };
}

function scatterOptions(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken, english: boolean): EChartsOption {
  const valid = chart.points.filter((point): point is typeof point & { x: number; y: number } =>
    point.state === 'valid' && typeof point.x === 'number' && typeof point.y === 'number');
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
      { xAxis: xMedian, name: english ? `Median ${chart.xLabel}` : `中位${chart.xLabel}` },
      { yAxis: yMedian, name: english ? `Median ${chart.yLabel}` : `中位${chart.yLabel}` },
    ],
  } : undefined;
  const unitLabel = (label: string, unit: string | null) => {
    const formatted = commercialUnitLabel(unit, english);
    return formatted ? label + (english || unit === 'ratio' ? ` (${formatted})` : `（${formatted}）`) : label;
  };
  const tooltipFmt = (params: unknown) => {
    const item = (params as { data?: { name?: string; xText: string; yText: string; value: [number, number] } })?.data;
    if (!item?.name) return '';
    return [item.name,
      `${chart.xLabel}  ${valueWithUnit(item.xText, item.value[0], chart.xUnit, english)}`,
      `${chart.yLabel}  ${valueWithUnit(item.yText, item.value[1], chart.yUnit, english)}`,
    ].join('\n');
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
      name: unitLabel(chart.xLabel, chart.xUnit),
      nameLocation: 'middle',
      nameGap: 24,
      nameTextStyle: textStyle,
      axisLabel: { ...textStyle, hideOverlap: true, formatter: valueTick(chart.xUnit, english, valid.map(point => point.x)) },
      splitLine: { lineStyle: { color: token('--cd-color-border') } },
    },
    yAxis: {
      type: 'value',
      scale: !yRatio,
      min: yRatio ? 0 : undefined,
      max: yRatio ? 100 : undefined,
      name: yRatio && !english ? chart.yLabel : unitLabel(chart.yLabel, chart.yUnit),
      nameTextStyle: { ...textStyle, align: 'left' },
      axisLabel: { ...textStyle, hideOverlap: true, formatter: valueTick(chart.yUnit, english, valid.map(point => point.y)) },
      splitLine: { lineStyle: { color: token('--cd-color-border') } },
    },
    series: [
      {
        name: english ? 'Other observations' : '同向常规样本',
        type: 'scatter',
        symbolSize: 10,
        itemStyle: { color: SERIES_PALETTE[0] },
        label: { show: width >= 500 && valid.length <= 18 && valid.every(p => p.label.length < 10), position: 'top', formatter: '{b}', fontSize: 12, color: textStyle.color },
        labelLayout: { hideOverlap: true },
        data: normalData,
        markLine,
      },
      ...(divergentData.length > 0 ? [{
        name: english ? 'Diverging observations' : '量价背离样本',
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

function trendOptions(chart: ResultChart, textStyle: ChartText, token: ChartToken, english: boolean): EChartsOption {
  const rawGroups = chart.facets ?? chart.series ?? [{ key: 'trend', label: chart.yLabel, points: chart.points }];
  const nonEmptyGroups = rawGroups.filter(group => group.points.some(point => point.state === 'valid' && point.y !== null));
  const groups = nonEmptyGroups.length > 0 ? nonEmptyGroups : rawGroups;
  const labelTotals = new Map<string, number>();
  for (const group of groups) labelTotals.set(group.label, (labelTotals.get(group.label) ?? 0) + 1);
  const labelSeen = new Map<string, number>();
  const displayLabels = groups.map(group => {
    const count = labelTotals.get(group.label) ?? 1;
    if (count <= 1) return group.label;
    const seq = (labelSeen.get(group.label) ?? 0) + 1;
    labelSeen.set(group.label, seq);
    return group.label + (english ? ` (${seq})` : `（${seq}）`);
  });
  const pointLabel = (point: ResultChart['points'][number]) => point.xText || point.label;
  // All V2 chart categories are quarters, ordered across groups even when one group has a gap.
  const quarterOrder = (label: string) => label.replace(/^Q([1-4]) (\d{4})$/, '$2Q$1');
  const allCategories = [...new Set(groups.flatMap(group => group.points.map(pointLabel)))]
    .sort((a, b) => quarterOrder(a).localeCompare(quarterOrder(b)));
  const byGroup = new Map(groups.map(group => [group.key, new Map(group.points.map(point => [pointLabel(point), point]))]));
  // Trim leading quarters that have zero valid observations across every series on multi-quarter charts
  // so empty starting periods (e.g. unrecorded base quarters) never leave an awkward blank void on the left.
  const hasAnyValid = (category: string) => groups.some(group => {
    const p = byGroup.get(group.key)?.get(category);
    return p?.state === 'valid' && p.y !== null;
  });
  const firstValidIdx = allCategories.length >= 3 ? allCategories.findIndex(hasAnyValid) : 0;
  const categories = firstValidIdx > 0 && allCategories.length - firstValidIdx >= 2
    ? allCategories.slice(firstValidIdx)
    : allCategories;
  const ratio = chart.yUnit === 'ratio';
  const validValues = groups.flatMap(group => group.points
    .filter(p => p.state === 'valid' && typeof p.y === 'number')
    .map(p => p.y as number));
  let [min, max] = lineAxisDomain(chartBounds(chart, 'y'), chart.yUnit, chart.request.yAxis);
  // Give trend lines focused visual breathing room instead of squashing all series into flat strips.
  if (validValues.length >= 2) {
    const dataMin = Math.min(...validValues);
    const dataMax = Math.max(...validValues);
    if (ratio && chart.request.yAxis?.max === undefined && dataMax > 0 && dataMax <= 55) {
      min = 0;
      max = Math.min(100, Math.max(15, Math.ceil((dataMax * 1.28) / 5) * 5));
    } else if (!ratio && chart.request.yAxis?.min === undefined && dataMin > 0 && dataMin > dataMax * 0.25 && dataMax > dataMin) {
      const span = dataMax - dataMin;
      const stepBase = span > 150 ? 50 : span > 60 ? 20 : span > 20 ? 10 : 5;
      const paddedMin = Math.max(0, Math.floor((dataMin - span * 0.16) / stepBase) * stepBase);
      const paddedMax = Math.ceil((dataMax + span * 0.14) / stepBase) * stepBase;
      if (paddedMax > paddedMin) {
        min = paddedMin;
        max = paddedMax;
      }
    }
  }
  const unit = commercialUnitLabel(chart.yUnit, english);
  const showAllLabels = groups.length <= 2 && validValues.length <= 16 && categories.length <= 6;
  const showEndpointLabels = !showAllLabels && groups.length <= 5 && categories.length <= 8;
  return {
    animation: false, color: SERIES_PALETTE, textStyle,
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      backgroundColor: '#FFFFFF',
      borderColor: '#D6E2EA',
      textStyle: { ...textStyle, color: '#142A3D' },
      formatter: params => {
        const items = Array.isArray(params) ? params : [params];
        const axisLabel = (items[0] as { axisValueLabel?: string; name?: string } | undefined)?.axisValueLabel
          ?? (items[0] as { name?: string } | undefined)?.name ?? '';
        const lines = items.map(entry => {
          const seriesIndex = (entry as { seriesIndex?: number }).seriesIndex;
          const group = typeof seriesIndex === 'number' ? groups[seriesIndex] : undefined;
          const displayName = typeof seriesIndex === 'number' ? displayLabels[seriesIndex] : String((entry as { seriesName?: string }).seriesName ?? '');
          const point = group ? byGroup.get(group.key)?.get(axisLabel) : undefined;
          if (!point || point.state !== 'valid') {
            return `${displayName}  ${point?.yText === '未查询' ? english ? 'Not queried' : '未查询' : '—'}`;
          }
          return `${displayName}  ${valueWithUnit(point.yText, point.y, chart.yUnit, english)}`;
        });
        return [axisLabel, ...lines].filter(Boolean).join('\n');
      },
    },
    legend: groups.length > 1 ? { type: 'scroll', top: 4, left: 8, right: 8, icon: 'circle', itemWidth: 9, itemHeight: 9, itemGap: 18, textStyle: { ...textStyle, color: '#2E4759' } } : undefined,
    grid: { top: groups.length > 1 ? 66 : 38, right: 26, bottom: 26, left: 16, outerBoundsMode: 'same' },
    xAxis: { type: 'category', data: categories, boundaryGap: categories.length <= 5, axisTick: { show: false },
      axisLine: { lineStyle: { color: '#CBD7E0' } }, axisLabel: { ...textStyle, color: '#455D6E', hideOverlap: true } },
    yAxis: { type: 'value', min, max, name: ratio ? undefined : unit, nameTextStyle: { ...textStyle, color: '#617787', align: 'left', padding: [0, 0, 4, 0] },
      axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { ...textStyle, color: '#5A7080', formatter: valueTick(chart.yUnit, english, [min ?? null, max ?? null]) },
      splitLine: { lineStyle: { color: '#E6EEF3', type: 'dashed' } } },
    series: groups.map((group, index) => {
      const points = byGroup.get(group.key)!;
      const seriesColor = SERIES_PALETTE[index % SERIES_PALETTE.length];
      const validIndices = categories
        .map((cat, idx) => (points.get(cat)?.state === 'valid' && points.get(cat)?.y !== null ? idx : -1))
        .filter(idx => idx >= 0);
      const firstIdx = validIndices[0];
      const lastIdx = validIndices[validIndices.length - 1];
      return {
        name: displayLabels[index], type: 'line', connectNulls: false,
        symbol: 'circle', symbolSize: 7.5,
        lineStyle: { width: 2.5 },
        itemStyle: { color: seriesColor, borderColor: '#FFFFFF', borderWidth: 1.8 },
        labelLayout: { hideOverlap: true },
        label: showAllLabels || showEndpointLabels ? {
          show: true, position: 'top', distance: 6, fontSize: 11.5, fontWeight: 600, color: '#274052',
          formatter: params => {
            if (showEndpointLabels && params.dataIndex !== firstIdx && params.dataIndex !== lastIdx) return '';
            const cat = categories[params.dataIndex];
            const point = cat ? points.get(cat) : undefined;
            if (!point || point.state !== 'valid' || point.y === null) return '';
            return ratio ? `${Number(point.y.toFixed(1))}%` : Number(point.y.toFixed(1)).toString();
          },
        } : undefined,
        data: categories.map(category => {
          const point = points.get(category);
          return point?.state === 'valid' ? point.y : null;
        }),
      };
    }),
  };
}

export function buildOption(chart: ResultChart, width: number, textStyle: ChartText, token: ChartToken, english = false): EChartsOption {
  if (chart.kind === 'bar') return barOptions(chart, width, textStyle, token, english);
  if (chart.kind === 'histogram') return histogramOptions(chart, width, textStyle, token, english);
  if (chart.kind === 'scatter') return scatterOptions(chart, width, textStyle, token, english);
  return trendOptions(chart, textStyle, token, english);
}
