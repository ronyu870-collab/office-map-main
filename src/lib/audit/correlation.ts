/** Same account in a bounded time window. This is not session attribution. */
export const accountId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export type TimelineLink = (actor: string, at: string) => void;
export function auditWindow(at: string) {
  const anchor = Date.parse(at);
  if (!Number.isFinite(anchor)) return null;
  const offset = 30 * 60 * 1000;
  return { from: new Date(anchor - offset).toISOString(), to: new Date(anchor + offset).toISOString() };
}
export function localAuditTime(iso: string) {
  // datetime-local fields on this page are always interpreted as Beijing time.
  return new Date(Date.parse(iso) + 8 * 60 * 60_000).toISOString().slice(0,23);
}
