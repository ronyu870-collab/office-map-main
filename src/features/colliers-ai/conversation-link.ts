import { BROKER_ID } from '@/src/lib/broker/links';

export const AI_CONVERSATION_PREFIX = '/ai?conversation=';

export function aiConversationId(value: string | null) {
  return value?.length === 36 && BROKER_ID.test(value) ? value.toLowerCase() : undefined;
}

export function aiConversationHref(id: string) {
  const conversation = aiConversationId(id);
  return conversation ? AI_CONVERSATION_PREFIX + conversation : '/ai';
}
