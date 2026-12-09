import { PitchStudioV2Preview } from '@/src/components/pitch-v2/PitchStudioV2Preview';
import { pitchLanguageSchema } from '@/src/lib/pitch-v2/locale';
import { createPitchPreset, createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';

export default async function PitchStudioPage({ searchParams }: { searchParams: Promise<{ language?: string }> }) {
  const language = pitchLanguageSchema.safeParse((await searchParams).language).data;
  const deck = language && language !== 'zh' ? createPitchPreset('law-firm', language).deck : createSampleSiteSelectionDeck();
  return <PitchStudioV2Preview initialDeck={deck} useModelRefinement />;
}
