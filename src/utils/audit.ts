/** Client events are supplementary observations; critical evidence lives in trusted transactions. */
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { supabase } from '../services/supabaseClient';
import { getOrCreateDeviceId } from '../services/deviceIdentity';
import { getSessionIdFromAccessToken } from './authSession';
import { AUDIT_ORIGIN_SCHEMA_VERSION, isAuditOriginCurrent } from './auditOrigin';
import { auditPolicyGate } from './auditPolicy';
import { auditDefinition, AUDIT_SCHEMA_VERSION } from './auditRegistry';
import { auditSummaryLabel, isTourAudit, isDraftAudit, sanitizeAuditPayload, sanitizeAuditDetails, sanitizeAuditText } from './auditSanitizer';
import { subscribeSupabaseMutations, setSupabaseMutationOrigin, type SupabaseMutationNotice } from './auditMutationBridge';
const DB_NAME = 'colliers-audit-outbox-v1';
const STORE_NAME = 'events';
const BATCH_SIZE = 20;
const FLUSH_DELAY_MS = 3000;
const MAX_BACKOFF_MS = 60_000;
const MAX_OUTBOX_EVENTS = 1500;
const MAX_BUFFER_EVENTS = 200;
const MAX_BATCH_BYTES = 30 * 1024;
const STORAGE_TIMEOUT_MS = 3000;
const AUTHORITY_OWNED_AUTH_ACTIONS = new Set(['LOGIN', 'LOGIN_FAILED', 'LOGOUT']);
export interface AuditEvent {
  event_id: string;
  action_type: string;
  details: Record<string, unknown>;
  request_source?: 'frontend';
  module?: string;
  page_url?: string;
  target_table?: string;
  target_id?: string;
  target_name?: string;
  old_values?: Record<string, unknown>;
  new_values?: Record<string, unknown>;
  duration_ms?: number;
  error_message?: string;
  user_agent?: string;
  occurred_at: string;
  client_device_id?: string;
  origin_schema_version: number;
  origin_user_id: string;
  origin_auth_session_id: string;
}

interface AuditSessionContext { userId: string; authSessionId: string; deviceId: string | null }
let databasePromise: Promise<IDBDatabase> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;
let isFlushing = false;
let failureCount = 0;
let initialized = false;
let contextRevision = 0;
let currentAuditContext: AuditSessionContext | null = null;
const pending: AuditEvent[] = [];
// Only an initial page/module visit may predate an identified login. Bound observations are
// scoped to the user whose session is resolving. A logout closes that window synchronously.
let initializingUser: string | null | undefined;
const initializing: { user?: string; event: AuditInput }[] = [];
export function beginAuditSession(userId: string) {
  if ((currentAuditContext && currentAuditContext.userId !== userId)
      || (initializingUser && initializingUser !== userId)) clearAuditSessionContext();
  initializingUser = userId;
}
const health = { malformed: 0, stored: 0, acknowledged: 0, discarded: 0, stale: 0, storageFailures: 0, retries: 0, pressureDrops: 0, criticalSupplementDrops: 0, missingOrigin: 0 };
/** Local diagnostic snapshot, read only on demand by authorized admin UI. Never polled on normal routes. */
export function getAuditQueueHealth() { return { ...health, buffered: pending.length, initializing: initializing.length, failureCount, isFlushing }; }
function createEventId(): string { return crypto.randomUUID(); }
function isAuthorityOwnedAuthAction(action: string) { return AUTHORITY_OWNED_AUTH_ACTIONS.has(action.trim().toUpperCase()); }
export function setAuditSessionContext(params: { userId: string; accessToken?: string | null; authSessionId?: string | null }): void {
  const authSessionId = params.authSessionId ?? getSessionIdFromAccessToken(params.accessToken);
  if (!params.userId || !authSessionId) { clearAuditSessionContext(); return; }
  if (currentAuditContext?.userId === params.userId && currentAuditContext.authSessionId === authSessionId) return;
  contextRevision += 1;
  auditPolicyGate.reset();
  let deviceId: string | null = null;
  try { deviceId = getOrCreateDeviceId(); } catch { health.storageFailures++; }
  currentAuditContext = { userId: params.userId, authSessionId, deviceId };
  setSupabaseMutationOrigin({userId:params.userId,authSessionId});
  initializingUser = params.userId;
  const delayed = initializing.splice(0);
  for (const item of delayed) {
    if (item.user && item.user !== params.userId) { health.stale++; continue; }
    logAuditEvent(item.event);
  }
  if (delayed.length) void flushAuditLogs();
}
export function clearAuditSessionContext(): void {
  contextRevision += 1;
  currentAuditContext = null;
  initializingUser = null;
  health.stale += initializing.length;
  initializing.length = 0;
  setSupabaseMutationOrigin(null);
  auditPolicyGate.reset();
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
}
export async function refreshAuditSessionContext(expectedUserId?: string): Promise<void> {
  const revision = contextRevision;
  const { data: { session } } = await supabase.auth.getSession();
  if (revision !== contextRevision) return;
  if (!session?.user?.id || !session.access_token || (expectedUserId && session.user.id !== expectedUserId)) {
    clearAuditSessionContext(); return;
  }
  setAuditSessionContext({ userId: session.user.id, accessToken: session.access_token });
  // Recover persisted events after reload without an eager initialization read.
  ensureInit(); scheduleFlush();
}
export async function ensureAuditSessionContext(userId: string): Promise<void> {
  beginAuditSession(userId);
  if (currentAuditContext?.userId !== userId) await refreshAuditSessionContext(userId);
}
function getDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = withRequestTimeout(STORAGE_TIMEOUT_MS, undefined, signal => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      try {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: 'event_id' });
      } catch (error) { reject(error); }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked || signal.aborted) { db.close(); return; }
      db.onversionchange = () => { db.close(); databasePromise = null; };
      db.onclose = () => { databasePromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error('AUDIT_STORAGE_BLOCKED')); };
  })).catch(error => { databasePromise = null; throw error; });
  return databasePromise;
}

// A browser may grant open() but stall a transaction indefinitely. Read keys and
// values in one snapshot, and only count an operation after transaction commit.
async function storageTransaction<T>(
  mode: IDBTransactionMode, prepare: (store: IDBObjectStore, fail: (error: unknown) => void) => () => T,
): Promise<T> {
  const db = await getDatabase();
  return withRequestTimeout(STORAGE_TIMEOUT_MS, undefined, signal => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const fail = (error: unknown) => {
      try { tx.abort(); } catch { /* Already inactive. */ }
      reject(error);
    };
    signal.addEventListener('abort', () => fail(signal.reason), {once:true});
    tx.onabort = tx.onerror = () => reject(tx.error);
    try {
      const read = prepare(tx.objectStore(STORE_NAME), fail);
      tx.oncomplete = () => {
        try { resolve(read()); } catch (error) { reject(error); }
      };
    } catch (error) { fail(error); }
  }));
}
/** One capacity read and one atomic transaction for a burst, including concurrent tabs. A observations are never capacity-dropped. */
async function savePending(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (saving) { await saving; return; }
  if (!pending.length) return;
  const events = pending.splice(0, MAX_BUFFER_EVENTS);
  saving = (async () => {
    try {
      const saved = await storageTransaction('readwrite', (store, fail) => {
        const count = store.count();
        let written = 0; let dropped = 0;
        count.onsuccess = () => {
          try {
            let size = count.result;
            for (const event of events) {
              if (size >= MAX_OUTBOX_EVENTS && auditDefinition(event.action_type).tier !== 'A') { dropped++; continue; }
              store.put(event); size++; written++;
            }
          } catch (error) { fail(error); }
        };
        return () => ({written, dropped});
      });
      health.stored += saved.written; health.pressureDrops += saved.dropped;
      scheduleFlush();
    } catch {
      health.storageFailures++;
      // Retain a bounded buffer on unavailable IndexedDB; critical authoritative logs never depend on this buffer.
      const retained=[...events,...pending].sort((a,b)=>Number(auditDefinition(b.action_type).tier==='A')-Number(auditDefinition(a.action_type).tier==='A'));
      const dropped=retained.slice(MAX_BUFFER_EVENTS);
      health.criticalSupplementDrops+=dropped.filter(event=>auditDefinition(event.action_type).tier==='A').length;
      health.pressureDrops+=dropped.length;
      pending.splice(0,pending.length,...retained.slice(0,MAX_BUFFER_EVENTS));
      queueFlushAfterFailure();
    }
  })();
  await saving; saving = null;
}
async function getBatch() {
  return storageTransaction('readonly', store => {
    const keys = store.getAllKeys(null, BATCH_SIZE);
    const values = store.getAll(null, BATCH_SIZE);
    return () => keys.result.map((key, index) => ({key, value: values.result[index] as unknown}));
  });
}
async function removeEvents(ids: IDBValidKey[]): Promise<void> {
  if (!ids.length) return;
  await storageTransaction('readwrite', store => {
    for (const id of ids) store.delete(id);
    return () => undefined;
  });
}
function scheduleFlush(delay = FLUSH_DELAY_MS): void {
  if (typeof window === 'undefined' || flushTimer || !currentAuditContext) return;
  flushTimer = setTimeout(() => { flushTimer = null; void flushAuditLogs(); }, delay);
}
function queueFlushAfterFailure(): void {
  failureCount++; health.retries++;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  scheduleFlush(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failureCount, 6)) * (0.75 + Math.random() * 0.25));
}
function ensureInit(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushAuditLogs(); });
  window.addEventListener('online', () => { if (!flushTimer) scheduleFlush(0); });
}
type AuditInput = Omit<AuditEvent, 'event_id' | 'occurred_at' | 'client_device_id' | 'origin_schema_version' | 'origin_user_id' | 'origin_auth_session_id'> & Partial<Pick<AuditEvent, 'occurred_at'>>;
function sanitizedObservation(event: AuditInput, action: string): AuditInput {
  const draft = isDraftAudit(action, event.target_table);
  const summary = auditSummaryLabel(action, event.target_table, event.module);
  const details = sanitizeAuditDetails(draft ? 'DRAFT_EVENT' : isTourAudit(action, event.target_table) ? 'PITCH_TOUR' : action, snapshotAuditValue(event.details || {}), event.module);
  const snapshot = (data?: Record<string, unknown>) => !summary && data
    ? sanitizeAuditPayload(snapshotAuditValue(data)) as Record<string, unknown> : undefined;
  return {
    action_type: action, details, occurred_at: event.occurred_at || new Date().toISOString(),
    module: draft ? 'drafts' : sanitizeAuditText(event.module)?.slice(0, 100),
    page_url: summary ? undefined : sanitizeAuditText(event.page_url?.split(/[?#]/)[0]) ?? undefined,
    target_table: draft ? 'workspace_drafts' : sanitizeAuditText(event.target_table)?.slice(0, 100),
    target_id: draft && !/^[0-9a-f-]{36}$/i.test(event.target_id || '') ? undefined : sanitizeAuditText(event.target_id)?.slice(0, 200),
    target_name: summary ?? sanitizeAuditText(event.target_name)?.slice(0, 500),
    old_values: snapshot(event.old_values), new_values: snapshot(event.new_values),
    error_message: summary ? undefined : sanitizeAuditText(event.error_message) ?? undefined, duration_ms: event.duration_ms,
  };
}

export function logAuditEvent(event: AuditInput, expectedUser?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (isImpersonationReadOnly()) return;
    const actionType = event.action_type.slice(0,100).trim().toUpperCase();
    if (isAuthorityOwnedAuthAction(actionType)) return;
    if (auditDefinition(actionType).tier === 'C') return;
    const context = currentAuditContext;
    if (!context) {
      const user = expectedUser || initializingUser || undefined;
      const initialVisit = initializingUser === undefined && ['PAGE_VIEW', 'ENTER_MODULE'].includes(actionType);
      if (!initialVisit && !user) { health.missingOrigin++; return; }
      if (initializing.length >= MAX_BUFFER_EVENTS) { health.pressureDrops++; return; }
      initializing.push({ user, event: sanitizedObservation(event, actionType) });
      return;
    }
    if (expectedUser && expectedUser !== context.userId) { health.stale++; return; }
    const snapshot = sanitizedObservation(event, actionType);
    if (!auditPolicyGate.shouldRecord(actionType, snapshot.details)) return;
    if (pending.length >= MAX_BUFFER_EVENTS) {
      const expendable=auditDefinition(actionType).tier==='A'?pending.findIndex(item=>auditDefinition(item.action_type).tier!=='A'):-1;
      health.pressureDrops++;
      if(expendable<0){if(auditDefinition(actionType).tier==='A')health.criticalSupplementDrops++;return;}
      pending.splice(expendable,1);
    }
    ensureInit();
    pending.push({ ...snapshot, request_source: 'frontend', event_id: createEventId(),
      occurred_at: snapshot.occurred_at!.slice(0, 40),
      client_device_id: context.deviceId || undefined, origin_schema_version: AUDIT_ORIGIN_SCHEMA_VERSION,
      origin_user_id: context.userId, origin_auth_session_id: context.authSessionId });
    if (!saveTimer) saveTimer = setTimeout(() => { void savePending(); }, 20);
  } catch { health.storageFailures++; /* supplementary audit cannot fail a business call */ }
}
/** Bound and detach caller-owned objects before buffering; no large JSON serialization on interaction. */
function snapshotAuditValue(value: Record<string, unknown>): Record<string, unknown> {
  let remaining=4000;
  const visit=(input:unknown,depth:number):unknown=>{
    if(remaining<=0||depth>4)return '[TRUNCATED]';
    if(typeof input==='string'){const clipped=input.slice(0,Math.min(500,remaining));remaining-=clipped.length;return clipped;}
    if(Array.isArray(input))return input.slice(0,16).map(child=>visit(child,depth+1));
    if(input&&typeof input==='object'){
      const result:Record<string,unknown>={};let count=0;
      for(const key in input){if(!Object.prototype.hasOwnProperty.call(input,key))continue;if(++count>32||remaining<=0)break;remaining-=key.length+8;result[key.slice(0,100)]=visit((input as Record<string,unknown>)[key],depth+1);}
      return result;
    }
    remaining-=8;return typeof input==='number'&&!Number.isFinite(input)?null:input;
  };
  return (visit(value,0)||{}) as Record<string,unknown>;
}
/** Treat persisted browser data as an old, untrusted schema. Keep the original
 * ID and origin or discard the malformed observation. Never spread a stored
 * object into a request, even when its unknown fields are individually small.
 */
function boundedEvent(key: IDBValidKey, row: unknown): AuditEvent | null {
  try {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const event = row as Partial<AuditEvent>;
    if (typeof key !== 'string' || !key || key.length > 100 || key !== event.event_id
        || typeof event.action_type !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(event.action_type)
        || isAuthorityOwnedAuthAction(event.action_type)
        || typeof event.origin_user_id !== 'string' || typeof event.origin_auth_session_id !== 'string'
        || typeof event.origin_schema_version !== 'number') return null;
    const text = (value: unknown, limit: number) => typeof value === 'string' ? value.slice(0,limit) : undefined;
    const bounded = (value: unknown) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
      const copy = snapshotAuditValue(value as Record<string, unknown>);
      return JSON.stringify(copy).length > 2000 ? {_truncated:true} : copy;
    };
    const summary = sanitizedObservation({
      action_type:event.action_type, details:bounded(event.details),
      module:text(event.module,100), target_table:text(event.target_table,100),
      target_id:text(event.target_id,200), target_name:text(event.target_name,500),
      page_url:text(event.page_url,500), error_message:text(event.error_message,1000),
      old_values:bounded(event.old_values), new_values:bounded(event.new_values),
      duration_ms:typeof event.duration_ms === 'number' && Number.isFinite(event.duration_ms) ? event.duration_ms : undefined,
    }, event.action_type);
    return {
      ...summary, event_id:key, request_source:'frontend',
      occurred_at:text(event.occurred_at,40) || new Date().toISOString(),
      client_device_id:text(event.client_device_id,100),
      origin_user_id:event.origin_user_id, origin_auth_session_id:event.origin_auth_session_id,
      origin_schema_version:event.origin_schema_version,
      details:{...summary.details, _schema_version:AUDIT_SCHEMA_VERSION, _evidence:'client_observed'},
    };
  } catch { return null; }
}
/** Lifecycle only. HTTP success is insufficient; remove only explicit, in-batch acknowledgements. */
export async function flushAuditLogs(): Promise<void> {
  if (typeof window === 'undefined' || isFlushing || !currentAuditContext || isImpersonationReadOnly()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  isFlushing = true;
  try {
    const revision = contextRevision;
    await savePending();
    const events = await getBatch();
    if (revision !== contextRevision) { scheduleFlush(); return; }
    if (!events.length) { failureCount = 0; return; }
    const malformed: IDBValidKey[] = [];
    const valid: AuditEvent[] = [];
    for (const {key,value} of events) {
      const event = boundedEvent(key,value);
      if (!event) malformed.push(key);
      else valid.push(event);
    }
    await removeEvents(malformed); health.malformed += malformed.length;
    if (!valid.length) {
      // Progress is guaranteed here: this entire page was removed at commit.
      if (events.length === BATCH_SIZE) scheduleFlush(FLUSH_DELAY_MS);
      return;
    }
    if (revision !== contextRevision) { scheduleFlush(); return; }
    const { data: { session } } = await withRequestTimeout(10_000, undefined, () => supabase.auth.getSession());
    if (revision !== contextRevision) { scheduleFlush(); return; }
    if (!session?.user?.id) { queueFlushAfterFailure(); return; }
    const sessionId = getSessionIdFromAccessToken(session.access_token);
    if (!sessionId) { queueFlushAfterFailure(); return; }
    const current = valid.filter(event => isAuditOriginCurrent(event, session.user.id, sessionId));
    const stale = valid.filter(event => !isAuditOriginCurrent(event, session.user.id, sessionId));
    await removeEvents(stale.map(event => event.event_id)); health.stale += stale.length;
    if (revision !== contextRevision) { scheduleFlush(); return; }
    const batch: AuditEvent[] = [];
    const encoder = new TextEncoder();
    let bytes = encoder.encode('{"events":[]}').byteLength;
    for (const event of current) {
      const size = encoder.encode(JSON.stringify(event)).byteLength + (batch.length ? 1 : 0);
      if (bytes + size > MAX_BATCH_BYTES) break;
      bytes += size;
      batch.push(event);
    }
    if (!batch.length) {
      if (current.length) queueFlushAfterFailure();
      else if (events.length === BATCH_SIZE) scheduleFlush(FLUSH_DELAY_MS);
      return;
    }
    const result = await withRequestTimeout(10_000, undefined, async signal => {
      if (revision !== contextRevision || isImpersonationReadOnly()) throw new Error('AUDIT_CONTEXT_CHANGED');
      const response = await fetch('/api/audit-events', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ events: batch }), keepalive: true, signal });
      if (!response.ok) throw new Error('AUDIT_DELIVERY_FAILED');
      return response.json();
    });
    const submitted = new Set(batch.map(event => event.event_id));
    const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && submitted.has(id)) : [];
    const accepted = ids(result.accepted_event_ids); const discarded = ids(result.discarded_event_ids);
    const removed = [...new Set([...accepted, ...discarded])];
    if (!removed.length) { queueFlushAfterFailure(); return; }
    await removeEvents(removed); health.acknowledged += accepted.length; health.discarded += discarded.length;
    failureCount = 0;
    if (removed.length < batch.length) queueFlushAfterFailure();
    else if (events.length === BATCH_SIZE || batch.length < current.length || pending.length) scheduleFlush(0);
  } catch { queueFlushAfterFailure(); }
  finally { isFlushing = false; }
}
function handleAutomaticMutation(notice: SupabaseMutationNotice): void {
  // This is an observation, never database proof. No time-window de-duplication of distinct requests.
  if ('origin' in notice && (!notice.origin || notice.origin.userId!==currentAuditContext?.userId || notice.origin.authSessionId!==currentAuditContext.authSessionId)) return;
  const page = window.location.pathname;
  const action_type = notice.status === 0 ? 'CLIENT_MUTATION_UNCONFIRMED' :
    notice.status === 401 || notice.status === 403 ? 'CLIENT_ACCESS_DENIED' :
    notice.status >= 400 ? 'CLIENT_MUTATION_FAILED' : 'CLIENT_MUTATION_OBSERVED';
  logAuditEvent({ action_type, details: { table: notice.target, operation: notice.operation,
    http_status: notice.status, coverage: 'automatic_fallback', outcome: 'observed' }, request_source: 'frontend',
    module: page.split('/')[1] || 'home', page_url: page, target_table: notice.kind === 'table' ? notice.target : undefined,
    target_name: notice.kind === 'rpc' ? notice.target : undefined, occurred_at: notice.occurredAt });
}
if (typeof window !== 'undefined') subscribeSupabaseMutations(handleAutomaticMutation);
/** 兼容已有调用；身份由服务端 JWT 决定，userId 不再直接写入数据库。 */
export function logAction(_userId: string | undefined, actionType: string, details: Record<string, unknown> = {}): void {
  try { recordLegacyAction(actionType, details); }
  catch { health.storageFailures++; }
}
function recordLegacyAction(actionType: string, details: Record<string, unknown>) {
  if (isAuthorityOwnedAuthAction(actionType)) {
    if (actionType.trim().toUpperCase() === 'LOGIN') void refreshAuditSessionContext().catch(() => {});
    return;
  }

  const detailText = (...keys: string[]) => {
    for (const key of keys) {
      const value = details[key];
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 500);
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
    return undefined;
  };
  const page = typeof window === 'undefined' ? undefined : window.location.pathname;

  logAuditEvent({
    action_type: actionType,
    details,
    request_source: 'frontend',
    page_url: page,
    module: detailText('module') || (page ? page.split('/')[1] || 'home' : undefined),
    user_agent: typeof navigator === 'undefined' ? undefined : navigator.userAgent.slice(0, 500),
    target_table: detailText('target_table', 'targetTable', 'table'),
    target_id: detailText('target_id', 'targetId', 'record_id', 'recordId', 'issue_id', 'building_id', 'buildingId'),
    target_name: detailText('target_name', 'targetName', 'file_name', 'fileName', 'filename', 'report_name', 'reportName', 'table_label', 'building_name', 'buildingName', 'company'),
  });
}

/** 兼容接口仅安排辅助观察发送；A 类可靠性由可信事务／服务端负责。 */
export async function logActionImmediate(userId: string | undefined, actionType: string, details: Record<string, unknown> = {}): Promise<void> {
  logAction(userId, actionType, details);
  try { scheduleFlush(0); } catch { health.storageFailures++; }
}
