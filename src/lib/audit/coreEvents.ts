import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeAuditText } from '@/src/utils/auditSanitizer';

type Outcome = 'success' | 'failed' | 'denied';
export type CoreAuditEvent = {
  action: string;
  module: 'pitch' | 'ppt-studio' | 'research' | 'ai';
  actorId: string;
  sessionId?: string;
  target: string;
  targetId?: string;
  targetTable?: string;
  title?: string;
  operation?: string;
  format?: string;
  pageCount?: number;
  buildingCount?: number;
  attemptId?: string;
};

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const identifier = (value?: string) => value && /^[a-z0-9_-]{1,100}$/i.test(value) ? value : undefined;
const count = (value?: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function titleSummary(value?: string) {
  const title = value?.trim();
  if (!title || title.length > 120 || /[\r\n]|https?:\/\/|api[_-]?key\s*[:=]|password\s*[:=]|secret\s*[:=]|\bbearer\s/i.test(title)) return undefined;
  return sanitizeAuditText(title) ?? undefined;
}

/** Raw request bodies, notes, sharing URLs, capabilities and config never belong in this event. */
export async function writeCoreAudit(client: SupabaseClient, event: CoreAuditEvent, outcome: Outcome, status: number): Promise<boolean> {
  const targetId = outcome === 'success' ? identifier(event.targetId) : undefined;
  const title = outcome === 'success' ? titleSummary(event.title) : undefined;
  try {
    const { error } = await client.from('audit_logs').insert({
      user_id: event.actorId,
      auth_session_id: event.sessionId && UUID.test(event.sessionId) ? event.sessionId : undefined,
      action_type: event.action,
      request_source: 'server',
      module: event.module,
      target_id: targetId,
      target_table: targetId ? event.targetTable : undefined,
      target_name: title ?? event.target,
      event_id: crypto.randomUUID(),
      details: {
        outcome, http_status: status, evidence: 'server_confirmed',
        target_name: title, operation: identifier(event.operation), format: identifier(event.format),
        page_count: count(event.pageCount), building_count: count(event.buildingCount),
        correlation_id: identifier(event.attemptId),
      },
    });
    return !error;
  } catch {
    return false;
  }
}

export async function auditCoreResponse(client: SupabaseClient, event: CoreAuditEvent, response: Response): Promise<Response> {
  const outcome = response.ok ? 'success' : response.status === 401 || response.status === 403 ? 'denied' : 'failed';
  if (await writeCoreAudit(client, event, outcome, response.status) || !response.ok) return response;
  await response.body?.cancel().catch(() => undefined);
  return auditUnavailable();
}

export function auditUnavailable() {
  return Response.json({ error: '暂时无法确认操作记录，请稍后重试。' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
}

const formats: Record<string, string> = {
  'text/csv': 'csv', 'image/svg+xml': 'svg',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'image/png': 'png',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};
export function coreFileFormat(response: Response) {
  return formats[(response.headers.get('content-type') ?? '').split(';')[0]];
}
