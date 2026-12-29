import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { knowledgeDocument } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';
export const POST = withAuditOutcome('v2/ai/knowledge/document', knowledgeDocument);
