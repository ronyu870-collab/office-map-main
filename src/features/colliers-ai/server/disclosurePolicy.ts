import 'server-only';

export type DisclosureMode = 'open' | 'strict';

// The caller has already authorized the account. Role-based routing can be added here.
export function conversationDisclosureMode(): DisclosureMode {
  return process.env.COLLIERS_AI_DISCLOSURE_MODE === 'strict' ? 'strict' : 'open';
}
