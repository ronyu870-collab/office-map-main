// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import * as printer from '@/src/lib/pdf/wysiwygPdf';
import sharp from 'sharp';
import { printSharedDeck, pitchPrintPage } from '../print-slides';
import JSZip from 'jszip';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { layoutLimits, safeTextWidth } from '../../shared-intelligence/design/spec';
import { createSampleSiteSelectionDeck } from '../sample-deck';
import { exportPitchV2Pptx } from '../export-pptx';
import { exportPitchV2Pdf } from '../export-pdf';
import { pitchDeckSchema, type PitchSlide } from '../types';
import { layoutPitchPage, pitchThemes } from '../themes';
import { clientExportDeck } from '../export-content';
import { publicClientPitchText } from '../published-copy';
import { clientCopyPlaceholder, colloquialRentFloorClauses, naturalRentFloorClauses } from '@/src/lib/shared-intelligence/delivery/client-copy.fixture';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';

const sample = createSampleSiteSelectionDeck();
const extra: PitchSlide[] = [
  { id: 'agenda', kind: 'agenda', variant: 'narrative-index', title: '选址决策议程',
    items: [{ title: '核对预算', summary: '将租金、免租与装修折算到三年总成本' },
      { title: '比较交付', summary: '逐项确认连层面积、交付标准与改造工期' },
      { title: '安排看房', summary: '首轮看正大中心与财富金融中心，第二轮复核望京方案' }] },
  { id: 'points', kind: 'key-points', variant: 'structured-grid', title: '项目交付计划',
    points: [{ heading: '先核实交付条件', body: '在签约前索取交付清单，逐项确认地面、空调和消防的移交标准。' },
      { heading: '在租期内预留工期', body: '用免租期覆盖装修，另留四周进行联合验收。' },
      { heading: '单列机电改造预算', body: '向三栋楼的物业索取增容和加班空调报价，统一计入总成本。' },
      { heading: '确定迁入顺序', body: '优先验收机房和会议室，再按部门安排工位搬迁。' }] },
  { id: 'waterfall', kind: 'cost-waterfall', variant: 'bridge', title: '首轮调减后仍超预算 50 万元', unit: '万元',
    start: { label: '报价', value: 1000 }, adjustments: [{ label: '调减', value: -50 }], endLabel: '目标', budget: 900,
    actions: [{ heading: '先核实免租条件', body: '请业主书面确认免租期内物业费的收取方式。' },
      { heading: '再核对装修补贴', body: '按实际交付时间倒推装修工期，争取覆盖余下的预算差额。' }] },
  { id: 'closing', kind: 'closing-contact', variant: 'contact', title: '首轮踏勘先看 CBD 两栋楼',
    message: '建议安排同一工作日上午实地比较通勤与大堂等候时间。',
    contacts: [{ label: '第一站', value: '正大中心 · 核对连层面积与交付标准' },
      { label: '第二站', value: '财富金融中心 · 核对改造条件与工期' }] },
];
const slides = Object.keys(layoutLimits).map(kind => [...extra, ...sample.slides].find(s => s.kind === kind)!);
const deck = pitchDeckSchema.parse({ ...sample, slides });
const dir = process.env.PITCH_DELIVERY_OUTPUT;
const slideText = (xml: string) =>
  Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g), match => match[1]).join('').replace(/\s/g, ' ');

it('12 classic layouts preserve native objects and safe typefaces', async () => {
  expect(slides).toHaveLength(12);
  expect(safeTextWidth(100)).toBe(88);
  const bytes = await exportPitchV2Pptx(deck, { edition: 'internal' });
  const zip = await JSZip.loadAsync(bytes);
  if (dir) {
    await writeFile(dir + '/classic.pptx', bytes);
    await writeFile(dir + '/geometry.json', JSON.stringify(slides.map((s, i) => [s.kind, layoutPitchPage(deck, s, i).marks])));
  }
  for (const [i] of slides.entries()) {
    const xml = await zip.file('ppt/slides/slide' + (i + 1) + '.xml')!.async('string');
    expect(xml).not.toContain('wrap="none"');
    for (const [, face] of xml.matchAll(/typeface="([^"]*)"/g)) expect(['Microsoft YaHei', 'Arial', 'Calibri']).toContain(face);
    expect(xml).toContain('<a:t>');
    const boxes: number[][] = [];
    for (const [shape] of xml.matchAll(/<p:(sp|pic|graphicFrame)>[\s\S]*?<\/p:\1>/g)) {
      if (shape.startsWith('<p:sp>') && !shape.includes('<a:t>')) continue;
      const found = /<a:off x="(-?\d+)" y="(-?\d+)"\s*\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\s*\/>/.exec(shape);
      expect(found, slides[i].kind).not.toBeNull();
      const [x, y, w, h] = found!.slice(1).map(n => Number(n) / 12700);
      expect(Math.min(x - 39.6, y - 32.4, 920.4 - x - w, 507.6 - y - h), slides[i].kind).toBeGreaterThanOrEqual(-.01);
      for (const [xx, yy, ww, hh] of boxes) {
        const overlap = Math.min(Math.min(x+w, xx+ww)-Math.max(x, xx), Math.min(y+h, yy+hh)-Math.max(y, yy));
        expect(overlap, JSON.stringify([slides[i].kind,[x,y,w,h],[xx,yy,ww,hh]])).toBeLessThan(.01);
      }
      boxes.push([x,y,w,h]);
    }
    expect(boxes.length).toBeGreaterThan(1);
  }
}, 60000);

it('prints a real sixteen-by-nine page for each slide', async () => {
  const render = vi.spyOn(printer, 'wysiwygPdf');
  const bytes = await exportPitchV2Pdf(deck).finally(() => {
    const html = render.mock.calls.map(([payload]) => payload).join('');
    render.mockRestore();
    expect(html).toContain('@page { size: 13.333in 7.5in; margin: 0; }');
    expect(html).toContain('.plot{line-height:0}.plot>svg{display:block;width:100%;height:100%}');
    expect(html).toMatch(/class="mark plot"[^>]*><svg [^>]*viewBox="0 0 [\d.]+ [\d.]+"/);
    expect(html.includes('<svg')).toBe(true);
    expect(html.includes('data:image/jpeg;base64,')).toBe(true);
    expect(html.includes('<table>')).toBe(true);
  });
  if (dir) await writeFile(dir + '/classic.pdf', bytes);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(12);
  pdf.getPages().forEach(page => expect(page.getSize()).toEqual({ width: 960, height: 540 }));
}, 90000);

it('removes restricted cells and all notes before packaging a client file', async () => {
  const page: PitchSlide = { id: 'compare', kind: 'comparison', variant: 'matrix-table', title: '候选楼宇',
    columns: [{ key: 'ask', label: '报价' }, { key: 'rent', label: '内部底价' }, { key: 'list', label: '受限租户明细' }],
    options: ['甲楼', '乙楼'].map(name => ({ name, values: { ask: 300, rent: 9876543, list: '绝密客户甲' } })),
    speakerNotes: '顾问口播专用 567891' };
  const safe = await JSZip.loadAsync(await exportPitchV2Pptx({ ...deck, slides: [page] }, { edition: 'client' }));
  const xml = (await Promise.all(safe.file(/\.xml$/).map(f => f.async('string')))).join('');
  expect(xml).toContain('报价');
  expect(xml).not.toMatch(/9876543|绝密客户甲|567891|受控不披露|已脱敏|\*{3}|已遮蔽/);
  const internal = await JSZip.loadAsync(await exportPitchV2Pptx({ ...deck, slides: [page] }, { edition: 'internal' }));
  expect(await internal.file('ppt/notesSlides/notesSlide1.xml')!.async('string')).toContain('567891');
});

it.each([...naturalRentFloorClauses, ...colloquialRentFloorClauses, '内部备注：123 元', '业主底价 123 元'])('retains both public quotes when removing a rent floor from the client PPTX (%s)', async clause => {
  const mixed = '挂牌报价 258 元。' + clause.replace(/。$/, '') + '。市场均价 178 元。';
  const publicQuote = '挂牌报价 258 元。市场均价 178 元。';
  const copy: PitchSlide = { id: 'terms', kind: 'freeform', variant: 'two-column-story', title: '选址条款对比',
    subtitle: clause, sourceNote: clause, speakerNotes: clause, sections: [
      { heading: '挂牌和市场', body: '挂牌报价 258 元，市场均价 178 元。' },
      { heading: '顾问备注', body: clause },
      { heading: '报价口径', body: mixed },
    ] };
  const table: PitchSlide = { id: 'buildings', kind: 'comparison', variant: 'matrix-table', title: '候选楼宇',
    columns: [{ key: 'handover', label: '交付' }, { key: 'ask', label: '挂牌报价' }],
    options: [{ name: '北座', values: { handover: '现状', ask: 258 } },
      { name: '西座', values: { handover: mixed, ask: 934 } },
      { name: '甲楼', values: { handover: clause, ask: 350 } }] };
  const input = { ...deck, title: clause, slides: [{ ...copy, id: 'discarded', title: clause }, copy, table] };
  const file = await JSZip.loadAsync(await exportPitchV2Pptx(input, { edition: 'client' }));
  const xml = (await Promise.all(file.file(/\.xml$/).map(page => page.async('string')))).join('');
  expect(xml).toContain('选址条款对比');
  expect(xml).toContain('挂牌报价');
  expect(xml).toContain('市场均价');
  const proseXml = await file.file('ppt/slides/slide1.xml')!.async('string');
  const tableXml = await file.file('ppt/slides/slide2.xml')!.async('string');
  expect(slideText(proseXml)).toContain(publicQuote);
  const renderedRows = Array.from(tableXml.matchAll(/<a:tr\b[^>]*>[\s\S]*?<\/a:tr>/g), match => slideText(match[0]));
  const keptRow = renderedRows.find(row => row.includes('西座'));
  expect(keptRow).toContain(publicQuote);
  expect(keptRow).toContain('934');
  expect(renderedRows.find(row => row.includes('甲楼'))).toContain('350');
  expect(xml).not.toMatch(/(?:123|211)\s*元|最低可接受|不能低于|能接受的最低|顾问备注/);
  expect(slideText(xml)).not.toMatch(/(?:123|211)\s*元|最低可接受|不能低于|能接受的最低/);
  expect(xml).not.toMatch(clientCopyPlaceholder);
});

it('omits internal label and value pairs from the client PPTX', async () => {
  const terms: PitchSlide = { id: 'terms', kind: 'freeform', variant: 'two-column-story', title: '报价与交付',
    subtitle: '数据版本 V2', sections: [
      { heading: '挂牌报价', body: '258 元／平方米／月' },
      { heading: '证据编号 A9218', body: '不应交付的使用说明' },
      { heading: '交付提示', body: '仅管理员可见' },
    ] };
  const cover: PitchSlide = { id: 'cover', kind: 'cover', variant: 'minimal-center', title: '租赁建议',
    recommendation: '先核对交付标准。', meta: [{ label: '数据版本 V2', value: '987612' }] };
  const file = await JSZip.loadAsync(await exportPitchV2Pptx({ ...deck, slides: [
    { ...terms, id: 'admin-only', title: '仅管理员可见' }, cover, terms,
  ] }, { edition: 'client' }));
  const xml = (await Promise.all(file.file(/\.xml$/).map(page => page.async('string')))).join('');
  expect(file.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(2);
  expect(xml).toContain('先核对交付标准');
  expect(xml).toContain('挂牌报价');
  expect(xml).not.toMatch(/数据版本|证据编号|A9218|987612|仅管理员可见|不应交付的使用说明|交付提示|\bV2\b/);
  expect(xml).not.toMatch(clientCopyPlaceholder);
});

it('keeps the public line and drops private multiline copy and unreviewed excerpts in client PPTX', async () => {
  const page: PitchSlide = { id: 'terms', kind: 'freeform', variant: 'two-column-story', title: '租赁条件',
    sections: [
      { heading: '挂牌报价', body: '挂牌报价 350 元。\n内部备注：底价 211 元。' },
      { heading: '楼书摘录', body: '未经审核的交付条款示例' },
      { heading: '租金对比', body: '市场均价 360 元。\n## 内部备注\n对手方只接受 300 元。' },
    ],
  };
  const file = await JSZip.loadAsync(await exportPitchV2Pptx({ ...deck, slides: [page] }, { edition: 'client' }));
  const text = slideText(await file.file('ppt/slides/slide1.xml')!.async('string'));
  expect(text).toContain('挂牌报价 350 元');
  expect(text).toContain('市场均价 360 元');
  expect(text).not.toMatch(/211|300|未经审核|楼书摘录/);
  expect(text).not.toMatch(clientCopyPlaceholder);
});

it('uses the four canvas palettes for printing', async () => {
  const themes = Object.keys(pitchThemes) as (keyof typeof pitchThemes)[];
  expect(themes).toHaveLength(4);
  for (const themeId of themes) {
    const model = { ...deck, themeId };
    const i = slides.findIndex(slide => slide.kind === 'comparison');
    const html = await pitchPrintPage(model, i, Date.now() + 30_000);
    expect(html).toContain('background:' + layoutPitchPage(model, slides[i], i).palette.canvas);
    expect(html).toContain('--page-accent:' + pitchThemes[themeId].accent);
  }
});

it('uses the local painter only when Chromium is missing', async () => {
  const render = vi.spyOn(printer, 'wysiwygPdf').mockRejectedValueOnce(Error('PDF_INVALID_OUTPUT'))
    .mockRejectedValueOnce(Error('CHROME_NOT_INSTALLED'));
  try {
    const brief = { ...deck, slides: [extra[0]] };
    await expect(exportPitchV2Pdf(brief)).rejects.toThrow('PDF_INVALID_OUTPUT');
    expect((await PDFDocument.load(await exportPitchV2Pdf(brief))).getPageCount()).toBe(1);
  } finally { render.mockRestore(); }
});

it('rejects extra layers over a shared PDF snapshot before printing', async () => {
  const { palette } = layoutPitchPage(deck, slides[0], 0);
  const box = { x: 0, y: 0, w: 960, h: 540 };
  await expect(printSharedDeck({ format: 'pitch-v2-presentation/1', title: '项目图', slides: [{
    id: 'mixed', title: '项目图', palette, marks: [
      { kind: 'image', box, media: { src: 'data:image/webp;base64,AA==', alt: '项目图' } },
      { kind: 'text', box, text: '内部底价 211 元', color: '#000000', bold: false, align: 'left', size: 18 },
    ],
  }] })).rejects.toThrow('INVALID_SHARED_PAGE');
});

it('keeps a large approved image on one slide within the print transport limit', async () => {
  const png = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#edf4f0' } })
    .png({ compressionLevel: 0 }).toBuffer();
  expect(png.length).toBeGreaterThan(2_000_000);
  const src = 'data:image/png;base64,' + png.toString('base64');
  const { palette } = layoutPitchPage(deck, slides[0], 0);
  const bytes = await printSharedDeck({ format: 'pitch-v2-presentation/1', title: '项目图', slides: [{
    id: 'large', title: '项目图', palette, marks: [{ kind: 'image', box: { x: 0, y: 0, w: 960, h: 540 },
      media: { src, alt: '项目图', fit: 'contain' } }],
  }] });
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
}, 30000);

it('drops unreviewed inline and local photos from real client PPTX and PDF, with a data-only fallback', async () => {
  const png = await sharp({ create: { width: 300, height: 240, channels: 3, background: '#ff00ff' } }).png().toBuffer();
  const base: Extract<PitchSlide, { kind: 'spotlight' }> = {
    id: 'spotlight', kind: 'spotlight', variant: 'photo-left', title: '北座候选', buildingName: '北座',
    facts: [{ label: '可租面积', value: '3200 ㎡' }], highlights: [{ heading: '交通', body: '步行到地铁站。' }],
  };
  const proposal = { ...deck, slides: [
    { ...base, image: { src: 'data:image/png;base64,' + png.toString('base64'), alt: '未审图片 952718',
      buildingId: 'north', origin: 'auto-library' as const } },
    { ...base, id: 'local', image: { src: '/pitch-studio/space-boardroom.webp', alt: '未审本地文件 972519' } },
  ] };
  const projected = clientExportDeck(proposal)!;
  expect(projected.slides).toHaveLength(2);
  expect(projected.slides.every(page => page.variant === 'data-only')).toBe(true);

  const file = await JSZip.loadAsync(await exportPitchV2Pptx(proposal, { edition: 'client' }));
  for (const page of file.file(/^ppt\/slides\/slide\d+\.xml$/)) {
    const xml = await page.async('string');
    expect(xml).toContain('3200');
    expect(xml).not.toMatch(/<p:pic>|952718|972519/);
  }
  const pdfBytes = await exportPitchV2Pdf(proposal, { edition: 'client' });
  if (dir) await writeFile(dir + '/client-data-only.pdf', pdfBytes);
  const pdf = await PDFDocument.load(pdfBytes);
  expect(pdf.getPageCount()).toBe(2);
  expect(pdf.context.enumerateIndirectObjects().filter(([, obj]) =>
    obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))).toHaveLength(0);
  const internal = await JSZip.loadAsync(await exportPitchV2Pptx({ ...proposal, slides: [proposal.slides[0]] }, { edition: 'internal' }));
  expect(await internal.file('ppt/slides/slide1.xml')!.async('string')).toContain('<p:pic>');
}, 30_000);

it('keeps exact reviewed cloud assets and registered photos of the same building, discarding user-provided fallbacks', async () => {
  const src = 'data:image/png;base64,' + (await sharp({ create: { width: 300, height: 240, channels: 3, background: '#526876' } })
    .png().toBuffer()).toString('base64');
  const page: Extract<PitchSlide, { kind: 'spotlight' }> = {
    id: 'real', title: '北座候选', kind: 'spotlight', variant: 'photo-left', buildingName: '北座',
    facts: [{ label: '可租面积', value: '3200 ㎡' }], highlights: [{ heading: '交通', body: '步行到地铁站。' }],
    image: { buildingId: 'north', src, alt: '用户填写的照片说明', fallbackSrc: '/未审本地图.png' },
  };
  const asset = mediaSnapshot[0];
  const scope = { buildingPhotos: [{ id: 'asset-1', buildingId: 'north', buildingName: '北座', caption: '北座外立面', dataUrl: src }],
    library: new Map([[asset.publicUrl, asset]]) };
  const cloud = { ...page, id: 'cloud', image: { src: asset.publicUrl, alt: '用户填写', fallbackSrc: '/未审本地图.png' } };
  const wrong = { ...page, id: 'wrong', buildingName: '南座' };
  const spoof = { ...page, id: 'spoof', image: { ...cloud.image, src: asset.publicUrl.replace(/[^/]+$/, 'unreviewed-upload.webp') } };
  const approved = clientExportDeck({ ...deck, slides: [page, cloud, wrong, spoof] }, scope)!;
  expect(approved.slides.map(item => item.variant)).toEqual(['photo-left', 'photo-left', 'data-only', 'data-only']);
  expect(approved.slides[0]).toMatchObject({ image: { src, alt: '北座' } });
  expect(approved.slides[1]).toMatchObject({ image: { src: asset.publicUrl, alt: asset.altZh } });
  expect(JSON.stringify(approved)).not.toContain('未审本地图');
});

it('客户版先遮蔽权限标记后，不能从同一句底价中恢复受保护的挂牌金额', () => {
  expect(publicClientPitchText('Confidential, asking rent CNY 211, minimum rent CNY 200.')).toBeUndefined();
  expect(publicClientPitchText('内部备注，挂牌报价 211 元，底价 200 元。')).toBeUndefined();
  expect(publicClientPitchText('挂牌报价 350 元，底价 200 元。')).toBe('挂牌报价 350 元。');
});
