// @vitest-environment node
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import JSZip from 'jszip';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { computeLeaseCostModel, confirmedDailyRent, DAYS_PER_RENT_MONTH } from '../cost-model';
import { drawPitchPdf, exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx, preparePitchExportImage, preparePitchImageMark } from '../export-pptx';
import { createSampleSiteSelectionDeck } from '../sample-deck';
import { layoutPitchPage, resolveSpotlightVariant } from '../themes';
import { pitchDeckSchema, pitchSlideSchema, pitchThemeIds, pitchVariants, type LeaseCostCandidate } from '../types';
import { auditPitchDeck, autoFixPitchDeck } from '../visual-audit';
import { matchPitchPhoto, pitchMediaCatalog, pitchPhotos } from '../media-catalog';
import { readdir } from 'node:fs/promises';

const assumptions = { areaSqm: 100, termMonths: 25.5, fitOutPerSqm: 2000, depositMonths: 3 };
const candidate: LeaseCostCandidate = {
  buildingName: '正大中心', submarket: 'CBD', quoteRentPerSqmDay: 8,
  managementFeePerSqmMonth: 30, rentFreeMonths: 13.5, annualEscalationPct: 10,
};
const costSlide = () => {
  const slide = createSampleSiteSelectionDeck().slides.find(slide => slide.kind === 'cost-model');
  if (!slide) throw new Error('缺少成本页');
  return slide;
};
function rawStream(value: unknown): PDFRawStream {
  if (!(value instanceof PDFRawStream)) throw new Error('缺少 PDF 流对象');
  return value;
}
const streamText = (value: unknown) => Buffer.from(decodePDFRawStream(rawStream(value)).decode()).toString('ascii');

describe('租赁成本', () => {
  it('正式月报价只换算一次，单位未经同季填报核实则不作为业主报价', () => {
    expect(confirmedDailyRent(550, 550)! * DAYS_PER_RENT_MONTH).toBeCloseTo(550, 10);
    expect(confirmedDailyRent(18, 550)).toBeNull();
    expect(confirmedDailyRent(18)).toBeNull();
    expect(confirmedDailyRent(null, 550)).toBeNull();
  });

  it('以租约周年递增，支持跨年免租、部分月份、装修覆盖和独立押金', () => {
    const baseRent = 100 * 8 * (365 / 12);
    const { rows: [row], summary } = computeLeaseCostModel(assumptions, [{ ...candidate, fitOutPerSqm: 0 }]);
    const totalRent = baseRent * (10.5 * 1.1 + 1.5 * 1.1 ** 2);
    expect(row.billableMonths).toBe(12);
    expect(row.totalRent).toBeCloseTo(totalRent);
    expect(row.totalManagementFee).toBe(76_500);
    expect(row.recurringCost).toBeCloseTo(totalRent + 76_500);
    expect(row.fitOutCost).toBe(0);
    expect(row.totalCost).toBeCloseTo(row.recurringCost);
    expect(row.monthlyAverageCost).toBeCloseTo(row.totalCost / 25.5);
    expect(row.effectiveRentPerSqmDay).toBeCloseTo(totalRent / (100 * 25.5 * DAYS_PER_RENT_MONTH));
    expect(row.estimatedDeposit).toBeCloseTo(baseRent * 3);
    expect(summary).toMatchObject({ lowestCostBuilding: candidate.buildingName, candidateCount: 1, spreadWan: 0 });
  });

  it('实时响应面积、免租、递增并以复算后的金额重新排序', () => {
    const start = { ...assumptions, termMonths: 36 };
    const a = { ...candidate, rentFreeMonths: 0, annualEscalationPct: 0 };
    const b = { ...a, buildingName: '财富金融中心', quoteRentPerSqmDay: 7.5 };
    const baseline = computeLeaseCostModel(start, [a, b]);
    expect(baseline.rows.map(row => row.buildingName)).toEqual([b.buildingName, a.buildingName]);
    expect(baseline.rows[0].fitOutCost).toBe(200_000);
    expect(baseline.rows[1].differenceToLowestWan).toBeCloseTo(100 * .5 * 365 * 3 / 10_000);
    const enlarged = computeLeaseCostModel({ ...start, areaSqm: 200 }, [a, b]);
    expect(enlarged.summary.spreadWan).toBeCloseTo(2 * baseline.summary.spreadWan);
    expect(enlarged.rows[0].totalCost).toBeCloseTo(2 * baseline.rows[0].totalCost);
    const freed = computeLeaseCostModel(start, [{ ...a, rentFreeMonths: 4 }, b]);
    expect(freed.rows[0].buildingName).toBe(a.buildingName);
    expect(freed.rows.map(row => row.rank)).toEqual([1, 2]);
    expect(freed.rows[0].totalRent).toBeCloseTo(100 * 8 * DAYS_PER_RENT_MONTH * 32);
    const escalated = computeLeaseCostModel(start, [{ ...a, rentFreeMonths: 4, annualEscalationPct: 12 }, b]);
    expect(escalated.rows[0].buildingName).toBe(b.buildingName);
    const [free] = computeLeaseCostModel(start, [{ ...a, rentFreeMonths: 40 }]).rows;
    expect(free).toMatchObject({ billableMonths: 0, totalRent: 0, totalManagementFee: 108_000 });
    expect(computeLeaseCostModel(start, []).summary.lowestTotalCost).toBeNull();
  });
});

describe('北京选址样板', () => {
  it('十套视觉配色与三张代表页', () => {
    expect(pitchThemeIds).toEqual([
      'colliers-official', 'warm-atelier', 'pine-editorial', 'obsidian-bronze', 'swiss-slate',
      'executive-navy', 'modern-slate', 'architectural-stone', 'colliers-ink', 'warm-editorial',
    ]);
    const sample = createSampleSiteSelectionDeck();
    expect(sample.themeId).toBe('warm-atelier');
    expect(sample.slides.slice(0, 3).map(({ variant }) => variant)).toEqual(['atelier-editorial', 'board-brief', 'side-by-side']);
    expect(auditPitchDeck(sample)).toEqual([]);
  });

  it.each(pitchThemeIds)('支持 %s 与每页的全部版式', (themeId) => {
    const sample = createSampleSiteSelectionDeck();
    const deck = { ...sample, themeId };
    expect(pitchDeckSchema.parse(deck).slides).toHaveLength(19);
    expect(new Set(deck.slides.map(({ kind }) => kind)).size).toBe(18);
    deck.slides.forEach((slide, index) => {
      for (const variant of pitchVariants[slide.kind]) {
        const page = pitchSlideSchema.parse({ ...slide, variant });
        const layout = layoutPitchPage(deck, page, index);
        expect(layout.marks.some(mark => mark.kind === 'text' && mark.text === page.title)).toBe(true);
        if (page.kind === 'spotlight' && !page.image) {
          expect(resolveSpotlightVariant(page)).toBe('data-only');
          expect(layout.marks.some(mark => mark.kind === 'image')).toBe(false);
        }
        if (page.kind === 'cover' && page.variant === 'full-bleed-hero') {
          expect(layout.marks.filter(mark => mark.kind === 'image' && !mark.logo)).toMatchObject([{ shade: expect.any(String) }]);
          expect(layout.marks.some(mark => mark.kind === 'surface' && mark.opacity !== undefined)).toBe(false);
        }
        if (page.kind === 'cost-model' && page.variant === 'executive-ledger') {
          expect(layout.marks.find(mark => mark.kind === 'table')?.columns[1].label).toBe('经常性\n万元');
        }
        if (page.kind === 'comparison' || page.kind === 'cost-model') {
          expect(layout.marks.some(mark => mark.kind === 'table')).toBe(true);
        }
      }
    });
  });

  it('拒绝分类与数值数目无法对应的图表', () => {
    const slide = createSampleSiteSelectionDeck().slides.find(slide => slide.kind === 'chart-insight');
    if (!slide) throw new Error('缺少市场页');
    slide.chart.series[0].values.pop();
    expect(pitchSlideSchema.safeParse(slide).success).toBe(false);
  });

  it('双楼画册缺照片时显示文字，失效图片仍告警，执行摘要可修正长小数', () => {
    const { slides: [cover, summary, showcase], ...sample } = createSampleSiteSelectionDeck();
    if (cover.kind !== 'cover' || summary.kind !== 'executive-summary' || showcase.kind !== 'dual-showcase') {
      throw new Error('样稿前三页不匹配');
    }
    expect(pitchSlideSchema.safeParse({ ...summary, metrics: summary.metrics.slice(0, 1) }).success).toBe(false);
    expect(pitchSlideSchema.safeParse({ ...showcase, properties: [] }).success).toBe(false);
    expect(pitchSlideSchema.safeParse({ ...showcase, properties: showcase.properties.slice(0, 1) }).success).toBe(true);
    expect(pitchSlideSchema.safeParse({ ...showcase, properties: [...showcase.properties, showcase.properties[0]] }).success).toBe(false);
    summary.metrics[0].value = '1500.12345 ㎡';
    showcase.properties[0].image = undefined;
    const deck = { ...sample, slides: [cover, summary, showcase] };
    expect(auditPitchDeck(deck)).toEqual(expect.arrayContaining([
      expect.objectContaining({ slideId: summary.id, kind: 'long-decimal', autoFixable: true }),
    ]));
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'missing-photo')).toEqual([]);
    const broken = { ...showcase, properties: showcase.properties.map((row, index) =>
      index ? row : { ...row, image: pitchPhotos.lobby }) };
    expect(auditPitchDeck({ ...deck, slides: [broken] }, new Set([pitchPhotos.lobby.src]))).toContainEqual(
      expect.objectContaining({ slideId: showcase.id, kind: 'missing-photo', autoFixable: false }),
    );
    expect(autoFixPitchDeck(deck).deck.slides[1]).toMatchObject({ metrics: [{ ...summary.metrics[0], value: '1500.12 ㎡' }, ...summary.metrics.slice(1)] });
  });
});

describe('原生导出', () => {
  it('横向裁切保留上、下焦点，并覆盖全部 19 张商业图库与 22 张高力官方图库', async () => {
    const files = (await readdir('public/pitch-studio')).filter(name => name.endsWith('.webp')).sort();
    const brandFiles = (await readdir('public/brand/colliers')).filter(name => name.endsWith('.jpg')).sort();
    expect(pitchMediaCatalog.map(photo => photo.src.split('/').at(-1)).sort()).toEqual([...files, ...brandFiles].sort());
    expect(files).toHaveLength(19);
    expect(brandFiles).toHaveLength(22);
    expect(matchPitchPhoto({ scenario: 'quarterly-brief', use: 'cover' })).toBe(pitchPhotos.twilight);
    expect(matchPitchPhoto({ use: 'market', submarket: '望京-酒仙桥' })).toBe(pitchPhotos.wangjing);
    expect(matchPitchPhoto({ use: 'market', submarket: '丽泽' })).toBe(pitchPhotos.lize);
    expect(matchPitchPhoto({ topic: '金融总部' })).toBe(pitchPhotos.finance);
    expect(matchPitchPhoto({ topic: '制药研发' })).toBe(pitchPhotos.lifeScience);
    expect(matchPitchPhoto({ topic: '律所接待', authorized: pitchPhotos.lobby })).toBe(pitchPhotos.lobby);

    const pixels = Buffer.alloc(24 * 72 * 3);
    for (let i = 0; i < 24 * 72; i++) pixels[3 * i + Math.floor(i / (24 * 24))] = 255;
    const png = await sharp(pixels, { raw: { width: 24, height: 72, channels: 3 } }).png().toBuffer();
    const media = { src: `data:image/png;base64,${png.toString('base64')}`, alt: '裁切测试' };
    for (const [channel, position] of (['top', 'center', 'bottom'] as const).entries()) {
      const rendered = await preparePitchExportImage({ ...media, position }, { x: 0, y: 0, w: 12, h: 12 }, '#FFFFFF');
      const result = await sharp(rendered.data).raw().toBuffer();
      const center = (12 * 24 + 12) * 3;
      expect(result[center + channel]).toBeGreaterThan(230);
      expect(result[center + (channel + 1) % 3]).toBeLessThan(25);
    }
  });

  it('PPTX 保留 19 页、可编辑封面文字、原生图表及表格', async () => {
    const deck = createSampleSiteSelectionDeck();
    const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
    const slides = zip.file(/^ppt\/slides\/slide\d+\.xml$/);
    expect(slides).toHaveLength(19);
    const read = (name: string) => {
      const file = zip.file(name);
      if (!file) throw new Error(`包内缺少 ${name}`);
      return file.async('string');
    };
    expect(await read('ppt/presentation.xml')).toContain('cx="12192000" cy="6858000"');
    const cover = await read('ppt/slides/slide1.xml');
    expect(cover).toMatch(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?<a:t>国际律所北京<\/a:t>/);
    expect(cover).toContain('<p:pic>');
    expect(cover.replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/g, '')).not.toContain('<a:alpha');
    const summary = await read('ppt/slides/slide2.xml');
    expect(summary).toMatch(/typeface="Arial"/);
    expect(summary).toMatch(/typeface="Microsoft YaHei"/);
    expect(summary).toContain('推进路线');
    expect(summary).toContain('三年总成本对比');
    expect(summary).toContain('<p:sp>');
    const showcase = await read('ppt/slides/slide3.xml');
    expect(showcase.match(/<p:pic>/g)).toHaveLength(3);
    expect(showcase).toContain('首选推进');
    expect(showcase).toContain('年均成本差');
    expect(showcase).toContain('algn="r"');
    const comparison = await read('ppt/slides/slide10.xml');
    expect(comparison).toContain('<a:tbl>');
    expect(comparison).toContain('业主免租态度');
    expect(comparison).toContain('现场看房体感');
    expect(comparison).toContain('首选推荐');
    expect(comparison).toContain('algn="r"');
    expect(await read('ppt/slides/slide5.xml')).toContain('<c:chart');
    const costs = await read('ppt/slides/slide11.xml');
    expect(costs).toContain('<a:tbl>');
    expect(costs).toContain('<a:t>经常性</a:t>');
    expect(costs).toContain('<c:chart');

    const charts = zip.file(/^ppt\/charts\/chart\d+\.xml$/);
    expect(charts).toHaveLength(4);
    const workbooks = zip.file(/^ppt\/embeddings\/[^/]+\.xlsx$/);
    expect(workbooks).toHaveLength(4);
    const worksheets = await Promise.all(workbooks.map(async (part) => {
      const embedded = await JSZip.loadAsync(await part.async('uint8array'));
      const sharedStrings = await embedded.file('xl/sharedStrings.xml')?.async('string');
      return { sharedStrings, data: await embedded.file('xl/worksheets/sheet1.xml')?.async('string') };
    }));
    expect(worksheets.some(({ data, sharedStrings }) => data?.includes('<v>237.6</v>') && sharedStrings?.includes('望京—酒仙桥'))).toBe(true);
    const sample = costSlide();
    const cheapest = computeLeaseCostModel(sample.assumptions, sample.candidates).rows[0];
    expect(worksheets.some(({ data, sharedStrings }) => data?.includes(`<v>${cheapest.recurringCost / 10_000}</v>`) && sharedStrings?.includes(cheapest.buildingName))).toBe(true);
    for (const part of charts) {
      expect(await part.async('string')).toContain('<c:externalData');
      const relationships = await read(part.name.replace('/charts/', '/charts/_rels/') + '.rels');
      expect(relationships).toMatch(/Target="\.\.\/embeddings\/[^"]+\.xlsx"/);
    }
  });

  it('PDF 19 页均有文字对象，中文字体带 TrueType 子集和 Unicode 映射，图表页保留矢量路径', async () => {
    const bytes = await drawPitchPdf(createSampleSiteSelectionDeck());
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(19);
    for (const [i, page] of document.getPages().entries()) {
      expect(page.getSize()).toEqual({ width: 960, height: 540 });
      const fonts = page.node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
      expect(fonts?.keys().length).toBeGreaterThan(0);
      const font = fonts!.lookup(fonts!.keys()[0], PDFDict);
      const unicode = font.lookup(PDFName.of('ToUnicode'));
      expect(streamText(unicode)).toMatch(/<6B63>/i); // 正
      const descendants = font.lookup(PDFName.of('DescendantFonts'), PDFArray);
      const descriptor = descendants.lookup(0, PDFDict).lookup(PDFName.of('FontDescriptor'), PDFDict);
      const subset = rawStream(descriptor.lookup(PDFName.of('FontFile2')));
      expect(subset.getContentsSize()).toBeGreaterThan(1000);
      expect(subset.getContentsSize()).toBeLessThan(1_000_000);
      const contents = page.node.lookup(PDFName.of('Contents'), PDFArray);
      const body = contents.asArray().map(part => streamText(document.context.lookup(part))).join('\n');
      expect(body).toMatch(/BT\s[\s\S]*<[\dA-F]+> Tj[\s\S]*ET/i);
      if ([4, 8, 9, 10, 11].includes(i)) {
        expect(body.match(/\d l\s/g)?.length).toBeGreaterThan(4);
        expect(body).not.toMatch(/\/\S+ Do/);
      }
    }
  });

  it.each([['存量园区改造', 'NotoSerifSC'], ['珺园改造', 'NotoSansSC']])('衬线标题按整段字形覆盖选择嵌入字体 %s', async (title, expected) => {
    const deck = createSampleSiteSelectionDeck();
    deck.themeId = 'warm-atelier';
    const cover = { ...deck.slides[0], title };
    expect(layoutPitchPage(deck, cover, 0).marks).toContainEqual(expect.objectContaining({ kind: 'text', text: title, serif: true }));
    const doc = await PDFDocument.load(await drawPitchPdf({ ...deck, slides: [cover] }));
    const fonts = doc.getPage(0).node.Resources()!.lookup(PDFName.of('Font'), PDFDict);
    const faces = fonts.keys().map(key => fonts.lookup(key, PDFDict));
    const titleFace = faces.find(face => {
      const map = streamText(face.lookup(PDFName.of('ToUnicode'))).toLowerCase();
      return Array.from(title).every(c => map.includes(`<${c.codePointAt(0)!.toString(16)}>`));
    });
    expect(titleFace?.lookup(PDFName.of('BaseFont'))?.toString()).toContain(expected);
  });

  it.each([
    ['warm-atelier', 'NotoSerifSC', 'private/pitch-fonts/NotoSerifSC-Pitch.ttf'],
    ['colliers-official', 'NotoSansSC', 'private/chart-fonts/NotoSansSC-PdfRegular.ttf'],
  ] as const)('单页 PDF 的 %s 短字体子集保留完整中文轮廓，并嵌入合法 data URL 图片', async (themeId, face, source) => {
    const deck = createSampleSiteSelectionDeck();
    deck.themeId = themeId;
    const cover = deck.slides[0];
    if (cover.kind !== 'cover' || !cover.image) throw new Error('缺少封面图片');
    const png = await sharp({ create: { width: 10, height: 6, channels: 3, background: '#45718e' } }).png().toBuffer();
    cover.image.src = `data:image/png;base64,${png.toString('base64')}`;
    cover.image.fit = 'contain';
    const document = await PDFDocument.load(await drawPitchPdf({ ...deck, slides: [cover] }));
    const resources = document.getPage(0).node.Resources()!;
    const images = resources.lookup(PDFName.of('XObject'), PDFDict);
    // The official cover also embeds the Colliers logo.
    expect(images.keys()).toHaveLength(themeId === 'colliers-official' ? 2 : 1);
    const layout = layoutPitchPage(deck, cover, 0);
    const photo = layout.marks.find(mark => mark.kind === 'image' && !mark.logo);
    if (photo?.kind !== 'image') throw new Error('未找到封面图框');
    const expected = await preparePitchImageMark(photo, layout);
    if (!expected) throw new Error('封面图处理失败');
    expect(images.keys().some(key => Buffer.from(rawStream(images.lookup(key)).contents).equals(expected.data))).toBe(true);
    const fonts = resources.lookup(PDFName.of('Font'), PDFDict);
    const font = fonts.keys().map(key => fonts.lookup(key, PDFDict)).find(candidate =>
      candidate.lookup(PDFName.of('BaseFont'))?.toString().includes(face));
    if (!font) throw new Error(`缺少嵌入字体 ${face}`);
    const unicode = streamText(font.lookup(PDFName.of('ToUnicode')));
    const descendants = font.lookup(PDFName.of('DescendantFonts'), PDFArray);
    const descriptor = descendants.lookup(0, PDFDict).lookup(PDFName.of('FontDescriptor'), PDFDict);
    const embedded = fontkit.create(decodePDFRawStream(rawStream(descriptor.lookup(PDFName.of('FontFile2')))).decode());
    const original = fontkit.create(await readFile(source));
    for (const char of '北京办公室升级选址') {
      const code = char.codePointAt(0)!;
      const match = new RegExp(`<([\\da-f]+)> <${code.toString(16)}>`, 'i').exec(unicode);
      expect(match).not.toBeNull();
      const glyph = embedded.getGlyph(parseInt(match![1], 16));
      expect(glyph.path.toSVG()).toBe(original.glyphForCodePoint(code).path.toSVG());
    }
  });

  it('拒绝原始及编码后的图片路径穿越', async () => {
    const deck = createSampleSiteSelectionDeck();
    const cover = deck.slides[0];
    if (cover.kind !== 'cover' || !cover.image) throw new Error('缺少封面图片');
    cover.image.src = '/%2e%2e/private/chart-fonts/NotoSansSC-PdfRegular.ttf';
    await expect(exportPitchV2Pdf({ ...deck, slides: [cover] })).rejects.toThrow('图片路径必须位于 public 目录下');
    cover.image.src = '../private/chart-fonts/NotoSansSC-PdfRegular.ttf';
    await expect(exportPitchV2Pptx({ ...deck, slides: [cover] })).rejects.toThrow('图片路径必须位于 public 目录下');
  });
});
