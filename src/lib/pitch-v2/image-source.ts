import type { PitchMedia, PitchSlide } from './types';
import { pitchCopy, type PitchLanguage } from './locale';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import type { MediaAsset } from '@/src/lib/media-library/catalog';
import type { AuthorizedPitchPhoto } from './authorized-photos';
import { briefNameKey } from './brief-material';
import { localizedTerm } from './localized-copy';
import { hasRestrictedClientCopy } from '../shared-intelligence/delivery/desensitization';

export function pitchImageFormat(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) return 'png';
  if (String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'webp';
}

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
  if (/^data:/i.test(src)) {
    // Only a short deduplication key crosses the network. Do not send prior inline photos.
    let hash = 2166136261;
    for (let i = 0; i < src.length; i++) hash = Math.imul(hash ^ src.charCodeAt(i), 16777619);
    return 'inline:' + src.length + ':' + (hash >>> 0);
  }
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
  const payload = match[2];
  const start = atob(payload.slice(0, 32));
  const end = atob(payload.slice(-16));
  switch (pitchImageFormat(Uint8Array.from(start, char => char.charCodeAt(0)))) {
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

export type PitchClientImages = Readonly<{
  library: ReadonlyMap<string, MediaAsset>;
  buildingPhotos: readonly AuthorizedPitchPhoto[];
}>;

function approvedClientPhoto(media: PitchMedia | undefined, building: string | undefined, language: PitchLanguage | undefined,
  approved: PitchClientImages) {
  if (!media || media.origin === 'client-upload') return;
  const library = approved.library.get(media.src);
  if (library && isMediaImageUrl(media.src)) return {
    src: library.publicUrl, illustrative: true as const, alt: language === 'en' ? library.altEn : library.altZh,
    focalX: library.focalX, focalY: library.focalY, fit: media.fit,
  };
  if (!building || !media.buildingId || !isPlausiblePitchImage(media.src)) return;
  const photo = approved.buildingPhotos.find(item => item.buildingId === media.buildingId && item.dataUrl === media.src
    && [item.buildingName, localizedTerm(item.buildingName, language, 'building')].some(name => briefNameKey(name) === briefNameKey(building)));
  if (photo && !hasRestrictedClientCopy(building)) return {
    src: photo.dataUrl, alt: building, buildingId: photo.buildingId, fit: media.fit, position: media.position,
  };
}

export function clientSlidePhotos(slide: PitchSlide, language: PitchLanguage | undefined, approved: PitchClientImages): PitchSlide {
  const photo = (media?: PitchMedia, building?: string) => approvedClientPhoto(media, building, language, approved);
  if (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase') {
    const properties = slide.properties.map(property => ({ ...property, image: photo(property.image, property.name) }));
    const rejected = properties.some((item, i) => !item.image && slide.properties[i].image);
    return { ...slide, properties: rejected ? properties.map(item => ({ ...item, image: undefined })) : properties } as PitchSlide;
  }
  if (slide.kind === 'monograph-spread') {
    const image = photo(slide.image, slide.title);
    const detailLeft = photo(slide.detailLeft, slide.title);
    const detailRight = photo(slide.detailRight, slide.title);
    const rejected = slide.image && !image || slide.detailLeft && !detailLeft || slide.detailRight && !detailRight;
    return rejected ? { ...slide, image: undefined, detailLeft: undefined, detailRight: undefined }
      : { ...slide, image, detailLeft, detailRight };
  }
  if (slide.kind === 'freeform') {
    const images = (slide.images ?? []).flatMap(media => photo(media) ?? []);
    const photoLayout = ['decision-hero', 'photo-essay', 'photo-comparison', 'photo-notes', 'gallery-strip'].includes(slide.variant);
    return images.length && images.length === slide.images?.length ? { ...slide, images }
      : { ...slide, images: undefined, variant: photoLayout ? 'two-column-story' : slide.variant };
  }
  const media = 'image' in slide ? slide.image : undefined;
  const building = slide.kind === 'spotlight' ? slide.buildingName : slide.kind === 'project-highlights' ? slide.projectName : undefined;
  const image = photo(media, building);
  if (image) return { ...slide, image } as PitchSlide;
  switch (slide.kind) {
    case 'cover': return { ...slide, image: undefined, variant: 'minimal-center' };
    case 'agenda': return { ...slide, image: undefined, variant: 'clean-index' };
    case 'closing-contact': return { ...slide, image: undefined, variant: 'contact' };
    case 'key-points': return { ...slide, image: undefined, variant: slide.variant === 'photo-points' ? 'structured-grid' : slide.variant };
    case 'spotlight': return { ...slide, image: undefined, variant: 'data-only' };
    case 'chapter-divider': return { ...slide, image: undefined, variant: 'chapter-progress' };
    case 'case-study': return { ...slide, image: undefined, variant: 'track-record' };
    case 'project-highlights': return { ...slide, image: undefined, variant: 'spec-cards' };
    default: return 'image' in slide ? { ...slide, image: undefined } : slide;
  }
}
