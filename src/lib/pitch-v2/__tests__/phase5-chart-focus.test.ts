// @vitest-environment node
import JSZip from 'jszip';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { SaxesParser } from 'saxes';
import { describe, expect, it } from 'vitest';
import { exportPitchV2Pptx } from '../export-pptx';
// These assertions inspect the PDF-lib painter's raw graphics operators.
import { drawPitchPdf } from '../export-pdf';
import { applyDataPresentation } from '../refine-data';
import { pitchThemes } from '../themes';
import type { PitchChart, PitchDeck, PitchSlide } from '../types';

const palette = pitchThemes['colliers-official'];
const color = (value: string) => value.slice(1);
const categories = ['第一季度', '第二季度'];
const primary = { name: '验收批次', values: [12, 18] };
const secondary = { name: '复核批次', values: [5, 7] };
const chartPage = (id: string, chart: PitchChart): Extract<PitchSlide, { kind: 'chart-insight' }> => ({
  id, kind: 'chart-insight', variant: 'wide-chart', title: '季度交付复核',
  insights: [{ heading: '核对安排', body: '复核交付记录' }], chart,
});

async function exportCharts(chart: PitchChart) {
  const deck: PitchDeck = { title: '交付复核', themeId: 'colliers-official', slides: [
    chartPage('legacy-bar', { type: 'bar', unit: '件', categories, series: [primary] }),
    chartPage('target-chart', chart),
  ] };
  const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck), { checkCRC32: true });
  const result = [];
  for (let slide = 1; slide <= deck.slides.length; slide++) {
    const rel = await zip.file(`ppt/slides/_rels/slide${slide}.xml.rels`)!.async('string');
    const target = rel.match(/Target="\/(ppt\/charts\/chart\d+\.xml)"/)?.[1];
    const chartXml = await zip.file(target!)!.async('string');
    expect(() => new SaxesParser({ xmlns: true }).write(chartXml).close()).not.toThrow();
    result.push(chartXml);
  }
  return result;
}

function pointColors(xml: string) {
  return [...xml.matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)].map(([, series]) =>
    [...series.matchAll(/<c:dPt>\s*<c:idx val="(\d+)"\/>[\s\S]*?<a:srgbClr val="([A-Fa-f0-9]+)"\/>[\s\S]*?<\/c:dPt>/g)]
      .map(([, index, value]) => [Number(index), value]));
}

describe('native chart category highlights', () => {
  it.each([1, 2])('moves the highlight in a horizontal chart with %i series without changing the chart data', async count => {
    const chart: PitchChart = { type: 'horizontal-bar', unit: '件', categories, series: [primary, secondary].slice(0, count) };
    const [legacy0, first] = await exportCharts({ ...chart, focusIndex: 0 });
    const [legacy1, second] = await exportCharts({ ...chart, focusIndex: 1 });
    const [, normal] = await exportCharts(chart);

    expect(pointColors(first)[0]).toEqual([[0, color(palette.accent)], [1, color(palette.ink)]]);
    expect(pointColors(second)[0]).toEqual([[0, color(palette.ink)], [1, color(palette.accent)]]);
    expect(pointColors(second).slice(1)).toEqual(count === 2 ? [[]] : []);
    expect(pointColors(normal)).toEqual(Array.from({ length: count }, () => []));
    expect(legacy0).toBe(legacy1);
    expect(pointColors(legacy0)).toEqual([[]]);

    const caches = (xml: string) => xml.match(/<c:(?:numCache|strCache)>[\s\S]*?<\/c:(?:numCache|strCache)>/g);
    expect(caches(first)).toEqual(caches(normal));
    expect(caches(second)).toEqual(caches(normal));
  });

  it('moves the highlight in native column charts with two series and preserves the second series', async () => {
    const chart: PitchChart = { type: 'bar', unit: '件', categories, series: [primary, secondary] };
    const [, first] = await exportCharts({ ...chart, focusIndex: 0 });
    const [, second] = await exportCharts({ ...chart, focusIndex: 1 });
    const [, normal] = await exportCharts(chart);
    expect(pointColors(first)).toEqual([[[0, color(palette.accent)], [1, color(palette.ink)]], []]);
    expect(pointColors(second)).toEqual([[[0, color(palette.ink)], [1, color(palette.accent)]], []]);
    expect(pointColors(normal)).toEqual([[], []]);
  });

  it('moves the accent to the second column in the rendered PDF', async () => {
    const accent = palette.accent.slice(1).match(/../g)!.map(value => parseInt(value, 16) / 255);
    async function accentOffset(focusIndex?: number) {
      const deck: PitchDeck = { title: '交付复核', themeId: 'colliers-official', slides: [
        chartPage('columns', { type: 'bar', unit: '件', categories, series: [primary], focusIndex }),
      ] };
      const pdf = await PDFDocument.load(await drawPitchPdf(deck));
      const contents = pdf.getPage(0).node.Contents();
      const text = (contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : []).map(ref => {
        const stream = pdf.context.lookup(ref);
        return stream instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(stream).decode()) : '';
      }).join('\n');
      return [...text.matchAll(/^([\d.]+) ([\d.]+) ([\d.]+) rg\n(?:[^\n]+\n){0,3}?1 0 0 1 ([\d.]+) [\d.]+ cm$/gm)]
        .filter(match => accent.every((channel, index) => Math.abs(channel - Number(match[index + 1])) < 1e-6))
        .map(match => Number(match[4]));
    }
    const first = await accentOffset(0);
    const second = await accentOffset(1);
    // Without a category selection the primary series and its legend use the theme accent.
    const primarySeries = await accentOffset();
    expect(primarySeries).toHaveLength(3);
    expect(primarySeries).toEqual(expect.arrayContaining([...first, ...second]));
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first[0]).toBeLessThan(second[0]);
  });

  it.each(['stacked-bar', 'combo', 'donut'] as const)('uses the shared category colors for %s', async type => {
    const chart: PitchChart = { type, categories, unit: '件', series: type === 'donut' ? [primary] : [primary, secondary],
      ...(type === 'combo' && { secondaryUnit: '批' }) };
    const [, first] = await exportCharts({ ...chart, focusIndex: 0 });
    const [, second] = await exportCharts({ ...chart, focusIndex: 1 });
    const muted = type === 'donut' ? palette.ink : palette.chart[2];
    const focused = type === 'donut' ? palette.accent : palette.ink;
    expect(pointColors(second)[0]).toEqual([[0, color(muted)], [1, color(focused)]]);
    expect(pointColors(first)[0]).not.toEqual(pointColors(second)[0]);
    if (type === 'stacked-bar') expect(pointColors(second)[1]).toEqual([[0, color(palette.line)], [1, color(palette.chart[1])]]);
    if (type === 'combo') expect(pointColors(second)[1]).toEqual([]);
  });

  it.each(['line', 'waterfall'] as const)('rejects a category focus the %s renderer cannot display', type => {
    const slide = chartPage('chart', type === 'waterfall' ? {
      type, unit: '件', categories: ['起始', '新增', '合计'], series: [{ ...primary, values: [12, 6, 18] }],
    } : { type, unit: '件', categories, series: [primary] });
    expect(applyDataPresentation(slide, { recommendedIndex: 1 }, () => true)).toBeUndefined();
  });
});
