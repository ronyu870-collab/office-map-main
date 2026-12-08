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
function completedText(value: unknown): unknown {
  if (typeof value === 'string') return value.trim() ? value : '—';
  if (Array.isArray(value)) return value.map(completedText);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, completedText(item)]));
  }
  return value;
}

function editable<T>(schema: z.ZodType<T>) {
  return z.custom<T>(value => schema.safeParse(completedText(value)).success);
}

const draftContentSchema = planRequestSchema.pick({ pinnedBuildingIds: true, aiEvidence: true, language: true, tone: true, handoff: true, projectId: true, themeId: true }).extend({
  id: z.string().min(1).max(128),
  title: z.string().trim().min(1).max(240),
  scenario: pitchScenarioSchema,
  step: z.enum(['brief', 'interview', 'outline', 'deck']),
  mode: z.enum(['guided', 'outline']).optional(),
  selectedScenario: pitchScenarioSchema.optional(),
  interview: pitchInterviewProgressSchema.optional(),
  prompt: z.string().max(MAX_PITCH_BRIEF_LENGTH),
  plan: editable(pitchOutlinePlanSchema).optional(),
  deck: editable(pitchDeckSchema).optional(),
  generatedFrom: editable(pitchOutlinePlanSchema).optional(),
  matchesPlan: z.boolean().optional(),
  refineHistory: persistedRefineHistorySchema.optional().catch(undefined),
  attachments: z.array(z.object({
    id: z.string().min(1).max(128), name: z.string().min(1).max(160), material: briefMaterialSchema,
    text: z.string().max(MAX_PITCH_BRIEF_LENGTH).optional(),
  })).max(6).optional(),
});
const draftSchema = draftContentSchema.extend({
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

function readAccount(raw: unknown): AccountDrafts {
  const account = accountSchema.safeParse(raw);
  if (!account.success) return { revision: 0, active: null, drafts: [] };
  const drafts = account.data.drafts.flatMap(item => {
    const draft = draftSchema.safeParse(item);
    return draft.success ? [draft.data] : [];
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  const ids = new Set<string>();
  const unique = drafts.filter(draft => {
    if (ids.has(draft.id)) return false;
    ids.add(draft.id);
    return true;
  }).slice(0, MAX_PITCH_DRAFTS);
  return { revision: account.data.revision, drafts: unique, active: unique.some(item => item.id === account.data.active) ? account.data.active! : null };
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
  let lastRead = readAccount(null);
  let sessionOnly = false;

  function latest(stored: AccountDrafts) {
    // Continue from the in-memory revision if a previous write failed.
    return lastRead.revision > stored.revision ? lastRead : stored;
  }

  function getLocal(): AccountDrafts {
    try { return readAccount(JSON.parse(window.localStorage.getItem(localKey) ?? 'null')); }
    catch { return readAccount(null); }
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
          const stored = readAccount(request.result);
          lastRead = latest(local.revision > stored.revision ? local : stored);
          try {
            outcome = edit(lastRead);
            if (outcome.next) target.put(outcome.next, userId);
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

  function insert(current: AccountDrafts, content: PitchDraftContent, activate: boolean) {
    const updatedAt = Math.max(Date.now(), current.revision + 1);
    const draft = draftSchema.parse({ ...content, updatedAt, slideCount: content.deck?.slides.length ?? content.plan?.slides.length ?? 0 });
    const drafts = [draft, ...current.drafts.filter(item => item.id !== draft.id)].slice(0, MAX_PITCH_DRAFTS);
    const active = activate ? draft.id : drafts.some(item => item.id === current.active) ? current.active : null;
    return { result: draft, next: { revision: updatedAt, active, drafts } };
  }

  return {
    hasSessionOnlyDrafts: () => sessionOnly,
    listDrafts: () => transact(current => ({ result: current.drafts })),
    loadDraft: (id: string) => transact(current => ({ result: current.drafts.find(item => item.id === id) })),
    saveDraft: (content: PitchDraftContent) => transact(current => insert(current, content, true), true),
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
