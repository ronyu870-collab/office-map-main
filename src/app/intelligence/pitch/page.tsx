import { PitchEntry } from '@/src/components/pitch-v2/PitchEntry';
import { pitchStudioEnabled } from '@/src/config/runtimeModuleFlags';

export const dynamic = 'force-dynamic';

export default function PitchPage() {
  return <PitchEntry studioEnabled={pitchStudioEnabled()} classicEnabled={process.env.PITCH_STUDIO_ENABLED === 'true'} />;
}
