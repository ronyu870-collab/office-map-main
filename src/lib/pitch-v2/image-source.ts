import type { PitchMedia, PitchSlide } from './types';
import { pitchCopy, type PitchLanguage } from './locale';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';

export const maxPitchImageBytes = 20 * 1024 * 1024;
export const pitchDataImage = /^data:image\/(png|jpeg|webp);base64,([a-z\d+/]+={0,2})$/i;
const allowedDataImage = /^data:image\/(?:png|jpeg|webp);base64,/i;

export class UnsafePitchImagePath extends Error {
  constructor() { super('图片路径必须位于 public 目录下'); }
}

export function localPitchImagePath(src: string) {
  const relative = decodeURIComponent(src).replace(/^\/(?!\/)/, '');
  if (/[:\\?#\p{Cc}]/u.test(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new UnsafePitchImagePath();
  }
  return relative;
}

export function pitchMediaIdentity(src: string) {
  // A theme photo is an offline copy of the same numbered catalog asset.
  const local = src.match(/^\/?pitch-studio\/theme-photography\/([a-z\d-]+-\d{3})\.webp$/i);
  if (local) return 'asset:' + local[1].toLowerCase();
  if (isMediaImageUrl(src)) {
    const path = src.split('/colliers-media-library/')[1].toLowerCase();
    const asset = path.match(/^([a-z\d-]+)\/\1-(\d{3})(?:-|\.)/);
    return asset ? 'asset:' + asset[1] + '-' + asset[2] : 'media:' + path;
  }
  if (/^data:/i.test(src)) return src;
  try { return decodeURIComponent(src).replace(/^\//, ''); } catch { return src; }
}

export function pitchMediaFallback({ src, fallbackSrc }: Pick<PitchMedia, 'src' | 'fallbackSrc'>) {
  return isMediaImageUrl(src) && fallbackSrc && /^\/(?:[a-z\d_-]+\/)*[a-z\d_-]+\.(?:webp|jpe?g|png)(?![\s\S])/i.test(fallbackSrc)
    ? fallbackSrc : undefined;
}

export function isPitchExportImageSource(src: string) {
  if (/^data:/i.test(src)) return allowedDataImage.test(src);
  if (isMediaImageUrl(src)) return true;
  try { return !!localPitchImagePath(src); } catch { return false; }
}

export function isPlausiblePitchImage(src: string) {
  if (!isPitchExportImageSource(src)) return false;
  if (!/^data:/i.test(src)) return true;
  const match = pitchDataImage.exec(src);
  if (!match || match[2].length > Math.ceil(maxPitchImageBytes / 3) * 4 || match[2].length % 4) return false;
  const [, format, payload] = match;
  const start = atob(payload.slice(0, 32));
  const end = atob(payload.slice(-16));
  switch (format.toLowerCase()) {
    case 'png': return start.startsWith('\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') && end.endsWith('IEND\xaeB\x60\x82');
    case 'jpeg': return start.startsWith('\xff\xd8\xff') && end.endsWith('\xff\xd9');
    case 'webp': return start.startsWith('RIFF') && start.slice(8, 12) === 'WEBP';
    default: return false;
  }
}

export function pitchBrowserImageSource(src: string) {
  return isMediaImageUrl(src) || /^data:|^\//i.test(src) ? src : `/${src}`;
}

export function pitchImageProbeKey({ src, fallbackSrc }: Pick<PitchMedia, 'src' | 'fallbackSrc'>) {
  const fallback = pitchMediaFallback({ src, fallbackSrc });
  return fallback ? JSON.stringify([src, fallback]) : src;
}

export function pitchPropertyReferenceLabel(media: PitchMedia, language?: PitchLanguage) {
  return media.illustrative || isMediaImageUrl(media.src)
    ? pitchCopy(language, '商圈环境参考', 'Area reference')
    : undefined;
}

export function pitchSlideImages(slide: PitchSlide) {
  if (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase') return slide.properties.map(property => property.image);
  if (slide.kind === 'monograph-spread') return [slide.image, slide.detailLeft, slide.detailRight];
  if (slide.kind === 'freeform') return slide.images ?? [];
  return 'image' in slide ? [slide.image] : [];
}

export function pitchSlideImageUrls(slide: PitchSlide) {
  return pitchSlideImages(slide).flatMap(image => image
    ? image.fallbackSrc ? [image.src, image.fallbackSrc] : [image.src]
    : []);
}
