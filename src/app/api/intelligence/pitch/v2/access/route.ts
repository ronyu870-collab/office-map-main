import { evaluatePermission } from '@/src/lib/permissions';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';

export const GET = withPitchRequest(async ({ authority }) => pitchJson({
  enabled: true, canManage: !!authority.permissions && evaluatePermission(authority.permissions, 'manage'),
}));
