export type PresenterMessage = { kind: 'page' | 'navigate'; index: number };

export function presenterChannel(session: string, receive: (message: PresenterMessage) => void, host = window) {
  const key = `pitch-presenter:${session}`;
  let channel: BroadcastChannel | undefined;
  function onMessage(value: unknown) {
    if (value && typeof value === 'object' && 'kind' in value && 'index' in value &&
      (value.kind === 'page' || value.kind === 'navigate') && typeof value.index === 'number' &&
      Number.isSafeInteger(value.index) && value.index >= 0) {
      receive({ kind: value.kind, index: value.index });
    }
  }
  function fromStorage(event: StorageEvent) {
    if (event.key !== key || !event.newValue) return;
    try { onMessage(JSON.parse(event.newValue)); }
    catch { /* Ignore unrelated storage data. */ }
  }
  host.addEventListener('storage', fromStorage);
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(key);
      channel.onmessage = event => onMessage(event.data);
    }
  } catch { /* Use storage events if the channel is restricted. */ }
  return {
    send(message: PresenterMessage) {
      try {
        if (channel) {
          channel.postMessage(message);
          return;
        }
      } catch { /* A blocked channel can still use storage events. */ }
      try {
        host.localStorage.setItem(key, JSON.stringify(message));
        host.localStorage.removeItem(key);
      } catch { /* Both browser transports may be restricted. */ }
    },
    close() {
      channel?.close();
      host.removeEventListener('storage', fromStorage);
    },
  };
}
