import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { withoutStackingData } from './stacking-draft';
import { pitchRedactionSummarySchema } from './redaction';
import { briefMaterialSchema } from './brief-material';
import { z } from 'zod';
import { pitchOutlinePlanSchema, pitchScenarioSchema, planRequestSchema } from './outline-types';
import { pitchDeckSchema } from './types';
import { MAX_PITCH_BRIEF_LENGTH, MAX_PITCH_MATERIAL_LENGTH } from './intake';
import { pitchUploadedPhotoSchema } from './uploaded-photos';
import { pitchInterviewProgressSchema } from './interview-contract';
import { persistedRefineHistorySchema } from './refine-history';
import type { DraftFailure, DraftRejection, PitchDraftCloud } from './draft-cloud';

export const MAX_PITCH_DRAFTS = 20;
const databaseName = 'colliers-pitch-drafts';
const storeName = 'accounts';

// Even a normal read may repair a local account or recover/push a pending
// operation. Simulation reads bypass this store entirely. Recheck on async
// boundaries so an already queued save cannot resume in a simulated tab.
function requireDraftOwner() {
  if (isImpersonationReadOnly()) throw new Error('PITCH_IMPERSONATION');
}

// Inline editing can leave a title or field empty while its author is still typing.
function completedText(value: unknown, depth = 0): unknown {
  if (depth > 32) return null;
  if (typeof value === 'string') return value.trim() ? value : '—';
  if (Array.isArray(value)) return value.map(item => completedText(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, completedText(item, depth + 1)]));
  }
  return value;
}

function editable<T>(schema: z.ZodType<T>) {
  return z.custom<T>(value => schema.safeParse(completedText(value)).success);
}

const draftContentSchema = planRequestSchema.pick({
  pinnedBuildingIds: true, aiEvidence: true, language: true, tone: true, handoff: true, projectId: true, themeId: true, documentMode: true, commercialSources: true, pageCount: true,
}).extend({
  id: z.string().min(1).max(128),
  title: z.string().trim().min(1).max(240),
  scenario: pitchScenarioSchema,
  step: z.enum(['brief', 'interview', 'outline', 'deck']),
  mode: z.enum(['guided', 'outline']).optional(),
  selectedScenario: pitchScenarioSchema.optional(),
  languageLocked: z.literal(true).optional(),
  interview: pitchInterviewProgressSchema.optional(),
  prompt: z.string().max(MAX_PITCH_BRIEF_LENGTH),
  emphasis: z.string().max(240).optional(),
  audience: z.string().max(160).optional(),
  useSourcePageCount: z.literal(true).optional(),
  plan: editable(pitchOutlinePlanSchema).optional(),
  deck: editable(pitchDeckSchema).optional(),
  activeSlideId: z.string().trim().min(1).optional().catch(undefined),
  generatedFrom: editable(pitchOutlinePlanSchema).optional(),
  generationJobId: z.uuid().optional(),
  regenerationCheckpoint: z.object({ jobId: z.uuid(), deck: pitchDeckSchema,
    preparedRevision: z.string().regex(/^[\w-]{43}$/).optional(),
  }).optional().catch(undefined),
  matchesPlan: z.boolean().optional(),
  briefChanged: z.literal(true).optional(),
  refineHistory: persistedRefineHistorySchema.optional().catch(undefined),
  attachmentIssues: z.array(z.string().max(300)).max(12).optional(),
  attachments: z.array(z.object({
    id: z.string().min(1).max(128), name: z.string().min(1).max(160), material: briefMaterialSchema,
    text: z.string().max(MAX_PITCH_MATERIAL_LENGTH).optional(),
    updatedAt: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
    photo: pitchUploadedPhotoSchema.optional(),
    photoTone: z.enum(['light', 'warm', 'dark', 'neutral']).optional(),
    redaction: pitchRedactionSummarySchema.optional(),
  })).max(6).optional(),
});
const editStampSchema = z.object({ editor: z.string(), change: z.number().int().positive() });
type EditStamp = z.infer<typeof editStampSchema>;
export type PitchDraftRecovery = { raw: string; stamp: EditStamp; organizationId?: string };

export const pitchDraftSchema = draftContentSchema.extend({
  editStamp: editStampSchema.optional(),
  updatedAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
  slideCount: z.number().int().nonnegative(),
}).refine(value => {
  if (value.step === 'interview') return value.mode === 'guided' && Boolean(value.interview?.questions.length);
  return value.step === 'brief' || Boolean(value.plan && (value.step !== 'deck' || value.deck));
});

export type PitchDraftContent = z.infer<typeof draftContentSchema>;
export type PitchDraft = z.infer<typeof pitchDraftSchema>;
export type PitchDraftStep = PitchDraft['step'];

const cloudEntrySchema = z.object({
  organizationId: z.string().optional(),
  revision: z.number().int().nonnegative(),
  cleanAt: z.number().int().nonnegative().optional(),
  deleted: z.literal(true).optional(),
  conflict: z.literal(true).optional(),
  reason: z.enum(['size', 'quota', 'invalid', 'rejected']).optional(),
  rejectedAt: z.number().int().nonnegative().optional(),
  operation: z.object({ id: z.uuid(), draft: pitchDraftSchema.optional() }).optional(),
});
type CloudEntry = z.infer<typeof cloudEntrySchema>;
function failureReason(error: unknown): DraftFailure {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  if (status === 401) return 'expired';
  if (status === 403) return code === 'LOGIN_REVOKED' ? 'revoked' : 'denied';
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable';
}

function accessFailure(failure?: DraftFailure) {
  return failure === 'expired' || failure === 'revoked' || failure === 'denied';
}

export type PitchDraftCloudStatus = { failure?: DraftFailure; reasons?: Record<string, DraftRejection>; conflicts: string[]; rejections: string[]; localOnly: string[]; pending: string[]; confirmed?: string[] };
export type PitchDraftSyncResult = PitchDraftCloudStatus & { drafts: PitchDraft[] };
type DraftLookup = { status: 'found'; draft: PitchDraft; revision: number } | { status: 'missing' | 'unavailable' };
interface AccountDrafts {
  revision: number; active: string | null; drafts: PitchDraft[];
  organizationId?: string; cloud?: Record<string, CloudEntry>;
}
type Edit<T> = (current: AccountDrafts) => { result: T; next?: AccountDrafts };

const accountSchema = z.object({
  revision: z.number().int().nonnegative(), active: z.string().nullish(), drafts: z.array(z.unknown()),
  organizationId: z.string().optional(), cloud: z.record(z.string(), cloudEntrySchema).optional().catch(undefined),
});
const emptyAccount = (): AccountDrafts => ({ revision: 0, active: null, drafts: [] });
const cloudKey = (id: string) => ':' + id;
const initialCloudEntry = (): CloudEntry => ({ revision: 0 });
const tracked = (account: AccountDrafts, id: string) => account.cloud?.[cloudKey(id)];
const draftOrganization = (account: AccountDrafts, id: string) => tracked(account, id)?.organizationId ?? account.organizationId;
const sortDrafts = (drafts: PitchDraft[]) => drafts.sort((a, b) => b.updatedAt - a.updatedAt);

function draftCloudStatus(account: AccountDrafts): PitchDraftCloudStatus {
  const status: PitchDraftCloudStatus = { conflicts: [], rejections: [], localOnly: [], pending: [] };
  for (const draft of account.drafts) {
    const state = tracked(account, draft.id);
    if (state?.conflict) status.conflicts.push(draft.id);
    else if (draftOrganization(account, draft.id) !== account.organizationId) status.localOnly.push(draft.id);
    else if (state?.rejectedAt === draft.updatedAt) {
      status.rejections.push(draft.id);
      if (state.reason) status.reasons = { ...status.reasons, [draft.id]: state.reason };
    }
    else if (state?.operation || state?.cleanAt !== draft.updatedAt) status.pending.push(draft.id);
  }
  for (const [key, state] of Object.entries(account.cloud ?? {})) {
    if (state.deleted && !state.conflict && state.rejectedAt !== 0
      && draftOrganization(account, key.slice(1)) === account.organizationId) status.pending.push(key.slice(1));
  }
  return status;
}

function readAccount(raw: unknown, sanitize: (draft: PitchDraft) => PitchDraft) {
  const header = accountSchema.safeParse(raw);
  if (!header.success) return { account: emptyAccount(), damaged: raw !== undefined };
  let cleaned = false;
  const cloud = header.data.cloud;
  for (const entry of Object.values(cloud ?? {})) {
    const queued = entry.operation?.draft;
    if (!queued || sanitize(queued) === queued) continue;
    // Never reuse an operation ID for a different payload after a downgrade.
    delete entry.operation;
    entry.conflict = true;
    cleaned = true;
  }
  let discardedHistory = false;
  const drafts = sortDrafts(header.data.drafts.flatMap(item => {
    const draft = pitchDraftSchema.safeParse(item);
    if (!draft.success) return [];
    discardedHistory ||= draft.data.refineHistory === undefined && Boolean(item && typeof item === 'object'
      && 'refineHistory' in item && item.refineHistory !== undefined);
    const safe = sanitize(draft.data);
    cleaned ||= safe !== draft.data;
    return [safe];
  }));
  const ids = new Set<string>();
  const unique = drafts.filter(draft => {
    if (ids.has(draft.id)) return false;
    ids.add(draft.id);
    return true;
  }).slice(0, MAX_PITCH_DRAFTS);
  const active = unique.find(item => item.id === header.data.active)?.id ?? null;
  return {
    account: { revision: header.data.revision, drafts: unique, active, organizationId: header.data.organizationId, cloud }, cleaned,
    damaged: discardedHistory || unique.length !== header.data.drafts.length || active !== (header.data.active ?? null),
  };
}

function openDraftDatabase(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(databaseName, 1);
    request.onupgradeneeded = () => {
      if (isImpersonationReadOnly()) request.transaction?.abort();
      else request.result.createObjectStore(storeName);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('无法打开提案草稿库'));
    request.onsuccess = () => resolve(request.result);
  });
}

export function createPitchDraftStore(userId: string, cloud?: PitchDraftCloud, canManage = false) {
  const sanitize = canManage ? (draft: PitchDraft) => draft : withoutStackingData;
  if (!userId.trim()) throw new Error('草稿需要当前账号');
  const localKey = `${databaseName}:${encodeURIComponent(userId)}`;
  const recoveryKey = localKey + ':pending';
  let lastRead = emptyAccount();
  let sessionOnly = false;
  let recovered = false;
  let editor: string | undefined;
  let change = 0;
  let cloudTask: Promise<PitchDraftSyncResult | undefined> | undefined;
  let pushRequested = false;
  let pullRequested = false;
  let pulling = false;
  let acceptedOrganization: string | undefined;
  const openRevisions = new Map<string, number>();

  function latest(stored: AccountDrafts) {
    // Continue from the in-memory revision if a previous write failed.
    return lastRead.revision > stored.revision ? lastRead : stored;
  }

  function getLocal(): AccountDrafts {
    requireDraftOwner();
    let raw: string | null;
    try { raw = window.localStorage.getItem(localKey); }
    catch { return emptyAccount(); }
    if (raw === null) return emptyAccount();
    let stored;
    try { stored = readAccount(JSON.parse(raw), sanitize); }
    catch { stored = { account: emptyAccount(), damaged: true }; }
    if (stored.damaged || stored.cleaned) {
      recovered ||= stored.damaged;
      try {
        if (stored.account.drafts.length) window.localStorage.setItem(localKey, JSON.stringify(stored.account));
        else window.localStorage.removeItem(localKey);
      } catch { /* Continue with the recovered account in memory. */ }
    }
    return stored.account;
  }

  async function transact<T>(edit: Edit<T>, write = false): Promise<T> {
    const local = getLocal();
    let db: IDBDatabase | undefined;
    try {
      db = await openDraftDatabase(window.indexedDB);
      requireDraftOwner();
      return await new Promise<T>((resolve, reject) => {
        const transaction = db!.transaction(storeName, write ? 'readwrite' : 'readonly');
        const target = transaction.objectStore(storeName);
        const request = target.get(userId);
        let outcome: ReturnType<Edit<T>>;
        transaction.onabort = () => reject(transaction.error ?? new Error('草稿保存中断'));
        transaction.oncomplete = () => {
          if (isImpersonationReadOnly()) return reject(new Error('PITCH_IMPERSONATION'));
          lastRead = outcome.next ?? lastRead;
          if (outcome.next) sessionOnly = false;
          resolve(outcome.result);
        };
        request.onsuccess = () => {
          if (isImpersonationReadOnly()) return transaction.abort();
          const { account: stored, damaged, cleaned } = readAccount(request.result, sanitize);
          recovered ||= damaged;
          lastRead = latest(local.revision > stored.revision ? local : stored);
          try {
            outcome = edit(lastRead);
            if (outcome.next) target.put(outcome.next, userId);
            else if (write && (damaged || cleaned)) target.put(lastRead, userId);
          } catch (error) {
            reject(error);
            transaction.abort();
          }
        };
      });
    } catch {
      const current = latest(getLocal());
      const outcome = edit(current);
      if (outcome.next) {
        try {
          window.localStorage.setItem(localKey, JSON.stringify(outcome.next));
          sessionOnly = false;
        } catch {
          sessionOnly = true;
        }
      }
      lastRead = outcome.next ?? current;
      return outcome.result;
    } finally {
      db?.close();
    }
  }

  function insert(current: AccountDrafts, content: PitchDraftContent, activate: boolean, editStamp?: EditStamp, scope?: string) {
    const previous = current.drafts.find(draft => draft.id === content.id);
    const updatedAt = Math.max(Date.now(), current.revision + 1, (previous?.updatedAt ?? 0) + 1);
    const draft = sanitize(pitchDraftSchema.parse({ ...content, updatedAt, editStamp, slideCount: content.deck?.slides.length ?? content.plan?.slides.length ?? 0 }));
    const drafts = [draft, ...current.drafts.filter(item => item.id !== draft.id)].slice(0, MAX_PITCH_DRAFTS);
    const active = activate ? draft.id : drafts.some(item => item.id === current.active) ? current.active : null;
    const next = { ...current, revision: updatedAt, active, drafts };
    const organizationId = scope ?? current.organizationId;
    return { result: draft, next: organizationId && !tracked(current, draft.id)
      ? updateCloud(next, draft.id, { revision: 0, organizationId }) : next };
  }

  function updateCloud(current: AccountDrafts, id: string, record?: CloudEntry) {
    const entries = { ...current.cloud };
    if (record) entries[cloudKey(id)] = record;
    else delete entries[cloudKey(id)];
    return { ...current, cloud: entries };
  }

  function observe(account: AccountDrafts, id: string) {
    openRevisions.set(id, tracked(account, id)?.revision ?? 0);
  }

  async function lookupDraft(id: string): Promise<DraftLookup> {
    const local = await transact<DraftLookup>(current => {
      const draft = current.drafts.find(item => item.id === id);
      return { result: draft ? { status: 'found', draft, revision: tracked(current, id)?.revision ?? 0 } : { status: 'missing' } };
    });
    const organizationId = acceptedOrganization;
    if (local.status === 'found' || !cloud) return local;
    if (!organizationId) return { status: 'unavailable' };
    try {
      requireDraftOwner();
      const row = await cloud.read(id, organizationId);
      if (!row) return { status: 'missing' };
      return transact<DraftLookup>(current => {
        const existing = current.drafts.find(item => item.id === id);
        const state = tracked(current, id);
        if (draftOrganization(current, id) !== organizationId) return { result: { status: 'unavailable' } };
        if (existing) return { result: { status: 'found', draft: existing, revision: state?.revision ?? 0 } };
        if (state?.deleted && !state.conflict) return { result: { status: 'missing' } };
        if (state?.operation || (state?.revision ?? 0) > row.revision) return { result: { status: 'unavailable' } };
        const draft = { ...sanitize(row.payload), updatedAt: Date.parse(row.updated_at) };
        const next = updateCloud(current, id, { organizationId, revision: row.revision, cleanAt: draft.updatedAt });
        // An older linked draft can open directly without removing unsent work.
        const cache = next.drafts.slice();
        const evict = cache.findLastIndex(item => tracked(next, item.id)?.cleanAt === item.updatedAt && item.id !== next.active);
        if (cache.length < MAX_PITCH_DRAFTS) cache.push(draft);
        else if (evict >= 0) cache.splice(evict, 1, draft);
        return { result: { status: 'found', draft, revision: row.revision }, next: { ...next, drafts: sortDrafts(cache) } };
      }, true);
    } catch {
      return { status: 'unavailable' };
    }
  }

  function acceptDraftVersion(draft: PitchDraft, revision: number) {
    openRevisions.set(draft.id, revision);
  }

  async function loadDraft(id: string) {
    const result = await lookupDraft(id);
    if (result.status !== 'found') return;
    acceptDraftVersion(result.draft, result.revision);
    return result.draft;
  }

  function acceptCloudRefresh(draft: PitchDraft) {
    const state = tracked(lastRead, draft.id);
    if (state?.cleanAt !== draft.updatedAt || state.revision <= (openRevisions.get(draft.id) ?? 0)
      || lastRead.drafts.find(item => item.id === draft.id)?.updatedAt !== draft.updatedAt) return false;
    acceptDraftVersion(draft, state.revision);
    return true;
  }

  let failure: DraftFailure | undefined;
  async function pullCloud(remote: PitchDraftCloud) {
    const before = await transact(current => ({ result: current }));
    requireDraftOwner();
    const index = await remote.list();
    const scope = index.organizationId;
    await transact(current => {
      if (current.organizationId === scope) return { result: undefined };
      const entries = { ...current.cloud };
      if (current.organizationId) {
        // A new organization may sync its own drafts. Existing work remains
        // bound to the organization in effect when it was created or opened.
        const keys = new Set([...Object.keys(entries), ...current.drafts.map(item => cloudKey(item.id))]);
        for (const key of keys) {
          const state = entries[key] ?? initialCloudEntry();
          entries[key] = { ...state, organizationId: state.organizationId ?? current.organizationId };
        }
      }
      return { result: undefined, next: { ...current, cloud: entries, organizationId: scope } };
    }, true);

    const previous = new Map(before.drafts.map(draft => [draft.id, draft]));
    const remoteIds = new Set(index.items.map(row => row.draft_id));
    const needed = index.items.filter(({ draft_id: id, revision }, position) => {
      if (position >= MAX_PITCH_DRAFTS && !previous.has(id)) return false;
      const local = previous.get(id);
      const state = tracked(before, id);
      if ((local || state) && draftOrganization(before, id) && draftOrganization(before, id) !== scope) return false;
      if (state?.operation || state?.deleted && !state.conflict) return false;
      return !local || state?.cleanAt === local.updatedAt && state.revision < revision;
    });
    const payloads: NonNullable<Awaited<ReturnType<PitchDraftCloud['read']>>>[] = [];
    for (let start = 0; start < needed.length; start += 4) {
      requireDraftOwner();
      const batch = await Promise.allSettled(needed.slice(start, start + 4).map(row => remote.read(row.draft_id, index.organizationId)));
      for (const row of batch) {
        if (row.status === 'fulfilled' && row.value) payloads.push(row.value);
        if (row.status === 'rejected') {
          failure = failureReason(row.reason);
          if (accessFailure(failure)) throw row.reason;
        }
      }
    }
    await transact(current => {
      const entries = { ...current.cloud };
      const existing = new Map(current.drafts.map(draft => [draft.id, draft]));
      for (const draft of current.drafts) {
        const state = tracked(current, draft.id);
        if (draftOrganization(current, draft.id) === scope && !remoteIds.has(draft.id)
          && state?.cleanAt === draft.updatedAt && !state.operation
          && previous.get(draft.id)?.updatedAt === draft.updatedAt && tracked(before, draft.id)?.revision === state.revision) {
          existing.delete(draft.id);
          delete entries[cloudKey(draft.id)];
        }
      }
      for (const row of payloads) {
        const id = row.draft_id;
        const local = existing.get(id);
        const state = tracked(current, id);
        if (draftOrganization(current, id) !== scope) continue;
        const restoreAfterConflict = !local && state?.deleted && state.conflict;
        if ((state?.deleted || state?.conflict) && !restoreAfterConflict || state?.operation || (state?.revision ?? 0) > row.revision
          || local && state?.revision === row.revision
          || local && state?.cleanAt !== local.updatedAt) continue;
        const updatedAt = Math.max(Date.parse(row.updated_at), (local?.updatedAt ?? 0) + 1);
        const draft = { ...sanitize(row.payload), updatedAt };
        existing.set(id, draft);
        entries[cloudKey(id)] = { organizationId: scope, revision: row.revision, cleanAt: updatedAt };
      }
      for (const [key, state] of Object.entries(entries)) {
        if (state.deleted && state.conflict && draftOrganization(current, key.slice(1)) === scope
          && !remoteIds.has(key.slice(1))) delete entries[key];
      }
      // Keep unsent local work if the other device added more recent drafts.
      const recent = sortDrafts([...existing.values()]);
      const unsent = recent.filter(draft => entries[cloudKey(draft.id)]?.cleanAt !== draft.updatedAt);
      const drafts = sortDrafts([...unsent, ...recent.filter(draft => !unsent.includes(draft))].slice(0, MAX_PITCH_DRAFTS));
      return { result: undefined, next: {
        ...current, drafts, cloud: entries, active: drafts.some(draft => draft.id === current.active) ? current.active : null,
      } };
    }, true);
    acceptedOrganization = scope;
  }

  async function pushCloud(remote: PitchDraftCloud) {
    const failed = new Set<string>();
    for (;;) {
      const work = await transact(current => {
        const organizationId = current.organizationId;
        if (!organizationId || organizationId !== acceptedOrganization) return { result: undefined };
        const candidates = new Map<string, PitchDraft | undefined>(current.drafts.map(draft => [draft.id, draft]));
        for (const [key, state] of Object.entries(current.cloud ?? {})) {
          if (state.operation || state.deleted) {
            const id = key.slice(1);
            if (!candidates.has(id)) candidates.set(id, undefined);
          }
        }
        for (const [id, draft] of candidates) {
          const state = tracked(current, id) ?? initialCloudEntry();
          const rejected = state.rejectedAt !== undefined && state.rejectedAt === (state.deleted ? 0 : draft?.updatedAt);
          if (failed.has(id) || state.conflict || rejected || draftOrganization(current, id) !== organizationId) continue;
          const operation = state.operation ?? (state.deleted || draft && draft.updatedAt !== state.cleanAt
            ? { id: crypto.randomUUID(), draft: state.deleted ? undefined : draft } : undefined);
          if (!operation) continue;
          // Record the exact snapshot and operation ID before sending. A reload
          // or dropped response must replay it before a later edit can advance.
          const next = state.operation ? undefined : updateCloud(current, id, { ...state, organizationId, operation });
          return { next, result: { id, organizationId, revision: state.revision, operationId: operation.id, draft: operation.draft } };
        }
        return { result: undefined };
      }, true);
      if (!work) return;
      try {
        requireDraftOwner();
        const receipt = await remote.write(work);
        const restoreDeleted = await transact(current => {
          const state = tracked(current, work.id);
          if (state?.operation?.id !== work.operationId) return { result: false };
          if (receipt === 'conflict') return {
            result: Boolean(state.deleted), next: updateCloud(current, work.id, { ...state, operation: undefined, conflict: true }),
          };
          if (typeof receipt === 'string') return {
            result: false, next: updateCloud(current, work.id, {
              ...state, operation: undefined, reason: receipt, rejectedAt: work.draft?.updatedAt ?? 0,
            }),
          };
          if (openRevisions.get(work.id) === state.revision) openRevisions.set(work.id, receipt.revision);
          const next = work.draft ? {
            ...state, operation: undefined, revision: receipt.revision, cleanAt: work.draft.updatedAt, rejectedAt: undefined, reason: undefined,
          } : undefined;
          return { result: false, next: updateCloud(current, work.id, next) };
        }, true);
        if (restoreDeleted) pullRequested = true;
      } catch (error) {
        failure = failureReason(error);
        if (accessFailure(failure)) {
          acceptedOrganization = undefined;
          return;
        }
        // Keep the exact operation for an idempotent retry. Other drafts can
        // still sync if a single draft fails (for example, exceeds the quota).
        failed.add(work.id);
      }
    }
  }

  function runCloud(pull: boolean): Promise<PitchDraftSyncResult | undefined> {
    if (isImpersonationReadOnly() || !cloud || (typeof navigator !== "undefined" && navigator.onLine === false)) return Promise.resolve(undefined);
    if (pull && cloudTask && (pulling || pullRequested)) return cloudTask;
    pullRequested ||= !pulling && (pull || !acceptedOrganization);
    pushRequested = true;
    if (cloudTask) return cloudTask;
    cloudTask = Promise.resolve().then(async () => {
      try {
        for (;;) {
          failure = undefined;
          pushRequested = false;
          if (pullRequested) {
            pullRequested = false;
            acceptedOrganization = undefined;
            // A failed index read leaves both the queued operations and their
            // local status intact. Writes wait for a verified organization.
            pulling = true;
            try { await pullCloud(cloud); }
            catch (error) { failure = failureReason(error); }
            finally { pulling = false; }
          }
          await pushCloud(cloud);
          const result = await transact(current => {
            const status = draftCloudStatus(current);
            const confirmed = acceptedOrganization && current.organizationId === acceptedOrganization
              ? current.drafts.filter(draft => {
                const state = tracked(current, draft.id);
                return state && state.revision > 0 && state.cleanAt === draft.updatedAt && !state.operation
                  && !state.conflict && draftOrganization(current, draft.id) === acceptedOrganization;
              }).map(draft => draft.id) : [];
            return { result: { drafts: current.drafts, ...status, confirmed, failure } };
          });
          // Saves can arrive together while a previous request is in flight.
          // Stop this batch on an access error so a queued pass cannot erase
          // the sign-in notice. The next sync verifies the organization again.
          if (accessFailure(result.failure)) {
            pullRequested = pushRequested = false;
            return result;
          }
          if (!pullRequested && !pushRequested) return result;
        }
      } catch {
        return undefined;
      } finally {
        cloudTask = undefined;
        if (pullRequested || pushRequested) void runCloud(false);
      }
    });
    return cloudTask;
  }

  // Session storage survives a reload in this tab whilst keeping other tabs
  // on IndexedDB. A committed snapshot or a newer account revision wins.
  function pendingRecovery() {
    if (isImpersonationReadOnly()) return;
    try {
      const raw = window.sessionStorage.getItem(recoveryKey);
      if (!raw) return;
      const parsed = z.object({ base: z.number().int(), baseCloudRevision: z.number().int().optional(),
        organizationId: z.string().optional(), draft: pitchDraftSchema }).safeParse(JSON.parse(raw));
      if (parsed.success) return { ...parsed.data, raw };
    } catch { /* A disabled or damaged journal does not block the draft store. */ }
  }
  function clearRecovery({ raw }: Pick<PitchDraftRecovery, 'raw'>) {
    if (isImpersonationReadOnly()) return;
    try {
      if (window.sessionStorage.getItem(recoveryKey) === raw) window.sessionStorage.removeItem(recoveryKey);
    } catch { /* IndexedDB already holds the durable draft. */ }
  }
  function stageRecovery(content: PitchDraftContent): PitchDraftRecovery | undefined {
    if (isImpersonationReadOnly()) return;
    try {
      const stamp = { editor: editor ??= crypto.randomUUID(), change: ++change };
      const organizationId = draftOrganization(lastRead, content.id);
      const { result } = insert(lastRead, content, true, stamp);
      const raw = JSON.stringify({ base: lastRead.revision, baseCloudRevision: openRevisions.get(content.id), organizationId, draft: result });
      window.sessionStorage.setItem(recoveryKey, raw);
      return { raw, stamp, organizationId };
    } catch { /* The normal IndexedDB save still runs when storage is full or disabled. */ }
  }

  return {
    hasSessionOnlyDrafts: () => sessionOnly,
    stageRecovery,
    clearRecovery,
    syncCloud: () => runCloud(true),
    pushPendingCloud: () => isImpersonationReadOnly() ? Promise.resolve(undefined) : cloudTask ?? runCloud(false),
    retryCloudDraft: async (id: string) => {
      await transact(current => {
        const state = tracked(current, id);
        return { result: undefined, next: state ? updateCloud(current, id, { ...state, rejectedAt: undefined }) : undefined };
      }, true);
      return runCloud(false);
    },
    restoreDrafts: async () => {
      const pending = pendingRecovery();
      const stored = await transact(current => {
        const saved = current.drafts.find(draft => draft.id === pending?.draft.id);
        const stamp = pending?.draft.editStamp;
        // An earlier edit can finish committing after a later edit was staged.
        const older = saved?.editStamp && stamp?.editor === saved.editStamp.editor
          ? saved.editStamp.change < stamp.change
          : Boolean(pending && saved && saved.updatedAt < pending.draft.updatedAt);
        const shouldRecover = pending && (saved ? older : current.revision <= pending.base);
        let next = shouldRecover
          ? insert(current, pending.draft, current.revision <= pending.base || current.active === pending.draft.id, stamp, pending.organizationId).next
          : undefined;
        if (next && pending?.baseCloudRevision !== undefined) {
          const state = tracked(current, pending.draft.id);
          if (pending.baseCloudRevision !== (state?.revision ?? 0)) {
            next = updateCloud(next, pending.draft.id, { ...(tracked(next, pending.draft.id) ?? initialCloudEntry()), conflict: true });
          }
        }
        const account = next ?? current;
        for (const item of account.drafts) observe(account, item.id);
        return { result: { drafts: account.drafts, activeId: account.active,
          cloudStatus: cloud ? draftCloudStatus(account) : undefined }, next };
      }, true);
      if (pending && !sessionOnly) clearRecovery(pending);
      return { ...stored, recovered };
    },
    listDrafts: () => transact(current => ({ result: current.drafts })),
    loadDraft,
    lookupDraft,
    acceptDraftVersion,
    acceptCloudRefresh,
    saveDraft: async (content: PitchDraftContent, recovery?: PitchDraftRecovery) => {
      const draft = await transact(current => {
        const inserted = insert(current, content, true, recovery?.stamp, recovery?.organizationId);
        const state = tracked(current, content.id);
        const base = openRevisions.get(content.id);
        if (base !== undefined && base !== (state?.revision ?? 0)) {
          return { ...inserted, next: updateCloud(inserted.next, content.id, {
            ...(tracked(inserted.next, content.id) ?? initialCloudEntry()), conflict: true,
          }) };
        }
        if (base === undefined) observe(current, content.id);
        return inserted;
      }, true);
      if (cloud) void runCloud(false);
      return draft;
    },
    duplicateDraft: async (id: string) => {
      const draft = await transact(current => {
        const original = current.drafts.find(item => item.id === id);
        if (!original) return { result: undefined };
        const title = `${original.title.slice(0, 68)}（副本）`;
        return insert(current, { ...original, id: crypto.randomUUID(), title, regenerationCheckpoint: undefined,
          deck: original.deck && { ...original.deck, title }, plan: original.plan && { ...original.plan, title },
        }, false, undefined, draftOrganization(current, id));
      }, true);
      if (cloud) void runCloud(false);
      return draft;
    },
    deleteDraft: async (id: string, reviewedAt?: number) => {
      const deleted = await transact(current => {
        if (reviewedAt !== undefined && current.drafts.find(draft => draft.id === id)?.updatedAt !== reviewedAt) {
          return { result: false };
        }
        const state = tracked(current, id);
        const next = {
          ...current, revision: Math.max(Date.now(), current.revision + 1), active: current.active === id ? null : current.active,
          drafts: current.drafts.filter(item => item.id !== id),
        };
        // Discarding a conflicted local copy must leave the other device's draft alone.
        return { result: true, next: updateCloud(next, id, state && !state.conflict && (state.revision || state.operation)
          ? { ...state, deleted: true } : undefined) };
      }, true);
      if (!deleted) throw new Error('草稿已更新，请核对后再删除。');
      if (cloud) void runCloud(false);
    },
    getActiveDraftId: () => transact(current => ({ result: current.active })),
    setActiveDraftId: (id: string | null) => transact(current => ({ result: undefined, next: {
      ...current, revision: Math.max(Date.now(), current.revision + 1), active: current.drafts.some(item => item.id === id) ? id : null,
    } }), true),
  };
}
