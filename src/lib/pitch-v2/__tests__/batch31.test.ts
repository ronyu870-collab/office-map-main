// @vitest-environment node
import { writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { PDFDict, PDFDocument, PDFName, PDFStream } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { layoutRenewalChart, renewalTotals } from '../bid-pages';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx, preparePitchExportImage } from '../export-pptx';
import { layoutProjectedLocation, projectPitchLocation } from '../location-projection';
import { layoutCommercialGraphic } from '../commercial-graphics';
import { layoutPitchPage, pitchLocationGraphic, type PitchBox } from '../themes';
import { pitchSlideSchema } from '../types';
import { auditPitchDeck } from '../visual-audit';
import { batch31Deck } from './batch31-fixture';

describe('商办比稿四页', () => {
  it.each(['zh', 'en', 'bilingual'] as const)('%s 的两套版式和坐标图通过排版核验', async language => {
    const deck = await batch31Deck(language);
    expect(auditPitchDeck(deck)).toEqual([]);
    const alternate = deck.slides.map(slide => {
      if (slide.kind === 'renewal-relocation') return { ...slide, variant: 'cash-bars' as const };
      if (slide.kind === 'mep-esg') return { ...slide, variant: 'specification-focus' as const };
      if (slide.kind === 'monograph-spread') return { ...slide, variant: 'detail-pair-tall' as const };
      return slide;
    });
    expect(auditPitchDeck({ ...deck, slides: alternate })).toEqual([]);
    deck.slides.forEach((slide, index) => {
      const page = layoutPitchPage(deck, slide, index);
      expect(new Set(page.marks.flatMap(mark => mark.kind === 'text' ? [mark.size] : [])).size).toBeLessThanOrEqual(2);
    });
  });

  it('现金流重新计算全额、补贴、零支出与负支出', async () => {
    const deck = await batch31Deck();
    const slide = deck.slides[0];
    if (slide.kind !== 'renewal-relocation') throw new Error('缺少现金流');
    expect(renewalTotals(slide)).toEqual([1540, 1354]);
    slide.plans[0].incentives = null;
    expect(renewalTotals(slide)).toEqual([null, 1354]);
    slide.plans[0] = { name: '续租', occupancy: 0, fitOut: 0, disruption: 0, incentives: 200 };
    const page = layoutPitchPage(deck, slide, 0);
    expect(renewalTotals(slide)).toEqual([-200, 1354]);
    expect(layoutRenewalChart(slide, { x: 0, y: 0, w: 330, h: 330 }, page)).toContainEqual(expect.objectContaining({ text: '-200' }));
  });

  it('北京实际坐标等比绘制，两档画布的标签和圈均留在绘图区内', async () => {
    const deck = await batch31Deck('bilingual');
    const slide = deck.slides[3];
    if (slide.kind !== 'location-schematic') throw new Error('缺少区位页');
    const page = layoutPitchPage(deck, slide, 3);
    const bounds = { x: 0, y: 0, w: 500, h: 340 };
    const projection = projectPitchLocation(slide, bounds)!;
    const [first, second] = projection.sites;
    const a = projection.point(first);
    const b = projection.point(second);
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.y).toBeLessThan(a.y);
    expect((b.x - a.x) / (a.y - b.y)).toBeCloseTo((second.lng - first.lng) * Math.cos(first.lat * Math.PI / 180) / (second.lat - first.lat), 2);

    for (const box of [pitchLocationGraphic, { ...bounds, w: 310, h: 420 }]) {
      const graphic = layoutProjectedLocation(slide, box, page)!;
      expect(graphic.unresolved).toBe(0);
      const labels = graphic.marks.filter(mark => mark.kind === 'text');
      expect(labels.some(mark => mark.text.includes('Jintai Xizhao'))).toBe(true);
      const overlaps = (a: PitchBox, b: PitchBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      labels.forEach((label, i) => {
        expect(labels.slice(i + 1).some(other => overlaps(label.box, other.box))).toBe(false);
        graphic.marks.filter(mark => mark.kind === 'line').forEach(line => {
          if ((line.thickness ?? 0) < 1.5) return;
          if (Math.max(line.y1, line.y2) < label.box.y || Math.min(line.y1, line.y2) > label.box.y + label.box.h) return;
          const at = (y: number) => line.x1 + (line.x2 - line.x1) * Math.max(0, Math.min(1, (y - line.y1) / (line.y2 - line.y1)));
          const xs = line.y1 === line.y2 ? [line.x1, line.x2] : [at(label.box.y), at(label.box.y + label.box.h)];
          expect(Math.max(...xs) < label.box.x || Math.min(...xs) > label.box.x + label.box.w).toBe(true);
        });
      });
      graphic.marks.forEach(mark => {
        if (!('box' in mark)) return;
        expect(mark.box.x).toBeGreaterThanOrEqual(box.x);
        expect(mark.box.y).toBeGreaterThanOrEqual(box.y);
        expect(mark.box.x + mark.box.w).toBeLessThanOrEqual(box.x + box.w + .001);
        expect(mark.box.y + mark.box.h).toBeLessThanOrEqual(box.y + box.h + .001);
      });
    }
    expect(pitchSlideSchema.safeParse({ ...slide, properties: [{ name: '缺经度', lat: 39 }] }).success).toBe(false);
    const old = pitchSlideSchema.parse({ ...slide, commuteRings: undefined, routes: [], properties: [{ name: '示意楼宇', x: 20, y: 70 }] });
    if (old.kind !== 'location-schematic') throw new Error('缺少旧区位页');
    expect(projectPitchLocation(old, bounds)).toBeUndefined();
    expect(layoutCommercialGraphic(old, bounds, page)).toContainEqual(expect.objectContaining({ kind: 'text', text: '示意楼宇' }));
  });

  it.each(['zh', 'en', 'bilingual'] as const)('%s 导出原生矢量与文字，两种格式共享实际照片裁切', async language => {
    const deck = await batch31Deck(language);
    const station = language === 'en' ? 'Jintai Xizhao' : '金台夕照';
    const [pdf, pptx] = await Promise.all([exportPitchV2Pdf(deck), exportPitchV2Pptx(deck)]);
    const target = process.env.PITCH_BATCH31_PDF;
    if (target && language === 'zh') await writeFile(target, pdf);
    const document = await PDFDocument.load(pdf);
    expect(document.getPageCount()).toBe(4);
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: pdf, useSystemFonts: false, useWorkerFetch: false });
    const rendered = await task.promise;
    try {
      for (const [i, text] of ['1,354', 'LEED', '2,350', station].entries()) {
        const words = (await (await rendered.getPage(i + 1)).getTextContent()).items.map(item => 'str' in item ? item.str : '');
        expect(words.join('')).toContain(text);
      }
    } finally {
      await task.destroy();
    }
    const archive = await JSZip.loadAsync(pptx);
    for (const [i, text] of ['1,354', 'LEED', '2,350', station].entries()) {
      const xml = await archive.file(`ppt/slides/slide${i + 1}.xml`)!.async('string');
      expect(xml).toContain(text);
      expect((xml.match(/<p:pic>/g) ?? []).length).toBe(i === 2 ? 3 : 0);
    }
    const slide = deck.slides[2];
    const photo = layoutPitchPage(deck, slide, 2).marks.find(mark => mark.kind === 'image')!;
    const expected = await preparePitchExportImage(photo.media, photo.box, '#F7F5F0');
    const opposite = await preparePitchExportImage({ ...photo.media, focalX: 0 }, photo.box, '#F7F5F0');
    expect(expected.data.equals(opposite.data)).toBe(false);
    const files = Object.values(archive.files).filter(file => /ppt\/media\/.*\.jpe?g$/.test(file.name));
    const payloads = await Promise.all(files.map(file => file.async('nodebuffer')));
    expect(payloads.some(buffer => buffer.equals(expected.data))).toBe(true);
    const resources = document.getPage(2).node.Resources();
    const images = resources?.lookup(PDFName.of('XObject'), PDFDict);
    expect(images?.keys()).toHaveLength(3);
    const embedded = images?.keys().map(key => images.lookup(key, PDFStream).getContents()) ?? [];
    expect(embedded.some(bytes => Buffer.from(bytes).equals(expected.data))).toBe(true);
    expect(await sharp(expected.data).metadata()).toMatchObject({ width: 1075, height: 1080 });
  }, 30000);
});
