import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { mapSelection } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';
export const POST = withAuditOutcome('v2/ai/map-selection', mapSelection);
