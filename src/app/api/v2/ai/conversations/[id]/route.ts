import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { deleteConversation, readConversation, renameConversation } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request, route: { params: Promise<{ id: string }> }) {
  return readConversation((await route.params).id)(request);
}

export const DELETE = withAuditOutcome('v2/ai/conversations/item', async function (request: Request, route: { params: Promise<{ id: string }> }) {
  return deleteConversation((await route.params).id)(request);
});

export const PATCH = withAuditOutcome('v2/ai/conversations/item', async function (request: Request, route: { params: Promise<{ id: string }> }) {
  return renameConversation((await route.params).id)(request);
});
