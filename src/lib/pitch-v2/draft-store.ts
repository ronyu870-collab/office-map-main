import { draftTransaction, openDraftStorage } from '@/src/lib/drafts/indexedDb';
import { cleanDraft } from '@/src/lib/drafts/security';
import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { withoutStackingData } from './stacking-draft';
import { pitchRedactionSummarySchema } from './redaction';
import { briefMaterialSchema } from './brief-material';
import { z } from 'zod';
import { pitchOutlinePlanSchema, pitchScenarioSchema, planRequestSchema } from './outline-types';
import { pitchChartSchema, pitchDeckSchema } from './types';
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

// Preserve invalid intermediate chart edits separately. Rendering/export keeps
// using the last valid chart. These values remain under the deck's source ACL.
const draftMeasure = z.object({ name: z.string(), unit: z.string(), values: z.number().array().max(8) });
const draftChart = z.object({
  ...pitchChartSchema.shape, unit: z.string(), secondaryUnit: z.string().optional(),
  categories: z.string().array().min(1).max(8),
  series: z.object({ name: z.string(), values: z.number().array().max(8) }).array().min(1).max(4),
  xAxis: draftMeasure.optional(), size: draftMeasure.optional(), changes: draftMeasure.optional(),
}).refine(chart => chart.series.every(s => s.values.length === chart.categories.length));
const canvasInput = z.object({
  slideId: z.string(), field: z.string().max(128), base: z.string().max(128),
  text: z.string().max(1000).optional(), chart: draftChart.optional(),
});
export type PitchCanvasInput = z.infer<typeof canvasInput>;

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
  originalIds: z.array(z.uuid()).max(6).optional(),
  // Copies read the private originals under the parent key until all bytes
  // have been re-staged under the new key with independent operation IDs.
  originalSourceId: z.string().min(1).max(128).optional(),
  canvasInputs: z.array(canvasInput).optional(),
  pendingOriginalIds: z.array(z.uuid()).max(6).optional(),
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

/** Older drafts did not carry all display metadata. Only infer fields that
 * can be derived from their own content. The ID, scope, source ACL, scenario
 * and editable deck still have to pass the regular schema. Never repair writes. */
export function restorePitchMetadata(raw: unknown, updatedAt?: string) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const draft = raw as Record<string, unknown>;
  const deck = draft.deck as { title?: unknown; slides?: unknown } | undefined;
  const plan = draft.plan as { title?: unknown; slides?: unknown } | undefined;
  const slides = deck?.slides ?? plan?.slides;
  const stamp = typeof updatedAt === 'string' ? Date.parse(updatedAt) : 0;
  const heading = deck?.title ?? plan?.title;
  return {
    ...draft,
    title: draft.title ?? (typeof heading === 'string' && heading.trim() ? heading : '未命名演示'),
    prompt: draft.prompt ?? (deck || plan ? '' : undefined),
    step: draft.step ?? (deck ? 'deck' : plan ? 'outline' : 'brief'),
    updatedAt: draft.updatedAt ?? (Number.isFinite(stamp) ? stamp : 0),
    slideCount: draft.slideCount ?? (Array.isArray(slides) ? slides.length : 0),
  };
}

const storedDraftSchema = z.preprocess(raw => restorePitchMetadata(raw), pitchDraftSchema);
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

export type PitchDraftCloudStatus = { failure?: DraftFailure; reasons?: Record<string, DraftRejection>; conflicts: string[]; rejections: string[]; localOnly: string[]; pending: string[]; uploads?: string[]; confirmed?: string[] };
export type PitchDraftSyncResult = PitchDraftCloudStatus & { drafts: PitchDraft[] };
type DraftLookup = { status: 'found'; draft: PitchDraft; revision: number } | { status: 'missing' | 'unavailable' };
interface AccountDrafts {
  revision: number; active: string | null; drafts: PitchDraft[];
  fallbackGeneration?: string;
  archivedAt?: Record<string, number>;
  organizationId?: string; cloud?: Record<string, CloudEntry>;
  localArchives?: { draft: PitchDraft; organizationId?: string; archivedAt: number }[];
}
type Edit<T> = (current: AccountDrafts) => { result: T; next?: AccountDrafts };

const archiveEntry = z.object({ draft: storedDraftSchema, organizationId: z.string().optional(), archivedAt: z.number() });
const localRevision = z.number().int().nonnegative().max(8_640_000_000_000_000).default(0);
const localOrganization = z.string().trim().min(1).max(240).optional();
const accountSchema = z.object({
  fallbackGeneration: z.string().min(1).max(128).optional().catch(undefined),
  revision: localRevision.catch(0), active: z.string().nullish().catch(null), drafts: z.array(z.unknown()),
  archivedAt: z.record(z.string(), z.number()).optional().catch(undefined),
  localArchives: z.array(z.unknown()).optional().catch(undefined),
  organizationId: localOrganization.catch(undefined), cloud: z.record(z.string(), z.unknown()).optional().catch(undefined),
});
const emptyAccount = (): AccountDrafts => ({ revision: 0, active: null, drafts: [] });
const cloudKey = (id: string) => ':' + id;
const initialCloudEntry = (): CloudEntry => ({ revision: 0 });
const tracked = (account: AccountDrafts, id: string) => account.cloud?.[cloudKey(id)];
const draftOrganization = (account: AccountDrafts, id: string) => tracked(account, id)?.organizationId ?? account.organizationId;
const sortDrafts = (drafts: PitchDraft[]) => drafts.sort((a, b) => b.updatedAt - a.updatedAt);

// The quota is a cache target, never a limit on the user's unacknowledged work.
function safeToEvict(account: AccountDrafts, draft: PitchDraft) {
  const state = tracked(account, draft.id);
  return !!state?.revision && state.cleanAt === draft.updatedAt && !state.operation && !state.conflict &&
    !state.deleted && state.rejectedAt === undefined && !draft.pendingOriginalIds?.length &&
    draftOrganization(account, draft.id) === account.organizationId;
}
function trimCache(account: AccountDrafts, pin?: string) {
  const required = (draft: PitchDraft) => draft.id === account.active || draft.id === pin || !safeToEvict(account, draft);
  let remaining = MAX_PITCH_DRAFTS - account.drafts.filter(required).length;
  return account.drafts.filter(draft => required(draft) || remaining-- > 0);
}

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
    if (draft.pendingOriginalIds?.length) (status.uploads ??= []).push(draft.id);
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
  const source = raw as Record<string, unknown>;
  const invalidScope = !localOrganization.safeParse(source.organizationId).success;
  const invalidRevision = !localRevision.safeParse(source.revision).success;
  let damagedEntry = invalidScope || invalidRevision;
  const cloud: AccountDrafts['cloud'] = header.data.cloud || invalidScope ? {} : undefined;
  for (const [key, value] of Object.entries(header.data.cloud ?? {})) {
    if (!cloud || !key.startsWith(':') || key.length < 2) { damagedEntry = true; continue; }
    const parsed = cloudEntrySchema.safeParse(value);
    // A malformed operation with a missing body must never become an archive.
    // Preserve independent operation IDs and require review of only this row.
    if (!parsed.success || (parsed.data.operation && (parsed.data.operation.draft
        ? cloudKey(parsed.data.operation.draft.id) !== key : !parsed.data.deleted))) {
      damagedEntry = true;
      cloud[key] = { revision: 0, conflict: true };
      continue;
    }
    const entry = cloud[key] = parsed.data;
    const queued = entry.operation?.draft;
    if (!queued || sanitize(queued) === queued) continue;
    // Never reuse an operation ID for a different payload after a downgrade.
    delete entry.operation;
    entry.conflict = true;
    cleaned = true;
  }
  let discardedHistory = false;
  const drafts = sortDrafts(header.data.drafts.flatMap(item => {
    const draft = storedDraftSchema.safeParse(item);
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
  });
  if (invalidScope && cloud) {
    // A missing field is an old personal cache. An explicitly damaged field
    // gives us no permission to attach its pending writes to the next team.
    for (const key of new Set([...Object.keys(cloud), ...unique.map(draft => cloudKey(draft.id))])) {
      const entry = cloud[key] ?? initialCloudEntry();
      if (!entry.organizationId) cloud[key] = { ...entry, organizationId: 'pitch-unbound', conflict: true };
    }
  }
  const localArchives = header.data.localArchives?.flatMap(raw => {
    const entry = archiveEntry.safeParse(raw);
    if (!entry.success) return [];
    const draft = sanitize(entry.data.draft);
    cleaned ||= draft !== entry.data.draft;
    return [{ ...entry.data, draft }];
  });
  const active = unique.find(item => item.id === header.data.active)?.id ?? null;
  const revision = header.data.revision || unique[0]?.updatedAt || 0;
  return {
    account: { revision, drafts: unique, active, organizationId: header.data.organizationId, archivedAt: header.data.archivedAt, cloud,
      localArchives, fallbackGeneration: header.data.fallbackGeneration }, cleaned,
    damaged: damagedEntry || discardedHistory || localArchives?.length !== header.data.localArchives?.length || unique.length !== header.data.drafts.length || active !== (header.data.active ?? null),
  };
}

function openDraftDatabase(factory: IDBFactory) {
  const request = factory.open(databaseName, 1);
  return openDraftStorage(request, db => { requireDraftOwner(); db.createObjectStore(storeName); });
}

export type PitchJournalInput = {
  content: PitchDraftContent; stamp: EditStamp; canManage: boolean; base: number;
  organizationId?: string; baseCloudRevision?: number; baseLocalTime?: number; updatedAt: number;
};
export type PreparedJournal = { draft: PitchDraft; raw: string };

export function preparePitchJournal(input: PitchJournalInput): PreparedJournal {
  const { content, stamp, updatedAt, organizationId, base, baseCloudRevision } = input;
  const parsed = pitchDraftSchema.parse({ ...cleanDraft(content, true), updatedAt, editStamp: stamp,
    slideCount: content.deck?.slides.length ?? content.plan?.slides.length ?? 0 });
  const draft = input.canManage ? parsed : withoutStackingData(parsed);
  return { draft, raw: JSON.stringify({ base, baseCloudRevision, baseLocalTime: input.baseLocalTime, organizationId, draft }) };
}

export function createPitchDraftStore(userId: string, cloud?: PitchDraftCloud, canManage = false) {
  const sanitize = canManage ? (draft: PitchDraft) => draft : withoutStackingData;
  if (!userId.trim()) throw new Error('草稿需要当前账号');
  const localKey = `${databaseName}:${encodeURIComponent(userId)}`;
  const recoveryKey = localKey + ':pending';
  let lastRead = emptyAccount();
  // Every commit has its own generation, including cloud-only receipts. Reuse
  // only the already validated snapshot committed by this exact store.
  let verifiedWrite: { generation: string; account: AccountDrafts } | undefined;
  let sessionOnly = false;
  let blocked: { factory: IDBFactory; retryAt: number } | undefined;
  let recovered = false;
  let archivedFromFallback = false;
  let editor: string | undefined;
  let change = 0;
  let cloudTask: Promise<PitchDraftSyncResult | undefined> | undefined;
  let pushRequested = false;
  let pullRequested = false;
  let pulling = false;
  let acceptedOrganization: string | undefined;
  const openRevisions = new Map<string, number>();
  const openedAt = new Map<string, number>();

  function latest(stored: AccountDrafts, fromFallback = false) {
    const preferMemory = lastRead.revision > stored.revision || (sessionOnly && lastRead.revision === stored.revision);
    // When both disk writes failed, the active tab is an independent third
    // source. Neither a later IDB commit in a peer tab nor an older disk copy
    // can replace its sole revision. An unchanged baseline needs no archive.
    const sameSource = stored === verifiedWrite?.account
      || (fromFallback && stored.fallbackGeneration && stored.fallbackGeneration === lastRead.fallbackGeneration);
    if (sessionOnly && !sameSource) {
      return preferMemory ? preserveSplit(lastRead, stored) : preserveSplit(stored, lastRead);
    }
    return preferMemory ? lastRead : stored;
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
        if (stored.account.drafts.length || stored.account.localArchives?.length || stored.account.cloud || stored.account.archivedAt) window.localStorage.setItem(localKey, JSON.stringify(stored.account));
        else window.localStorage.removeItem(localKey);
      } catch { /* Continue with the recovered account in memory. */ }
    }
    if (stored.account.drafts.length || stored.account.localArchives?.length || stored.account.cloud || stored.account.archivedAt)
      stored.account.fallbackGeneration ??= 'legacy:' + stored.account.revision;
    return stored.account;
  }

  // A newly opened tab can see just one backend during an outage. Each may
  // then hold the only copy of different edits. Import each fallback snapshot
  // once and keep the other backend's unsent work as local-only history.
  function preserveSplit(primary: AccountDrafts, secondary: AccountDrafts) {
    let next = primary;
    const retain = (draft: PitchDraft, organizationId?: string) => {
      const existing = next.drafts.find(item => item.id === draft.id);
      const equal = (item: PitchDraft) => item.id === draft.id && item.updatedAt === draft.updatedAt
        && JSON.stringify(item) === JSON.stringify(draft);
      if (existing && draftOrganization(next, draft.id) === organizationId && equal(existing)) return;
      if (next.localArchives?.some(row => row.organizationId === organizationId && equal(row.draft))) return;
      const archivedAt = Math.max(Date.now(), next.revision + 1);
      next = { ...next, revision: archivedAt,
        localArchives: [{ draft, organizationId, archivedAt }, ...next.localArchives ?? []] };
      if (!organizationId || organizationId === next.organizationId) archivedFromFallback = true;
    };
    for (const row of secondary.localArchives ?? []) retain(row.draft, row.organizationId);
    for (const draft of secondary.drafts) {
      if (safeToEvict(secondary, draft) || tracked(secondary, draft.id)?.deleted) continue;
      const before = next;
      retain(draft, draftOrganization(secondary, draft.id));
      if (next !== before && next.drafts.some(item => item.id === draft.id)) {
        next = updateCloud(next, draft.id, { ...(tracked(next, draft.id) ?? initialCloudEntry()), conflict: true });
      }
    }
    return next;
  }

  async function transact<T>(edit: Edit<T>, write = false): Promise<T> {
    const local = getLocal();
    let db: IDBDatabase | undefined;
    let factory: IDBFactory | undefined;
    let invalidEdit = false;
    try {
      factory = window.indexedDB;
      if (blocked && blocked.factory === factory && blocked.retryAt > Date.now()) throw new Error('DRAFT_STORAGE_COOLDOWN');
      db = await openDraftDatabase(factory);
      requireDraftOwner();
      const transaction = db.transaction(storeName, write ? 'readwrite' : 'readonly');
      return await draftTransaction<T>(transaction, (resolve, reject) => {
        const target = transaction.objectStore(storeName);
        const request = target.get(userId);
        let outcome: ReturnType<Edit<T>>;
        let committed: typeof verifiedWrite;
        transaction.onabort = () => reject(transaction.error ?? new Error('草稿保存中断'));
        transaction.oncomplete = () => {
          if (isImpersonationReadOnly()) return reject(new Error('PITCH_IMPERSONATION'));
          blocked = undefined;
          if (committed) verifiedWrite = committed;
          lastRead = outcome.next ?? lastRead;
          if (committed) sessionOnly = false;
          resolve(outcome.result);
        };
        request.onsuccess = () => {
          if (isImpersonationReadOnly()) return transaction.abort();
          try {
            const value = request.result;
            const { account: stored, damaged, cleaned } = verifiedWrite && value?.generation === verifiedWrite.generation
              ? { account: verifiedWrite.account, damaged: false, cleaned: false } : readAccount(value, sanitize);
            recovered ||= damaged;
            // Legacy headers may not have a clock. An empty IDB must not
            // hide the only readable copy just because both clocks are zero.
            const onlyLocal = local.revision === stored.revision && !stored.drafts.length && !stored.archivedAt
              && !stored.cloud && !stored.localArchives?.length && !!local.drafts.length;
            const incoming = local.fallbackGeneration && stored.fallbackGeneration !== local.fallbackGeneration;
            const preferFallback = incoming && (local.revision > stored.revision || onlyLocal);
            lastRead = latest(preferFallback ? local : stored, !!preferFallback);
            if (incoming) lastRead = {
              ...preserveSplit(lastRead, preferFallback ? stored : local), fallbackGeneration: local.fallbackGeneration,
            };
            invalidEdit = true;
            outcome = edit(lastRead);
            invalidEdit = false;
            const account = outcome.next ?? (write && (damaged || cleaned || incoming || sessionOnly) ? lastRead : undefined);
            if (account) {
              committed = { generation: crypto.randomUUID(), account };
              target.put({ ...account, generation: committed.generation }, userId);
            }
          } catch (error) {
            reject(error);
            try { transaction.abort(); } catch { /* The transaction already failed. */ }
          }
        };
      });
    } catch (error) {
      requireDraftOwner();
      if (invalidEdit) throw error;
      if (factory && error instanceof Error && ['DRAFT_STORAGE_BLOCKED', 'DRAFT_STORAGE_TIMEOUT'].includes(error.message)) {
        blocked = { factory, retryAt: Date.now() + 2000 };
      }
      const current = latest(getLocal(), true);
      const outcome = edit(current);
      if (outcome.next) {
        try {
          const fallback = { ...outcome.next, fallbackGeneration: crypto.randomUUID() };
          window.localStorage.setItem(localKey, JSON.stringify(fallback));
          outcome.next = fallback;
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

  function insert(current: AccountDrafts, content: PitchDraftContent, activate: boolean, editStamp?: EditStamp, scope?: string, verified?: PitchDraft) {
    const previous = current.drafts.find(draft => draft.id === content.id);
    const updatedAt = Math.max(Date.now(), current.revision + 1, (previous?.updatedAt ?? 0) + 1);
    const draft = verified ? { ...verified, updatedAt } : sanitize(pitchDraftSchema.parse({ ...cleanDraft(content, true), updatedAt, editStamp, slideCount: content.deck?.slides.length ?? content.plan?.slides.length ?? 0 }));
    const drafts = trimCache({ ...current, active: activate ? draft.id : current.active,
      drafts: [draft, ...current.drafts.filter(item => item.id !== draft.id)] }, draft.id);
    const active = activate ? draft.id : drafts.some(item => item.id === current.active) ? current.active : null;
    const next = { ...current, revision: updatedAt, active, drafts };
    const organizationId = scope ?? current.organizationId;
    return { result: draft, next: organizationId && !tracked(current, draft.id)
      ? updateCloud(next, draft.id, { revision: 0, organizationId }) : next };
  }

  // Two tabs can edit the same offline revision. The second IndexedDB
  // transaction must preserve the first writer even with no cloud receipt yet.
  function preserveConflict(next: AccountDrafts, other: PitchDraft): AccountDrafts {
    const id = other.id;
    const organizationId = draftOrganization(next, id);
    const archive = { draft: other, archivedAt: next.revision, organizationId };
    return updateCloud({ ...next, localArchives: [archive, ...next.localArchives ?? []] }, id,
      { ...(tracked(next, id) ?? initialCloudEntry()), conflict: true });
  }

  function copyOriginals(draft: PitchDraft) {
    return draft.originalIds?.length ? {
      originalSourceId: draft.originalSourceId ?? draft.id, pendingOriginalIds: draft.originalIds,
    } : {};
  }

  function updateCloud(current: AccountDrafts, id: string, record?: CloudEntry) {
    const entries = { ...current.cloud };
    if (record) entries[cloudKey(id)] = record;
    else delete entries[cloudKey(id)];
    return { ...current, cloud: entries };
  }

  function observe(account: AccountDrafts, id: string) {
    openRevisions.set(id, tracked(account, id)?.revision ?? 0);
    openedAt.set(id, account.drafts.find(item => item.id === id)?.updatedAt ?? 0);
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
        const cache = trimCache({ ...next, drafts: sortDrafts([...next.drafts, draft]) }, id);
        return { result: { status: 'found', draft, revision: row.revision }, next: { ...next, drafts: cache } };
      }, true);
    } catch {
      return { status: 'unavailable' };
    }
  }

  function acceptDraftVersion(draft: PitchDraft, revision: number) {
    openRevisions.set(draft.id, revision);
    openedAt.set(draft.id, draft.updatedAt);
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
      const archivedAt = { ...current.archivedAt };
      for (const draft of current.drafts) {
        const state = tracked(current, draft.id);
        if (!index.partial && draftOrganization(current, draft.id) === scope && !remoteIds.has(draft.id)
          && state && safeToEvict(current, draft)
          && previous.get(draft.id)?.updatedAt === draft.updatedAt && tracked(before, draft.id)?.revision === state.revision) {
          archivedAt[cloudKey(draft.id)] = Math.max(Date.now(), current.revision + 1);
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
          || local && !safeToEvict(current, local)) continue;
        const updatedAt = Math.max(Date.parse(row.updated_at), (local?.updatedAt ?? 0) + 1);
        const draft = { ...sanitize(row.payload), updatedAt };
        existing.set(id, draft);
        entries[cloudKey(id)] = { organizationId: scope, revision: row.revision, cleanAt: updatedAt };
      }
      const drafts = trimCache({ ...current, cloud: entries, drafts: sortDrafts([...existing.values()]) });
      return { result: undefined, next: {
        ...current, drafts, archivedAt, cloud: entries, active: drafts.some(draft => draft.id === current.active) ? current.active : null,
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
                return state && !draft.pendingOriginalIds?.length && state.revision > 0 && state.cleanAt === draft.updatedAt && !state.operation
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
  // on IndexedDB. Changes to unrelated drafts cannot invalidate this journal.
  function pendingRecovery() {
    if (isImpersonationReadOnly()) return;
    try {
      const raw = window.sessionStorage.getItem(recoveryKey);
      if (!raw) return;
      const parsed = z.object({ base: z.number().int(), baseCloudRevision: z.number().int().optional(), baseLocalTime: z.number().int().optional(),
        organizationId: z.string().optional(), draft: storedDraftSchema }).safeParse(JSON.parse(raw));
      if (parsed.success) return { ...parsed.data, raw };
    } catch { /* A disabled or damaged journal does not block the draft store. */ }
  }
  function clearRecovery({ raw }: Pick<PitchDraftRecovery, 'raw'>) {
    if (isImpersonationReadOnly()) return;
    try {
      if (window.sessionStorage.getItem(recoveryKey) === raw) window.sessionStorage.removeItem(recoveryKey);
    } catch { /* IndexedDB already holds the durable draft. */ }
  }
  const prepared = new WeakMap<PitchDraftRecovery, { input: PitchDraftContent; draft: PitchDraft }>();
  function journalInput(content: PitchDraftContent): PitchJournalInput {
    const stamp = { editor: editor ??= crypto.randomUUID(), change: ++change };
    const organizationId = draftOrganization(lastRead, content.id);
    const previous = lastRead.drafts.find(draft => draft.id === content.id);
    const updatedAt = Math.max(Date.now(), lastRead.revision + 1, (previous?.updatedAt ?? 0) + 1);
    return { base: lastRead.revision, baseLocalTime: openedAt.get(content.id), baseCloudRevision: openRevisions.get(content.id), organizationId,
      stamp, content, updatedAt, canManage };
  }
  function persistJournal(input: PitchJournalInput, result: PreparedJournal) {
    if (isImpersonationReadOnly() || change !== input.stamp.change) return;
    const ticket = { raw: result.raw, stamp: input.stamp, organizationId: input.organizationId };
    prepared.set(ticket, { input: input.content, draft: result.draft });
    try { window.sessionStorage.setItem(recoveryKey, result.raw); }
    catch { /* IndexedDB still runs when the tab's recovery cache is full. */ }
    return ticket;
  }
  function stageRecovery(content: PitchDraftContent): PitchDraftRecovery | undefined {
    if (isImpersonationReadOnly()) return;
    try {
      const input = journalInput(content);
      return persistJournal(input, preparePitchJournal(input));
    } catch { return; }
  }
  function stageEdit(content: PitchDraftContent,
    encode: (input: PitchJournalInput) => Promise<PreparedJournal | undefined> | undefined) {
    if (isImpersonationReadOnly()) return;
    try {
      const input = journalInput(content);
      const task = encode(input);
      if (!task) return persistJournal(input, preparePitchJournal(input));
      return task.then(result => {
        if (change !== input.stamp.change) return;
        return persistJournal(input, result ?? preparePitchJournal(input));
      }).catch(() => undefined);
    } catch { return; }
  }

  return {
    hasSessionOnlyDrafts: () => sessionOnly,
    organization: () => acceptedOrganization ?? lastRead.organizationId,
    draftScope: (id: string) => draftOrganization(lastRead, id) ?? acceptedOrganization,
    listLocalArchives: () => transact(current => ({ result: (current.localArchives ?? [])
      .filter(item => !item.organizationId || item.organizationId === current.organizationId) })),
    recoverLocalArchive: async (id: string, archivedAt: number) => {
      const restored = await transact(current => {
        const archived = current.localArchives?.find(row => row.draft.id === id && row.archivedAt === archivedAt);
        if (!archived || archived.organizationId && archived.organizationId !== current.organizationId) return { result: undefined };
        // Never replace the other device's copy when restoring a local conflict.
        const copy = insert(current, { ...archived.draft, ...copyOriginals(archived.draft), id: crypto.randomUUID(), regenerationCheckpoint: undefined }, false);
        return { result: copy.result, next: { ...copy.next, localArchives: current.localArchives?.filter(row => row !== archived) } };
      }, true);
      if (restored && cloud) void runCloud(false);
      return restored;
    },
    stageRecovery, stageEdit,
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
        const archived = pending && !saved && ((current.archivedAt?.[cloudKey(pending.draft.id)] ?? 0) > pending.base
          || tracked(current, pending.draft.id)?.deleted);
        const otherWriter = pending && saved && (!stamp || stamp.editor !== saved.editStamp?.editor) &&
          (pending.baseLocalTime !== undefined ? pending.baseLocalTime !== saved.updatedAt : saved.updatedAt > pending.base);
        const separateTeam = pending?.organizationId && current.organizationId &&
          pending.organizationId !== draftOrganization(current, pending.draft.id);
        // A newer tab's cloud receipt protects only that tab. Keep the journal
        // as an independent copy without invalidating that receipt.
        const archivePending = archived || separateTeam || (otherWriter && !older);
        const shouldRecover = pending && !archivePending && (!saved || older);
        let next = shouldRecover
          ? insert(current, pending.draft, current.revision <= pending.base || current.active === pending.draft.id, stamp, pending.organizationId).next
          : undefined;
        const copied = stamp && current.localArchives?.some(row => row.draft.id === pending?.draft.id &&
          row.draft.editStamp?.editor === stamp.editor && row.draft.editStamp.change === stamp.change);
        if (pending && archivePending && !copied) {
          const revision = Math.max(Date.now(), current.revision + 1);
          next = { ...current, revision, localArchives: [
            { draft: sanitize(pending.draft), organizationId: pending.organizationId, archivedAt: revision },
            ...current.localArchives ?? [],
          ] };
        }
        if (next && shouldRecover && saved && otherWriter && !safeToEvict(current, saved)) {
          next = preserveConflict(next, saved);
        }
        if (next && shouldRecover && pending?.baseCloudRevision !== undefined) {
          const state = tracked(current, pending.draft.id);
          if (pending.baseCloudRevision !== (state?.revision ?? 0)) {
            next = updateCloud(next, pending.draft.id, { ...(tracked(next, pending.draft.id) ?? initialCloudEntry()), conflict: true });
          }
        }
        const account = next ?? current;
        for (const item of account.drafts) observe(account, item.id);
        const archivedInput = archivedFromFallback || (!!archivePending && (!pending?.organizationId || pending.organizationId === account.organizationId));
        return { result: { drafts: account.drafts, activeId: account.active, archivedInput,
          cloudStatus: cloud ? draftCloudStatus(account) : undefined }, next };
      }, true);
      archivedFromFallback = false;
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
        const valid = recovery && prepared.get(recovery);
        const local = current.drafts.find(draft => draft.id === content.id);
        if (local?.editStamp && recovery?.stamp.editor === local.editStamp.editor
          && recovery.stamp.change <= local.editStamp.change) return { result: local };
        const inserted = insert(current, content, true, recovery?.stamp, recovery?.organizationId,
          valid?.input === content ? valid.draft : undefined);
        const state = tracked(current, content.id);
        const base = openRevisions.get(content.id);
        const observed = openedAt.get(content.id);
        if (local && observed !== undefined && local.updatedAt !== observed && !safeToEvict(current, local)) {
          inserted.next = preserveConflict(inserted.next, local);
        }
        if (base !== undefined && base !== (state?.revision ?? 0)) {
          return { ...inserted, next: updateCloud(inserted.next, content.id, {
            ...(tracked(inserted.next, content.id) ?? initialCloudEntry()), conflict: true,
          }) };
        }
        if (base === undefined) observe(current, content.id);
        return inserted;
      }, true);
      openedAt.set(draft.id, draft.updatedAt);
      if (cloud) void runCloud(false);
      return draft;
    },
    duplicateDraft: async (id: string) => {
      const draft = await transact(current => {
        const original = current.drafts.find(item => item.id === id);
        if (!original) return { result: undefined };
        const title = `${original.title.slice(0, 68)}（副本）`;
        return insert(current, { ...original, ...copyOriginals(original), id: crypto.randomUUID(), title, regenerationCheckpoint: undefined,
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
        next.archivedAt = { ...current.archivedAt, [cloudKey(id)]: next.revision };
        const local = current.drafts.find(item => item.id === id);
        if (local && !safeToEvict(current, local)) next.localArchives = [
          { draft: local, archivedAt: next.revision, organizationId: draftOrganization(current,id) }, ...current.localArchives ?? [],
        ];
        // Discarding a conflicted local copy must leave the other device's draft alone.
        return { result: true, next: updateCloud(next, id, state && !state.conflict && (state.revision || state.operation)
          ? { ...state, deleted: true } : undefined) };
      }, true);
      if (!deleted) throw new Error('草稿已更新，请核对后再归档。');
      if (cloud) void runCloud(false);
    },
    getActiveDraftId: () => transact(current => ({ result: current.active })),
    setActiveDraftId: (id: string | null) => transact(current => ({ result: undefined, next: {
      ...current, revision: Math.max(Date.now(), current.revision + 1), active: current.drafts.some(item => item.id === id) ? id : null,
    } }), true),
  };
}
