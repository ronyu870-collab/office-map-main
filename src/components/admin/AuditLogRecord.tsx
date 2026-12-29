'use client';

import { FIELD_CONFIG } from '@/src/app/lease-submission/leaseTransactionChangeHistory';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MaskedText } from '@/src/components/demo';
import { supabase } from '@/src/services/supabaseClient';
import type { TimelineLink } from '@/src/lib/audit/correlation';
import { auditDefinition, auditOutcome } from '@/src/utils/auditRegistry';
import { AUDIT_MODULE_LABELS, getLogBadgeStyle, parseAuditLog } from '@/src/utils/auditTranslator';
import { auditPrincipal, displayAuditActor, isUnresolvedAuditActor } from '@/src/utils/auditActor';
import { HIGH_RISK_ACTIONS } from '@/src/lib/audit/query';
import { auditSummaryLabel, isTourAudit, isDraftAudit, isSensitiveAuditKey, sanitizeAuditDetails, sanitizeAuditPayload, sanitizeAuditText } from '@/src/utils/auditSanitizer';
import { DRAFT_MODULES } from '@/src/lib/drafts/registry';
import styles from './AuditLogPage.module.css';

import { auditBatchLabel, auditEvidence, auditObject, auditSource, type AuditLog } from '@/src/lib/audit/batches';
export type { AuditLog } from '@/src/lib/audit/batches';
interface AuditLogWithUser extends AuditLog { user_name?: string }
export const AUDIT_MODULE_NAMES: Record<string, string> = {
  ...DRAFT_MODULES, ...AUDIT_MODULE_LABELS, drafts: '云端草稿', users: '用户与权限', building_data_ai_enrichment: 'AI 楼宇数据补齐', building_photos: '楼宇图片',
  buildings: '楼宇资料', profile: '个人资料', messages: '协作消息', feedback: '用户反馈',
  quarterly_research: '季度研究', 'lease-expiry': '租约到期', sales_materials: '项目资料',
};
const DETAIL_LABELS: Record<string,string> = {
  version:'版本', record_id:'记录编号', operation_id:'操作编号',
  actual_operator_name:'实际修改人',owner_user_name:'原负责人',original_submitter_name:'原录入人',modified_by_name:'操作人',
  stockCount:'释放存量楼宇',futureCount:'释放未来供应',
  origin_request_id:'来源 AI 请求',entry:'业务入口', correlation_id:'浏览关联编号', phase:'证据阶段', observation:'查看结果', sheet:'工作表',page:'PDF 页码',read_id:'成交读取 ID',record_source:'成交来源',control:'报告视图',source_id:'来源凭据 ID',access_mode:'访问方式',source_kind:'资料来源类型',filters:'已完成查询条件',scope:'授权读取范围',effective_user_id:'有效身份 ID',is_impersonating:'身份模拟', edition:'报告版本', section:'章节', source_sha256:'原件校验值', version_recorded_at:'版本记录时间', byte_count:'响应字节数',
  format:'文件格式', page_count:'页数', building_count:'楼宇数', source_count:'索引片段数',
  grant_enabled:'权限启用状态',
  file_name:'文件', filename:'文件', display_name:'资料名', file_type:'文件类型', folder:'目录',
  record_count:'记录数', count:'数量', table:'数据表', table_label:'业务对象', export_type:'导出类型',
  export_mode:'视图', view_mode:'视图', year:'年份', quarter:'季度', session_index:'提交批次',
  subject_user_name:'数据所属人', subject_user_id:'数据所属人 ID', company:'企业', building:'楼宇',
  config_area:'配置区域', config_name:'配置项',
  metric:'趋势指标', material_id:'资料 ID', material_ids:'资料 ID',
  building_name:'楼宇', module:'模块', reason:'原因', category:'分类', next_status:'状态', status:'状态',
  model:'模型', candidate_count:'候选数', operation:'操作', access_method:'访问方式', source:'入口',
  report_name:'报告', report_type:'报告类型', export_method:'导出方式', outcome:'结果', authority:'审计来源',
  size:'文件大小', file_size_bytes:'文件大小（字节）', table_count:'数据表数量', blocked:'是否被阻止',
  batch_id:'批次编号', batch_ref:'批次引用', field_name:'补齐字段', provenance_id:'溯源记录 ID', source_name:'数据来源', source_table:'来源表', source_field:'来源字段', verification_status:'核验状态', batch:'导入批次', review:'核验说明', executor:'执行工具', material_count:'资料数', policy_count:'佣金政策数', commission_policy_count:'佣金政策数', parameter_and_note_count:'参数与说明数', original_location:'原件位置',
  tab:'填报分类', regular:'常规楼宇', future:'未来供应', settled:'最终状态',
};


const FIELD_NAMES: Record<string, string> = {
  ...Object.fromEntries(FIELD_CONFIG), asking_rent:'报价', management_fee:'物业费', rent_free_period:'免租期',
  notes:'备注',owner:'业主',property_management:'物业公司',record_status:'生效状态',void_reason:'作废原因',submitter_name:'归属人',
  ...DETAIL_LABELS, name: '名称', chinese_name: '中文姓名', full_name: '姓名', email: '邮箱', role: '角色',
  progress: '估计进度', focus: '阶段重点', permissions: '权限', enabled: '启用状态', rental_price: '租金', net_effective_rent: '净有效租金',
  vacancy_rate: '空置率', vacant_area: '空置面积', total_area: '总面积', area: '面积',
  rent: '租金', grade: '等级', address: '地址', title: '标题', content: '内容', updated_at: '更新时间',
};

const highRiskActions = new Set(HIGH_RISK_ACTIONS);
const riskNames = { A: '关键', B: '常规', C: '低频查阅' };
const shortTime = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Shanghai', hour12: false });
const fullTime = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Shanghai', hour12: false });

export function isReadableAuditText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\u0000-\u001F\uFFFD]/.test(value);
}

function formatValue(value: unknown) {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

type Timeline = (table: string, id: string) => void;

export function safeDetail(row: AuditLog): AuditLog {
  const draft = isDraftAudit(row.action_type, row.target_table);
  const tour = isTourAudit(row.action_type, row.target_table);
  const summary = auditSummaryLabel(row.action_type, row.target_table, row.module);
  const id = (value?: string) => (draft || tour) && !/^[0-9a-f-]{36}$/i.test(value ?? '') ? undefined : sanitizeAuditText(value) ?? undefined;
  return {
    ...row, auth_session_id: undefined, client_device_id: undefined, user_agent: undefined,
    object_id: id(row.object_id), target_id: id(row.target_id), batch_id: id(row.batch_id), operation_id: id(row.operation_id),
    actor_name: sanitizeAuditText(row.actor_name) ?? undefined,
    target_name: summary ?? sanitizeAuditText(row.target_name) ?? undefined,
    object_name: summary ?? sanitizeAuditText(row.object_name) ?? undefined,
    on_behalf_of: sanitizeAuditText(row.on_behalf_of) ?? undefined,
    details: sanitizeAuditDetails(draft ? 'DRAFT_EVENT' : tour ? 'PITCH_TOUR' : row.action_type, row.details, row.module),
    old_values: summary ? undefined : sanitizeAuditPayload(row.old_values) as AuditLog['old_values'],
    new_values: summary ? undefined : sanitizeAuditPayload(row.new_values) as AuditLog['new_values'],
    error_message: summary ? undefined : sanitizeAuditText(row.error_message) ?? undefined,
    page_url: summary ? undefined : sanitizeAuditText(row.page_url?.split(/[?#]/)[0]) ?? undefined,
  };
}

function EventDetail({ log, isDemo, onObject }: { log: AuditLog; isDemo: boolean; onObject: Timeline }) {
  const date = new Date(log.occurred_at || log.created_at);
  const business = ['building','future_supply','lease_transaction'].includes(log.object_type ?? '');
  const timelineType = business ? log.object_type : log.target_table;
  const timelineId = business ? log.object_id : log.target_id;
  const owner=log.old_values?.submitter_name || log.details?.owner_user_name || log.details?.original_submitter_name
    || auditPrincipal(log) || (log.action_type==='USER_OFFBOARDED_AND_RELEASED' ? log.target_name : undefined);
  const status=(key:string,value:unknown)=>key==='record_status' ? ({active:'当前生效',superseded:'历史旧版',voided:'已作废'}[String(value)]??value) : value;
  const knownDetails = Object.entries(log.details ?? {}).filter(([key]) => DETAIL_LABELS[key] && key !== 'batch_id' && key !== 'operation_id').slice(0, 8);
  const before = log.old_values ?? {};
  const after = log.new_values ?? {};
  const diff=log.details?.changed_fields;
  const keys=diff && typeof diff==='object' && !Array.isArray(diff) ? Object.keys(diff) : [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changes = keys
    .filter(key => key !== 'id' && !isSensitiveAuditKey(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]));

  return <>
      {!isDemo&&Boolean(owner)&&<p>原归属人　{String(owner)}</p>}
      {changes.length > 0 && <section aria-label="字段变更">
        <h3>字段变更</h3>
        <dl className={styles.changes}>
          {changes.map(key => <div key={key}>
            <dt>{FIELD_NAMES[key] ?? key}</dt>
            <dd><span>改前</span> {isDemo ? '***' : formatValue(status(key,before[key]))}</dd>
            <dd><span>改后</span> {isDemo ? '***' : formatValue(status(key,after[key]))}</dd>
          </div>)}
        </dl>
      </section>}
      {knownDetails.length > 0 && !isDemo && <dl className={styles.detailFields}>{knownDetails.map(([key, value]) => <div key={key}><dt>{DETAIL_LABELS[key]}</dt><dd>{formatValue(value)}</dd></div>)}</dl>}
      <dl className={styles.detailFields}>
        <div><dt>发生时间</dt><dd>{fullTime.format(date)}</dd></div>
        <div><dt>记录来源</dt><dd>{auditSource(log)}</dd></div>
        <div><dt>证据类型</dt><dd>{auditEvidence(log)}</dd></div>
        {log.batch_id && <div><dt>批次编号</dt><dd>{isDemo ? '***' : log.batch_id}</dd></div>}
        {log.operation_id && log.operation_id !== log.batch_id && <div><dt>操作编号</dt><dd>{isDemo ? '***' : log.operation_id}</dd></div>}
        {log.object_id && <div><dt>对象编号</dt><dd>{isDemo ? '***' : log.object_id}</dd></div>}
        {log.quarter && <div><dt>业务季度</dt><dd>{log.quarter}</dd></div>}
        {log.actor_role && <div><dt>操作时角色</dt><dd>{log.actor_role === 'admin' ? '管理员' : log.actor_role === 'editor' ? '编辑人员' : log.actor_role === 'viewer' ? '查看人员' : '其他角色'}</dd></div>}
        {log.ip_address && <div><dt>IP 地址</dt><dd>{isDemo ? '***' : log.ip_address}</dd></div>}
      </dl>
      {log.error_message && !isDemo && <p className={styles.error}>失败原因 · {log.error_message}</p>}
      {timelineType && timelineId && <button type="button" className={styles.control}
        onClick={() => onObject(timelineType, timelineId)}>查看此对象时间线</button>}
      {!isDemo && <details className={styles.raw}>
        <summary>原始记录</summary>
        <pre>{JSON.stringify(sanitizeAuditPayload({
          id: log.id, user_id: log.user_id, actor_kind: log.actor_kind, actor_role_at_ingestion: log.actor_role,
          object_type: log.object_type, object_id: log.object_id, quarter: log.quarter,
          evidence: log.evidence, audit_source: log.audit_source, batch_id: log.batch_id, operation_id: log.operation_id,
          action_type: log.action_type, request_source: log.request_source, created_at: log.created_at, details: log.details,
          target_table: log.target_table, target_id: log.target_id, page_url: log.page_url, old_values: log.old_values,
          new_values: log.new_values, ip_address: log.ip_address, ip_country: log.ip_country, ip_region: log.ip_region,
          ip_city: log.ip_city,
          browser_name: log.browser_name, browser_version: log.browser_version, os_name: log.os_name, os_version: log.os_version,
          device_type: log.device_type,
        }), null, 2)}</pre>
      </details>}
  </>;
}

export function AuditLogRecord({ record, isDemo, onPerson, onObject, onLogin }: {
  record: AuditLogWithUser; isDemo: boolean;
  onPerson: (id: string) => void; onObject: Timeline; onLogin?: TimelineLink;
}) {
  const [expanded, setExpanded] = useState(false);
  const [details, setDetails] = useState<AuditLog[] | null>(null);
  const [detailError, setDetailError] = useState('');
  const { id, members } = record;
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    async function load() {
      try {
        const result: AuditLog[] = [];
        if (members?.length) {
          for (let start = 0; start < members.length; start += 80) {
            const chunk = members.slice(start, start + 80);
            const { data, error } = await supabase.from('audit_logs').select('*')
              .in('id', chunk.map(row => row.id)).abortSignal(controller.signal);
            controller.signal.throwIfAborted();
            if (error || !data) throw new Error('AUDIT_DETAIL_UNAVAILABLE');
            const byId = new Map((data as AuditLog[]).map(row => [row.id, row]));
            for (const row of chunk) {
              const detail = byId.get(row.id);
              if (!detail) throw new Error('AUDIT_DETAIL_UNAVAILABLE');
              result.push(safeDetail(detail));
            }
          }
        } else {
          const { data, error } = await supabase.from('audit_logs').select('*').eq('id', id)
            .abortSignal(controller.signal).maybeSingle();
          if (error || !data) throw new Error('AUDIT_DETAIL_UNAVAILABLE');
          result.push(safeDetail(data as AuditLog));
        }
        if (!controller.signal.aborted) setDetails(result);
      } catch {
        if (!controller.signal.aborted) setDetailError('暂时无法读取详情。请收起后重试。');
      }
    }
    void load();
    return () => controller.abort();
  }, [expanded, id, members]);

  const log = !members && details?.[0] ? { ...record, ...details[0], target_name: details[0].target_name || record.target_name } : record;
  const badge = getLogBadgeStyle(log.action_type);
  const rows = members ?? [log];
  const outcomes = new Set(rows.map(auditOutcome));
  const outcome = outcomes.size === 1 ? auditOutcome(log) : '多种结果';
  const tier = rows.map(row => row.audit_tier ?? auditDefinition(row.action_type).tier).sort()[0];
  const attention = rows.some(row => highRiskActions.has(row.action_type) || !!row.error_message || isUnresolvedAuditActor(row))
    || ['失败', '拒绝', '部分完成', '前端报告拒绝', '前端报告失败', '结果待确认'].some(label => outcomes.has(label));
  const date = new Date(log.occurred_at || log.created_at);
  const objects = [...new Set(rows.map(auditObject))];
  const object = objects.length > 1 ? objects[0] + ' 等 ' + objects.length + ' 个对象' : objects[0];
  const moduleLabel = AUDIT_MODULE_NAMES[log.module ?? ''] ?? '其他模块';
  const actor = displayAuditActor(log);
  const principal = auditPrincipal(log);
  const name = <><MaskedText forceMask={isDemo}>{isDemo ? '操作人' : actor}</MaskedText>
    {!isDemo && principal && <span className={styles.delegation}>代 {principal} 操作</span>}
    {!isDemo && isUnresolvedAuditActor(log) && !log.evidence && <span className={styles.delegation}>历史记录</span>}
    {!isDemo && log.actor_kind === 'tool' && !actor.includes('工具') && <span className={styles.delegation}>授权工具</span>}
    {!isDemo && log.actor_kind === 'system' && actor !== '系统任务' && <span className={styles.delegation}>系统任务</span>}
  </>;

  function toggleDetails() {
    setDetails(null);
    setDetailError('');
    setExpanded(value => !value);
  }

  return <article className={styles.record} data-attention={attention || undefined}>
    <div className={styles.recordGrid}>
      <div className={styles.recordAction}>
        <button type="button" className={styles.summaryButton} aria-expanded={expanded} onClick={toggleDetails}>
          <span>{isDemo ? badge.label : members ? auditBatchLabel(members) : parseAuditLog(log.action_type, log.details)}</span>
          <ChevronDown size={17} aria-hidden="true" />
        </button>
        <div className={styles.recordTags}><span>{moduleLabel}</span><span data-proof={auditEvidence(log)}>{auditEvidence(log)}</span>
          {(log.audit_source || log.request_source) && <span>{auditSource(log)}</span>}</div>
      </div>
      {log.user_id ? <button type="button" className={styles.person} onClick={() => onPerson(log.user_id)}
        aria-label={isDemo ? '只看此人的操作' : '只看 ' + actor + ' 的操作'}>{name}</button>
        : <span className={styles.person}>{name}</span>}
      <span className={styles.object}>{isDemo ? '***' : object}</span>
      <time className={styles.recordTime} dateTime={date.toISOString()}>{shortTime.format(date)}</time>
      <span className={styles.recordOutcome} data-attention={attention || undefined}>{outcome} · {tier === 'C' ? '查阅' : riskNames[tier]}</span>
    </div>
    {expanded && <div className={styles.recordDetail}>
      {!isDemo && onLogin && log.user_id && <button type="button" className={styles.control}
        onClick={() => onLogin(log.user_id, date.toISOString())}>查看前后 30 分钟的登录记录</button>}
      {detailError && <p role="alert" className={styles.error}>{detailError}</p>}
      {!details && !detailError && <p role="status">正在读取详情…</p>}
      {details?.map((entry, i) => <div className={styles.eventDetail} key={entry.id}>
        {members && <h3>{i+1} · {isDemo ? '***' : auditObject(entry)} · {isDemo ? badge.label : parseAuditLog(entry.action_type, entry.details)}</h3>}
        <EventDetail log={entry} isDemo={isDemo} onObject={onObject} />
      </div>)}
    </div>}
  </article>;
}
