import type { AuthorizedPitchPhoto } from './authorized-photos';
import type { PitchOutlinePlan } from './outline-types';
import { pitchMediaBlock, pitchMediaBlockPaths } from './deck-media';
import { pitchFallbackPageIds } from './generation-stream';
import { pitchMediaIdentity, pitchSlideImages, pitchSlideImageUrls } from './image-source';
import { isPinnedPitchSourcePage } from './source-replay';
import { pitchDeckSchema, type PitchDeck, type PitchSlide } from './types';
import { hasPitchVisualRegression } from './visual-audit';

// A saved data URL cannot establish the building, the current grant or the current photo version.
export function revalidatePropertyMedia(deck: PitchDeck, plan: PitchOutlinePlan | undefined, photos: readonly AuthorizedPitchPhoto[]) {
  const byPage = new Map(plan?.slides.map(page => [page.id, page.buildingId]));
  const slides = deck.slides.map((slide): PitchSlide => {
    if (!pitchSlideImageUrls(slide).length) return slide;
    const pageId = slide.kind === 'property-gallery' || slide.kind === 'dual-showcase' ? undefined : byPage.get(slide.id);
    const invalid = pitchMediaBlockPaths(slide).some(path => {
      const block = pitchMediaBlock(slide, path);
      if (!block?.image || !block.building) return false;
      const name = slide.kind === 'monograph-spread' ? undefined : block.building;
      const { buildingId, origin, fallbackSrc, src } = block.image;
      const id = pageId ?? buildingId;
      return !id || !!buildingId && buildingId !== id || origin === 'client-upload' || !!fallbackSrc
        || !photos.some(photo => photo.buildingId === id && photo.dataUrl === src && (!name || name === photo.buildingName));
    });
    if (!invalid) return slide;
    if (slide.locked || isPinnedPitchSourcePage(slide)) throw Error('PITCH_SOURCE_CHANGED');
    return withoutPropertyMedia(slide);
  });
  return slides.every((page, i) => page === deck.slides[i]) ? deck : pitchDeckSchema.parse({ ...deck, slides });
}

function withoutPropertyMedia(slide: PitchSlide): PitchSlide {
  if (slide.kind === 'spotlight') return { ...slide, variant: 'data-only', image: undefined };
  if (slide.kind === 'project-highlights') return { ...slide, variant: 'spec-cards', image: undefined };
  if (slide.kind === 'monograph-spread') return { ...slide, image: undefined, detailLeft: undefined, detailRight: undefined };
  if (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase') {
    return { ...slide, properties: slide.properties.map(item => ({ ...item, image: undefined })) } as PitchSlide;
  }
  return slide;
}

// The retry response also carries authorization changes for pages outside the requested edit.
export function retryPropertyCleanup(submitted: PitchDeck, result: PitchDeck, targetId: string) {
  const returned = new Map(result.slides.map(page => [page.id, page]));
  const cleared = new Set(submitted.slides.flatMap(page => {
    const next = returned.get(page.id);
    if (page.id === targetId || !next || !pitchSlideImageUrls(page).length || pitchSlideImageUrls(next).length) return [];
    return withoutPropertyMedia(page) === page ? [] : [page.id];
  }));
  if (!cleared.size) return;
  return (deck: PitchDeck): PitchDeck => {
    const slides = deck.slides.map(page => cleared.has(page.id) ? withoutPropertyMedia(page) : page);
    return slides.every((page, i) => page === deck.slides[i]) ? deck : { ...deck, slides };
  };
}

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

function sourceKey(value: unknown) {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

/** Accept a reissued receipt from the generation endpoint for the same source. */
export function retainsRegeneratedPitchSource(previous: PitchDeck, result: PitchDeck) {
  const { sourceRecordId, sourceReceipt } = result;
  if (previous.handoffFingerprint !== result.handoffFingerprint
    || previous.sourceRecordId && previous.sourceRecordId !== sourceRecordId
    || previous.sourceReceipt && (!previous.sourceRecordId || !sourceReceipt)
    || Boolean(sourceRecordId) !== Boolean(sourceReceipt)
    || result.slides.some(page => page.sourceRecordId && page.sourceRecordId !== sourceRecordId)) return false;
  return previous.slides.every((page, index) => canRegeneratePitchSlide(page)
    || sourceKey(result.slides[index]) === sourceKey(page));
}

/** Reconcile by stable page identity only after the new source chain has been checked. */
export function preserveEditedPages(deck: PitchDeck, generated: PitchDeck, origin: PitchOutlinePlan, plan: PitchOutlinePlan) {
  if (origin.scenario !== plan.scenario || origin.language !== plan.language || origin.prompt !== plan.prompt
    || origin.handoffFingerprint !== plan.handoffFingerprint
    || sourceKey([origin.intake, origin.candidates, origin.assumptions, origin.marketSnapshot, origin.briefMaterial])
      !== sourceKey([plan.intake, plan.candidates, plan.assumptions, plan.marketSnapshot, plan.briefMaterial])) return generated;
  const old = new Map(deck.slides.map(page => [page.id, page]));
  const prior = new Map(origin.slides.map(page => [page.id, page]));
  const outline = new Map(plan.slides.map(page => [page.id, page]));
  const slides = generated.slides.map(page => {
    const saved = old.get(page.id);
    const next = outline.get(page.id);
    const before = prior.get(page.id);
    if (!saved || !next || !before || saved.locked || page.locked || isPinnedPitchSourcePage(saved) || saved.generationStatus === 'failed'
      || saved.kind === 'agenda' || page.generationStatus === 'failed') return page;
    if (sourceKey(before) !== sourceKey(next)) return page;
    // A fresh receipt binds the server's new quarterly data. Keep confirmed
    // manual edits (which use a reference attribution) and editable notes.
    if (generated.sourceReceipt && page.provenance === 'official_locked' && saved.provenance === 'official_locked') {
      return { ...page, speakerNotes: saved.speakerNotes ?? page.speakerNotes };
    }
    // A data URI conveys no authorization. Only the new server projection may supply property media.
    if (saved.kind === 'spotlight') {
      if (page.kind !== 'spotlight' || page.buildingName !== saved.buildingName) return page;
      return { ...saved, image: page.image, variant: page.image ? saved.variant : 'data-only' as const, sourceRecordId: generated.sourceRecordId };
    }
    if (before.buildingId || ['monograph-spread', 'project-highlights', 'dual-showcase', 'property-gallery'].includes(saved.kind)) {
      if (page.kind !== saved.kind || sourceKey(pitchSlideImages(saved)) !== sourceKey(pitchSlideImages(page))) return page;
    }
    return { ...saved, sourceRecordId: generated.sourceRecordId };
  });
  return pitchDeckSchema.parse({ ...generated, slides, clientLogo: deck.clientLogo });
}
