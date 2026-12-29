import type { DraftData } from './types';
import { cleanDraft } from './security';

export function isDraftObject(value: unknown): value is DraftData {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Objects are sparse field patches. Arrays stay atomic. A removed field must not
 * revive when this patch is combined with a previously acknowledged document. */
export function changedFields(before: DraftData, after: DraftData): DraftData {
  const patch: DraftData = {};
  for (const key of Object.keys(before)) {
    if (before[key] !== undefined && (!Object.hasOwn(after, key) || after[key] === undefined)) patch[key] = null;
  }
  for (const [key, value] of Object.entries(after)) {
    const old = before[key];
    if (old === value || value === undefined) continue;
    if (isDraftObject(value) && isDraftObject(old)) {
      const nested = changedFields(old, value);
      if (Object.keys(nested).length) patch[key] = nested;
    } else if (!Array.isArray(value) || JSON.stringify(old) !== JSON.stringify(value)) patch[key] = value;
  }
  return patch;
}

export function activeEntries<T>(rows: Record<string, T | null> | null | undefined): Record<string, T> {
  return Object.fromEntries(Object.entries(rows ?? {}).filter(([, value]) => value != null)) as Record<string, T>;
}

// JSONB reorders keys. A null tombstone and an omitted field describe the
// same removal. Empty nested objects are not materialised by the merge RPC.
function equal(left: unknown, right: unknown): boolean {
  if (left === right || (left == null && right == null)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((v, index) => equal(v, right[index]));
  }
  if (isDraftObject(left) || isDraftObject(right)) {
    if ((!isDraftObject(left) && left != null) || (!isDraftObject(right) && right != null)) return false;
    const a = (left ?? {}) as DraftData, b = (right ?? {}) as DraftData;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => equal(a[key], b[key]));
  }
  return false;
}

/** Never commit a stale form and archive another device's field-level merge. */
export function containsForm(data: DraftData, expected: DraftData) {
  return isDraftObject(data.form) && equal(data.form, cleanDraft(expected));
}
