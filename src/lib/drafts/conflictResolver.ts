import { cleanDraft } from './security';
import { draftKey } from './identity';
import type { DraftConflict, DraftData, DraftDocument, DraftIdentity, DraftRecord, DraftWriteResult } from './types';

function object(value: unknown): value is DraftData {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Arrays, scalars and explicit nulls are atomic. Omitted keys never remove stored work. */
export function mergeDraft(base: DraftData, patch: DraftData): DraftData {
  const output = { ...base };
  for (const [name, value] of Object.entries(cleanDraft(patch))) {
    const previous = output[name];
    if (!object(value)) output[name] = value;
    else if (Object.keys(value).length) output[name] = mergeDraft(object(previous) ? previous : {}, value);
  }
  return output;
}

export function materializeDraft(record: DraftRecord): DraftData {
  return record.queue.reduce((data, entry) => mergeDraft(data, entry.patch), record.queue[0]?.restart ? {} : record.cloud?.data ?? {});
}
export function conflictValue(data: DraftData, path: string[]) {
  let value: unknown = data;
  for (const part of path) value = object(value) && Object.hasOwn(value, part) ? value[part] : undefined;
  return value;
}

/** The authoritative list comes from Postgres. Both copies survive further edits until a
 * version-checked, explicit resolution, even when this tab chooses to show the local value. */
export function conflictCopies(conflict: DraftConflict, current: DraftData) {
  return { local: conflict.local_value, cloud: conflict.cloud_present ? conflict.cloud_value : undefined,
    current: conflictValue(current, conflict.path) };
}

const validStatus = (value: unknown) => value === 'active' || value === 'archived' || value === 'submitted' || value === 'discarded';
const validTime = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function validateDocument(identity: DraftIdentity, draft: DraftDocument): DraftDocument {
  if (!draft || typeof draft.id !== 'string' || !draft.id || draftKey(identity) !== draftKey(draft)
    || !validStatus(draft.status) || !Number.isSafeInteger(draft.version) || draft.version < 1 || !validTime(draft.updated_at)
    || !Array.isArray(draft.conflicts) || draft.conflicts.length !== draft.conflict_count
    || !draft.conflicts.every(row => row && typeof row.id === 'string' && Array.isArray(row.path)
      && row.path.length && row.path.every(field => typeof field === 'string') && typeof row.cloud_present === 'boolean')
    || !Array.isArray(draft.files) || !draft.files.every(row => row && typeof row.file_id === 'string'
      && typeof row.name === 'string' && typeof row.object_path === 'string' && typeof row.media_type === 'string'
      && Number.isSafeInteger(row.size) && row.size > 0)) throw new Error('DRAFT_INVALID_DOCUMENT');
  return { ...draft, data: cleanDraft(draft.data) };
}

export function validateReceipt(identity: DraftIdentity, operation: string, result: DraftWriteResult) {
  if (result?.operation_id !== operation || !result?.id || !Number.isSafeInteger(result.version) || result.version < 1
    || !validStatus(result.status) || !validTime(result.saved_at) || result.id !== result.draft?.id || result.version > result.draft?.version
    || (result.version === result.draft.version && result.status !== result.draft.status)) {
    throw new Error('DRAFT_INVALID_RECEIPT');
  }
  return validateDocument(identity, result.draft);
}
