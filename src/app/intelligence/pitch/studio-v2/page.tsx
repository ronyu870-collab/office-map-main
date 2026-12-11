import { PitchStudioV2Preview } from '@/src/components/pitch-v2/PitchStudioV2Preview';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { assignDeckMedia } from '@/src/lib/pitch-v2/deck-media';
import { pitchLanguageSchema } from '@/src/lib/pitch-v2/locale';
import { createPitchPreset, createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';

export default async function PitchStudioPage({ searchParams }: { searchParams: Promise<{ language?: string }> }) {
  const language = pitchLanguageSchema.safeParse((await searchParams).language).data;
  const deck = language && language !== 'zh' ? createPitchPreset('law-firm', language, undefined, mediaSnapshot).deck
    : assignDeckMedia({ ...createSampleSiteSelectionDeck(), scenario: 'site-selection' }, { assets: mediaSnapshot, title: '国际律所 CBD 升级选址' });
  return <PitchStudioV2Preview initialDeck={deck} useModelRefinement />;
}
