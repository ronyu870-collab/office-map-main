import { draftIdentity, draftKey } from './identity';
import type { DraftIdentity, DraftOperation, DraftRecord } from './types';
import { materializeDraft, validateDocument } from './conflictResolver';
import { cleanDraft } from './security';
import { draftTransaction, openDraftStorage } from './indexedDb';
import { LEASE_MS } from './outbox';

export const DRAFT_DATABASE = 'colliers.workspace-drafts.v1';
const STORE = 'workspace';
const FILES = 'workspace-files';
type Update = (record: DraftRecord, preserve: (entry: DraftOperation) => void) => void;
const copyKey = (identity: DraftIdentity, id: string) => ['oversized', draftKey(identity), id];
export interface DraftStore {
  read(identity: DraftIdentity): Promise<DraftRecord>;
  mutate(identity: DraftIdentity, update: Update): Promise<DraftRecord>;
  pending(ownerId: string): Promise<DraftIdentity[]>;
  oversized(scope: DraftIdentity, ids: string[]): Promise<unknown[]>;
}

function blank(scope: DraftIdentity): DraftRecord {
  const identity = draftIdentity(scope.owner_id, scope.module, scope.draft_id, scope.organization_id);
  return { key: draftKey(identity), identity, cloud: null, queue: [], updatedAt: 0 };
}

const identifier = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const counter = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** An interrupted upgrade can leave one record unreadable. Never dispatch it,
 * reassign its ownership or overwrite its only copy with an empty queue. */
function checkedRecord(record: DraftRecord, initial: DraftRecord) {
  if (record.key !== initial.key || draftKey(record.identity) !== initial.key || !Array.isArray(record.queue)
      || !counter(record.updatedAt) || (record.command && (!identifier(record.command.id) || !counter(record.command.until)))
      || (record.oversizedCopies !== undefined && (!Array.isArray(record.oversizedCopies)
        || !record.oversizedCopies.every(identifier)))) throw new Error('DRAFT_STORAGE_INVALID');
  record.identity = initial.identity;
  // A lease lasts 45 s and the largest retry is 60 s. A corrupt clock must
  // not lock the editor forever or overflow the browser's signed timer.
  const now = Date.now(), latest = now + 2 * LEASE_MS;
  if (record.updatedAt > latest) record.updatedAt = now;
  if (record.command && record.command.until > latest) delete record.command;
  if (record.cloud !== null) record.cloud = validateDocument(initial.identity, record.cloud);
  const operations = new Set<string>();
  for (const op of record.queue) {
    if (!op || !identifier(op.operation_id) || operations.has(op.operation_id) || typeof op.tab !== 'string' || !op.tab
        || ![op.attempts, op.retryAt, op.expected_version, op.createdAt, op.editedAt].every(counter)
        || [op.begin, op.restart, op.oversized].some(flag => flag !== undefined && typeof flag !== 'boolean')
        || (op.lease && (typeof op.lease.owner !== 'string' || !op.lease.owner || !counter(op.lease.until)))) {
      throw new Error('DRAFT_STORAGE_INVALID');
    }
    if (op.lease && op.lease.until > latest) delete op.lease;
    if (op.retryAt > latest) op.retryAt = 0;
    if (op.createdAt > latest) op.createdAt = now;
    if (op.editedAt > latest) op.editedAt = now;
    operations.add(op.operation_id);
    op.patch = cleanDraft(op.patch);
  }
  if (record.archive && (!identifier(record.archive.operation_id) || !identifier(record.archive.id)
      || !counter(record.archive.version) || !record.archive.version || record.archive.id !== record.cloud?.id)) {
    throw new Error('DRAFT_STORAGE_INVALID');
  }
  return record;
}

/** One durable record contains the last verified cloud document and every unacknowledged
 * patch. Claim, append and receipt are atomic across tabs. No TTL, size-based trimming or
 * audit-queue cleanup can remove unsynced edits. */
export class IndexedDraftStore implements DraftStore {
  private database?: Promise<IDBDatabase>;
  constructor(private readonly name = DRAFT_DATABASE) {}

  private open() {
    if (this.database) return this.database;
    if (typeof indexedDB === 'undefined') throw new Error('DRAFT_STORAGE_UNAVAILABLE');
    const request = indexedDB.open(this.name, 2);
    this.database = openDraftStorage(request, db => {
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
      const store = db.objectStoreNames.contains(STORE) ? request.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: 'key' });
      if (!store.indexNames.contains('by_owner')) store.createIndex('by_owner', 'identity.owner_id');
    }).then(db => {
      db.onversionchange = () => { db.close(); this.database = undefined; };
      db.onclose = () => { this.database = undefined; };
      return db;
    }, error => { this.database = undefined; throw error; });
    return this.database;
  }

  /** Binary originals are staged independently. No Blob can enter the JSON outbox. */
  async original(scope: DraftIdentity, slot: string, file?: File): Promise<File | undefined> {
    const db = await this.open();
    const key = [draftKey(scope), slot];
    const tx = db.transaction(FILES, file ? 'readwrite' : 'readonly', { durability: 'strict' });
    return draftTransaction<File | undefined>(tx, (resolve, reject) => {
      const store = tx.objectStore(FILES);
      if (file) store.put(file, key);
      const read = file ? null : store.get(key);
      tx.oncomplete = () => resolve(file ?? read?.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  private async transaction(scope: DraftIdentity, update?: Update): Promise<DraftRecord> {
    const initial = blank(scope);
    const db = await this.open();
    const tx = db.transaction(STORE, update ? 'readwrite' : 'readonly', { durability: 'strict' });
    return draftTransaction<DraftRecord>(tx, (resolve, reject) => {
      const store = tx.objectStore(STORE);
      const read = store.get(initial.key);
      let result = initial;
      let failure: unknown;
      read.onsuccess = () => {
        try {
          result = read.result === undefined ? initial : checkedRecord(read.result, initial);
          if (update) {
            update(result, entry => {
              // A cross-tab replacement must not destroy the only copy of a rejected edit.
              // Separate compound keys share the write transaction but have no by_owner
              // index entry. Ordinary saves and center listings never deserialize the body.
              const ids = result.oversizedCopies ??= [];
              if (ids.includes(entry.operation_id)) return;
              const copy = { version: entry.expected_version, editedAt: entry.editedAt,
                data: materializeDraft({ ...result, queue: [entry] }) };
              store.add({ key: copyKey(initial.identity, entry.operation_id), copy });
              ids.push(entry.operation_id);
            });
            if (result.key !== initial.key || draftKey(result.identity) !== initial.key) throw new Error('DRAFT_ACCOUNT_CHANGED');
            const put = store.put(result);
            put.onerror = () => { failure = put.error; };
          }
        } catch (error) {
          failure = error;
          try { tx.abort(); } catch { reject(error); }
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('DRAFT_STORAGE_UNAVAILABLE'));
    });
  }
  read(identity: DraftIdentity) { return this.transaction(identity); }
  mutate(identity: DraftIdentity, update: Update) { return this.transaction(identity, update); }
  async oversized(scope: DraftIdentity, ids: string[]) {
    const db = await this.open();
    const identity = blank(scope).identity;
    const tx = db.transaction(STORE, 'readonly');
    return draftTransaction<unknown[]>(tx, (resolve, reject) => {
      const store = tx.objectStore(STORE);
      const reads = ids.map(id => store.get(copyKey(identity, id)));
      tx.oncomplete = () => {
        if (reads.some(read => !read.result?.copy)) reject(new Error('DRAFT_COPY_NOT_FOUND'));
        else resolve(reads.map(read => read.result.copy));
      };
      tx.onabort = () => reject(tx.error);
    });
  }
  async pending(ownerId: string, includeActive = false, includeCopies = false): Promise<DraftIdentity[]> {
    const db = await this.open();
    const tx = db.transaction(STORE, 'readonly');
    return draftTransaction<DraftIdentity[]>(tx, (resolve, reject) => {
      const request = tx.objectStore(STORE).index('by_owner').openCursor(IDBKeyRange.only(ownerId));
      const result: DraftIdentity[] = [];
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        try {
          const record = checkedRecord(cursor.value, blank(cursor.value.identity));
          if (record.identity.owner_id === ownerId && (record.queue.length || record.archive
              || (includeActive && record.cloud?.status === 'active')
              || (includeCopies && record.oversizedCopies?.length))) result.push(record.identity);
        } catch { /* Keep damaged data intact and continue with independent drafts. */ }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  }
}

export const draftStore = new IndexedDraftStore();
