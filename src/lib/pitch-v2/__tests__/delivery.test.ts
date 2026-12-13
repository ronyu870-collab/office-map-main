// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { deliveryAction, deliveryComparison, deliveryDimension, deliveryScore, inspectPitchBeforeSend, inspectPitchDelivery } from '../executive-critic';
import { exportPitchV2Pptx } from '../export-pptx';
import { exportPitchV2Pdf } from '../export-pdf';
import { pitchPhotos } from '../media-catalog';
import { pitchDeckSchema, type PitchChart, type PitchDeck, type PitchSlide } from '../types';
import { pitchGeometryRisks } from '../visual-audit';
import { layoutPitchPage } from '../themes';
import { createPitchPreset } from '../sample-deck';

const series = { name: '本期', values: [18, 27, 32, 48] };
const prior = { name: '上期', values: [12, 18, 25, 31] };
const categories = ['华北', '华东', '华南', '西南'];
const base = { categories, series: [series], unit: '件' };
const charts: [string, PitchChart][] = [
  ['西南交付量领先', { ...base, type: 'bar' }],
  ['四个区域的交付均有增长', { ...base, type: 'line', series: [series, prior] }],
  ['新签订单稳步回升', { ...base, type: 'area', categories: ['Q1', 'Q2', 'Q3', 'Q4'] }],
  ['交付与在建项目同步增长', { ...base, type: 'stacked-bar', series: [series, { ...prior, name: '在建' }] }],
  ['华东本期交付 27 件', { ...base, type: 'horizontal-bar', focusIndex: 1 }],
  ['区域增量由西南带动', { ...base, type: 'horizontal-bar', changes: { name: '新增', unit: '件', values: [6,9,7,17] } }],
  ['西南贡献超过三分之一', { ...base, type: 'donut' }],
  ['签约量与转化率同步提升', { ...base, type: 'combo', secondaryUnit: '%', series: [series, { ...prior, name: '转化率' }] }],
  ['调整后交付量增至 48 件', { type: 'waterfall', categories: ['期初', '新增', '延期', '期末'], unit: '件',
    series: [{ name: '交付', values: [40, 12, -4, 48] }] }],
  ['四个区域的交付能力均增强', { ...base, type: 'radar', series: [series, prior] }],
  ['项目规模与交付量', { ...base, type: 'bubble', xAxis: { ...prior, unit: '人', name: '团队' }, size: { ...series, unit: '万元', name: '投入' } }],
  ['团队人数与交付量同向变化', { ...base, type: 'scatter', xAxis: { ...prior, unit: '人', name: '团队' } }],
];
const chartSlides = charts.map(([title, chart], i): PitchSlide => ({
  id: 'chart-' + i, title, chart, kind: 'chart-insight', variant: 'wide-chart',
  insights: [{ heading: '统计口径', body: '以当季签收记录为准。' }], sourceNote: '示例数据',
  speakerNotes: '核对签收记录。'.repeat(40) + '记录结束',
}));
const album: PitchDeck = { title: '办公空间考察', themeId: 'warm-atelier', slides: [
  { id: 'cover', kind: 'cover', variant: 'editorial-split', image: pitchPhotos.dawn, title: '办公空间考察', recommendation: '先看通勤，再看空间适配度' },
  ...(['three-up-cards', 'featured-plus-two'] as const).map((variant, i): PitchSlide => ({
    id: 'album-' + i, kind: 'property-gallery', title: ['优先考察交通便利的核心区', '比较大堂与办公区的衔接'][i], variant,
    properties: (i ? [pitchPhotos.colliersLobby, pitchPhotos.colliersWoodMetal, pitchPhotos.colliersAtrium] :
      [pitchPhotos.cbd, pitchPhotos.wangjing, pitchPhotos.lize]).map((image, j) => ({
        name: (i ? ['会客空间','室内细节','中庭采光'] : ['国贸','望京','丽泽'])[j], image,
        facts: [{ label: '面积', value: [3200,3500,3900][j] + ' ㎡' }, { label: '可容纳', value: [180,200,240][j] + ' 人' }],
      })), sourceNote: '示例数据',
  })),
] };
const proposals: [string, PitchDeck][] = [
  ['charts', { title: '区域交付复盘', themeId: 'swiss-slate', scenario: 'general-document', slides: chartSlides }],
  ['bilingual', createPitchPreset('law-firm', 'bilingual').deck], ['album', album],
];

it.each(proposals)('逐页核验交付文件 %s', async (name, deck) => {
  pitchDeckSchema.parse(deck);
  const issues = deck.slides.flatMap((slide, i) => pitchGeometryRisks(deck, slide, i).map(message => [i + 1, message]));
  const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
  const directory = process.env.PITCH_DELIVERY_OUTPUT;
  if (directory) await Promise.all([writeFile(join(directory, name + '.pptx'), pptx), writeFile(join(directory, name + '.pdf'), pdf)]);
  const zip = await JSZip.loadAsync(pptx, { checkCRC32: true });
  const manifest = await zip.file('[Content_Types].xml')!.async('string');
  expect(await zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels')!.async('string')).toContain('../theme/theme2.xml');
  expect(await zip.file('ppt/theme/theme2.xml')!.async('string')).toEqual(await zip.file('ppt/theme/theme1.xml')!.async('string'));
  for (const [, path] of manifest.matchAll(/<Override PartName="\/([^"]+)"/g)) expect(zip.file(path), path).toBeTruthy();
  for (const part of zip.file(/^ppt\/charts\/chart\d+\.xml$/)) {
    const xml = await part.async('string');
    expect(xml).not.toMatch(/<c:lineChart>(?!\s*<c:grouping\b)/);
    for (const [line] of xml.matchAll(/<c:lineChart>[\s\S]*?<\/c:lineChart>/g)) {
      expect(line).not.toContain('invertIfNegative');
      for (const [series] of line.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)) {
        if (series.includes('<c:marker>') && series.includes('<c:dLbls>'))
          expect(series.indexOf('<c:marker>')).toBeLessThan(series.indexOf('<c:dLbls>'));
      }
    }
  }
  const pages = (await PDFDocument.load(pdf)).getPages();
  expect(pages).toHaveLength(deck.slides.length);
  for (const [i, page] of pages.entries()) {
    expect(page.getWidth() / page.getHeight()).toBeCloseTo(16 / 9);
    const xml = await zip.file(`ppt/slides/slide${i + 1}.xml`)!.async('string');
    const images = layoutPitchPage(deck, deck.slides[i], i).marks.filter(mark => mark.kind === 'image');
    expect(xml.match(/<p:pic>/g) ?? []).toHaveLength(images.length);
    if (name === 'charts') {
      expect(xml).toMatch(/<c:chart |<p:grpSp>/);
      const notes = await zip.file(`ppt/notesSlides/notesSlide${i + 1}.xml`)!.async('string');
      expect(notes).toContain('记录结束');
    }
  }
  expect(issues).toEqual([]);
}, 90000);

it('五维评分定位权重、原稿、瀑布终点、隐私及图片风险，忽略内部口播', () => {
  const deck: PitchDeck = { title: '交付', scenario: 'general-document', themeId: 'pine-editorial', slides: [
    { kind: 'decision-matrix', id: 'matrix', title: '按成本决策', conclusion: '复核权重', variant: 'weighted-bars',
      matrix: { dimensions: [{ label: '成本', weight: 90 }], options: [{ name: '甲', scores: [8] }, { name: '乙', scores: [9] }] } },
    { kind: 'freeform', id: 'copy', variant: 'photo-notes', title: '交付 3500 万元', sections: [{ heading: '检查', body: '保密底价 321 万元' }] },
    { ...chartSlides[8], speakerNotes: '内部口播，底价 257 万元' },
  ] };
  const review = inspectPitchDelivery(deck, inspectPitchBeforeSend(deck), undefined, '交付 3400 万元');
  expect(deliveryScore(review.issues).groups).toHaveLength(5);
  expect(deliveryScore(review.issues).score).toBeLessThan(100);
  expect(review.issues.filter(issue => deliveryDimension(issue) === 'privacy').map(issue => issue.slideId)).toEqual(['copy']);
  expect(review.issues.map(issue => issue.id)).toEqual(expect.arrayContaining(['delivery:weights:matrix', 'delivery:source:copy', 'delivery:photo:copy']));
  const last = deck.slides[2];
  if (last.kind !== 'chart-insight') throw new Error();
  last.chart = { ...last.chart, series: [{ name: '交付', values: [40,12,-4,48.2] }] };
  expect(inspectPitchDelivery(deck, inspectPitchBeforeSend(deck)).issues.some(issue => issue.id.includes(':bridge:'))).toBe(true);
});

it('对客副本在渲染前去除讲稿，拒绝可见底价和来源绑定，原稿仍保留讲稿', async () => {
  const { prepareClientFile, renderDownload } = await import('../download');
  const note = '仅用于内部复盘的口播 834725';
  const slide = { ...chartSlides[0], speakerNotes: note };
  const deck: PitchDeck = { title: '交付分析', themeId: 'swiss-slate', slides: [slide] };
  const client = prepareClientFile(deck);
  expect(client?.slides[0]).not.toHaveProperty('speakerNotes');
  expect(prepareClientFile({ ...deck, slides: [{ ...slide, title: '保密底价 727292' }] })).toBeUndefined();
  expect(prepareClientFile({ ...deck, restrictedSource: true })).toBeUndefined();
  expect(deck.slides[0].speakerNotes).toBe(note);
  const response = await renderDownload(client!, 'pptx');
  expect(response.status).toBe(200);
  const zip = await JSZip.loadAsync(await response.arrayBuffer(), { checkCRC32: true });
  for (const entry of zip.file(/\.(?:xml|rels)$/)) {
    expect(await entry.async('string')).not.toMatch(/834725|内部复盘|TargetMode="External"/);
  }
  const pdf = await renderDownload(client!, 'pdf');
  const doc = await PDFDocument.load(await pdf.arrayBuffer());
  expect(doc.getPageCount()).toBe(1);
  expect(doc.getTitle()).not.toContain('834725');
});

it('优化对照按同一口径计分，保留锁页并为数字冲突提供具体核验方式', () => {
  const deck: PitchDeck = { title: '变动复核', themeId: 'swiss-slate', slides: [{ ...chartSlides[8], locked: true }] };
  const slide = deck.slides[0];
  if (slide.kind !== 'chart-insight') throw new Error('chart expected');
  const input: PitchDeck = { ...deck, slides: [{ ...slide, chart: { ...slide.chart, series: [{ name: '交付', values: [40, 12, -4, 47] }] } }] };
  const report = inspectPitchDelivery(input, inspectPitchBeforeSend(input));
  const mismatch = report.issues.find(i => i.id.startsWith('delivery:bridge:'));
  expect(deliveryAction(mismatch!)[0]).toBe('核对起终值');
  expect(mismatch?.repair).toBe(false);
  const summary = deliveryComparison(input, input);
  expect(summary.protectedCount).toBe(1);
  expect(summary.after).toEqual(summary.before);
  expect(summary.after.manual).toBeGreaterThan(0);
});
