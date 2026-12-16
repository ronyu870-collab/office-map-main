// @vitest-environment node
import JSZip from 'jszip';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { contiguousFloors, layoutCommercialGraphic } from '../commercial-graphics';
import { syncDeckWithCandidates } from '../deck-sync';
import { isPitchClientLogo } from '../client-logo';
import { editPlainPitchText, emphasizePitchSelection, pitchTextRuns, plainPitchText, simplifyPitchSelection } from '../emphasis';
// These assertions inspect the PDF-lib painter's raw graphics operators.
import { drawPitchPdf } from '../export-pdf';
import { exportPitchV2Pptx, preparePitchExportImage } from '../export-pptx';
import { copyPitchPages, movePitchPage, removePitchPages } from '../page-order';
import { dragPitchPhoto, pitchCoverWindow, pitchPhotoFocus } from '../photo-framing';
import { presentationDeckSchema, presentationFromDeck } from '../presentation';
import { createSampleSiteSelectionDeck } from '../sample-deck';
import { layoutPitchPage, pitchHeroBrand, pitchThemes } from '../themes';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from '../types';
import { auditPitchDeck, autoFixPitchDeck, splitPitchDeckPage } from '../visual-audit';

const sample = createSampleSiteSelectionDeck();
const base = { title: '测试提案', themeId: 'warm-editorial' } as const;
const logoBuffer = (format: 'png' | 'jpeg' | 'webp', width = 120) => sharp({
  create: { width, height: 40, channels: 4, background: '#81643a7f' },
}).toFormat(format).toBuffer();
const dataUrl = (buffer: Buffer, format: string) => `data:image/${format};base64,${buffer.toString('base64')}`;
const bullets = (points: { heading: string; body: string }[]): PitchSlide => ({
  kind: 'key-points', id: 'points', title: '选址要点', variant: 'structured-grid', points,
});

function pdfContent(document: PDFDocument, page: number) {
  const contents = document.getPage(page).node.Contents();
  if (!(contents instanceof PDFArray)) throw new Error('PDF 内容流未生成');
  return contents.asArray().map(ref => {
    const stream = document.context.lookup(ref);
    if (!(stream instanceof PDFRawStream)) throw new Error('缺少 PDF 原生流');
    return Buffer.from(decodePDFRawStream(stream).decode()).toString();
  }).join('\n');
}

describe('图片连续焦点', () => {
  it('映射旧焦点并依据真实溢出空间拖动，两个轴在极限夹紧', () => {
    expect((['top', 'center', 'bottom'] as const).map(position => pitchPhotoFocus({ position }).y)).toEqual([0, 50, 100]);
    expect(pitchPhotoFocus({ position: 'bottom', focalX: 13, focalY: 0 })).toEqual({ x: 13, y: 0 });
    expect(dragPitchPhoto({ x: 50, y: 50 }, { x: -30, y: 100 }, { x: -60, y: 0 })).toEqual({ x: 100, y: 50 });
    expect(dragPitchPhoto({ x: 50, y: 50 }, { x: 1, y: 4 }, { x: 0, y: -37 })).toEqual({ x: 50, y: 39.19 });
    expect(pitchCoverWindow({ width: 400, height: 100 }, { width: 100, height: 100 }, { x: 27, y: 93 }).crop.left).toBe(81);
  });

  it.each(['x', 'y'] as const)('Sharp 的 %s 轴焦点与 CSS 溢出比例一致', async axis => {
    const width = axis === 'x' ? 120 : 40;
    const height = axis === 'y' ? 120 : 40;
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        pixels.fill(2 * (axis === 'x' ? x : y), (y * width + x) * 3, (y * width + x) * 3 + 3);
      }
    }
    const source = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
    const focus = axis === 'x' ? { focalX: 31.25, focalY: 90 } : { focalX: 5, focalY: 62.5 };
    const result = await preparePitchExportImage({ ...focus, src: dataUrl(source, 'png'), alt: '渐变坐标' }, { x: 0, y: 0, w: 20, h: 20 }, '#ffffff');
    const rendered = await sharp(result.data).raw().toBuffer({ resolveWithObject: true });
    expect([rendered.info.width, rendered.info.height]).toEqual([40, 40]);
    expect(Math.abs(rendered.data[0] - (axis === 'x' ? 50 : 100))).toBeLessThanOrEqual(2);
    if (axis === 'y') {
      for (const [position, pixel] of [['top', 0], ['bottom', 160]] as const) {
        const legacy = await preparePitchExportImage({ position, src: dataUrl(source, 'png'), alt: '渐变坐标' },
          { x: 0, y: 0, w: 20, h: 20 }, '#ffffff');
        const legacyPixels = await sharp(legacy.data).raw().toBuffer();
        expect(Math.abs(legacyPixels[0] - pixel)).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe('目录和拆页', () => {
  it('跨行移动、按原序复制、保留一页且只删除选中页', () => {
    const pages = sample.slides.slice(0, 8);
    const moved = movePitchPage(pages, pages[0].id, pages[6].id, true);
    expect(moved[6]).toBe(pages[0]);
    const copied = copyPitchPages(moved, new Map([[pages[0].id, 'copy-late'], [pages[2].id, 'copy-early']]));
    expect(copied.map(page => page.id)).toEqual([
      pages[1].id, pages[2].id, 'copy-early', ...pages.slice(3, 7).map(page => page.id), pages[0].id, 'copy-late', pages[7].id,
    ]);
    expect(copied[2]).toEqual({ ...pages[2], id: 'copy-early' });
    expect(removePitchPages(copied, new Set(['copy-early', 'copy-late']))).toEqual(moved);
    expect(removePitchPages(moved, new Set(moved.map(page => page.id)))).toBe(moved);
  });

  it('均衡保留全部正文、图片、版型和备注，续页标识冲突时仍确定', () => {
    const sections = Array.from({ length: 4 }, (_, i) => ({ heading: `要点 ${i}`, body: '保留正文'.repeat(i + 18) }));
    const slide = { kind: 'freeform', id: 'dense', title: '核心需求', variant: 'photo-notes', sections, speakerNotes: '备注',
      images: [{ src: '/pitch-studio/cover-cbd-dawn.webp', alt: '实景', focalX: 63.5 }] } as const;
    const original: PitchDeck = { ...base, slides: [{ ...slide, images: [...slide.images] }, bullets(sections), { ...bullets(sections), id: 'dense-cont' }] };
    const result = splitPitchDeckPage(original, 'dense');
    expect(splitPitchDeckPage(original, 'dense')).toEqual(result);
    const [first, second] = pitchDeckSchema.parse(result).slides;
    expect(first).toMatchObject({ id: 'dense', variant: slide.variant, images: slide.images, speakerNotes: '备注' });
    expect(second).toMatchObject({ id: 'dense-cont-2', title: '核心需求（续）', variant: slide.variant, images: slide.images });
    if (first.kind !== 'freeform' || second.kind !== 'freeform') throw new Error('版型变化');
    expect([...first.sections, ...second.sections]).toEqual(sections);
    expect(second.speakerNotes).toBeUndefined();
  });

  it('小数和单位只有安全句界时才允许拆分，两页保留全文和强调', () => {
    const cover = sample.slides.find(slide => slide.kind === 'cover')!;
    const amount = '3.25 元/平方米';
    for (const agreement of [amount, '3.25元/平方米', '3.25 sq. m']) {
      const body = `**${'核查要点'.repeat(20)}，计价为${agreement}${'完整交付条款'.repeat(20)}**`;
      const deck = { ...base, slides: [{ ...cover, recommendation: body }] };
      expect(splitPitchDeckPage(deck, cover.id)).toBe(deck);
      expect(autoFixPitchDeck(deck).fixes).toEqual([]);
    }
    const first = `应先核对${'办公区与配套面积'.repeat(10)}。`;
    const second = `日租金为${amount}，${'请先核对租赁合同'.repeat(10)}。`;
    const deck = { ...base, slides: [{ ...cover, recommendation: `**${first}${second}**` }] };
    const [left, right] = splitPitchDeckPage(deck, cover.id).slides;
    expect(left).toMatchObject({ recommendation: `**${first}**` });
    expect(right).toMatchObject({ recommendation: `**${second}**` });
  });

  it('单因标题过长或正文拆后未改善时，不提供拆页或宣称自动修复', () => {
    const page = bullets([{ heading: '依据', body: '核对物业费' }, { heading: '下一步', body: '安排看楼' }]);
    const deck = { ...base, slides: [{ ...page, title: '超长主标题'.repeat(70) }] };
    expect(auditPitchDeck(deck)).toEqual([expect.objectContaining({ kind: 'text-overflow', autoFixable: false })]);
    expect(splitPitchDeckPage(deck, page.id)).toBe(deck);
    expect(autoFixPitchDeck(deck).fixes).toEqual([]);
    expect(splitPitchDeckPage({ ...base, slides: [page] }, page.id).slides).toEqual([page]);
  });

  it('对比表只拆维度，候选同步保留每页全部楼宇及手填资料', async () => {
    const building = ['楼宇甲', '楼宇乙', '楼宇丙', '楼宇丁'];
    const comparison: PitchSlide = {
      id: 'table', title: '推荐对比', kind: 'comparison', variant: 'matrix-table',
      columns: ['a', 'b', 'c', 'd', 'e'].map(key => ({ key, label: key })),
      options: building.map((name, i) => ({
        name, values: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(key => [key, `${i}${key}${'核验现场条件'.repeat(5)}`])),
      })),
    };
    const table = splitPitchDeckPage({ ...base, slides: [comparison] }, comparison.id);
    const [left, right] = pitchDeckSchema.parse(table).slides;
    if (left.kind !== 'comparison' || right?.kind !== 'comparison') throw new Error('表格版型变化');
    expect([...left.columns, ...right.columns]).toEqual(comparison.columns);
    expect(left.options.map((option, index) => ({ ...option.values, ...right.options[index].values }))).toEqual(comparison.options.map(option => option.values));
    const names = [...building.slice(0, 3), '楼宇戊'];
    const refreshed = (await syncDeckWithCandidates(table, names.map((name, i) => ({ id: String(i), name, submarket: 'CBD' })))).deck;
    for (const [index, page] of refreshed.slides.entries()) {
      const prior = [left, right][index];
      expect(page).toMatchObject({ columns: prior.columns, options: [...prior.options.slice(0, 3), { name: '楼宇戊', values: {} }] });
    }
  });

  it('画廊与单楼精讲事实项保留原分组，精讲仅拆分核验正文', () => {
    const gallery: PitchSlide = {
      id: 'gallery', title: '看楼画廊', kind: 'property-gallery', variant: 'three-up-cards',
      properties: Array.from({ length: 4 }, (_, i) => ({
        name: `楼宇 ${i}`, facts: [{ label: '配置', value: '现场配置'.repeat(36) }, { label: '租金', value: '3.25' }],
      })),
    };
    const scope = { ...base, slides: [gallery] };
    expect(auditPitchDeck(scope)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'text-overflow' })]));
    expect(splitPitchDeckPage(scope, gallery.id)).toBe(scope);
    const spotlight: PitchSlide = {
      id: 'spot', title: '候选一', kind: 'spotlight', variant: 'data-only', buildingName: '楼宇甲',
      facts: Array.from({ length: 6 }, (_, i) => ({ label: `参数 ${i}`, value: '待核对' })),
      highlights: [{ heading: '动线', body: '安保与动线细则'.repeat(27) }, { heading: '交付', body: '原件与交付标准'.repeat(27) }],
    };
    const pages = splitPitchDeckPage({ ...base, slides: [spotlight] }, spotlight.id).slides;
    expect(pages).toHaveLength(2);
    expect(pages).toEqual(spotlight.highlights.map((highlight, i) => expect.objectContaining({
      id: i ? 'spot-cont' : 'spot', facts: spotlight.facts, highlights: [highlight],
    })));
  });

  it('可租连片计算读取可见楼层名，拆页避开连片且保留面积', () => {
    const floors = Array.from({ length: 10 }, (_, i) => ({ label: `${25 - i}层`, area: 1000, status: 'leased' as const }));
    const eligible = floors.map((floor, i) => i === 4 ? { label: '**21**层', area: 1100, status: 'available' as const }
      : i === 5 ? { label: '20层', area: 1000, status: 'target' as const } : floor);
    const stacking: PitchSlide = { id: 'stack', title: '楼层分布', kind: 'stacking-plan', variant: 'vertical', floors: eligible, specs: [] };
    expect(contiguousFloors(eligible)).toEqual({ label: '20–21 层', area: 2100 });
    const deck = { ...base, slides: [stacking] };
    const pages = splitPitchDeckPage(deck, stacking.id).slides;
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({ floors: eligible.slice(0, 6) });
    expect(pages[1]).toMatchObject({ floors: eligible.slice(6) });
    const layouts = pages.map((page, i) => layoutPitchPage(deck, page, i));
    expect(layouts[0].marks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'text', text: expect.stringContaining('20–21 层') }),
      expect.objectContaining({ kind: 'text', text: '2,100 ㎡' }),
    ]));
    const uninterrupted = { ...deck, slides: [{ ...stacking, floors: eligible.map(floor => ({ ...floor, status: 'available' as const })) }] };
    expect(splitPitchDeckPage(uninterrupted, stacking.id)).toBe(uninterrupted);
  });
});

describe('强调和联名的导出边界', () => {
  it('划选格式切换，局部编辑保留其它强调，精简保留数字和事实', () => {
    const decorated = emphasizePitchSelection('建议推进中海广场', 4, 8);
    expect(decorated).toBe('建议推进**中海广场**');
    expect(emphasizePitchSelection(decorated, 4, 8)).toBe('建议推进中海广场');
    expect(editPlainPitchText(decorated, '优先推进中海广场')).toBe('优先推进**中海广场**');
    expect(simplifyPitchSelection('值得注意的是，需要进行评估 12 个月免租')).toBe('需要进行评估 12 个月免租');
    const qualifying = '免租优惠在某种程度上部分抵消上涨，初步估算约 3.25 元/平方米。';
    expect(simplifyPitchSelection(`综上所述，${qualifying}众所周知，交付仍需确认。`)).toBe(`${qualifying}交付仍需确认。`);
    expect(simplifyPitchSelection('总体而言，成本在一定程度上下降')).toBe('总体而言，成本在一定程度上下降');
  });

  it('换楼后按封面可见摘要匹配，保留留存楼名与其他强调', async () => {
    const cover = sample.slides.find(slide => slide.kind === 'cover')!;
    const recommendations = [
      '**本轮核验 旧楼一、留存楼、旧楼二。**\n**保留判断**',
      '**本轮核验** 旧楼一、**留存楼**、旧楼二。\n**保留判断**',
      '本轮核验旧楼一、**留存楼**、旧楼二。',
    ];
    const candidates = ['替换楼一', '留存楼', '替换楼二'].map((name, i) => ({ id: String(i), name, submarket: 'CBD' }));
    const refreshed = (await syncDeckWithCandidates({ ...base, slides: recommendations.map((recommendation, i) => ({
      ...cover, id: `cover-${i}`, recommendation,
    })) }, candidates)).deck;
    expect(refreshed.slides).toMatchObject([
      { recommendation: '**本轮核验 替换楼一、留存楼、替换楼二。**\n**保留判断**' },
      { recommendation: '**本轮核验** 替换楼一、**留存楼**、替换楼二。\n**保留判断**' },
      { recommendation: '本轮核验替换楼一、**留存楼**、替换楼二。' },
    ]);
  });

  it('区位与定位图标签用可见文字决定占位尺寸', () => {
    const location = sample.slides.find(slide => slide.kind === 'location-schematic')!;
    const box = { x: 0, y: 0, w: 552, h: 378 };
    const colors = layoutPitchPage(sample, location, 0);
    const firstPoint = location.properties[0];
    const station = location.routes[0].points.find(point => point.station)!;
    const emphasized = { ...location, properties: location.properties.map(point => ({ ...point, name: `**${point.name}**` })),
      routes: location.routes.map(route => ({ ...route, points: route.points.map(point =>
        point.station ? { ...point, station: `**${point.station}**` } : point) })) };
    const original = layoutCommercialGraphic(location, box, colors);
    const styled = layoutCommercialGraphic(emphasized, box, colors);
    for (const label of [firstPoint.name, station.station]) {
      const mark = original.find(mark => mark.kind === 'text' && mark.text === label);
      expect(styled.find(mark => mark.kind === 'text' && plainPitchText(mark.text) === label)).toEqual({ ...mark, text: `**${label}**` });
    }
  });

  it('限制三种安全位图、大小、签名和尺寸', async () => {
    for (const format of ['png', 'jpeg', 'webp'] as const) {
      expect(isPitchClientLogo(dataUrl(await logoBuffer(format), format))).toBe(true);
    }
    expect(isPitchClientLogo(dataUrl(await logoBuffer('png', 769), 'png'))).toBe(false);
    expect(isPitchClientLogo(dataUrl(await logoBuffer('webp'), 'png'))).toBe(false);
    expect(isPitchClientLogo(dataUrl(Buffer.from('<svg onload="alert(1)" />'), 'svg+xml'))).toBe(false);
    expect(isPitchClientLogo(dataUrl(Buffer.alloc(256 * 1024 + 1), 'png'))).toBe(false);
    expect(isPitchClientLogo(dataUrl(await logoBuffer('png'), 'png') + '==')).toBe(false);
  });

  it('全幅封面只在品牌区加底托，跨行行动标题在 PDF 和 PPTX 中保留强调', async () => {
    const cover = sample.slides.find(slide => slide.kind === 'cover')!;
    const executive = sample.slides.find(slide => slide.kind === 'executive-summary')!;
    const whiteLogo = await sharp({ create: { width: 60, height: 22, channels: 4, background: '#ffffff' } })
      .extend({ top: 8, right: 8, bottom: 8, left: 8, background: '#00000000' }).png().toBuffer();
    const sky = await sharp({ create: { width: 160, height: 90, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const heading = '务必核对电梯分流与客户到访并确认免租交付';
    const deck: PitchDeck = { ...base, clientLogo: { src: dataUrl(whiteLogo, 'png'), alt: '浅色标志' },
      slides: [
        { ...cover, variant: 'full-bleed-hero', image: { src: dataUrl(sky, 'png'), alt: '浅色天空' } },
        { ...executive, actions: [{ heading: `**${heading}**`, body: '安排现场核验' }] },
      ],
    };
    const scene = presentationDeckSchema.parse(presentationFromDeck(deck));
    const marks = scene.slides[0].marks;
    const photoIndex = marks.findIndex(mark => mark.kind === 'image' && !mark.logo);
    const backingIndex = marks.findIndex(mark => mark.kind === 'surface' && mark.color === pitchHeroBrand.canvas);
    const brand = marks.find(mark => mark.kind === 'text' && mark.text === '高力国际');
    const logoIndex = marks.findIndex(mark => mark.kind === 'image' && mark.logo === 'outlined');
    const backing = marks[backingIndex];
    expect(backingIndex).toBeGreaterThan(photoIndex);
    expect(logoIndex).toBeGreaterThan(backingIndex);
    expect(brand).toMatchObject({ color: pitchHeroBrand.ink });
    expect(backing).toMatchObject({ box: { x: 38, y: 22, w: 213, h: 41 } });

    const action = scene.slides[1].marks.find(mark => mark.kind === 'text' && plainPitchText(mark.text).replaceAll('\n', '') === heading);
    if (action?.kind !== 'text') throw new Error('缺少跨行行动标题');
    const lines = action.text.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines.every(line => pitchTextRuns(line).every(run => run.emphasis))).toBe(true);

    const [pptx, pdf] = await Promise.all([
      exportPitchV2Pptx(deck).then(bytes => JSZip.loadAsync(bytes)),
      drawPitchPdf(deck).then(bytes => PDFDocument.load(bytes)),
    ]);
    const coverXml = await pptx.file('ppt/slides/slide1.xml')!.async('string');
    expect(coverXml).toContain('FAF8F4');
    expect(coverXml).toContain('浅色标志');
    const summaryXml = await pptx.file('ppt/slides/slide2.xml')!.async('string');
    expect(summaryXml).not.toContain('**');
    lines.forEach(line => expect(summaryXml).toContain(`<a:t>${plainPitchText(line)}</a:t>`));
    expect(pdfContent(pdf, 0)).toMatch(/1 0 0 1 38 477 cm[\s\S]{0,80}213 41 l/);
    const accent = pitchThemes[deck.themeId].accent.slice(1);
    const rgb = accent.match(/../g)!.map(channel => Number.parseInt(channel, 16) / 255).join(' ');
    expect(pdfContent(pdf, 1).split(`${rgb} RG`).length - 1).toBeGreaterThanOrEqual(2);
    const logoFile = pptx.file(/^ppt\/media\/.*\.png$/i)[0];
    const pixels = await sharp(await logoFile.async('nodebuffer')).ensureAlpha().raw().toBuffer();
    const hasDarkOutline = pixels.some((channel, index) => index % 4 === 0 && channel === 21 && pixels[index + 1] === 22 && pixels[index + 3] > 0);
    expect(hasDarkOutline).toBe(true);
  }, 15_000);

  it('PPTX 写入主题色、粗体及透明联名，PDF 写入着色描边和位图，演示保留焦点', async () => {
    const cover = sample.slides[0];
    if (cover.kind !== 'cover' || !cover.image) throw new Error('缺少封面');
    const logo = { src: dataUrl(await logoBuffer('png'), 'png'), alt: '客户联名测试' };
    const deck: PitchDeck = {
      ...base, title: '**测试**提案', clientLogo: logo,
      slides: [
        { ...cover, image: { ...cover.image, focalX: 21.25, focalY: 77.5 }, speakerNotes: '讲稿 **重点**' },
        bullets([{ heading: '下一步', body: '建议 **优先推进** 中海广场' }]),
      ],
    };
    const scene = presentationDeckSchema.parse(presentationFromDeck(deck));
    expect(scene.title).toBe('测试提案');
    expect(scene.slides[0].marks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'image', media: expect.objectContaining({ focalX: 21.25, focalY: 77.5 }) }),
      expect.objectContaining({ kind: 'image', logo: true, media: expect.objectContaining(logo) }),
    ]));
    const invalid = structuredClone(scene);
    const image = invalid.slides[0].marks.find(mark => mark.kind === 'image' && mark.logo);
    if (image?.kind === 'image') image.media.src = '/private.svg';
    expect(presentationDeckSchema.safeParse(invalid).success).toBe(false);

    const [pptx, pdf] = await Promise.all([
      exportPitchV2Pptx(deck).then(bytes => JSZip.loadAsync(bytes)),
      drawPitchPdf(deck).then(bytes => PDFDocument.load(bytes)),
    ]);
    const xml = await pptx.file('ppt/slides/slide2.xml')!.async('string');
    const emphasis = xml.match(/<a:r>(?:(?!<\/a:r>)[\s\S])*?<a:t>优先推进<\/a:t><\/a:r>/)?.[0];
    const accent = pitchThemes[deck.themeId].accent.slice(1).toUpperCase();
    expect(emphasis).toMatch(/b="1"/);
    expect(emphasis?.toUpperCase()).toContain(accent);
    expect(xml).not.toContain('**');
    expect(await pptx.file('ppt/notesSlides/notesSlide1.xml')!.async('string')).not.toContain('**');
    expect(pptx.file(/^ppt\/media\/.*\.png$/i)).toHaveLength(1);
    expect(await pptx.file('ppt/slides/slide1.xml')!.async('string')).toContain('客户联名测试');
    const page = pdf.getPage(0);
    const images = page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    expect(images?.keys()).toHaveLength(2);
    expect(images?.keys().some(key => {
      const image = images.lookup(key);
      return image instanceof PDFRawStream && image.dict.has(PDFName.of('SMask'));
    })).toBe(true);
    const content = pdfContent(pdf, 1);
    const rgb = accent.match(/../g)!.map(channel => Number.parseInt(channel, 16) / 255);
    expect(content).toContain(rgb.join(' ') + ' RG');
    expect(content).toContain('2 Tr');
  }, 15_000);
});
