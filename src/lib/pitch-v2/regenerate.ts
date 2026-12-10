import { pitchMediaBlock, pitchMediaBlockPaths } from './deck-media';
import { pitchFallbackPageIds } from './generation-stream';
import { pitchMediaIdentity, pitchSlideImages, pitchSlideImageUrls } from './image-source';
import { isPinnedPitchSourcePage } from './source-replay';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from './types';
import { hasPitchVisualRegression } from './visual-audit';

export function canRegeneratePitchSlide(slide: PitchSlide) {
  return !slide.locked && !isPinnedPitchSourcePage(slide);
}

export function applyRegeneratedPitchOutline(deck: PitchDeck, generated: PitchDeck, retainedIds: ReadonlySet<string>) {
  const retained = new Map(deck.slides.flatMap((page, index) => retainedIds.has(page.id) ? [[index, page] as const] : []));
  const changed = generated.slides.filter(page => !retainedIds.has(page.id));
  const total = retained.size + changed.length;
  if ([...retained.keys()].some(index => index >= total)) throw new Error('PITCH_LOCKED_PAGE_POSITION');
  let cursor = 0;
  const slides = Array.from({ length: total }, (_, index) => retained.get(index)
    ?? { ...changed[cursor++], sourceRecordId: deck.sourceRecordId });
  const priorSources = deck.generation?.pageSources;
  const nextSources = generated.generation?.pageSources;
  const fallback = new Set(pitchFallbackPageIds(generated));
  const oldFallback = new Set(pitchFallbackPageIds(deck));
  const fallbackPageIds = slides.flatMap(page => (retainedIds.has(page.id) ? oldFallback : fallback).has(page.id) ? [page.id] : []);
  const pageSources = Object.fromEntries(slides.map(page => [page.id,
    (retainedIds.has(page.id) ? priorSources : nextSources)?.[page.id] ?? 'structured']));
  return pitchDeckSchema.parse({ ...generated, slides, clientLogo: deck.clientLogo, sourceRecordId: deck.sourceRecordId,
    sourceReceipt: deck.sourceReceipt, handoffFingerprint: deck.handoffFingerprint,
    restrictedSource: deck.restrictedSource ?? generated.restrictedSource, privateBrief: deck.privateBrief ?? generated.privateBrief,
    modelWithheld: deck.modelWithheld ?? generated.modelWithheld,
    generation: { engineMode: 'structured', ...generated.generation, pageSources, fallbackPageIds, fallback: fallbackPageIds.length ? true : undefined },
  });
}

export function mergeRegeneratedPitchDeck(deck: PitchDeck, generated: PitchDeck) {
  const pages = new Map(generated.slides.map(slide => [slide.id, slide]));
  const generatedFallbacks = new Set(pitchFallbackPageIds(generated));
  const fallbackPageIds = new Set(pitchFallbackPageIds(deck));
  const pageSources = { ...deck.generation?.pageSources };
  const allOriginalMedia = new Map(deck.slides.map(slide => [slide.id, pitchSlideImageUrls(slide).map(pitchMediaIdentity)]));
  const assignedMedia = new Set<string>();
  const slides = deck.slides.map((slide, index) => {
    const page = pages.get(slide.id);
    if (!canRegeneratePitchSlide(slide) || !page || generatedFallbacks.has(slide.id)
      || generated.generation?.pageSources?.[slide.id] !== 'ai' || isPinnedPitchSourcePage(page)) return slide;
    const before = new Set(allOriginalMedia.get(slide.id));
    const occupied = new Set([...assignedMedia, ...[...allOriginalMedia].flatMap(([id, images]) => id === slide.id ? [] : images)]);
    const conflicts = (src: string) => occupied.has(pitchMediaIdentity(src)) && !before.has(pitchMediaIdentity(src));
    let candidate: PitchSlide = { ...page, locked: slide.locked, sourceRecordId: slide.sourceRecordId };
    for (const path of pitchMediaBlockPaths(candidate)) {
      const block = pitchMediaBlock(candidate, path);
      if (!block?.image || ![block.image.src, block.image.fallbackSrc].some(src => src && conflicts(src))) continue;
      const original = pitchMediaBlock(slide, path)?.image;
      if (!original) return slide;
      candidate = block.replace(original);
    }
    if (pitchSlideImageUrls(candidate).some(conflicts)
      || hasPitchVisualRegression(deck, { ...deck, slides: deck.slides.map((original, at) => at === index ? candidate : original) })) return slide;
    pitchSlideImages(candidate).forEach(image => {
      if (image) assignedMedia.add(pitchMediaIdentity(image.src));
    });
    fallbackPageIds.delete(slide.id);
    pageSources[slide.id] = 'ai';
    return candidate;
  });
  if (slides.every((slide, index) => slide === deck.slides[index])) return deck;
  return pitchDeckSchema.parse({ ...deck, slides, restrictedSource: deck.restrictedSource ?? generated.restrictedSource,
    privateBrief: deck.privateBrief ?? generated.privateBrief, modelWithheld: deck.modelWithheld ?? generated.modelWithheld,
    generation: { ...deck.generation, engineMode: 'ai', pageSources, fallback: fallbackPageIds.size ? true : undefined,
      fallbackPageIds: [...fallbackPageIds] } });
}
