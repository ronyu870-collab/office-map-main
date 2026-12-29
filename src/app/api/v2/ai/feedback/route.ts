import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { submitFeedback } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';
export const POST = withAuditOutcome('v2/ai/feedback', submitFeedback);
