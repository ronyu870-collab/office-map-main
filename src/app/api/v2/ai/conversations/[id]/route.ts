import { deleteConversation, readConversation, renameConversation } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';

export async function GET(request: Request, route: { params: Promise<{ id: string }> }) {
  return readConversation((await route.params).id)(request);
}

export async function DELETE(request: Request, route: { params: Promise<{ id: string }> }) {
  return deleteConversation((await route.params).id)(request);
}

export async function PATCH(request: Request, route: { params: Promise<{ id: string }> }) {
  return renameConversation((await route.params).id)(request);
}
