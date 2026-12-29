import { businessKeyPart } from '@/src/lib/drafts/registry';
import { containsSensitiveText } from '@/src/lib/drafts/security';
import { tourSlots } from '@/src/lib/pitch-v2/client-share';

// Visitor data never enters the account queue, activity feed, telemetry or a URL.
// The session key is scoped to one link, without retaining the link itself.
const key = (share: string) => 'colliers.tour.v1.' + businessKeyPart('booking/' + share);
export const TOUR_DRAFT_LIFETIME = 30 * 60_000;
export const tourFields = ['name', 'contact', 'company', 'slot'] as const;

export const TOUR_ATTEMPT_LIMIT = 8;

// The retry cache holds only opaque keys and random operation IDs. Include the
// link in the digest, and use the same field order for restore and submit.
export async function tourAttemptKey(share: string, fields: {
  buildings: string[]; slot: FormDataEntryValue | null; name: string; company?: string; contact: string;
}) {
  const value = JSON.stringify([share, [...fields.buildings].sort(), fields.slot,
    fields.company?.trim() || '', fields.name.trim(), fields.contact.trim()]);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}

export function rememberTourAttempt(cache: Map<string, string>, digest: string, requestId: string) {
  cache.delete(digest);
  if (cache.size >= TOUR_ATTEMPT_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(digest, requestId);
}

export function forgetTourDraft(share: string) {
  try { sessionStorage.removeItem(key(share)); return true; } catch { return false; }
}

const validRequestId = (value: unknown) => value === undefined || (typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value));

// A reload drops write permission. The old copy still expires on its original
// clock, including when the page comes back from the browser's back/forward cache.
export function localTourExpiry(share: string): number {
  try {
    const raw = sessionStorage.getItem(key(share));
    if (!raw) return 0;
    const until = JSON.parse(raw)?.until;
    if (Number.isFinite(until) && until > Date.now() && until <= Date.now() + TOUR_DRAFT_LIFETIME) return until;
  } catch { /* Drop malformed records. */ }
  forgetTourDraft(share);
  return 0;
}

export function storeTourDraft(share: string, form: HTMLFormElement | FormData, until: number, requestId?: string) {
  if (!Number.isFinite(until) || until <= Date.now() || until > Date.now() + TOUR_DRAFT_LIFETIME || !validRequestId(requestId)) {
    forgetTourDraft(share);
    return false;
  }
  const data = form instanceof FormData ? form : new FormData(form);
  const fields = Object.fromEntries(tourFields.map(name => [name, String(data.get(name) ?? '')]));
  const buildings = data.getAll('building').map(String);
  if (buildings.length > 2 || [...Object.values(fields), ...buildings].some(containsSensitiveText)) return false;
  try {
    sessionStorage.setItem(key(share), JSON.stringify({ fields, buildings, until, requestId }));
    return true;
  } catch { return false; }
}

export function readTourDraft(share: string, available: string[]) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key(share)) ?? 'null');
    if (!saved || !validRequestId(saved.requestId) || !Number.isFinite(saved.until) || saved.until <= Date.now() || saved.until > Date.now() + TOUR_DRAFT_LIFETIME ||
      !Array.isArray(saved.buildings) || saved.buildings.length > 2 ||
      !saved.buildings.every((name: string) => available.includes(name) && !containsSensitiveText(name)) ||
      !tourFields.every(key => typeof saved.fields?.[key] === 'string' && saved.fields[key].length <= 120 && !containsSensitiveText(saved.fields[key])) ||
      (saved.fields.slot && !tourSlots.includes(saved.fields.slot))) {
      forgetTourDraft(share);
      return;
    }
    return saved as { fields: Record<typeof tourFields[number], string>; buildings: string[]; until: number; requestId?: string };
  } catch { forgetTourDraft(share); return; }
}
