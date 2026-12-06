import { PitchStudioV2Preview } from '@/src/components/pitch-v2/PitchStudioV2Preview';
import { createSampleSiteSelectionDeck } from '@/src/lib/pitch-v2/sample-deck';

export default function PitchStudioPage() {
  return <PitchStudioV2Preview initialDeck={createSampleSiteSelectionDeck()} />;
}
