import { describe, expect, it } from 'vitest';
import { studioChartOptions } from '@/src/components/pitch-v2/StudioChart';
import { publicationView } from '@/src/lib/quarterly-research/readingView';
import { layoutChartGraphic } from '../commercial-graphics';
import { buildQuarterlyFallbackTable, projectQuarterlyChart, validateQuarterlyProjection, type QuarterlyProjection } from '../quarterly-chart';
import { layoutPitchPage, pitchGenericMatrix } from '../themes';
import { pitchChartSchema, pitchSlideSchema } from '../types';

const areas = ['CBD', '东城商务区', '金融街', '燕莎', '中关村', '望京-酒仙桥', '亚奥', '丽泽'];
const source: QuarterlyProjection = {
  edition: '2026Q3', view: publicationView('current-supply'), title: '北京当季供需', sourceLabel: '2026Q3:P09/S09',
  chart: { chartType: 'column', categories: ['2026Q3'], series: [
    { name: '新增供应', unit: '万㎡', values: [56.9] }, { name: '净吸纳量', unit: '万㎡', values: [15.1] },
  ] },
};
const scatter: QuarterlyProjection = { ...source, view: publicationView('scatter', { area: '金融街', peer: 'CBD' }),
  title: '八个子市场租金与空置率', chart: { chartType: 'scatter', categories: areas,
    xAxis: { label: '净有效租金', unit: '元/㎡/月', values: [200, 250, 351.1, 213, 230, 199, 190, 151] },
    emphasis: { kind: 'target', category: 2 },
    series: [{ name: '空置率', unit: '%', values: [10, 11, 8.4, 12, 13, 15, 14, 29.1] }] } };

describe('新版季报单图', () => {
  it('保留分组、单位和系列，横条与散点准确定位到选中区域', () => {
    for (const project of [projectQuarterlyChart, buildQuarterlyFallbackTable]) {
      const result = project({ ...source, sourceLabel: '2026Q3:P09/S09、2026Q3:P12/S12、2026Q2:S9' });
      expect(result.sourceNote).toContain('高力国际《北京写字楼市场研究报告》 · 2026-Q3 · 本季新增供应与净吸纳量');
      expect(JSON.stringify(result)).not.toMatch(/20\d{2}Q[1-4][:：]|P\d+\/S\d+/i);
    }
    const slide = projectQuarterlyChart(source);
    expect(slide).toMatchObject({ kind: 'chart-insight', provenance: 'unverified',
      chart: { type: 'bar', unit: '万㎡', stacked: false, categories: ['2026Q3'],
        series: [{ name: '新增供应', values: [56.9] }, { name: '净吸纳量', values: [15.1] }] } });
    const bar = projectQuarterlyChart({ ...scatter, view: publicationView('vacancy', { area: '金融街' }),
      chart: { ...scatter.chart, chartType: 'bar', xAxis: undefined } });
    expect(bar).toMatchObject({ chart: { type: 'horizontal-bar', unit: '%', focusIndex: 2 } });
    const plot = projectQuarterlyChart(scatter);
    if (plot.kind !== 'chart-insight') throw new Error('scatter missing');
    expect(plot.chart).toMatchObject({ type: 'scatter', categories: areas, unit: '%', focusIndex: 2,
      xAxis: { name: '净有效租金', unit: '元/㎡/月', values: scatter.chart.xAxis!.values } });
    expect(pitchChartSchema.safeParse(plot.chart).success).toBe(true);
    const live = studioChartOptions(plot.chart);
    const focus = { dataIndex: 2 };
    const other = { dataIndex: 0 };
    const liveSeries = live.series[0];
    if (!('symbolSize' in liveSeries) || typeof liveSeries.symbolSize !== 'function' || !liveSeries.itemStyle) {
      throw new Error('missing interactive scatter style');
    }
    expect(liveSeries.itemStyle.color(focus)).not.toBe(liveSeries.itemStyle.color(other));
    expect(liveSeries.symbolSize(null, focus)).toBeGreaterThan(liveSeries.symbolSize(null, other));
    expect(liveSeries.label.formatter({ ...focus, value: [] })).toBe('金融街');
    expect(liveSeries.label.formatter({ ...other, value: [] })).toBe('');
    expect(live).toMatchObject({ xAxis: { name: '净有效租金（元/㎡/月）' }, yAxis: { name: '空置率（%）' } });
    if (bar.kind !== 'chart-insight') throw new Error('rank missing');
    expect(studioChartOptions(bar.chart)).toMatchObject({ yAxis: { inverse: true, axisLabel: { interval: 0 } } });
    const page = layoutPitchPage({ title: plot.title, themeId: 'pine-editorial', slides: [plot] }, plot, 0);
    const chart = page.marks.find(mark => mark.kind === 'chart')!;
    const marks = layoutChartGraphic(chart.chart, chart.box, page);
    const keys = marks.filter(mark => mark.kind === 'text').filter(mark => /^\d  /.test(mark.text));
    expect(keys).toHaveLength(8);
    expect(keys.filter(mark => mark.bold)).toEqual([expect.objectContaining({ text: '3  金融街', color: page.palette.accent })]);
    expect(keys.filter(mark => mark.color === page.palette.accent)).toHaveLength(1);
  });

  it('同口径连续三季才能连线，缺季度、两期和混合单位改为整表', () => {
    const continuous: QuarterlyProjection = { ...source, view: publicationView('rent-vacancy'),
      title: '全市季度空置率', chart: { chartType: 'line', categories: ['2026Q1', '2026Q2', '2026Q3'],
        series: [{ name: '空置率', unit: '%', values: [18.5, 17.5, 19.8] }] } };
    expect(projectQuarterlyChart(continuous)).toMatchObject({ chart: { type: 'line', unit: '%' } });
    const chart = continuous.chart;
    for (const input of [
      { ...continuous, chart: { ...chart, categories: ['2025Q4', '2026Q2', '2026Q3'] } },
      { ...continuous, chart: { ...chart, categories: ['2026Q2', '2026Q3'], series: [{ ...chart.series[0], values: [17.5, 19.8] }] } },
      { ...continuous, chart: { ...chart, series: [...chart.series, { name: '租金', unit: '元/㎡/月', values: [212.6, 208.2, 199.66] }] } },
    ]) {
      expect(projectQuarterlyChart(input)).toMatchObject({ kind: 'comparison', variant: 'matrix-table' });
      expect(projectQuarterlyChart(input)).toEqual(buildQuarterlyFallbackTable(input));
    }
  });

  it('不把缺值填成零，保留散点横纵两轴，九类行业分栏无截断', () => {
    const input = { ...scatter, chart: { ...scatter.chart, xAxis: { ...scatter.chart.xAxis!,
      values: [0, null, 351.1, 213, 230, 199, 190, 151] } } };
    const table = buildQuarterlyFallbackTable(input);
    expect(projectQuarterlyChart(input)).toEqual(table);
    const { rows } = pitchGenericMatrix(table, '子市场');
    expect(rows[0]).toEqual(['CBD', '0', '10', '中关村', '230', '13']);
    expect(rows[1][1]).toBe('—');
    expect(table.columns.map(col => col.label)).toContain('净有效租金（元/㎡/月）');
    const categories = Array.from({ length: 9 }, (_, i) => '行业' + (i + 1));
    const industry = projectQuarterlyChart({ ...source, view: publicationView('industry'), title: '成交行业',
      note: '按成交面积计算，不含续租', chart: { chartType: 'bar', categories,
        series: [{ name: '成交面积占比', unit: '%', values: [21, 19, 17, 16, 11, 10, 4, 2, 0] }] } });
    expect(pitchSlideSchema.safeParse(industry).success).toBe(true);
    if (industry.kind !== 'comparison') throw new Error('industry table missing');
    const fields = pitchGenericMatrix(industry, '行业').rows.flat();
    expect(fields).toEqual(expect.arrayContaining([...categories, '21', '19', '17', '16', '11', '10', '4', '2', '0']));
  });

  it('图与表均拒绝示意、争议环比、待核预测和不匹配的来源', () => {
    const inputs: QuarterlyProjection[] = [
      { ...source, view: publicationView('supply'), chart: { chartType: 'line', categories:
        Array.from({ length: 29 }, (_, i) => String(2019 + Math.floor(i / 4)) + 'Q' + (i % 4 + 1)),
        series: [{ name: '历史走势', unit: '%', values: Array(29).fill(12) }] } },
      { ...source, title: '示意区域份额' }, { ...source, title: '七区空置率环比排名' },
      { ...scatter, note: '示意' }, { ...scatter, view: publicationView('scatter', { area: 'CBD' }) },
      { ...scatter, chart: { ...scatter.chart, xAxis: undefined } },
      { ...source, view: publicationView('forecast', { scope: 'ab' }), title: '新增供应预测',
        chart: { chartType: 'column', categories: ['2026 年内剩余', '2027 年全年'],
          series: [{ name: '新增供应预测', unit: '万㎡', values: [43, null] }] } },
      { ...source, chart: { ...source.chart, series: [{ name: '供应', unit: '万㎡', values: [NaN] }] } },
    ];
    for (const test of inputs) for (const action of [validateQuarterlyProjection, projectQuarterlyChart, buildQuarterlyFallbackTable])
      expect(() => action(test)).toThrow('PITCH_DATA_UNAVAILABLE');
  });
});
