import {
  reportSupabaseMutation,
  captureSupabaseMutationOrigin,
  type SupabaseMutationNotice,
  type SupabaseMutationOperation,
} from '@/src/utils/auditMutationBridge';
import { hasImpersonationHeaders, isImpersonationReadOnly, withImpersonationHeaders } from './impersonationHeaders';
import { invalidateCompareSnapshot } from './compareSnapshot';

const EXCLUDED_TABLES = new Set(['audit_logs', 'update_drafts', 'lease_transaction_drafts', 'pitch_v2_drafts',
  'workspace_drafts', 'workspace_draft_versions', 'workspace_draft_operations', 'workspace_draft_conflicts',
  'workspace_draft_files', 'workspace_submission_receipts', 'quarterly_backfill_drafts']);
const DRAFT_RPCS = new Set([
  'draft_get', 'draft_center', 'draft_list', 'draft_restart', 'draft_save', 'draft_save_batch', 'draft_versions', 'draft_restore',
  'draft_authorize_restore', 'draft_resolve_conflict', 'draft_archive', 'draft_submission_status',
  'draft_file_prepare', 'draft_file_complete', 'save_quarterly_draft', 'save_quarterly_draft_v2',
  'save_quarterly_backfill_drafts_v1', 'pitch_v2_draft_save', 'pitch_v2_draft_write', 'pitch_v2_draft_scope',
]);
// A browser-side simulation may only call known, side-effect-free RPCs.
const SIMULATION_READ_RPCS = new Set([
  'impersonation_feedback_list_v1', 'impersonation_feedback_thread_v1',
  'impersonation_user_inbox_v1', 'impersonation_market_board_v1',
  'read_quarterly_backfill_v1', 'resolve_building_id', 'get_all_memo_tags',
  'unified_permission_context',
]);
const READ_ONLY_RPCS = new Set([
  ...SIMULATION_READ_RPCS,
  'lease_creation_receipt_v1',
  'project_assignment_snapshot_v1',
  'admin_audit_health',
  'lease_expiry_context_list',
  'lease_expiry_review_list',
  'get_all_tables',
  'get_table_columns',
  'admin_get_auth_audit_logs', 'admin_auth_timeline',
  'get_quarterly_submission_summary',
]);
// These RPCs already persist authoritative evidence in the business transaction.
const QUARTERLY_PUBLICATION_RPCS = ['publish_quarterly_metrics_v1', 'patch_published_building_metric_v1', 'rollback_quarterly_publish_v1'];
const REAL_ACTOR_RPCS = new Set(['assign_projects_v1', 'undo_project_assignment_batch_v1', 'project_assignment_snapshot_v1', 'set_current_submission_period_v2', ...QUARTERLY_PUBLICATION_RPCS, 'submit_quarterly_batch_v2', 'submit_quarterly_admin_override_v1', 'submit_quarterly_admin_override_draft_v1', 'submit_lease_transaction_draft_v1', 'lease_creation_receipt_v1', 'read_quarterly_backfill_v1', 'save_quarterly_backfill_drafts_v1', 'submit_quarterly_backfill_v1', 'submit_quarterly_backfill_v2', 'lease_expiry_review_save',
  'revise_lease_transaction_v1', 'void_lease_transaction_v1', 'restore_lease_transaction_v1']);
const TRANSACTION_AUDITED_RPCS = new Set([...REAL_ACTOR_RPCS, 'admin_rename_building', 'admin_set_audit_retention',
  'lock_quarter_with_reason', 'unlock_quarter_with_reason', 'unlock_row_with_reason']);
// Device bindings are managed by Auth. They replace the historical
// session_id-only patch and must not create ordinary business observations.
const AUTH_MAINTENANCE_RPCS = new Set(['bind_login_device_v1', 'unbind_login_device_v1']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const COMPARE_TABLES = new Set(['buildings', 'building_metrics', 'building_brochure_data']);
const COMPARE_RPCS = new Set([...QUARTERLY_PUBLICATION_RPCS, 'admin_rename_building', 'submit_quarterly_batch_v2', 'submit_quarterly_backfill_v1', 'submit_quarterly_backfill_v2']);

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
}

function requestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  // Fetch replaces the Request header list when init.headers is supplied,
  // including an empty list. Never revive a header the caller removed.
  return new Headers(init?.headers !== undefined ? init.headers : input instanceof Request ? input.headers : undefined);
}

function bodyText(init?: RequestInit): string | null {
  const body = init?.body;
  if (typeof body === 'string' && body.length > 2048) return null;
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  return null;
}

function isSessionIdOnlyMutation(body: string | null): boolean {
  if (!body) return false;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const keys = Object.keys(parsed as Record<string, unknown>);
    return keys.length === 1 && keys[0] === 'session_id';
  } catch {
    return false;
  }
}

function operationFor(method: string, headers: Headers): SupabaseMutationOperation {
  if (method === 'DELETE') return 'DELETE';
  if (method === 'PATCH' || method === 'PUT') return 'UPDATE';
  return (headers.get('prefer') || '').toLowerCase().includes('resolution=merge-duplicates') ? 'UPSERT' : 'INSERT';
}

function describeMutation(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  status: number,
): SupabaseMutationNotice | null {
  const method = requestMethod(input, init);
  if (!WRITE_METHODS.has(method)) return null;

  let url: URL;
  try { url = new URL(requestUrl(input), typeof window === 'undefined' ? 'https://local.invalid' : window.location.origin); }
  catch { return null; }

  const marker = '/rest/v1/';
  const index = url.pathname.indexOf(marker);
  if (index < 0) return null;
  const restPath = decodeURIComponent(url.pathname.slice(index + marker.length)).replace(/^\/+/, '');
  if (!restPath) return null;

  if (restPath.startsWith('rpc/')) {
    const rpcName = restPath.slice(4).split('/')[0];
    if (!rpcName || READ_ONLY_RPCS.has(rpcName) || DRAFT_RPCS.has(rpcName) || AUTH_MAINTENANCE_RPCS.has(rpcName)) return null;
    return {
      kind: 'rpc',
      target: rpcName,
      method: method as SupabaseMutationNotice['method'],
      operation: 'RPC',
      status,
      occurredAt: new Date().toISOString(),
    };
  }

  const table = restPath.split('/')[0];
  if (!table || EXCLUDED_TABLES.has(table)) return null;
  if (table === 'user_roles' && method === 'PATCH' && isSessionIdOnlyMutation(bodyText(init))) return null;

  const headers = requestHeaders(input, init);
  return {
    kind: 'table',
    target: table,
    method: method as SupabaseMutationNotice['method'],
    operation: operationFor(method, headers),
    status,
    occurredAt: new Date().toISOString(),
  };
}

/**
 * Observe transport outcomes only. Never read a response or mistake receipt
 * loss for a failed write. A failure of a transaction-audited RPC has no row
 * trigger to observe it. Draft I/O stays excluded on every path.
 */
export function createAuditAwareFetch(baseFetch?: typeof fetch): typeof fetch {
  const transport: typeof fetch = baseFetch ?? ((input, init) => globalThis.fetch(input, init));
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = requestHeaders(input, init);
    const method = requestMethod(input, init);
    const simulation = isImpersonationReadOnly() || hasImpersonationHeaders(headers);
    const restPath = requestUrl(input).split(/[?#]/, 1)[0].split('/rest/v1/')[1];
    const rpc = restPath?.startsWith('rpc/') && restPath.slice(4);
    if (simulation) {
      const url = new URL(requestUrl(input), 'https://local.invalid');
      // Auth refresh is not a business mutation. Do not leak employee ids to Auth.
      const refresh = url.pathname.endsWith('/auth/v1/token') && method === 'POST'
        && url.searchParams.get('grant_type') === 'refresh_token';
      const sdkRead = method === 'GET' || method === 'HEAD';
      const safeRpc = rpc && SIMULATION_READ_RPCS.has(rpc) && (sdkRead || method === 'POST');
      if (!refresh && (rpc ? !safeRpc : !sdkRead)) {
        return Response.json({ code: '42501', error: '只读模拟', message: '只读模拟期间不能提交或修改数据。' }, { status: 403 });
      }
      if (restPath || url.pathname.includes('/storage/v1/')) {
        init = { ...init, headers: withImpersonationHeaders(headers), cache: 'no-store' };
      }
      return transport(input, init);
    }
    // Do not capture a user context or schedule audit tasks for Auth, storage
    // or any other non-REST transport.
    if (!restPath || !WRITE_METHODS.has(method) || (rpc && AUTH_MAINTENANCE_RPCS.has(rpc))) return transport(input, init);
    let origin: SupabaseMutationNotice['origin'];
    try { origin = captureSupabaseMutationOrigin(); } catch { origin = null; }
    function observe(status: number) {
      if (typeof window === 'undefined') return;
      queueMicrotask(() => {
        try {
          const notice = describeMutation(input, init, status);
          if (!notice || !/^[a-zA-Z0-9_]{1,100}$/.test(notice.target)) return;
          if (status >= 200 && status < 300) {
            if ((notice.kind === 'table' ? COMPARE_TABLES : COMPARE_RPCS).has(notice.target)) invalidateCompareSnapshot();
            if (notice.kind === 'rpc' && TRANSACTION_AUDITED_RPCS.has(notice.target)) return;
            if (notice.target === 'lease_transactions' && notice.operation === 'UPDATE') return;
          } else if (status > 0 && status < 400) return;
          reportSupabaseMutation({ ...notice, origin });
        } catch { /* Observation cannot change transport semantics. */ }
      });
    }
    let response: Response;
    try {
      response = await transport(input, init);
    } catch (error) {
      try {
        const signal = init?.signal === undefined && input instanceof Request ? input.signal : init?.signal;
        if (!signal?.aborted && !(!!error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')) observe(0);
      } catch { /* A scheduler or error getter must not replace the transport failure. */ }
      throw error;
    }
    try { observe(response.status); } catch { /* Preserve the exact response even without a scheduler. */ }
    return response;
  }) as typeof fetch;
}
