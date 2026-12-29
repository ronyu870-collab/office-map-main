import { auditEvidence as evidenceType } from '@/src/utils/auditRegistry';

export interface AuditLog {
  id: number; user_id: string; action_type: string; details: Record<string, unknown>; created_at: string;
  occurred_at?: string; ip_address?: string; ip_country?: string; ip_region?: string; ip_city?: string;
  user_agent?: string; auth_session_id?: string; client_device_id?: string;
  browser_name?: string; browser_version?: string; os_name?: string; os_version?: string; device_type?: string;
  request_source?: string; module?: string; page_url?: string; target_table?: string; target_id?: string; target_name?: string;
  actor_kind?: string; actor_name?: string; actor_role?:string;
  quarter?: string; batch_id?: string; operation_id?: string;
  object_type?: string; object_id?: string; object_name?: string;
  audit_source?: string; audit_outcome?: string; evidence?: string; audit_tier?: 'A' | 'B' | 'C';
  on_behalf_of?: string; is_admin_override?: boolean; members?: AuditLog[];
  old_values?: Record<string, unknown>; new_values?: Record<string, unknown>; error_message?: string;
}

export const auditSources: Record<string,string> = {
  web_submission: '网页填报', web_edit: '网页编辑', web_client: '网页行为',
  admin_override: '管理员代改', historical_backfill: '历史补录', bulk_import: '批量导入',
  system_task: '系统任务', authorized_tool: '授权工具', database: '数据库',
  database_trigger: '数据库', server: '服务端', server_rpc: '服务端', frontend: '用户界面', chatgpt_mcp: '授权工具',
};
const objects: Record<string, string> = {
  building: '楼宇', buildings: '楼宇', building_metrics: '楼宇指标', future_supply: '未来供应', future_supplies: '未来供应',
  quarterly_submissions: '季度记录', future_supply_submissions: '未来供应季度记录', quarterly_batch: '历史补录',
  lease_transaction: '租赁成交', lease_transactions: '租赁成交', workspace_draft: '工作草稿', workspace_drafts: '工作草稿',
  user: '用户', user_roles: '用户权限', app_settings: '系统配置',
};
const readable = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
  && !/^(?:—|-|null|undefined|unknown|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(value.trim())
  && !/[\u0000-\u001F\uFFFD]/.test(value);

export function auditSource(log: AuditLog) {
  return auditSources[log.audit_source ?? ''] ?? auditSources[log.request_source ?? ''] ?? '历史来源待核验';
}
export function auditEvidence(log: AuditLog) {
  const value = evidenceType(log);
  if (value === 'client_observed') return '前端行为';
  if (value === 'server_authoritative') return '服务端权威';
  return '历史记录';
}
export function auditQuarter(log: AuditLog) {
  if (log.quarter && /^\d{4} Q[1-4]$/.test(log.quarter)) return log.quarter;
  const year = String(log.details?.record_year ?? log.details?.year ?? '');
  const quarter = String(log.details?.record_quarter ?? log.details?.quarter ?? '').replace(/^Q/i,'');
  return /^\d{4}$/.test(year) && /^[1-4]$/.test(quarter) ? year + ' Q' + quarter : '';
}
export function auditObject(log: AuditLog) {
  const d = log.details ?? {};
  const name = [log.object_name, log.target_name, d.target_name, d.building_name, d.buildingName,
    d.future_supply_name, d.project_name, d.display_name, d.file_name, d.filename, d.company, d.table_label].find(readable);
  if (name) return name.trim();
  const kind = objects[log.object_type ?? ''] ?? objects[log.target_table ?? ''] ?? '操作对象';
  const id = [log.object_id,d.building_id,d.future_supply_id,d.family_id,log.target_id,d.record_id,log.id]
    .find(value => (typeof value === 'number' || typeof value === 'string' && value.trim() && !['—','-'].includes(value)));
  return [kind,auditQuarter(log),id == null ? '' : String(id).slice(0,8)].filter(Boolean).join(' · ');
}

function batchKey(log: AuditLog) {
  // Never combine a client observation or another actor with an authoritative write.
  const id = log.batch_id || log.operation_id;
  return id ? JSON.stringify([log.user_id,auditEvidence(log),id]) : '';
}
function projectCount(rows: AuditLog[]) {
  return new Set(rows.map(row => [row.object_type ?? row.target_table, row.object_id ?? row.target_id ?? row.id].join(':'))).size;
}
export function auditBatchLabel(members: AuditLog[]) {
  const dates = new Set(members.map(auditQuarter).filter(Boolean));
  const quarter = dates.size === 1 ? [...dates][0] : '';
  const quarterly = members.filter(row => row.action_type.startsWith('QUARTERLY_RECORD_'));
  const overrides = members.every(row => row.action_type === 'ADMIN_QUARTERLY_OVERRIDE');
  const backfill = members.some(row => /^QUARTERLY_BACKFILL(_SYNC)?$/.test(row.action_type));
  const transfer = members.some(row => row.action_type === 'TRANSFER_SUBMISSION')
    && members.every(row => ['TRANSFER_SUBMISSION','LEASE_TRANSACTION_UPDATE'].includes(row.action_type));
  const headline = transfer ? '转交租赁记录' : backfill ? '历史补录' : overrides ? '批量代改季度记录'
    : members.every(row => row.action_type === 'QUARTERLY_RECORD_INSERT') ? '批量新增季度记录'
    : quarterly.length ? '批量修改季度记录' : '批量操作';
  return [headline,quarter,quarterly.length || overrides ? projectCount(quarterly.length ? quarterly : members) + ' 个项目'
    : members.length + ' 条明细'].filter(Boolean).join(' · ');
}

export function groupAuditRows(rows: AuditLog[]) {
  const heads: AuditLog[] = [];
  const grouped = new Map<string, AuditLog>();
  for (const row of rows) {
    const key = batchKey(row);
    const previous = key && grouped.get(key);
    if (previous) {
      if (!previous.members) previous.members = [{...previous}];
      previous.members.push(row);
    } else {
      const head = { ...row };
      heads.push(head);
      if (key) grouped.set(key, head);
    }
  }
  return heads;
}

type Position = { time: string; id: number };
export type AuditCursor = Position & { seen: Set<string> };
type Selection = { field: 'batch_id' | 'operation_id'; identifiers: string[] };
type Load = (cursor: Position | null, count: number, selection?: Selection) => Promise<AuditLog[]>;
const position = (row: AuditLog) => ({ time: row.occurred_at || row.created_at, id: row.id });

/** Keyset pagination counts operations. Fetch only summary fields until the operator
 * expands a group. Interleaved transactions can span any number of physical pages. */
export async function auditPage(load: Load, previous: AuditCursor | null, pageSize: number) {
  let cursor: Position | null = previous;
  const prior = previous?.seen ?? new Set<string>();
  const groups = new Set<string>();
  const rows: AuditLog[] = [];
  let more = false;
  while (true) {
    const chunk = await load(cursor, pageSize + 1);
    for (const row of chunk) {
      if (cursor?.id === row.id) throw new Error('Audit cursor did not advance');
      const batch = batchKey(row);
      const key = batch || 'event:' + row.id;
      if (!prior.has(batch) && !groups.has(key) && groups.size === pageSize) { more = true; break; }
      cursor = position(row);
      if (prior.has(batch)) continue;
      rows.push(row);
      groups.add(key);
    }
    if (more || chunk.length < pageSize + 1) break;
  }
  const seen = new Set(prior);
  for (const row of rows) {
    const batch = batchKey(row);
    if (batch) seen.add(batch);
  }
  if (more && cursor) {
    // Complete groups cut by an unrelated intervening row. Use the indexed batch columns.
    const ids = new Set(rows.map(row => row.id));
    for (const field of ['batch_id','operation_id'] as const) {
      const identifiers = [...new Set(rows.filter(row => field === 'batch_id' || !row.batch_id)
        .map(row => row[field]).filter((id): id is string => !!id))];
      if (!identifiers.length) continue;
      let after = cursor;
      while (true) {
        const rest = await load(after, 200, { field, identifiers });
        for (const row of rest) {
          if (groups.has(batchKey(row)) && !ids.has(row.id)) { rows.push(row); ids.add(row.id); }
        }
        if (rest.length < 200) break;
        const last = rest[rest.length - 1];
        if (last.id === after.id) throw new Error('Audit batch cursor did not advance');
        after = position(last);
      }
    }
  }
  return { rows: groupAuditRows(rows), next: more && cursor ? { ...cursor, seen } : null };
}
