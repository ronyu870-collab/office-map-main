import { isSubmissionTime } from '@/src/lib/drafts/submissionTime';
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
type DraftRevision = { id: string; version: number };
interface Attempt { draft?: DraftRevision; requestId: string; batch: QuarterlyBatch; receipt?: SubmissionReceipt; rejected?: { code: string; message: string } }

export function isDefiniteSubmissionRejection(error: unknown): error is { code: string; message: string } {
  if (isMasterAreaChanged(error)) return true;
  const value = error as { code?: string; message?: string };
  if (value?.code === '42501' && /^(regular|future)_submission_assignment_or_category_mismatch$/.test(value.message ?? '')) return true;
  return value?.code === '22023' && /^(invalid_submission_(numeric|numeric_range|payload|row|row_id|tab|period)|quarterly_override_conflict|submission_request_payload_mismatch|duplicate_submission_row|vacant_area_exceeds_total|regular_submission_assignment_or_category_mismatch|future_submission_assignment_or_category_mismatch|submission_period_changed)(:|$)/.test(value.message ?? '');
}

const idFormat = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const batchKeys = new Set(['p_user_id', 'p_user_name', 'p_year', 'p_quarter', 'p_tab', 'p_regular_rows', 'p_future_rows']);

function validReceipt(value: SubmissionReceipt | undefined, batch: QuarterlyBatch): value is SubmissionReceipt {
  return !!value && value.regular_count === batch.p_regular_rows.length &&
    value.future_count === batch.p_future_rows.length && isSubmissionTime(value.submitted_at) &&
    Object.keys(value).every(key => key === 'submitted_at' || key === 'regular_count' || key === 'future_count');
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
  private parse(raw: string | null, key?: string): Attempt | null {
    if (!raw) return null;
    try {
      const saved: Attempt = JSON.parse(raw);
      const b = saved?.batch;
      if (!b || typeof saved.requestId !== 'string' || !idFormat.test(saved.requestId)
        || typeof b.p_user_name !== 'string'
        || (key && key !== this.key + ':request:' + saved.requestId)
        || b.p_user_id !== this.identity.userId || b.p_year !== this.identity.year
        || b.p_quarter !== this.identity.quarter || b.p_tab !== this.identity.tab
        || !Array.isArray(b.p_regular_rows) || !Array.isArray(b.p_future_rows)
        || !b.p_regular_rows.every(row => typeof row?.building_id === 'string' && !!row.building_id)
        || !b.p_future_rows.every(row => typeof row?.future_supply_id === 'string' && !!row.future_supply_id)
        || !(b.p_regular_rows.length + b.p_future_rows.length)) return null;
      // Only the arguments supported by the deployed RPC may be replayed.
      // An old extra top-level key makes PostgREST select a missing overload.
      saved.batch = Object.fromEntries(Object.entries(b).filter(([name]) => batchKeys.has(name))) as unknown as QuarterlyBatch;
      // A malformed receipt is never a success. If the command is still valid,
      // replay its original ID so only the server can prove whether it committed.
      if (saved.rejected && saved.receipt) {
        delete saved.rejected;
        delete saved.receipt;
      }
      if (!validReceipt(saved.receipt, b)) delete saved.receipt;
      if (!isDefiniteSubmissionRejection(saved.rejected)) delete saved.rejected;
      if (saved.draft && (typeof saved.draft.id !== 'string' || !idFormat.test(saved.draft.id)
        || !Number.isSafeInteger(saved.draft.version)
        || saved.draft.version < 1)) delete saved.draft;
      return saved;
    } catch { return null; }
  }
  private refreshPending() {
    const store = this.storage;
    if (!store) return;
    // Read each old slot independently. A broken sibling or an unavailable
    // storage API must never hide a known pending operation.
    const candidates: Attempt[] = [];
    let pointer: Attempt | null = null;
    try { pointer = this.parse(store.getItem(this.key)); } catch { /* keep in-memory state */ }
    let size = 0;
    try { size = store.length ?? 0; } catch { /* index unavailable */ }
    for (let i = 0; i < size; i++) {
      try {
        const key = store.key?.(i);
        if (!key?.startsWith(this.key + ':request:')) continue;
        const entry = this.parse(store.getItem(key), key);
        if (entry) candidates.push(entry);
      } catch { /* try the next independently stored request */ }
    }
    if (pointer && !candidates.some(c => c.requestId === pointer!.requestId)) candidates.push(pointer);
    const current = this.attempt;
    if (current && !current.receipt && !current.rejected) {
      const recovered = candidates.find(c => c.requestId === current.requestId &&
        JSON.stringify(c.batch) === JSON.stringify(current.batch));
      if (recovered?.receipt || recovered?.rejected) this.attempt = recovered;
      return;
    }
    const pending = candidates.find(c => !c.receipt && !c.rejected && c.requestId !== current?.requestId);
    const latest = candidates.find(c => c.requestId === pointer?.requestId);
    this.attempt = pending ?? (current && current.requestId === latest?.requestId ? current : latest ?? current);
  }
  private persist(attempt: Attempt) {
    if (!this.storage) return;
    try {
      const body = JSON.stringify(attempt);
      this.storage.setItem(this.key + ':request:' + attempt.requestId, body);
      const raw = this.storage.getItem(this.key);
      if (!raw || this.parse(raw)) this.storage.setItem(this.key, body);
    } catch {
      // Keep the immutable in-memory command until accepted or definitively
      // rejected. Clearing it here would issue another ID after a lost reply.
    }
  }
  hasPending() { return Boolean(this.attempt && !this.attempt.receipt && !this.attempt.rejected); }
  confirmedDraft() { return this.attempt?.receipt ? this.attempt.draft : undefined; }
  getPendingBatch() { return this.hasPending() ? this.attempt?.batch : null; }
  submit(batch: QuarterlyBatch | null, send: (batch: QuarterlyBatch, requestId: string) => Promise<SubmissionReceipt>): Promise<SubmissionReceipt> {
    if (this.inFlightReceipt) return this.inFlightReceipt;
    this.inFlightReceipt = this.submitWithOutcome(batch, send)
      .then((outcome) => outcome.receipt)
      .finally(() => { this.inFlightReceipt = null; });
    return this.inFlightReceipt;
  }
  submitWithOutcome(batch: QuarterlyBatch | null, send: (batch: QuarterlyBatch, requestId: string) => Promise<SubmissionReceipt>, draft?: DraftRevision | null): Promise<SubmissionOutcome> {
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
        this.attempt = { requestId: crypto.randomUUID(), batch: JSON.parse(JSON.stringify(batch)) as QuarterlyBatch,
          ...(draft ? { draft: { id: draft.id, version: draft.version } } : {}) };
        this.persist(this.attempt);
      }
      const attempt = this.attempt!;
      try {
        const receipt = await send(attempt.batch, attempt.requestId);
        if (!validReceipt(receipt, attempt.batch)) throw new Error('提交回执校验失败；请使用相同请求重试核验，勿创建新提交。');
        attempt.receipt = receipt;
        this.persist(attempt);
        return { receipt, reused: false };
      } catch (error) {
        // Only an explicit known SQL validation error proves this transaction
        // rolled back. Timeouts, malformed receipts and authorization errors
        // remain unresolved and must keep the original key.
        if (isDefiniteSubmissionRejection(error)) {
          attempt.rejected = { code: error.code, message: error.message };
          this.persist(attempt);
        }
        throw error;
      }
    };
    // Browser-wide lock coordinates distinct windows. The immutable per-request
    // records still protect recovery on browsers without the Web Locks API.
    const withLock = async (): Promise<SubmissionOutcome> => {
      let started: Promise<SubmissionOutcome> | undefined;
      const once = () => started ??= run();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
        if (!locks) return once();
        // Some private modes expose Web Locks but reject requests. A delayed
        // callback shares the exact same promise as a local fallback.
        return await Promise.race([
          locks.request(this.key, once),
          new Promise<SubmissionOutcome>((resolve) => { timer = setTimeout(() => resolve(once()), 700); }),
        ]);
      } catch (error) {
        if (started) throw error;
        return once();
      } finally { clearTimeout(timer); }
    };
    this.inFlight = withLock().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }
}

