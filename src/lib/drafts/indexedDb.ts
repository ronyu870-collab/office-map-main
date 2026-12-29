/** Blocked IDB upgrades and embedded browsers may deliver neither success nor
 * error. Close a late open and abort stalled writes before falling back. */
export function openDraftStorage(request: IDBOpenDBRequest, upgrade?: (db: IDBDatabase) => void) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let abandoned = false;
    const expire = () => {
      abandoned = true;
      clearTimeout(timer);
      reject(new Error('DRAFT_STORAGE_BLOCKED'));
    };
    const timer = setTimeout(expire, 800);
    if (upgrade) request.onupgradeneeded = () => {
      // Exceptions in an IDB event handler escape the promise executor. Abort
      // the version change so a partially created store cannot be committed.
      try {
        if (abandoned) { request.transaction?.abort(); return; }
        upgrade(request.result);
      } catch (error) {
        abandoned = true;
        clearTimeout(timer);
        try { request.transaction?.abort(); } catch { /* Already aborted. */ }
        reject(error);
      }
    };
    request.onblocked = expire;
    request.onerror = () => { clearTimeout(timer); reject(request.error); };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (abandoned) request.result.close();
      else resolve(request.result);
    };
  });
}

export function draftTransaction<T>(tx: IDBTransaction, setup: (
  resolve: (value: T) => void, reject: (error: unknown) => void,
) => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      try { tx.abort(); } catch { /* Already closed by the browser. */ }
      reject(new Error('DRAFT_STORAGE_TIMEOUT'));
    }, 2000);
    setup(resolve, reject);
  }).finally(() => clearTimeout(timer));
}
