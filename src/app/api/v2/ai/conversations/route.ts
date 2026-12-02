import { createConversation, listConversations } from '@/src/features/colliers-ai/server/http';

export const runtime = 'nodejs';
export const GET = listConversations;
export const POST = createConversation;
