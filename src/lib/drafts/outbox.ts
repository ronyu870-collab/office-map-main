import { mergeDraft, validateReceipt } from './conflictResolver';
import { draftOperationId } from './identity';
import { cleanDraft } from './security';
import type { DraftData, DraftOperation, DraftRecord, DraftSave, DraftWriteResult } from './types';

export const CLOUD_DELAY = 800;
export const MAX_WAIT = 5000;
export const LEASE_MS = 45000; // longer than the transport timeout
export const retryDelay = (attempts: number) => Math.min(60_000, 1000 * 2 ** Math.min(Math.max(0, attempts - 1), 6));

export function pendingOperation(patch: DraftData, tab: string, expected: number, now: number): DraftOperation {
  return { operation_id: draftOperationId(), expected_version: expected, patch: cleanDraft(patch), tab,
    createdAt: now, editedAt: now, attempts: 0, retryAt: 0 };
}
// A scalar/array/null followed by an object is a replacement boundary. Merging
// those into a single deep patch would resurrect removed siblings from the cloud.
function replacesParent(previous: DraftData, next: DraftData): boolean {
  return Object.entries(next).some(([key, value]) => {
    if (!Object.hasOwn(previous, key) || !value || typeof value !== 'object' || Array.isArray(value)) return false;
    const old = previous[key];
    return !old || typeof old !== 'object' || Array.isArray(old)
      || replacesParent(old as DraftData, value as DraftData);
  });
}
export function reconcileOpening(record: DraftRecord) {
  const first = record.queue[0], cloud = record.cloud;
  if (!first || first.attempts || !cloud) return;
  if (first.begin && cloud.status !== 'active' && first.expected_version === 0 && !record.archive) {
    first.restart = true;
    for (const entry of record.queue) {
      if (!entry.attempts && entry.tab === first.tab && entry.expected_version === 0) entry.expected_version = cloud.version;
    }
  }
  delete first.begin;
}
// If two offline edits are coalesced across a clear, the server will never see
// the preceding value. Split at that boundary and keep ordinary typing batched.
function clearsValue(before: unknown, after: unknown, atomic = false): boolean {
  if (before === after || before == null || before === '' || (Array.isArray(before) && !before.length)) return false;
  if (after == null || after === '') return true;
  if (Array.isArray(before) && Array.isArray(after)) {
    return after.length < before.length || before.some((value, i) => clearsValue(value, after[i], true));
  }
  if (typeof before !== 'object' || typeof after !== 'object' || Array.isArray(before) || Array.isArray(after)) return false;
  return Object.keys(atomic ? before : after).some(key => clearsValue((before as DraftData)[key], (after as DraftData)[key], atomic));
}

type Preserve = (entry: DraftOperation) => void;

export function enqueue(record: DraftRecord, change: DraftOperation, preserve?: Preserve) {
  if (record.queue.some(item => item.operation_id === change.operation_id)) return;
  const tail = record.queue.at(-1);
  // Once a request may have reached the server its payload and base are immutable.
  if (tail && !tail.attempts && (tail.tab === change.tab || (tail.oversized && preserve)) && tail.expected_version === change.expected_version
      && !replacesParent(tail.patch, change.patch) && (tail.oversized || !clearsValue(tail.patch, change.patch))) {
    if (tail.oversized) {
      if (tail.tab !== change.tab || clearsValue(tail.patch, change.patch)) preserve?.(tail);
      delete tail.oversized;
      tail.operation_id = change.operation_id;
      tail.tab = change.tab;
      tail.createdAt = change.createdAt;
    }
    tail.patch = mergeDraft(tail.patch, change.patch);
    tail.editedAt = change.editedAt;
  } else record.queue.push(change);
  reconcileOpening(record);
  record.updatedAt = change.editedAt;
}
// A size rejection is definitive. A different editor's replacement keeps a
// local recovery point, including if its input arrived before the rejection.
export function rejectedSize(record: DraftRecord, op: string, owner: string, preserve?: Preserve) {
  const head = record.queue[0];
  if (!head || head.operation_id !== op || head.lease?.owner !== owner) return;
  delete head.lease;
  head.attempts = 0;
  head.retryAt = 0;
  head.oversized = true;
  const following = record.queue[1];
  if (following && !following.attempts && (following.tab === head.tab || preserve) &&
      following.expected_version === head.expected_version && !replacesParent(head.patch, following.patch)) {
    if (following.tab !== head.tab || clearsValue(head.patch, following.patch)) preserve?.(head);
    head.tab = following.tab;
    head.patch = mergeDraft(head.patch, following.patch);
    head.editedAt = following.editedAt;
    head.operation_id = following.operation_id;
    delete head.oversized;
    record.queue.splice(1, 1);
  }
}
export function readyAt(entry: DraftOperation, immediate: boolean) {
  return Math.max(entry.lease?.until ?? 0, immediate ? 0 : entry.attempts ? entry.retryAt
    : Math.min(entry.createdAt + MAX_WAIT, entry.editedAt + CLOUD_DELAY));
}
export function claim(record: DraftRecord, owner: string, now: number, immediate: boolean): DraftSave | null {
  const entry = record.queue[0];
  if (!entry || readyAt(entry, immediate) > now || (record.command?.until ?? 0) > now
      || (record.cloud && record.cloud.status !== 'active' && !entry.restart)) return null;
  entry.lease = { owner, until: now + LEASE_MS };
  entry.attempts++;
  return { ...record.identity, patch: entry.patch, expected_version: entry.expected_version, operation_id: entry.operation_id };
}
export function postpone(record: DraftRecord, op: string, owner: string, now: number) {
  const head = record.queue[0];
  if (head?.operation_id !== op || head.lease?.owner !== owner) return;
  delete head.lease;
  head.retryAt = now + retryDelay(head.attempts);
}

export function acknowledge(record: DraftRecord, op: string, result: DraftWriteResult) {
  const head = record.queue[0];
  if (head?.operation_id !== op) return;
  const cloud = validateReceipt(record.identity, op, result);
  if (result.version < head.expected_version) throw new Error('DRAFT_INVALID_RECEIPT');
  record.queue.shift();
  if (record.queue[0]) delete record.queue[0].begin;
  if (!record.cloud || cloud.version >= record.cloud.version) record.cloud = cloud;
  // A following edit in this tab may be based on our not-yet-acknowledged patch.
  // Never silently rebase past another user's/tab's intermediate version.
  if (result.previous_version === head.expected_version && result.version === head.expected_version + 1
      && result.version === cloud.version && !cloud.conflicts.length) {
    for (const pending of record.queue) {
      if (pending.tab === head.tab && !pending.attempts && pending.expected_version === head.expected_version) {
        pending.expected_version = result.version;
      }
    }
  }
  record.receipt = { id: result.id, operation_id: op, status: result.status, saved_at: result.saved_at, version: result.version };
}
