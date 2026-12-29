import { draftKey } from './identity';
import type { DraftIdentity } from './types';

/** Broadcast is just a wake-up signal. The IDB transaction lease is the source of truth;
 * browsers without BroadcastChannel still serialize writes and preserve both sides. */
export function coordinateDraft(identity: DraftIdentity, changed: () => void) {
  try {
    if (typeof window === 'undefined' || !window.BroadcastChannel) return null;
    const channel = new window.BroadcastChannel('workspace-drafts.' + draftKey(identity));
    channel.onmessage = event => { if (event.data === 'changed') changed(); };
    return {
      notify() { try { channel.postMessage('changed'); } catch { /* Storage already committed. */ } },
      close() { try { channel.close(); } catch { /* Closing the editor must still finish. */ } },
    };
  } catch { return null; }
}
