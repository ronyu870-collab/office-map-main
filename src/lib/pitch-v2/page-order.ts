import type { PitchSlide } from './types';

export function movePitchPage(slides: PitchSlide[], sourceId: string, targetId: string, after: boolean) {
  const source = slides.find(slide => slide.id === sourceId);
  if (!source || sourceId === targetId) return slides;
  const remaining = slides.filter(slide => slide !== source);
  const target = remaining.findIndex(slide => slide.id === targetId);
  const index = target + Number(after);
  if (target < 0 || slides[index] === source) return slides;
  return [...remaining.slice(0, index), source, ...remaining.slice(index)];
}

export function removePitchPages(slides: PitchSlide[], ids: ReadonlySet<string>) {
  const remaining = slides.filter(slide => !ids.has(slide.id));
  return remaining.length > 0 && remaining.length < slides.length ? remaining : slides;
}

export function copyPitchPages(slides: PitchSlide[], ids: ReadonlyMap<string, string>) {
  return slides.flatMap(slide => {
    const id = ids.get(slide.id);
    return id ? [slide, { ...structuredClone(slide), id }] : [slide];
  });
}
