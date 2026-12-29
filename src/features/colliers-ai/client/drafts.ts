import { draftRequest } from '@/src/lib/drafts/api';
import { materializeDraft, validateDocument } from '@/src/lib/drafts/conflictResolver';
import { draftIdentity } from '@/src/lib/drafts/identity';
import { draftStore } from '@/src/lib/drafts/localStore';
import type { DraftDocument, DraftIdentity } from '@/src/lib/drafts/types';
import { formDraft } from '@/src/lib/drafts/registry';
import { containsSensitiveText } from '@/src/lib/drafts/security';
import { buildingSelectionSchema, newAiConversationHref, readMapQueryContext, type BuildingSelection } from '@/src/lib/business-core/entities/buildingNavigation';
import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import type { Draft } from './types';

export type PendingTurn = { id: string; conversationId?: string; sourceKey?: string };
export type DraftSlot = Draft & { origin?: 'home'; pending?: PendingTurn; buildingSelection?: BuildingSelection };
export type Drafts = { slots: Record<string, DraftSlot>; selected?: string };
const prefix = 'colliers-ai-v2:drafts:';
const handoffPrefix = 'colliers-ai-v2:handoff:';
const handoffTtl = 60_000;
const handoffKey = (id: string, { actorId, effectiveId }: HandoffIdentity) =>
  handoffPrefix + JSON.stringify([actorId, effectiveId, id]);
export type HandoffIdentity = { actorId: string; effectiveId: string };
type Handoff = HandoffIdentity & { text: string; createdAt: number; pending?: PendingTurn };
const uuid = '[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}';
const mapSlotId = new RegExp(`^map:(profile|rent_trend|peers|compare):${uuid}(,${uuid}){0,19}$`, 'i');
const conversationSlotId = new RegExp(`^${uuid}$`, 'i');
export const isNewDraftSlot = (id: string) => id === 'new' || mapSlotId.test(id);
export const selectionSlot = (selection: BuildingSelection) => `map:${selection.intent}:${[...selection.ids].sort().join(',')}`;

// Identity is bound by useCloudDraft. Session storage is a short-lived navigation
// cache only. A map selection is keyed by its normalized IDs, never its label.
export function aiDraftForm(key: string, origin?: 'home', file = false) {
  const location = origin ?? (mapSlotId.test(key) ? 'map' : 'chat');
  return formDraft(file ? 'aiImport' : 'aiQuestion', key, location);
}
/** A map slot is a bounded key. Its private selection never belongs in a URL.
 * Recover only the selection here; useFormDraft verifies the actual editor version. */
export async function findMapSlot(target: DraftIdentity, signal: AbortSignal) {
  const [, key, origin] = target.draft_id.split(':');
  const question = formDraft('aiQuestion');
  if (target.module !== question.module || origin !== 'map' || !key?.startsWith('x_')) return;
  const identity = draftIdentity(target.owner_id, question.module, question.draftId + ':' + key + ':map', target.organization_id);
  const record = await draftStore.read(identity).catch(() => undefined);
  signal.throwIfAborted();
  let fields = record && (record.queue.length || record.cloud?.status === 'active') ? materializeDraft(record).form : null;
  if (!fields) {
    const result = await draftRequest<{ draft: DraftDocument | null }>('get', identity, { signal });
    if (!result.draft || result.draft.status !== 'active') return;
    fields = validateDocument(identity, result.draft).data.form;
  }
  const parsed = buildingSelectionSchema.safeParse((fields as Partial<DraftSlot> | null)?.buildingSelection);
  if (!parsed.success) return;
  const selected = selectionSlot(parsed.data);
  return aiDraftForm(selected).draftId === identity.draft_id ? selected : undefined;
}

export function questionFields(slot: DraftSlot) {
  return { text: slot.text, buildingSelection: slot.buildingSelection ?? null, pending: slot.pending ?? null };
}
export function restoreQuestion(value: ReturnType<typeof questionFields>): DraftSlot {
  if (typeof value.text !== 'string' || value.text.length > 8000 || containsSensitiveText(value.text)) throw Error('请核对问题内容。');
  const selection = value.buildingSelection ? buildingSelectionSchema.parse(value.buildingSelection) : undefined;
  const pending = value.pending;
  if (pending != null && (typeof pending.id !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(pending.id) ||
      (pending.conversationId != null && (typeof pending.conversationId !== 'string' || !conversationSlotId.test(pending.conversationId))) ||
      (pending.sourceKey != null && (typeof pending.sourceKey !== 'string' ||
        (!isNewDraftSlot(pending.sourceKey) && !conversationSlotId.test(pending.sourceKey))))))
    throw Error('未确认的问题与会话不符。');
  return { text: value.text, buildingSelection: selection, pending: pending
    ? { id: pending.id, ...(pending.conversationId && { conversationId: pending.conversationId }),
      ...(pending.sourceKey && { sourceKey: pending.sourceKey }) } : undefined };
}

export function createQuestionHandoff(question: string, { actorId, effectiveId }: HandoffIdentity, pending?: PendingTurn): string | null {
  const text = question.trim();
  if (isImpersonationReadOnly() || !text || text.length > 8000 || !actorId || !effectiveId || containsSensitiveText(text)) return null;
  try {
    const id = crypto.randomUUID();
    const slot = restoreQuestion(questionFields({ text: question, pending }));
    const handoff: Handoff = { text: slot.text, pending: slot.pending, actorId, effectiveId, createdAt: Date.now() };
    sessionStorage.setItem(handoffKey(id, handoff), JSON.stringify(handoff));
    return `${newAiConversationHref()}&handoff=${id}`;
  } catch { return null; }
}

export function readQuestionHandoff(id: string | null, identity: HandoffIdentity | null) {
  return readQuestionHandoffSlot(id, identity)?.text.trim() || null;
}

export function readQuestionHandoffSlot(id: string | null, identity: HandoffIdentity | null): DraftSlot | null {
  if (isImpersonationReadOnly() || !id || !conversationSlotId.test(id) || !identity) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(handoffKey(id, identity)) ?? 'null') as Handoff | null;
    if (!saved || saved.actorId !== identity.actorId || saved.effectiveId !== identity.effectiveId
      || typeof saved.text !== 'string' || saved.text.length > 8000 || containsSensitiveText(saved.text)
      || !Number.isFinite(saved.createdAt)) return null;
    const age = Date.now() - saved.createdAt;
    if (age < 0 || age >= handoffTtl || !saved.text.trim()) return null;
    const slot = restoreQuestion(questionFields({ text: saved.text, pending: saved.pending }));
    if (slot.pending && slot.pending.sourceKey !== 'new') return null;
    return { ...slot, origin: 'home' };
  } catch { return null; }
}

export function removeQuestionHandoff(id: string, identity: HandoffIdentity | null) {
  if (isImpersonationReadOnly() || !identity || !conversationSlotId.test(id)) return;
  try { sessionStorage.removeItem(handoffKey(id, identity)); } catch { /* Storage is optional. */ }
}

export function readDrafts(scope: string | null): Drafts {
  if (scope && !isImpersonationReadOnly()) try {
    const saved = JSON.parse(sessionStorage.getItem(prefix + scope) ?? 'null') as Drafts | null;
    const slots: Drafts['slots'] = {};
    for (const [key, slot] of Object.entries(saved?.slots ?? {})) {
      if (!isNewDraftSlot(key) && !conversationSlotId.test(key)) continue;
      try {
        const recovered = restoreQuestion(questionFields(slot));
        if (mapSlotId.test(key) && (!recovered.buildingSelection || selectionSlot(recovered.buildingSelection) !== key)) continue;
        if (conversationSlotId.test(key) && recovered.pending?.conversationId && recovered.pending.conversationId !== key) continue;
        slots[key] = { ...recovered, ...(slot.origin === 'home' ? { origin: 'home' as const } : {}) };
      } catch { /* A malformed conversation must not discard its siblings. */ }
    }
    let selected = typeof saved?.selected === 'string' ? saved.selected : undefined;
    const legacyMap = slots.new;
    if (legacyMap?.buildingSelection) {
      const key = selectionSlot(legacyMap.buildingSelection);
      slots[key] ??= legacyMap;
      delete slots.new;
      if (selected === 'new') selected = key;
    }
    return { slots, selected: selected && Object.hasOwn(slots, selected) ? selected : undefined };
  } catch { /* Storage may be unavailable in some browser modes. */ }
  return { slots: {} };
}

export function openWorkspaceDrafts(scope: string | null, search: string): Drafts {
  const drafts = readDrafts(scope);
  const params = new URLSearchParams(search);
  if (params.get('new') !== '1') return drafts;
  const map = readMapQueryContext(params);
  const slots = { ...drafts.slots };
  if (!map) return { slots, selected: 'new' };
  const selected = selectionSlot(map.selection);
  slots[selected] ??= { text: map.question, buildingSelection: map.selection };
  return { slots, selected };
}

export function writeDrafts(scope: string | null, drafts: Drafts, excluded?: ReadonlySet<string>) {
  if (!scope || isImpersonationReadOnly()) return;
  try {
    const slots = Object.fromEntries(Object.entries(drafts.slots)
      .filter(([id, slot]) => !excluded?.has(id) && !containsSensitiveText(slot.text))
      .map(([id, slot]) => [id, { ...restoreQuestion(questionFields(slot)), ...(slot.origin === 'home' ? { origin: 'home' } : {}) }]));
    const selected = drafts.selected && Object.hasOwn(slots, drafts.selected) ? drafts.selected : undefined;
    if (Object.keys(slots).length) sessionStorage.setItem(prefix + scope, JSON.stringify({ slots, selected }));
    else sessionStorage.removeItem(prefix + scope);
  } catch { /* The active workspace still retains its in-memory drafts. */ }
}

export function clearQuestionHandoffs() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(handoffPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage is optional. */ }
}
