import { supabase } from '@/src/services/supabaseClient';
import { isDraftObject } from '@/src/lib/drafts/form';
import { editableFields, fields, version, type Drafts, type Building } from './model';

export type CloudState = 'local' | 'saving' | 'saved' | 'offline' | 'conflict';
export type CloudSnapshot = { revision?: number; drafts?: Drafts };
type Scope = { p_actor: string; p_year: number; p_quarter: number; p_admin: boolean };

export function readableBackfill(drafts: unknown): Drafts {
  if (!isDraftObject(drafts)) return {};
  const result: Drafts = {};
  for (const [id, value] of Object.entries(drafts)) {
    if (!isDraftObject(value) || typeof value.version !== 'string' || !isDraftObject(value.patch)) continue;
    if (['__proto__', 'constructor', 'prototype'].includes(id)) continue;
    const patch: Drafts[string]['patch'] = {};
    for (const field of editableFields) {
      const text = value.patch[field];
      if (typeof text === 'string') patch[field] = text;
      else if (typeof text === 'number' && Number.isFinite(text)) patch[field] = String(text);
    }
    if (Object.keys(patch).length) result[id] = { version: value.version, patch };
  }
  return result;
}

// Keep independent blanks when another operator has meanwhile filled a cell.
export function reconcile(rows: Building[], drafts: Drafts) {
  const valid: Drafts = {};
  let stale = false;
  const source = readableBackfill(drafts);
  for (const row of rows) {
    const saved = source[row.id];
    if (!saved) continue;
    if (saved.version === version(row)) {
      valid[row.id] = saved;
      continue;
    }
    stale = true;
    let old: unknown;
    try {
      old = JSON.parse(saved.version);
    } catch {
      continue;
    }
    if (!Array.isArray(old)) continue;
    const patch = Object.fromEntries(fields.flatMap((k, i) =>
      old[i + 2] === null && row.values[k] == null && typeof saved.patch?.[k] === 'string'
        ? [[k, saved.patch[k]]] : [],
    ));
    if (Object.keys(patch).length) valid[row.id] = { version: version(row), patch };
  }
  return { valid, stale: stale || Object.keys(valid).length !== Object.keys(drafts ?? {}).length };
}

// One queue per mounted account/period. A delayed response can never mark a
// subsequent edit as saved. The server also checks the expected revision.
export function draftQueue(scope: Scope, initial: number, notify: (s: CloudState, revision: number) => void) {
  let revision = initial;
  let pending: Drafts | undefined;
  let running: Promise<boolean> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let conflict = false;
  let stopped = false;
  async function drain(): Promise<boolean> {
    while (pending && !stopped) {
      const saving = pending;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        const { data, error } = await Promise.race([
          supabase.rpc('save_quarterly_backfill_drafts_v1', {
            ...scope, p_revision: revision, p_drafts: saving,
          }),
          new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(Error('offline')), 900); }),
        ]);
        if (stopped) return false;
        if (error?.message?.includes('BACKFILL_DRAFT_CONFLICT')) {
          conflict = true;
          notify('conflict', revision);
          return false;
        }
        if (error || !Number.isInteger(data?.revision) || data.revision < revision) throw Error();
        revision = data.revision;
        if (saving === pending) pending = undefined;
        else notify('saving', revision);
      } catch {
        if (!stopped) notify('offline', revision);
        return false;
      } finally { clearTimeout(deadline); }
    }
    if (!stopped) notify('saved', revision);
    return !stopped;
  }
  function flush() {
    clearTimeout(timer);
    if (stopped || conflict) return Promise.resolve(false);
    if (running) return running;
    if (!pending) return Promise.resolve(true);
    notify('saving', revision);
    running = drain().finally(() => { running = undefined; });
    return running;
  }
  return {
    revision: () => revision,
    dirty: () => !!pending,
    conflicted: () => conflict,
    queue(next: Drafts, stale = false) {
      pending = next;
      clearTimeout(timer);
      if (stale || conflict) {
        conflict = true;
        notify('conflict', revision);
        return;
      }
      notify('saving', revision);
      timer = setTimeout(() => void flush(), 450);
    },
    flush,
    stop() { stopped = true; clearTimeout(timer); },
  };
}
