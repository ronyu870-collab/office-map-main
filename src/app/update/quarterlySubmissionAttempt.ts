import { isMasterAreaChanged } from '@/src/lib/quarterly/masterAreaError';
import { draftCacheKey, type DraftIdentity, type DraftStorage } from './quarterlyDraftStore';

export interface QuarterlyBatch {
  p_user_id: string;
  p_user_name: string;
  p_year: number;
  p_quarter: number;
  p_tab: string;
  p_regular_rows: Record<string, unknown>[];
  p_future_rows: Record<string, unknown>[];
}
export interface SubmissionReceipt { regular_count: number; future_count: number; submitted_at: string }
export interface SubmissionOutcome { receipt: SubmissionReceipt; reused: boolean }
interface Attempt { requestId: string; batch: QuarterlyBatch; receipt?: SubmissionReceipt; rejected?: { code: string; message: string } }

export function isDefiniteSubmissionRejection(error: unknown): error is { code: string; message: string } {
  if (isMasterAreaChanged(error)) return true;
  const value = error as { code?: string; message?: string };
  if (value?.code === '42501' && /^(regular|future)_submission_assignment_or_category_mismatch$/.test(value.message ?? '')) return true;
  return value?.code === '22023' && /^(invalid_submission_(numeric|numeric_range|payload|row|row_id|tab|period)|quarterly_override_conflict|duplicate_submission_row|vacant_area_exceeds_total|regular_submission_assignment_or_category_mismatch|future_submission_assignment_or_category_mismatch|submission_period_changed)(:|$)/.test(value.message ?? '');
}

/** Retains the exact request across retries/restarts, including ambiguous timeouts. */
export class QuarterlySubmissionAttempt {
  private inFlight: Promise<SubmissionOutcome> | null = null;
  private inFlightReceipt: Promise<SubmissionReceipt> | null = null;
  private attempt: Attempt | null = null;
  private key: string;
  constructor(private identity: DraftIdentity, private storage: DraftStorage | null) {
    this.key = `${draftCacheKey(identity)}:submission`;
    this.refreshPending();
  }
  private parse(raw: string): Attempt {
    const saved = JSON.parse(raw) as Attempt;
    if (!saved.requestId || saved.batch.p_user_id !== this.identity.userId || saved.batch.p_year !== this.identity.year || saved.batch.p_quarter !== this.identity.quarter || saved.batch.p_tab !== this.identity.tab) throw new Error('提交恢复副本无效，请导出后联系管理员。');
    return saved;
  }
  private refreshPending() {
    const raw = this.storage?.getItem(this.key);
    if (raw) this.attempt = this.parse(raw);
    // Each request also has its own durable record. Another window can replace
    // the shared pointer, but cannot erase an unresolved request's identity.
    const candidates: Attempt[] = [];
    for (let index = 0; index < (this.storage?.length ?? 0); index++) {
      const key = this.storage?.key?.(index);
      if (!key?.startsWith(`${this.key}:request:`)) continue;
      const record = this.storage?.getItem(key);
      if (record) candidates.push(this.parse(record));
    }
    const canonical = candidates.find((item) => item.requestId === this.attempt?.requestId);
    if (canonical) this.attempt = canonical;
    const pending = candidates.find((item) => !item.receipt && !item.rejected);
    if (pending) this.attempt = pending;
  }
  private persist(attempt: Attempt) {
    if (!this.storage) throw new Error('no_storage');
    this.storage.setItem(`${this.key}:request:${attempt.requestId}`, JSON.stringify(attempt));
    this.storage.setItem(this.key, JSON.stringify(attempt));
  }
  hasPending() { return Boolean(this.attempt && !this.attempt.receipt && !this.attempt.rejected); }
  getPendingBatch() { return this.hasPending() ? this.attempt?.batch : null; }
  submit(batch: QuarterlyBatch | null, send: (batch: QuarterlyBatch, requestId: string) => Promise<SubmissionReceipt>): Promise<SubmissionReceipt> {
    if (this.inFlightReceipt) return this.inFlightReceipt;
    this.inFlightReceipt = this.submitWithOutcome(batch, send)
      .then((outcome) => outcome.receipt)
      .finally(() => { this.inFlightReceipt = null; });
    return this.inFlightReceipt;
  }
  submitWithOutcome(batch: QuarterlyBatch | null, send: (batch: QuarterlyBatch, requestId: string) => Promise<SubmissionReceipt>): Promise<SubmissionOutcome> {
    if (this.inFlight) return this.inFlight;
    const run = async (): Promise<SubmissionOutcome> => {
      const pendingId = this.hasPending() ? this.attempt?.requestId : null;
      this.refreshPending();
      // A recovery click may race with another tab confirming the same request.
      if (!batch && pendingId && this.attempt?.requestId === pendingId && this.attempt.receipt) return { receipt: this.attempt.receipt, reused: false };
      if (batch && this.attempt?.receipt) {
        // Acknowledging master edits clears only their intent flags. Compare
        // against that state too, without changing the frozen retry payload.
        const confirmed = this.attempt.batch;
        const incoming = JSON.stringify(batch);
        const acknowledged = JSON.stringify(confirmed, (key, value) =>
          key === 'owner_edited' || key === 'property_management_edited' ? false : value);
        if (incoming === acknowledged || incoming === JSON.stringify(confirmed)) {
          return { receipt: this.attempt.receipt, reused: true };
        }
      }
      if (!this.hasPending()) {
        if (!batch) throw new Error('当前没有待核验的提交，请查看提交记录。');
        this.attempt = { requestId: crypto.randomUUID(), batch: JSON.parse(JSON.stringify(batch)) as QuarterlyBatch };
        try { this.persist(this.attempt); }
        catch { this.attempt = null; throw new Error('无法保存提交恢复凭据。请先导出草稿并允许本机存储，再提交。'); }
      }
      const attempt = this.attempt!;
      try {
        const receipt = await send(attempt.batch, attempt.requestId);
        if (!receipt || receipt.regular_count !== attempt.batch.p_regular_rows.length || receipt.future_count !== attempt.batch.p_future_rows.length || !Number.isFinite(Date.parse(receipt.submitted_at))) throw new Error('提交回执校验失败；请使用相同请求重试核验，勿创建新提交。');
        attempt.receipt = receipt;
        try { this.persist(attempt); } catch { /* durable pending record still retries the same server key */ }
        return { receipt, reused: false };
      } catch (error) {
        // Only an explicit known SQL validation error proves this transaction
        // rolled back. Timeouts, malformed receipts and authorization errors
        // remain unresolved and must keep the original key.
        if (isDefiniteSubmissionRejection(error)) {
          attempt.rejected = { code: error.code, message: error.message };
          try { this.persist(attempt); } catch { /* fail closed on restart */ }
        }
        throw error;
      }
    };
    // Browser-wide lock coordinates distinct windows. The immutable per-request
    // records still protect recovery on browsers without the Web Locks API.
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    const withLock = async (): Promise<SubmissionOutcome> => locks ? await locks.request(this.key, run) : await run();
    this.inFlight = withLock().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }
}

