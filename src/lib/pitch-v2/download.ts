import 'server-only';
import { pitchOverflowMessage } from './visual-audit';
import { plainPitchText } from './emphasis';
import type { PitchDeck } from './types';
import { clientExportDeck, type PitchExportOptions } from './export-content';
import { exportPitchV2Pdf } from '@/src/lib/pitch-v2/export-pdf';
import { exportPitchV2Pptx } from '@/src/lib/pitch-v2/export-pptx';
import { loadMediaCatalog, mediaSnapshot } from '@/src/lib/media-library/catalog';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import type { AuthorizedPitchPhoto } from './authorized-photos';
import { isPitchExportImageSource, pitchSlideImages, UnsafePitchImagePath, type PitchClientImages } from './image-source';
const mime = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
};
const noStore = { 'Cache-Control': 'no-store' };

function attachment(title: string, format: keyof typeof mime) {
  const cleaned = Array.from(title.normalize('NFC').replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, '_')
    .replace(/^[. ]+|[. ]+$/g, '')).slice(0, 100).join('');
  const safe = cleaned || '客户提案';
  const ascii = safe.replace(/[^a-zA-Z0-9._ -]+/g, '-').replace(/^[. -]+|[. -]+$/g, '') || 'pitch';
  const encoded = encodeURIComponent(safe.toWellFormed()).replace(/['()*]/g, char =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}.${format}"; filename*=UTF-8''${encoded}.${format}`;
}

export function prepareClientFile(deck: PitchDeck, images?: PitchClientImages): PitchDeck | undefined {
  return clientExportDeck(deck, images);
}

export async function readClientFileImages(deck: PitchDeck,
  readBuildingPhotos: (buildingIds: readonly string[]) => Promise<AuthorizedPitchPhoto[]>): Promise<PitchClientImages> {
  const images = deck.slides.flatMap(pitchSlideImages).filter(media => media !== undefined)
    .filter(media => media.origin !== 'client-upload');
  const buildingIds = [...new Set(images.flatMap(media =>
    media.buildingId && /^data:image\//i.test(media.src) ? [media.buildingId] : []))];
  const [assets, buildingPhotos] = await Promise.all([
    images.some(media => isMediaImageUrl(media.src)) ? loadMediaCatalog() : mediaSnapshot,
    buildingIds.length ? readBuildingPhotos(buildingIds) : [],
  ]);
  return { library: new Map(assets.map(asset => [asset.publicUrl, asset])), buildingPhotos };
}

export function clientFileImagesStillApproved(deck: PitchDeck, current: PitchClientImages) {
  return deck.slides.flatMap(pitchSlideImages).every(media => !media || (
    current.library.has(media.src) || current.buildingPhotos.some(photo =>
      photo.buildingId === media.buildingId && photo.dataUrl === media.src)));
}

export async function renderDownload(deck: PitchDeck, format: 'pptx' | 'pdf', options: PitchExportOptions = {}) {
  const visible = options.edition === 'client' ? prepareClientFile(deck, options.clientImages) : deck;
  if (!visible) return Response.json({ error: '没有可供对客导出的页面。' }, { status: 422, headers: noStore });
  const images = visible.slides.flatMap(pitchSlideImages);
  if (images.some(image => image && !isPitchExportImageSource(image.src))) {
    return Response.json({ error: '请使用工作台图库或上传 PNG、JPEG、WebP 图片。' }, { status: 400, headers: noStore });
  }
  try {
    const bytes = await (format === 'pptx' ? exportPitchV2Pptx(visible, options) : exportPitchV2Pdf(visible, options));
    return pitchDownloadResponse(bytes, visible.title, format);
  } catch (error) {
    const overflow = pitchOverflowMessage(error);
    if (overflow) return Response.json({ error: overflow }, { status: 422, headers: noStore });
    if (error instanceof UnsafePitchImagePath) {
      return Response.json({ error: '请使用工作台图库或上传 PNG、JPEG、WebP 图片。' }, { status: 400, headers: noStore });
    }
    return Response.json({ error: '方案导出失败，请检查图片后重试。' }, { status: 500, headers: noStore });
  }
}

export function pitchDownloadResponse(bytes: Uint8Array, title: string, format: 'pptx' | 'pdf', stream = false) {
  let offset = 0;
  const body = stream ? new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      const end = Math.min(bytes.length, offset + 64 * 1024);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  }) : Uint8Array.from(bytes);
  return new Response(body, {
    headers: {
      ...noStore,
      'Content-Type': mime[format],
      'Content-Disposition': attachment(plainPitchText(title), format),
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
