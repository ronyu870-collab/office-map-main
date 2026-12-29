import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { draftRequest } from './api';
import { isSubmissionTime } from './submissionTime';
import { adminSubmission } from '@/src/services/adminSubmission';
import { draftSubmissionStatus, submissionIntent } from './submission';
import type { DraftDocument } from './types';

export type OverrideRequest = { id: string; tab: string; body: string; final?: boolean };
export type OverrideReceipt = { regular_count: number; future_count: number; submitted_at: string };
type Command = {
  p_year: number; p_quarter: number; p_tab: string; p_reason: string | null;
  p_regular_rows: unknown[]; p_future_rows: unknown[];
};

/** On an ambiguous final response only the trusted receipt can confirm success.
 * For an intermediate category, replaying the original request is idempotent. */
export async function sendOverride(args: Command, requestId: string, actor?: string, revision?: DraftDocument | null, final = true) {
  const intent = revision ? { ...submissionIntent(revision, requestId), final } : undefined;
  try {
    const result = await adminSubmission<OverrideReceipt>('update/admin-override', {
      ...args, p_request_id: requestId, ...(intent ? { p_draft: intent } : {}),
    }, actor);
    if (result?.regular_count !== args.p_regular_rows.length || result.future_count !== args.p_future_rows.length
      || !isSubmissionTime(result.submitted_at)) throw new Error('提交回执未确认，请保留当前修改并重试。');
    return result;
  } catch (error) {
    const failure = error as { status?: number; code?: string };
    if ((failure?.status && failure.status >= 400 && failure.status < 500)
      || ['42501', '22023', '23514'].includes(failure?.code ?? '')) throw error;
    if (intent && final && revision) {
      const receipt = await withRequestTimeout(900, undefined, signal =>
        draftSubmissionStatus(revision, requestId, (action, input) =>
          draftRequest(action, input, { signal }))).catch(() => null);
      if (receipt?.version === intent.version && receipt.submission_id === requestId) {
        return { regular_count: args.p_regular_rows.length, future_count: args.p_future_rows.length,
          submitted_at: receipt.submitted_at };
      }
    }
    throw error;
  }
}
