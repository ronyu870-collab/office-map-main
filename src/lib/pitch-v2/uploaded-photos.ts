import { z } from 'zod';
import { mediaSnapshot, searchMediaCatalog, type MediaAsset } from '@/src/lib/media-library/catalog';
import { pitchMediaFromAsset } from './media-catalog';
import { pitchSlideImages } from './image-source';
import { isNonOfficePitchScenario, type PitchOutlinePlan } from './outline-types';
import type { PitchDeck, PitchMedia } from './types';

export const pitchUploadPhotoExtensions = /\.(?:png|jpe?g|webp)$/i;
const photoSize = 320_000;
export const pitchUploadedPhotoSchema = z.string().max(photoSize).regex(/^data:image\/jpeg;base64,[a-z0-9+/]+={0,2}$/i);

export async function readPitchPhotoAttachment(file: File, signal?: AbortSignal) {
  if (!file.size || file.size > 8 * 1024 * 1024 || !pitchUploadPhotoExtensions.test(file.name)) throw new Error('图片请使用 8 MB 以内的 JPG、PNG 或 WebP');
  const image = await createImageBitmap(file);
  try {
    signal?.throwIfAborted();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context || !image.width || !image.height) throw new Error('图片无法读取');
    for (const max of [1600, 1200, 900, 640]) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const photo = pitchUploadedPhotoSchema.safeParse(canvas.toDataURL('image/jpeg', 0.8));
      if (photo.success) {
        canvas.width = canvas.height = 16;
        context.drawImage(image, 0, 0, 16, 16);
        const { data } = context.getImageData(0, 0, 16, 16);
        let light = 0, warmth = 0;
        for (let i = 0; i < data.length; i += 4) {
          light += .213 * data[i] + .715 * data[i + 1] + .072 * data[i + 2];
          warmth += data[i] - data[i + 2];
        }
        const photoTone: MediaAsset['tone'] = light / 256 < 83 ? 'dark' : warmth / 256 > 23 ? 'warm' : light / 256 > 165 ? 'light' : 'neutral';
        return { photo: photo.data, photoTone };
      }
    }
    throw new Error('图片过大，请降低分辨率后重试');
  } finally {
    image.close();
  }
}

export async function readPitchUploadedPhoto(file: File, signal?: AbortSignal) {
  return (await readPitchPhotoAttachment(file, signal)).photo;
}

type AttachmentPhoto = { name: string; photo?: string; photoTone?: MediaAsset['tone'] };

export function withPitchUploadedPhotos(deck: PitchDeck, plan: PitchOutlinePlan, attachments: readonly AttachmentPhoto[]): PitchDeck {
  if (plan.documentMode === 'faithful' || !isNonOfficePitchScenario(plan.scenario) || plan.candidates.length) return deck;
  const used = new Set(deck.slides.flatMap(page => pitchSlideImages(page).flatMap(image => image?.src ?? [])));
  const pool = Array.from(new Map(attachments.filter(item => item.photo && !used.has(item.photo))
    .map(item => [item.photo!, item])).values());
  if (!pool.length) return deck;
  const photoPages = new Set(plan.slides.filter(page => page.visualIntent === 'photo' ||
    ['photo-notes', 'gallery-strip', 'photo-essay', 'photo-comparison', 'decision-hero', 'photo-points'].includes(page.variant)).map(page => page.id));
  const bound = new Set(plan.slides.filter(page => page.buildingId).map(page => page.id));
  const ordered = deck.slides.filter(page => !page.locked && !bound.has(page.id))
    .sort((a, b) => Number(photoPages.has(b.id)) - Number(photoPages.has(a.id)));
  const edits = new Map<string, typeof deck.slides[number]>();
  const reserved = new Map<AttachmentPhoto, string>();
  for (const page of ordered) {
    if (page.kind !== 'freeform' || !['photo-essay', 'photo-comparison'].includes(page.variant)) continue;
    page.sections.forEach((section, i) => {
      const item = pool.find(item => !reserved.has(item) && (item.name.includes(section.heading) || section.heading.includes(item.name.replace(/\.[^.]+$/, ''))));
      if (item) reserved.set(item, page.id + ':' + i);
    });
  }
  function take(heading: string, slot: string, requireMatch = false, tone?: AttachmentPhoto['photoTone']) {
    const compatible = (item: AttachmentPhoto) => !tone || !item.photoTone || item.photoTone === tone;
    const exact = pool.findIndex(item => reserved.get(item) === slot && compatible(item));
    if (exact >= 0) return pool.splice(exact, 1)[0];
    const match = pool.findIndex(item => {
      const name = item.name.replace(/\.[^.]+$/, '');
      return compatible(item) && !reserved.has(item) && (name.includes(heading) || heading.includes(name));
    });
    const index = match >= 0 || requireMatch ? match : pool.findIndex(item => !reserved.has(item) && compatible(item));
    return index >= 0 ? pool.splice(index, 1)[0] : undefined;
  }
  const imageOf = (item: AttachmentPhoto): PitchMedia => ({ src: item.photo!, alt: item.name, origin: 'client-upload' });
  for (const page of ordered) {
    if (!pool.length) break;
    if (page.kind === 'freeform') {
      const gallery = ['photo-essay', 'photo-comparison', 'gallery-strip'].includes(page.variant);
      const slots = gallery ? page.images ?? [] : (page.images ?? []).slice(0, 1);
      const size = gallery ? Math.max(slots.length, page.sections.length) : 1;
      let tone = pool.find(item => reserved.get(item)?.startsWith(page.id + ':') && item.photoTone)?.photoTone;
      const placements = Array.from({ length: size }, (_, i) => {
        if (slots[i]?.origin === 'client-upload') return;
        const item = take(page.sections[i]?.heading ?? page.title, page.id + ':' + i, page.variant === 'photo-comparison', tone);
        tone ??= item?.photoTone;
        return item;
      });
      for (const item of pool) if (reserved.get(item)?.startsWith(page.id + ':')) reserved.delete(item);
      if (!placements.some(Boolean)) continue;
      const images: PitchMedia[] = [];
      for (let i = 0; i < size; i++) {
        const item = placements[i];
        if (item) { images.push(imageOf(item)); continue; }
        const current = slots[i];
        if (!current) continue;
        const original = mediaSnapshot.find(asset => asset.publicUrl === current.src);
        const alternate = tone && original && original.tone !== tone && searchMediaCatalog(mediaSnapshot.filter(asset => asset.tone === tone), {
          category: original.category, keywords: page.sections[i]?.heading ?? page.title, excludeUrls: used, limit: 1,
        })[0];
        if (alternate) used.add(alternate.publicUrl);
        images.push(alternate ? { ...pitchMediaFromAsset(alternate, deck.language), fallbackSrc: current.fallbackSrc } : current);
      }
      edits.set(page.id, { ...page, images, variant: gallery || page.variant === 'decision-hero' ? page.variant : 'photo-notes' });
    } else if (page.kind === 'cover' || page.kind === 'key-points' && page.variant === 'photo-points') {
      const item = page.image?.origin !== 'client-upload' && take(page.title, page.id);
      if (item) edits.set(page.id, { ...page, image: imageOf(item) });
    }
  }
  return { ...deck, slides: deck.slides.map(page => edits.get(page.id) ?? page) };
}
