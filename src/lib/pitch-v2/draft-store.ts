import { briefMaterialSchema } from './brief-material';
import { z } from 'zod';
import { pitchOutlinePlanSchema, pitchScenarioSchema, planRequestSchema } from './outline-types';
import { pitchDeckSchema } from './types';
import { MAX_PITCH_BRIEF_LENGTH } from './intake';
import { pitchInterviewProgressSchema } from './interview-contract';
import { persistedRefineHistorySchema } from './refine-history';

export const MAX_PITCH_DRAFTS = 20;
const databaseName = 'colliers-pitch-drafts';
const storeName = 'accounts';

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
  matchesPlan: z.boolean().optional(),
  briefChanged: z.literal(true).optional(),
  refineHistory: persistedRefineHistorySchema.optional().catch(undefined),
  attachmentIssues: z.array(z.string().max(300)).max(12).optional(),
  attachments: z.array(z.object({
    id: z.string().min(1).max(128), name: z.string().min(1).max(160), material: briefMaterialSchema,
    text: z.string().max(MAX_PITCH_BRIEF_LENGTH).optional(),
  })).max(6).optional(),
});
const editStampSchema = z.object({ editor: z.string(), change: z.number().int().positive() });
type EditStamp = z.infer<typeof editStampSchema>;
export type PitchDraftRecovery = { raw: string; stamp: EditStamp };

const draftSchema = draftContentSchema.extend({
  editStamp: editStampSchema.optional(),
  updatedAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
  slideCount: z.number().int().nonnegative(),
}).refine(value => {
  if (value.step === 'interview') return value.mode === 'guided' && Boolean(value.interview?.questions.length);
  return value.step === 'brief' || Boolean(value.plan && (value.step !== 'deck' || value.deck));
});

export type PitchDraftContent = z.infer<typeof draftContentSchema>;
export type PitchDraft = z.infer<typeof draftSchema>;
export type PitchDraftStep = PitchDraft['step'];

interface AccountDrafts { revision: number; active: string | null; drafts: PitchDraft[] }
type Edit<T> = (current: AccountDrafts) => { result: T; next?: AccountDrafts };

const accountSchema = z.object({ revision: z.number().int().nonnegative(), active: z.string().nullish(), drafts: z.array(z.unknown()) });
const emptyAccount = (): AccountDrafts => ({ revision: 0, active: null, drafts: [] });

function readAccount(raw: unknown) {
  const header = accountSchema.safeParse(raw);
  if (!header.success) return { account: emptyAccount(), damaged: raw !== undefined };
  let discardedHistory = false;
  const drafts = header.data.drafts.flatMap(item => {
    const draft = draftSchema.safeParse(item);
    if (!draft.success) return [];
    discardedHistory ||= draft.data.refineHistory === undefined && Boolean(item && typeof item === 'object'
      && 'refineHistory' in item && item.refineHistory !== undefined);
    return [draft.data];
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const ids = new Set<string>();
  const unique = drafts.filter(draft => {
    if (ids.has(draft.id)) return false;
    ids.add(draft.id);
    return true;
  }).slice(0, MAX_PITCH_DRAFTS);
  const active = unique.find(item => item.id === header.data.active)?.id ?? null;
  return {
    account: { revision: header.data.revision, drafts: unique, active },
    damaged: discardedHistory || unique.length !== header.data.drafts.length || active !== (header.data.active ?? null),
  };
}

function openDraftDatabase(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('无法打开提案草稿库'));
    request.onsuccess = () => resolve(request.result);
  });
}

export function createPitchDraftStore(userId: string) {
  if (!userId.trim()) throw new Error('草稿需要当前账号');
  const localKey = `${databaseName}:${encodeURIComponent(userId)}`;
  const recoveryKey = localKey + ':pending';
  let lastRead = emptyAccount();
  let sessionOnly = false;
  let recovered = false;
  let editor: string | undefined;
  let change = 0;

  function latest(stored: AccountDrafts) {
    // Continue from the in-memory revision if a previous write failed.
    return lastRead.revision > stored.revision ? lastRead : stored;
  }

  function getLocal(): AccountDrafts {
    let raw: string | null;
    try { raw = window.localStorage.getItem(localKey); }
    catch { return emptyAccount(); }
    if (raw === null) return emptyAccount();
    let stored;
    try { stored = readAccount(JSON.parse(raw)); }
    catch { stored = { account: emptyAccount(), damaged: true }; }
    if (stored.damaged) {
      recovered = true;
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
      return await new Promise<T>((resolve, reject) => {
        const transaction = db!.transaction(storeName, write ? 'readwrite' : 'readonly');
        const target = transaction.objectStore(storeName);
        const request = target.get(userId);
        let outcome: ReturnType<Edit<T>>;
        transaction.onabort = () => reject(transaction.error ?? new Error('草稿保存中断'));
        transaction.oncomplete = () => {
          lastRead = outcome.next ?? lastRead;
          if (outcome.next) sessionOnly = false;
          resolve(outcome.result);
        };
        request.onsuccess = () => {
          const { account: stored, damaged } = readAccount(request.result);
          recovered ||= damaged;
          lastRead = latest(local.revision > stored.revision ? local : stored);
          try {
            outcome = edit(lastRead);
            if (outcome.next) target.put(outcome.next, userId);
            else if (write && damaged) target.put(lastRead, userId);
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

  function insert(current: AccountDrafts, content: PitchDraftContent, activate: boolean, editStamp?: EditStamp) {
    const updatedAt = Math.max(Date.now(), current.revision + 1);
    const draft = draftSchema.parse({ ...content, updatedAt, editStamp, slideCount: content.deck?.slides.length ?? content.plan?.slides.length ?? 0 });
    const drafts = [draft, ...current.drafts.filter(item => item.id !== draft.id)].slice(0, MAX_PITCH_DRAFTS);
    const active = activate ? draft.id : drafts.some(item => item.id === current.active) ? current.active : null;
    return { result: draft, next: { revision: updatedAt, active, drafts } };
  }

  // Session storage survives a reload in this tab whilst keeping other tabs
  // on IndexedDB. A committed snapshot or a newer account revision wins.
  function pendingRecovery() {
    try {
      const raw = window.sessionStorage.getItem(recoveryKey);
      if (!raw) return;
      const parsed = z.object({ base: z.number().int(), draft: draftSchema }).safeParse(JSON.parse(raw));
      if (parsed.success) return { ...parsed.data, raw };
    } catch { /* A disabled or damaged journal does not block the draft store. */ }
  }
  function clearRecovery({ raw }: Pick<PitchDraftRecovery, 'raw'>) {
    try {
      if (window.sessionStorage.getItem(recoveryKey) === raw) window.sessionStorage.removeItem(recoveryKey);
    } catch { /* IndexedDB already holds the durable draft. */ }
  }
  function stageRecovery(content: PitchDraftContent): PitchDraftRecovery | undefined {
    try {
      const stamp = { editor: editor ??= crypto.randomUUID(), change: ++change };
      const { result } = insert(lastRead, content, true, stamp);
      const raw = JSON.stringify({ base: lastRead.revision, draft: result });
      window.sessionStorage.setItem(recoveryKey, raw);
      return { raw, stamp };
    } catch { /* The normal IndexedDB save still runs when storage is full or disabled. */ }
  }

  return {
    hasSessionOnlyDrafts: () => sessionOnly,
    stageRecovery,
    clearRecovery,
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
        const next = shouldRecover
          ? insert(current, pending.draft, current.revision <= pending.base || current.active === pending.draft.id, stamp).next
          : undefined;
        const account = next ?? current;
        return { result: { drafts: account.drafts, activeId: account.active }, next };
      }, true);
      if (pending && !sessionOnly) clearRecovery(pending);
      return { ...stored, recovered };
    },
    listDrafts: () => transact(current => ({ result: current.drafts })),
    loadDraft: (id: string) => transact(current => ({ result: current.drafts.find(item => item.id === id) })),
    saveDraft: (content: PitchDraftContent, recovery?: PitchDraftRecovery) => transact(current => insert(current, content, true, recovery?.stamp), true),
    duplicateDraft: (id: string) => transact(current => {
      const original = current.drafts.find(item => item.id === id);
      if (!original) return { result: undefined };
      const title = `${original.title.slice(0, 68)}（副本）`;
      return insert(current, { ...original, id: crypto.randomUUID(), title,
        deck: original.deck && { ...original.deck, title }, plan: original.plan && { ...original.plan, title },
      }, false);
    }, true),
    deleteDraft: (id: string) => transact(current => ({
      result: undefined,
      next: { revision: Math.max(Date.now(), current.revision + 1), active: current.active === id ? null : current.active,
        drafts: current.drafts.filter(item => item.id !== id) },
    }), true),
    getActiveDraftId: () => transact(current => ({ result: current.active })),
    setActiveDraftId: (id: string | null) => transact(current => ({ result: undefined, next: {
      ...current, revision: Math.max(Date.now(), current.revision + 1), active: current.drafts.some(item => item.id === id) ? id : null,
    } }), true),
  };
}
