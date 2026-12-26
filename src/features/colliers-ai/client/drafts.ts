import { buildingSelectionSchema, newAiConversationHref, readMapQueryContext, type BuildingSelection } from '@/src/lib/business-core/entities/buildingNavigation';
import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import type { Draft } from './types';

export type PendingTurn = { id: string };
export type DraftSlot = Draft & { pending?: PendingTurn; buildingSelection?: BuildingSelection };
export type Drafts = { slots: Record<string, DraftSlot>; selected?: string };
const prefix = 'colliers-ai-v2:drafts:';
const handoffPrefix = 'colliers-ai-v2:handoff:';
const handoffTtl = 60_000;
const handoffKey = (id: string, { actorId, effectiveId }: HandoffIdentity) =>
  handoffPrefix + JSON.stringify([actorId, effectiveId, id]);
export type HandoffIdentity = { actorId: string; effectiveId: string };
type Handoff = HandoffIdentity & { text: string; createdAt: number };
const uuid = '[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}';
const mapSlotId = new RegExp(`^map:(profile|rent_trend|peers|compare):${uuid}(,${uuid}){0,19}$`, 'i');
const conversationSlotId = new RegExp(`^${uuid}$`, 'i');
export const isNewDraftSlot = (id: string) => id === 'new' || mapSlotId.test(id);
const selectionSlot = (selection: BuildingSelection) => `map:${selection.intent}:${[...selection.ids].sort().join(',')}`;

export function createQuestionHandoff(question: string, { actorId, effectiveId }: HandoffIdentity): string | null {
  const text = question.trim();
  if (isImpersonationReadOnly() || !text || text.length > 8000 || !actorId || !effectiveId) return null;
  try {
    const id = crypto.randomUUID();
    const handoff: Handoff = { text, actorId, effectiveId, createdAt: Date.now() };
    sessionStorage.setItem(handoffKey(id, handoff), JSON.stringify(handoff));
    return `${newAiConversationHref()}&handoff=${id}`;
  } catch { return null; }
}

export function readQuestionHandoff(id: string | null, identity: HandoffIdentity | null): string | null {
  if (isImpersonationReadOnly() || !id || !conversationSlotId.test(id) || !identity) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(handoffKey(id, identity)) ?? 'null') as Handoff | null;
    if (!saved || saved.actorId !== identity.actorId || saved.effectiveId !== identity.effectiveId
      || typeof saved.text !== 'string' || saved.text.length > 8000
      || !Number.isFinite(saved.createdAt)) return null;
    const age = Date.now() - saved.createdAt;
    return age >= 0 && age < handoffTtl ? saved.text.trim() || null : null;
  } catch { return null; }
}

export function removeQuestionHandoff(id: string, identity: HandoffIdentity | null) {
  if (isImpersonationReadOnly() || !identity || !conversationSlotId.test(id)) return;
  try { sessionStorage.removeItem(handoffKey(id, identity)); } catch { /* Storage is optional. */ }
}

export function readDrafts(scope: string | null): Drafts {
  if (scope && !isImpersonationReadOnly()) try {
    const saved = JSON.parse(sessionStorage.getItem(prefix + scope) ?? 'null') as Drafts | null;
    const slots = Object.fromEntries(Object.entries(saved?.slots ?? {}).filter(([key, slot]) =>
      (isNewDraftSlot(key) || conversationSlotId.test(key)) && !!slot && typeof slot.text === 'string' && slot.text.length <= 8000
      && (!slot.buildingSelection || buildingSelectionSchema.safeParse(slot.buildingSelection).success)
      && (!slot.pending || typeof slot.pending.id === 'string' && slot.pending.id.length > 0 && slot.pending.id.length <= 128))
      .map(([key, { text, pending, buildingSelection }]) => [key, { text, pending, buildingSelection }]));
    let selected = saved?.selected;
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
    const slots = Object.fromEntries(Object.entries(drafts.slots).filter(([id]) => !excluded?.has(id)));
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
