import { isSubmissionTime } from '@/src/lib/drafts/submissionTime';
import type { LeaseTransaction } from '@/src/types/lease-transaction';

export const unconfirmedLeaseRevision = '未能确认本次修改。已保留当前输入，请核对成交记录后重试。';

export type LeaseRevisionSource = Pick<LeaseTransaction, 'family_id' | 'version_no' | 'submitter_id'>;

export type LeaseRevisionRequest = {
  p_source_id: string;
  p_expected_updated_at: string;
  p_patch: object;
  p_reason?: string | null;
};

// A no-op can return the original active row. Only a direct successor confirms an edit.
export function matchesLeaseRevision(
  data: unknown,
  request: LeaseRevisionRequest,
  source: LeaseRevisionSource,
): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const row = data as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id.trim() || row.id === request.p_source_id ||
      row.record_status !== 'active' || row.supersedes_id !== request.p_source_id ||
      typeof row.family_id !== 'string' || !row.family_id.trim() ||
      typeof row.version_no !== 'number' || !Number.isSafeInteger(row.version_no) || row.version_no < 2 ||
      !isSubmissionTime(row.updated_at) || !isSubmissionTime(request.p_expected_updated_at) ||
      Date.parse(row.updated_at) <= Date.parse(request.p_expected_updated_at)) return false;

  if (!source || row.family_id !== source.family_id || row.submitter_id !== source.submitter_id ||
      source.version_no === undefined || row.version_no !== source.version_no + 1) return false;
  if (request.p_reason && row.modification_reason !== request.p_reason.trim()) return false;
  return Object.entries(request.p_patch).every(([key, value]) => {
    // Older databases have neither manual-building column. Only the default is equivalent.
    if (value === false && (key === 'is_manual_building' || key === 'is_manual_old_building') &&
        !('is_manual_building' in row) && !('is_manual_old_building' in row)) return true;
    return row[key] === value;
  });
}
