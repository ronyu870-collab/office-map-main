// @vitest-environment node
import JSZip from 'jszip';
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { snapshotMediaPrefix } from '@/src/lib/media-library/urls';
import { createSlide, illustrateSlideTemplates } from '@/src/components/pitch-v2/slide-templates';
import { resolveResearchCoverPhoto } from '@/src/lib/research-studio/coverPhoto';
import { assignDeckMedia, recommendPitchBlockMedia } from '../deck-media';
import { exportPitchV2Pdf } from '../export-pdf';
import { exportPitchV2Pptx, preparePitchImageMark, readPitchImage } from '../export-pptx';
import { generateDeckFromOutline } from '../generator';
import { isPitchExportImageSource, isPlausiblePitchImage, maxPitchImageBytes, pitchSlideImages } from '../image-source';
import { pitchMediaCatalog, pitchPhotos } from '../media-catalog';
import { planPitchOutline } from '../planner';
import type { PitchDataPort } from '../server-data';
import { reusablePitchSlide } from '../team-slides';
import { layoutPitchPage, pitchCanvas } from '../themes';
import { auditPitchDeck } from '../visual-audit';
import type { PitchDeck, PitchSlide } from '../types';

const cover = (id: string, variant: 'full-bleed-hero' | 'editorial-split' = 'full-bleed-hero'): Extract<PitchSlide, { kind: 'cover' }> => ({
  id, kind: 'cover', title: 'Beijing Office Strategy', variant, recommendation: 'Compare three workplace models.',
  image: { ...pitchPhotos.dawn },
});
const remote = (name: string) => snapshotMediaPrefix + 'cover-hero/' + name + '.webp';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Phase 4 pitch media', () => {
  it('keeps unverified stock images out of generated property pages, including imported layouts', () => {
    const slides = (['property-gallery', 'dual-showcase', 'monograph-spread', 'project-highlights'] as const)
      .map(kind => createSlide(kind, kind, []));
    const deck = assignDeckMedia({ title: '楼宇比较', themeId: 'warm-atelier', language: 'zh', slides }, { assets: mediaSnapshot });
    expect(auditPitchDeck(deck).filter(issue => issue.kind === 'missing-photo')).toEqual([]);
    deck.slides.forEach((slide, index) => {
      expect(pitchSlideImages(slide).filter(Boolean)).toHaveLength(0);
      const marks = layoutPitchPage(deck, slide, index).marks;
      expect(marks.some(mark => mark.kind === 'image' && !mark.logo)).toBe(false);
      expect(marks.filter(mark => mark.kind === 'text').length).toBeGreaterThan(3);
    });
  });

  it('embeds all three template backups in PPTX and PDF even when the deck already uses every local photo', async () => {
    const existing = pitchMediaCatalog.map((image, i) => ({ ...cover(`existing-${i}`), image }));
    const gallery = createSlide('property-gallery', 'inserted', []);
    const deck: PitchDeck = { title: 'Gallery fallback', themeId: 'warm-atelier', language: 'en', slides: [gallery] };
    deck.slides = illustrateSlideTemplates(deck, mediaSnapshot, existing);
    const images = pitchSlideImages(deck.slides[0]);
    const approved = new Set(pitchMediaCatalog.map(photo => photo.src));
    expect(images).toHaveLength(3);
    for (const image of images) {
      expect(image?.src).toContain(snapshotMediaPrefix);
      expect(approved.has(image!.fallbackSrc!)).toBe(true);
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Storage offline')));
    const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
    const zip = await JSZip.loadAsync(pptx);
    const slide = await zip.file('ppt/slides/slide1.xml')!.async('string');
    expect(slide.match(/<p:pic>/g)).toHaveLength(3);
    const page = (await PDFDocument.load(pdf)).getPage(0);
    expect(page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict).keys()).toHaveLength(3);
  });
  it('re-reads a redrawn WebP at the same address when the ten-minute export cache expires', async () => {
    const webp = (background: string) => sharp({ create: { width: 16, height: 16, channels: 3, background } }).webp().toBuffer();
    const [oldImage, newImage] = await Promise.all([webp('#143456'), webp('#efbf84')]);
    const response = (buffer: Buffer) => new Response(new Uint8Array(buffer), { headers: { 'content-type': 'image/webp' } });
    const fetch = vi.fn().mockResolvedValueOnce(response(oldImage)).mockResolvedValueOnce(response(newImage));
    vi.stubGlobal('fetch', fetch);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const src = remote('ttl-fixture');
    expect((await readPitchImage(src)).buffer).toEqual(oldImage);
    clock.mockReturnValue(600_999);
    expect((await readPitchImage(src)).buffer).toEqual(oldImage);
    expect(fetch).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(601_000);
    expect((await readPitchImage(src)).buffer).toEqual(newImage);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('recommends only the selected image, prefers alternate approved building photography and labels references', () => {
    const real = { src: '/photos/checked.webp', alt: '本楼实景' };
    const slide: PitchSlide = { id: 'property', kind: 'spotlight', title: '环贸中心展示面适合客户接待', variant: 'photo-left',
      buildingName: '环贸中心', facts: [{ label: '商圈', value: 'CBD' }], highlights: [{ heading: '接待动线', body: '现场复核前台' }],
      image: { ...pitchPhotos.cbd, illustrative: true } };
    const deck: PitchDeck = { title: '接待空间比选', themeId: 'warm-editorial', slides: [slide, cover('first')] };
    expect(recommendPitchBlockMedia(deck, slide, 'image', mediaSnapshot, [real])).toEqual({ ...slide, image: real });
    expect(recommendPitchBlockMedia(deck, { ...slide, image: real }, 'image', mediaSnapshot, [])).toBeUndefined();
    const reference = recommendPitchBlockMedia(deck, slide, 'image', mediaSnapshot, []);
    expect(reference).toMatchObject({ ...slide, variant: 'data-only', image: undefined });
    expect(recommendPitchBlockMedia(deck, slide, 'facts.0.value', mediaSnapshot, [real])).toBeUndefined();
  });

  it('uses the configured and bundled bucket only, with a canonical HTTPS object path', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://anotherproject.supabase.co/');
    expect(isPlausiblePitchImage(remote('canonical'))).toBe(true);
    expect(isPitchExportImageSource(remote('canonical').replace('qhgxougfzzmgqjzzwudf', 'anotherproject'))).toBe(true);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const valid = remote('canonical');
    for (const unsafe of [
      valid.replace('https://', 'http://'), valid.replace('supabase.co/', 'supabase.co.evil.com/'),
      valid.replace('qhgxougfzzmgqjzzwudf.supabase.co', '127.0.0.1'),
      valid.replace('qhgxougfzzmgqjzzwudf.supabase.co', '169.254.169.254'),
      valid.replace('qhgxougfzzmgqjzzwudf.supabase.co', '[::1]'),
      valid.replace('https://', 'https://user@'), valid.replace('supabase.co/', 'supabase.co:443/'),
      valid.replace('cover-hero/', '../'), valid.replace('cover-hero/', '%2e%2e/'),
      valid.replace('cover-hero/', 'cover-hero%2f'), valid.replace('cover-hero/', 'cover-hero\\'),
      valid + '?x=1', valid + '#x', valid + '\n', ' ' + valid, '//example.com/test.webp',
    ]) {
      expect(isPitchExportImageSource(unsafe), unsafe).toBe(false);
      expect(isPlausiblePitchImage(unsafe), unsafe).toBe(false);
      await expect(readPitchImage(unsafe)).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects redirects, invalid MIME or magic, and oversize streams before decoding', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/private' } }))
      .mockResolvedValueOnce(new Response('no', { headers: { 'content-type': 'image/svg+xml' } }))
      .mockResolvedValueOnce(new Response('fake webp', { headers: { 'content-type': 'image/webp' } }))
      .mockResolvedValueOnce(new Response('small', { headers: { 'content-type': 'image/webp', 'content-length': String(maxPitchImageBytes + 1) } }))
      .mockResolvedValueOnce(new Response(new ReadableStream({
        start(stream) { stream.enqueue(new Uint8Array(maxPitchImageBytes + 1)); stream.close(); },
      }), { headers: { 'content-type': 'image/webp' } }));
    vi.stubGlobal('fetch', fetch);
    for (const name of ['redirect', 'type', 'magic', 'length', 'body']) {
      await expect(readPitchImage(remote(name))).rejects.toThrow();
    }
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(fetch.mock.calls.every(([, options]) => options.redirect === 'error'
      && options.credentials === 'omit' && options.signal instanceof AbortSignal)).toBe(true);
  });

  it('selects distinct dark title-safe and light editorial artwork while keeping authorized evidence', () => {
    const building: PitchSlide = { id: 'property', kind: 'spotlight', title: 'Property', variant: 'photo-left',
      buildingName: 'North Tower', facts: [{ label: 'Submarket', value: 'CBD' }], highlights: [{ heading: 'Tour', body: 'Review access' }],
      image: { ...pitchPhotos.cbd } };
    const divider: PitchSlide = { id: 'chapter', title: 'Market outlook', kind: 'chapter-divider',
      variant: 'colliers-midnight', chapter: 2, verdict: 'Market outlook', agenda: ['Review the latest quarter'], image: { ...pitchPhotos.divider } };
    const deck: PitchDeck = { title: 'CBD', language: 'en', themeId: 'colliers-official',
      slides: [cover('dark'), divider, cover('light', 'editorial-split'), building, cover('retry')] };
    const illustrated = assignDeckMedia(deck, { assets: mediaSnapshot, authorizedUrls: [pitchPhotos.cbd.src] });
    const images = illustrated.slides.flatMap(pitchSlideImages).filter(image => image !== undefined);
    expect(images).toHaveLength(5);
    expect(new Set(images.map(image => image.src)).size).toBe(images.length);
    expect(images[3].src).toBe(pitchPhotos.cbd.src);
    const selected = images.map(image => mediaSnapshot.find(asset => asset.publicUrl === image.src));
    for (const index of [0, 1, 4]) {
      expect(selected[index]?.tone).toBe('dark');
      expect(['left', 'bottom']).toContain(selected[index]?.safeZone);
    }
    expect(['light', 'warm', 'neutral']).toContain(selected[2]?.tone);
    expect(assignDeckMedia(deck, { assets: mediaSnapshot, authorizedUrls: [pitchPhotos.cbd.src] })).toEqual(illustrated);
  });

  it('keeps non-office covers geometric through outline generation and single-page retry', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://phase4generator.supabase.co');
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const ports: PitchDataPort = {
      searchBuildings: async () => [], searchBrochureHighlights: async () => [], getMarketTrends: async () => undefined,
      readAiReference: async () => { throw new Error('Unexpected external evidence'); },
      readTopic: async () => { throw new Error('Unexpected office topic'); },
    };
    const plan = await planPitchOutline({ prompt: '汇报本季培训成果并确认下季投入', scenario: 'executive-report', pageCount: 10 }, ports);
    const deck = await generateDeckFromOutline(plan, ports);
    const images = deck.slides.flatMap(pitchSlideImages).flatMap(image => image?.src ?? []);
    expect(images.length).toBeGreaterThanOrEqual(3);
    expect(images.every(src => src.startsWith(snapshotMediaPrefix) || /\/(brand-3d-blue|brand-rings|closing-waves)\.jpg$/.test(src))).toBe(true);
    expect(new Set(images).size).toBe(images.length);
    const first = deck.slides[0];
    const retry = await generateDeckFromOutline(plan, ports, { onlySlideId: first.id, excludeMediaUrls: images });
    expect(pitchSlideImages(retry.slides[0])[0]).toEqual(pitchSlideImages(first)[0]);
    expect(pitchSlideImages(first)[0]?.src).toBe('/brand/colliers/brand-3d-blue.jpg');
  });

  it('embeds the same cropped and shaded WebP photo in real PPTX and PDF', async () => {
    const width = 96;
    const height = 24;
    const pixels = Buffer.alloc(width * height * 3);
    for (let i = 0; i < pixels.length; i += 3) {
      const right = (i / 3) % width >= width / 2;
      pixels[i + (right ? 2 : 0)] = 255;
    }
    const fixture = await sharp(pixels, { raw: { width, height, channels: 3 } }).webp({ lossless: true }).toBuffer();
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response(new Uint8Array(fixture), {
      headers: { 'content-type': 'image/webp' },
    })));
    vi.stubGlobal('fetch', fetch);
    const slide = { ...cover('export'), image: { src: remote('sharp-fixture'), alt: 'Cloud crop fixture', focalX: 100, focalY: 50 } } as PitchSlide;
    const deck: PitchDeck = { title: 'Cloud photo export', language: 'en', themeId: 'warm-atelier', slides: [slide] };
    const page = layoutPitchPage(deck, slide, 0);
    const mark = page.marks.find(mark => mark.kind === 'image' && mark.media.src === remote('sharp-fixture'));
    if (mark?.kind !== 'image') throw new Error('Missing cloud image mark');
    const prepared = await preparePitchImageMark(mark, page);
    if (!prepared) throw new Error('Cloud image did not decode');
    const { x, y, w, h } = prepared.box;
    expect(x + w).toBeLessThanOrEqual(pitchCanvas.width);
    expect(y + h).toBeLessThanOrEqual(pitchCanvas.height);
    const raster = await sharp(prepared.data).raw().toBuffer({ resolveWithObject: true });
    expect(raster.info).toMatchObject({ width: Math.round(w * 2), height: Math.round(h * 2) });
    expect(raster.data[2]).toBeGreaterThan(raster.data[0] + 30);

    const pptx = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
    const files = await Promise.all(pptx.file(/^ppt\/media\//).map(file => file.async('nodebuffer')));
    expect(files.some(file => file.equals(prepared.data))).toBe(true);
    expect(await pptx.file('ppt/slides/slide1.xml')?.async('string')).toContain('Cloud crop fixture');
    const pdf = await PDFDocument.load(await exportPitchV2Pdf(deck));
    const xobjects = pdf.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    const images = xobjects?.keys().flatMap(key => {
      const image = xobjects.lookup(key);
      return image instanceof PDFRawStream ? [image] : [];
    });
    expect(images?.some(image => image.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber() === raster.info.width
      && Buffer.from(image.getContents()).equals(prepared.data))).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('selects different quarterly covers while preserving the original or local fallback', () => {
    const input = { title: '北京写字楼', category: 'quarterly' as const, coverImage: '/original.webp' };
    expect(resolveResearchCoverPhoto(input, undefined, mediaSnapshot).src).toBe('/original.webp');
    const q2 = resolveResearchCoverPhoto({ ...input, stockCover: true, period: '2026Q2' }, undefined, mediaSnapshot);
    const q3 = resolveResearchCoverPhoto({ ...input, stockCover: true, period: '2026Q3' }, undefined, mediaSnapshot);
    expect(q2.src).not.toBe(q3.src);
    expect(q2.fallbackSrc).toBe('/original.webp');
  });
});

function referencedPropertyPages(image: { src: string; alt: string; fallbackSrc?: string }): PitchSlide[] {
  const first = { name: '演示大厦', submarket: 'CBD', tagline: '备选', image,
    facts: [{ label: '商圈', value: 'CBD' }, { label: '等级', value: '甲级' }, { label: '交通', value: '地铁' }] };
  const second = { ...first, name: '备选大门', image: { src: pitchPhotos.lobby.src, alt: '另一栋楼' } };
  return [
    { id: 'spot', kind: 'spotlight', variant: 'photo-left', title: '楼宇精讲', buildingName: first.name,
      facts: first.facts, highlights: [{ heading: '交付', body: '核验现场条件' }], image },
    { id: 'gallery', kind: 'property-gallery', variant: 'three-up-cards', title: '候选画册', properties: [first, second] },
    { id: 'showcase', kind: 'dual-showcase', variant: 'side-by-side', title: '两楼对比', takeaway: '核对现场交付', properties: [first, second] },
  ];
}

it('marks historical cloud images as references beside the relevant property in PPTX and PDF', async () => {
  const asset = { src: remote('reference-label'), alt: '云端参考', fallbackSrc: pitchPhotos.facade.src };
  const deck: PitchDeck = { title: '北京选址', themeId: 'colliers-official', slides: referencedPropertyPages(asset) };
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(new Response(null, { status: 404 }))));
  const [pptx, pdf] = await Promise.all([exportPitchV2Pptx(deck), exportPitchV2Pdf(deck)]);
  const zip = await JSZip.loadAsync(pptx);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const reader = getDocument({ data: pdf, useSystemFonts: false, useWorkerFetch: false });
  try {
    const document = await reader.promise;
    for (const [index, slide] of deck.slides.entries()) {
      const marks = layoutPitchPage(deck, slide, index).marks;
      expect(marks.filter(mark => mark.kind === 'text' && mark.text === '商圈环境参考')).toHaveLength(1);
      expect(await zip.file(`ppt/slides/slide${index + 1}.xml`)?.async('string')).toContain('商圈环境参考');
      const page = await document.getPage(index + 1);
      const text = (await page.getTextContent()).items.flatMap(item => 'str' in item ? item.str : []).join('');
      expect(text).toContain('商圈环境参考');
    }
  } finally {
    await reader.destroy();
  }
});

it.each([true, false])('keeps authorized property photos in a generated deck with alternatives available=%s', async alternatives => {
  const unique = await Promise.all(['#142124', '#556622'].map(async background => {
    const image = await sharp({ create: { width: 32, height: 16, channels: 3, background } }).png().toBuffer();
    return 'data:image/png;base64,' + image.toString('base64');
  }));
  const rows = [
    { id: 'target', name: '演示大厦', submarket: 'CBD', grade: 'A', photoSrc: unique[0] },
    { id: 'other', name: '备选大厦', submarket: 'CBD', grade: 'A', photoSrc: '/fixture-other.webp' },
  ];
  const photo = (src: string, id: string, buildingId = rows[0].id) => ({
    id, buildingId, buildingName: rows[0].name, caption: '获权楼宇照片', dataUrl: src,
  });
  const readBuildingPhotos = vi.fn().mockResolvedValue(alternatives
    ? [photo(unique[0], 'first'), photo(unique[1], 'second')]
    : [photo(unique[0], 'first'), photo(unique[1], 'unrelated', 'outside')]);
  const ports: PitchDataPort = {
    readBuildingPhotos, searchBuildings: async () => rows, searchBrochureHighlights: async () => [], getMarketTrends: async () => undefined,
    readAiReference: async () => { throw new Error('Unexpected external evidence'); },
    readTopic: async () => { throw new Error('Unexpected office topic'); },
  };
  const plan = await planPitchOutline({ prompt: '北京 CBD 办公选址', scenario: 'site-selection', pinnedBuildingIds: rows.map(row => row.id) }, ports);
  plan.slides = [
    { id: 'gallery', kind: 'property-gallery', variant: 'three-up-cards', title: '候选画册', purpose: '横向核对' },
    { id: 'spot', kind: 'spotlight', variant: 'photo-left', title: '楼宇精讲', purpose: '核对实景', buildingId: rows[0].id },
  ];
  const deck = await generateDeckFromOutline(plan, ports);
  expect(readBuildingPhotos).toHaveBeenCalledWith(rows.map(row => row.id));
  expect(deck.slides.find(slide => slide.id === 'spot')).toMatchObject({ image: { src: unique[0] } });
  expect(deck.slides.find(slide => slide.id === 'gallery')).toMatchObject({ kind: 'comparison' });
  expect(JSON.stringify(deck)).not.toContain('/fixture-other.webp');
});

it.each(['pptx', 'pdf'] as const)('applies one 14-second cloud-read budget per %s export and still embeds local backups', async format => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  let clock = 0;
  const fetch = vi.fn().mockImplementation(() => {
    clock += clock === 0 ? 8000 : 6000;
    now.mockReturnValue(clock);
    return Promise.reject(new DOMException('Timed out', 'TimeoutError'));
  });
  vi.stubGlobal('fetch', fetch);
  const deck: PitchDeck = { title: 'Export budget', themeId: 'warm-atelier', language: 'en',
    slides: Array.from({ length: 4 }, (_, i) => ({ ...cover('budget' + i), image: {
      src: remote('budget-' + format + '-' + i), fallbackSrc: pitchPhotos.dawn.src, alt: 'Local backup',
    } })) };
  try {
    if (format === 'pptx') {
      const zip = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
      for (let index = 1; index <= 4; index++) expect(await zip.file(`ppt/slides/slide${index}.xml`)?.async('string')).toContain('Local backup');
    } else {
      const pdf = await PDFDocument.load(await exportPitchV2Pdf(deck));
      for (const page of pdf.getPages()) {
        expect(page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict).keys()).toHaveLength(1);
      }
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(timeout.mock.calls).toEqual([[2666], [2000]]);
  } finally {
    now.mockRestore();
    timeout.mockRestore();
  }
});

it('uses the local backup for images with valid headers and corrupt pixels, then retries the same URL', async () => {
  const jpeg = await sharp({
    create: { width: 350, height: 160, channels: 3, background: '#356878' },
  }).jpeg().toBuffer();
  const truncated = jpeg.subarray(0, Math.floor(jpeg.length * .58));
  expect((await sharp(truncated).metadata()).format).toBe('jpeg');
  const src = remote('truncated-pixels').replace(/webp$/, 'jpeg');
  const make = (bytes: Buffer) => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/jpeg' } });
  const fetch = vi.fn().mockImplementationOnce(() => Promise.resolve(make(truncated)))
    .mockImplementationOnce(() => Promise.resolve(make(truncated)))
    .mockImplementationOnce(() => Promise.resolve(make(jpeg)));
  vi.stubGlobal('fetch', fetch);
  const media = { src, alt: 'Verified local fallback', fallbackSrc: pitchPhotos.dawn.src };
  const deck: PitchDeck = { title: 'Corrupt cloud input', themeId: 'warm-atelier', language: 'en',
    slides: [{ ...cover('bad'), image: media }] };
  const pptx = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
  expect(await pptx.file('ppt/slides/slide1.xml')?.async('string')).toContain('Verified local fallback');
  const pdf = await PDFDocument.load(await exportPitchV2Pdf(deck));
  expect(pdf.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'), PDFDict).keys()).toHaveLength(1);
  expect((await readPitchImage(src)).buffer.equals(jpeg)).toBe(true);
  expect((await readPitchImage(src)).buffer.equals(jpeg)).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('keeps a public cloud illustration in team slides and strips private images and backup paths', () => {
  const asset = { src: remote('team-public'), alt: '商业配图', focalX: 65, fallbackSrc: pitchPhotos.dawn.src };
  expect(reusablePitchSlide({ ...cover('saved'), image: asset })).toMatchObject({
    id: 'team-template', image: { ...asset, illustrative: true },
  });
  for (const invalid of ['/buildings/private-photo.webp', 'data:image/png;base64,ZHVtbXk=', 'https://photos.example.org/a.webp', asset.src + '?token=private']) {
    const source = reusablePitchSlide({ ...cover('saved'), image: { ...asset, src: invalid } });
    expect(source).toBeDefined();
    expect(pitchSlideImages(source!)[0]).toBeUndefined();
  }
  const cleaned = reusablePitchSlide({ ...cover('saved'), image: { ...asset, fallbackSrc: '/buildings/private.webp' } });
  expect(pitchSlideImages(cleaned!)[0]).toMatchObject({ src: asset.src, illustrative: true });
  expect(pitchSlideImages(cleaned!)[0]?.fallbackSrc).toBeUndefined();
});

it('第三次取图成功才缓存，三次网络失败时两个出口仍嵌入安全占位', async () => {
  const bytes = await sharp({ create: { width: 16, height: 9, channels: 3, background: '#234567' } }).webp().toBuffer();
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/webp' } }))
    .mockRejectedValue(new TypeError('offline'));
  vi.stubGlobal('fetch', fetch);
  expect((await readPitchImage(remote('third-attempt'))).buffer).toEqual(bytes);
  expect(fetch).toHaveBeenCalledTimes(3);
  const deck: PitchDeck = { title: '交付', themeId: 'colliers-official',
    slides: [{ ...cover('cloud'), image: { src: remote('offline-s9'), alt: '区域示意' } }] };
  const pptx = await JSZip.loadAsync(await exportPitchV2Pptx(deck));
  expect(await pptx.file('ppt/slides/slide1.xml')!.async('string')).toContain('<p:pic>');
  const pdf = await PDFDocument.load(await exportPitchV2Pdf(deck));
  const resources = pdf.getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
  expect(resources.keys().some(key => {
    const image = resources.lookup(key);
    return image instanceof PDFRawStream && image.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber() === 640;
  })).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(9);
});
