import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';

export const GET = withPitchRequest(async () => pitchJson({ enabled: true }));
