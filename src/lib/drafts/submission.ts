import { isSubmissionTime } from './submissionTime';
import { draftRequest } from './api';
import { draftOperationId, draftScope } from './identity';
import type { DraftDocument, DraftIdentity, DraftRequest } from './types';

type SubmissionReceipt = { operation_id: string; version: number; submitted_at: string; submission_id: string };

/** A submitter passes this intent to the business command. Only that transaction's
 * trusted writer may mark the revision as submitted, never this browser. */
export function submissionIntent(draft: DraftDocument, operationId = draftOperationId()) {
  if (draft.status !== 'active' || draft.conflicts.length) throw new Error('DRAFT_SYNC_REQUIRED');
  return { draft_pk: draft.id, version: draft.version, operation_id: operationId };
}

export async function draftSubmissionStatus(identity: DraftIdentity, operationId: string, request: DraftRequest = draftRequest) {
  const result = await request<{ submitted: boolean; receipt: SubmissionReceipt | null }>(
    'submission-status', { ...draftScope(identity), draft_id: identity.draft_id, operation_id: operationId });
  if (result?.submitted === false && result.receipt == null) return null;
  if (result?.submitted !== true || result.receipt?.operation_id !== operationId
    || typeof result.receipt.submission_id !== 'string' || !result.receipt.submission_id.trim()
    || !isSubmissionTime(result.receipt.submitted_at)
    || !Number.isSafeInteger(result.receipt.version) || result.receipt.version < 1) throw new Error('DRAFT_INVALID_RECEIPT');
  return result.receipt;
}
