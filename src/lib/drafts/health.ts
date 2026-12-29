import type { DraftRecord, DraftSyncState } from './types';

export function storagePhase(error: unknown) {
  return !!error && typeof error === 'object' && 'name' in error
    && ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(String(error.name))
    ? 'quota' as const : 'storage-error' as const;
}

export function draftHealth(record: DraftRecord, online: boolean): Pick<DraftSyncState, 'phase' | 'savedAt'> {
  if (record.queue.length) return { phase: !online ? 'offline' : record.queue[0].attempts > 0 ? 'retrying' : 'local' };
  if (record.cloud?.status && record.cloud.status !== 'active') return { phase: 'archived' };
  if (record.cloud?.conflicts.length) return { phase: 'conflict' };
  if (record.receipt && record.receipt.version > 0 && record.receipt.id === record.cloud?.id
    && record.receipt.version === record.cloud.version && record.receipt.status === record.cloud.status
    && typeof record.receipt.saved_at === 'string' && Number.isFinite(Date.parse(record.receipt.saved_at))) {
    return { phase: 'saved', savedAt: record.receipt.saved_at };
  }
  return { phase: 'idle' };
}
