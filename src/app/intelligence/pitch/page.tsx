import { PitchWorkspace } from '@/src/components/pitch/PitchWorkspace';
import { PitchEntry } from '@/src/components/pitch-v2/PitchEntry';

export default function PitchPage() {
  return process.env.PITCH_STUDIO_V2_ENABLED === 'true' ? <PitchEntry /> : <PitchWorkspace />;
}
