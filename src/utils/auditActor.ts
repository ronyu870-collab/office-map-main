export interface AuditActor {
  user_id?: string | null;
  user_name?: string | null;
  actor_kind?: string | null;
  actor_name?: string | null;
  on_behalf_of?: string | null;
  details?: Record<string, unknown>;
}

const readable = (value?: unknown) => typeof value === 'string' && value.trim() && !['—','-','unknown'].includes(value.trim()) && !/[\u0000-\u001f\ufffd]/.test(value) ? value.trim() : '';

/** Preserve the raw identity; a tool name is never evidence of a human operator. */
export function displayAuditActor(log: AuditActor): string {
  if (log.actor_kind === 'unknown') return '身份待核验';
  if (readable(log.actor_name)) return readable(log.actor_name);
  // Existing rows and application-first rollout remain readable.
  if (log.user_id === 'codex') return 'Codex（工具执行）';
  if (log.user_id === 'system' || log.actor_kind === 'system') return '系统任务';
  if (log.actor_kind === 'tool') return '授权工具';
  if (log.user_id === 'unknown') return '身份待核验';
  if (readable(log.user_name) && log.user_name !== log.user_id) return readable(log.user_name);
  if (log.actor_kind === 'user' && readable(log.user_id)) return '用户 · ' + readable(log.user_id).slice(0,8);
  return '身份待核验';
}

/** A delegated owner never replaces the actual operator in the actor column. */
export function auditPrincipal(log: AuditActor): string {
  const details = log.details;
  if (log.on_behalf_of || details?.is_admin_override === true) {
    return readable(details?.owner_user_name) || readable(details?.original_submitter_name)
      || readable(details?.submitter_name) || (log.on_behalf_of ? '用户 · ' + log.on_behalf_of.slice(0,8) : '');
  }
  return '';
}

export function isUnresolvedAuditActor(log: AuditActor): boolean {
  return displayAuditActor(log) === '身份待核验';
}
