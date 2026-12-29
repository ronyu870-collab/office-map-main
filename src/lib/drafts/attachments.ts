import { DraftError, draftRequest } from './api';
import { draftOperationId } from './identity';
import { validDraftFileName } from './security';
import type { DraftFile, DraftIdentity, DraftRequest } from './types';

type Prepared = { replayed?: boolean; file_id: string; object_path: string; bucket: string; id: string };
type Upload = (objectPath: string, file: File) => Promise<void>;

const uploadObject: Upload = async (path, file) => {
  const { supabase } = await import('@/src/services/supabaseClient');
  const { error } = await supabase.storage.from('workspace-drafts').upload(path, file, {
    upsert: false, contentType: file.type,
  });
  // A retry may have lost the success response. The completion RPC still proves
  // object ownership, exact byte count and media type before exposing the file.
  if (error && error.name !== 'Duplicate' && !('statusCode' in error && String(error.statusCode) === '409')) {
    const status = Number(error.statusCode ?? error.status);
    if (status === 401 || status === 403) throw new DraftError('DRAFT_FORBIDDEN', status);
    throw new Error('DRAFT_UPLOAD_FAILED');
  }
};

type UploadIntent = { prepare: string; complete: string };
type FileMetadata = Pick<DraftFile, 'name' | 'size' | 'media_type'>;

async function prepareUpload(identity: DraftIdentity, metadata: FileMetadata, operation: UploadIntent,
  request: DraftRequest, signal?: AbortSignal) {
  const record = await request<Prepared>('file-prepare', { ...identity, ...metadata, operation_id: operation.prepare }, { signal });
  if (record.bucket !== 'workspace-drafts' || !record.file_id || !record.id
    || record.object_path !== [identity.owner_id, record.id, record.file_id].join('/')) throw new Error('DRAFT_INVALID_FILE');
  const finish = async (): Promise<DraftFile> => {
    signal?.throwIfAborted();
    const result = await request<Prepared>('file-complete', {
      ...identity, file_id: record.file_id, operation_id: operation.complete,
    }, { signal });
    if (result.file_id !== record.file_id || result.object_path !== record.object_path) throw new Error('DRAFT_UPLOAD_INCOMPLETE');
    return { ...metadata, file_id: record.file_id, object_path: record.object_path };
  };
  return { record, finish };
}

/** A different device can recover an object whose upload or completion response
 * was lost. Reuse the two operation ids and verify it in Storage, never by name. */
export async function recoverDraftAttachment(identity: DraftIdentity, metadata: FileMetadata, operation: UploadIntent,
  signal?: AbortSignal, request = draftRequest) {
  const { record, finish } = await prepareUpload(identity, metadata, operation, request, signal);
  if (!record.replayed) throw new Error('DRAFT_UPLOAD_INCOMPLETE');
  return finish();
}

export function attachmentTransfer(identity: DraftIdentity, file: File, request: DraftRequest = draftRequest, upload = uploadObject,
  operation: UploadIntent = { prepare: draftOperationId(), complete: draftOperationId() }) {
  return async (signal?: AbortSignal): Promise<DraftFile> => {
    if (file.size < 1 || file.size > 25 * 1024 * 1024 || !file.type || !validDraftFileName(file.name)) throw new Error('DRAFT_INVALID_FILE');
    const metadata = { name: file.name, size: file.size, media_type: file.type };
    const { record, finish } = await prepareUpload(identity, metadata, operation, request, signal);
    if (record.replayed) {
      try { return await finish(); }
      catch (error) {
        if (!(error instanceof Error) || error.message !== 'DRAFT_UPLOAD_INCOMPLETE') throw error;
      }
    }
    signal?.throwIfAborted();
    await upload(record.object_path, file);
    return finish();
  };
}
