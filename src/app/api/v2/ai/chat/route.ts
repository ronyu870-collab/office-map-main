import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { chat } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const POST = withAuditOutcome('v2/ai/chat', chat);
