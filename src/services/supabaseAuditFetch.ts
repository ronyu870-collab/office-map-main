import {
  reportSupabaseMutation,
  captureSupabaseMutationOrigin,
  type SupabaseMutationNotice,
  type SupabaseMutationOperation,
} from '@/src/utils/auditMutationBridge';
import { hasImpersonationHeaders, isImpersonationReadOnly, withImpersonationHeaders } from './impersonationHeaders';
import { invalidateCompareSnapshot } from './compareSnapshot';

const EXCLUDED_TABLES = new Set(['audit_logs', 'update_drafts']);
// A browser-side simulation may only call known, side-effect-free RPCs.
const SIMULATION_READ_RPCS = new Set([
  'impersonation_feedback_list_v1', 'impersonation_feedback_thread_v1',
  'impersonation_user_inbox_v1', 'impersonation_market_board_v1',
  'read_quarterly_backfill_v1', 'resolve_building_id', 'get_all_memo_tags',
  'unified_permission_context',
]);
const READ_ONLY_RPCS = new Set([
  ...SIMULATION_READ_RPCS,
  'read_quarterly_backfill_v1',
  'project_assignment_snapshot_v1',
  'resolve_building_id',
  'admin_audit_health',
  'lease_expiry_context_list',
  'lease_expiry_review_list',
  'get_all_tables',
  'get_table_columns',
  'get_all_memo_tags',
  'admin_get_auth_audit_logs',
  'get_quarterly_submission_summary',
]);
// These RPCs already persist authoritative evidence in the business transaction.
const QUARTERLY_PUBLICATION_RPCS = ['publish_quarterly_metrics_v1', 'patch_published_building_metric_v1', 'rollback_quarterly_publish_v1'];
const REAL_ACTOR_RPCS = new Set(['assign_projects_v1', 'undo_project_assignment_batch_v1', 'project_assignment_snapshot_v1', 'set_current_submission_period_v2', ...QUARTERLY_PUBLICATION_RPCS, 'submit_quarterly_batch_v2', 'read_quarterly_backfill_v1', 'save_quarterly_backfill_drafts_v1', 'submit_quarterly_backfill_v1', 'submit_quarterly_backfill_v2', 'lease_expiry_review_save',
  'revise_lease_transaction_v1', 'void_lease_transaction_v1', 'restore_lease_transaction_v1']);
const TRANSACTION_AUDITED_RPCS = new Set([...REAL_ACTOR_RPCS, 'admin_rename_building', 'admin_set_audit_retention']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const COMPARE_TABLES = new Set(['buildings', 'building_metrics', 'building_brochure_data']);
const COMPARE_RPCS = new Set([...QUARTERLY_PUBLICATION_RPCS, 'admin_rename_building', 'submit_quarterly_batch_v2', 'submit_quarterly_backfill_v1', 'submit_quarterly_backfill_v2']);

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
}

function mergedHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  return headers;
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
    if (!rpcName || READ_ONLY_RPCS.has(rpcName)) return null;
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

  const headers = mergedHeaders(input, init);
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
 * Observes successful browser-side PostgREST writes without touching the request
 * or response body. The original response is returned before any audit parsing
 * runs; all coverage work is deferred to a microtask.
 */
export function createAuditAwareFetch(baseFetch?: typeof fetch): typeof fetch {
  const transport: typeof fetch = baseFetch ?? ((input, init) => globalThis.fetch(input, init));
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = mergedHeaders(input, init);
    const method = requestMethod(input, init);
    const simulation = isImpersonationReadOnly() || hasImpersonationHeaders(headers);
    const restPath = requestUrl(input).split('?')[0].split('/rest/v1/')[1];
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
    const origin = captureSupabaseMutationOrigin();
    const leaseWrite = restPath === 'lease_transactions' && WRITE_METHODS.has(requestMethod(input, init));
    if (leaseWrite || (rpc && REAL_ACTOR_RPCS.has(rpc))) {
      init = { ...init, headers: withImpersonationHeaders(mergedHeaders(input, init)) };
    }
    const response = await transport(input, init);
    if (response.ok && typeof window !== 'undefined' && WRITE_METHODS.has(requestMethod(input, init))) {
      const status = response.status;
      queueMicrotask(() => {
        try {
          const notice = describeMutation(input, init, status);
          if (!notice) return;
          if ((notice.kind === 'table' ? COMPARE_TABLES : COMPARE_RPCS).has(notice.target)) invalidateCompareSnapshot();
          if (!(notice.kind === 'rpc' && TRANSACTION_AUDITED_RPCS.has(notice.target))
            && !(notice.target === 'lease_transactions' && notice.operation === 'UPDATE')) reportSupabaseMutation({...notice,origin});
        } catch { /* observation failures cannot change business HTTP semantics */ }
      });
    }
    return response;
  }) as typeof fetch;
}
