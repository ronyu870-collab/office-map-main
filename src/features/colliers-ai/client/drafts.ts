import { buildingSelectionSchema, readMapQueryContext, type BuildingSelection } from '@/src/lib/intelligence/query/buildingNavigation';
import type { Draft } from './types';

export type PendingTurn = { id: string };
export type DraftSlot = Draft & { pending?: PendingTurn; buildingSelection?: BuildingSelection };
export type Drafts = { slots: Record<string, DraftSlot>; selected?: string };
const prefix = 'colliers-ai-v2:drafts:';
const uuid = '[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}';
const mapSlotId = new RegExp(`^map:(profile|rent_trend|peers|compare):${uuid}(,${uuid}){0,19}$`, 'i');
const conversationSlotId = new RegExp(`^${uuid}$`, 'i');
export const isNewDraftSlot = (id: string) => id === 'new' || mapSlotId.test(id);
const selectionSlot = (selection: BuildingSelection) => `map:${selection.intent}:${[...selection.ids].sort().join(',')}`;

export function readDrafts(scope: string | null): Drafts {
  if (scope) try {
    const saved = JSON.parse(sessionStorage.getItem(prefix + scope) ?? 'null') as Drafts | null;
    const slots = Object.fromEntries(Object.entries(saved?.slots ?? {}).filter(([key, slot]) =>
      (isNewDraftSlot(key) || conversationSlotId.test(key)) && !!slot && typeof slot.text === 'string' && slot.text.length <= 8000
      && (!slot.buildingSelection || buildingSelectionSchema.safeParse(slot.buildingSelection).success)
      && slot.classification === 'internal'
      && (!slot.pending || typeof slot.pending.id === 'string' && slot.pending.id.length > 0 && slot.pending.id.length <= 128)));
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
  slots[selected] ??= { text: map.question, classification: 'internal', buildingSelection: map.selection };
  return { slots, selected };
}

export function writeDrafts(scope: string | null, drafts: Drafts, excluded?: ReadonlySet<string>) {
  if (!scope) return;
  try {
    const slots = Object.fromEntries(Object.entries(drafts.slots).filter(([id, slot]) => slot.classification === 'internal' && !excluded?.has(id)));
    const selected = drafts.selected && Object.hasOwn(slots, drafts.selected) ? drafts.selected : undefined;
    if (Object.keys(slots).length) sessionStorage.setItem(prefix + scope, JSON.stringify({ slots, selected }));
    else sessionStorage.removeItem(prefix + scope);
  } catch { /* The active workspace still retains its in-memory drafts. */ }
}

export function clearDrafts(scope?: string) {
  try {
    if (scope !== undefined) { sessionStorage.removeItem(prefix + scope); return; }
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage is optional. */ }
}
