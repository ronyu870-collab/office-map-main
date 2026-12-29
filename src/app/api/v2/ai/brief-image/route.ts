import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { briefImage } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const POST = withAuditOutcome('v2/ai/brief-image', briefImage);
