'use client';

import { FIELD_CONFIG } from '@/src/app/lease-submission/leaseTransactionChangeHistory';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MaskedText } from '@/src/components/demo';
import { supabase } from '@/src/services/supabaseClient';
import { auditDefinition, auditOutcome } from '@/src/utils/auditRegistry';
import { AUDIT_MODULE_LABELS, getLogBadgeStyle, parseAuditLog } from '@/src/utils/auditTranslator';
import { displayAuditActor, isUnresolvedAuditActor } from '@/src/utils/auditActor';
import { HIGH_RISK_ACTIONS } from '@/src/lib/audit/query';
import styles from './AuditLogPage.module.css';

export interface AuditLog {
  id: number; user_id: string; action_type: string; details: Record<string, unknown>; created_at: string;
  occurred_at?: string; ip_address?: string; ip_country?: string; ip_region?: string; ip_city?: string;
  user_agent?: string; auth_session_id?: string; client_device_id?: string;
  browser_name?: string; browser_version?: string; os_name?: string; os_version?: string; device_type?: string;
  request_source?: string; module?: string; page_url?: string; target_table?: string; target_id?: string; target_name?: string;
  actor_kind?: string; actor_name?: string; actor_role?:string;
  old_values?: Record<string, unknown>; new_values?: Record<string, unknown>; error_message?: string;
}
interface AuditLogWithUser extends AuditLog { user_name?: string }
export const AUDIT_MODULE_NAMES: Record<string, string> = {
  ...AUDIT_MODULE_LABELS, building_data_ai_enrichment: 'AI 楼宇数据补齐', building_photos: '楼宇图片',
  buildings: '楼宇资料', profile: '个人资料', messages: '协作消息', feedback: '用户反馈',
  quarterly_research: '季度研究', 'lease-expiry': '租约到期', sales_materials: '项目资料',
};
const DETAIL_LABELS: Record<string,string> = {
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
const shortTime = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const fullTime = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function isReadableAuditText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\u0000-\u001F\uFFFD]/.test(value);
}

function formatValue(value: unknown) {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function sourceLabel(source?: string, actorKind?: string) {
  if (source === 'chatgpt_mcp') return 'ChatGPT';
  if (source === 'frontend') return actorKind === 'tool' ? '界面（历史记录）' : '用户界面';
  if (source === 'database_trigger') return '数据库';
  if (source === 'server' || source === 'server_rpc') return '服务端';
  return '其他来源';
}

function objectSummary(log: AuditLog) {
  const detail = log.details || {};
  return [log.target_name, detail.display_name, detail.file_name, detail.filename, detail.table_label,
    detail.building_name, detail.buildingName, detail.company].find(isReadableAuditText) ?? '—';
}

export function AuditLogRecord({ record, isDemo, onPerson, onObject }: {
  record: AuditLogWithUser;
  isDemo: boolean;
  onPerson: (id: string) => void;
  onObject: (table: string, id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [full, setFull] = useState<AuditLogWithUser | null>(null);
  const [detailError, setDetailError] = useState('');
  const { id, user_name: userName } = record;

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error } = await supabase.from('audit_logs').select('*').eq('id', id).abortSignal(controller.signal).maybeSingle();
        if (controller.signal.aborted) return;
        if (error || !data) throw new Error('Audit detail unavailable');
        setFull({ ...data, user_name: userName } as AuditLogWithUser);
      } catch {
        if (!controller.signal.aborted) setDetailError('暂时无法读取详情。请收起后重试。');
      }
    }
    void load();
    return () => controller.abort();
  }, [expanded, id, userName]);

  const log = full ? { ...full, target_name: full.target_name || record.target_name } : record;
  const owner=log.old_values?.submitter_name || log.details?.owner_user_name || log.details?.original_submitter_name
    || (log.action_type==='USER_OFFBOARDED_AND_RELEASED' ? log.target_name : undefined);
  const status=(key:string,value:unknown)=>key==='record_status' ? ({active:'当前生效',superseded:'历史旧版',voided:'已作废'}[String(value)]??value) : value;
  const badge = getLogBadgeStyle(log.action_type);
  const outcome = auditOutcome(log);
  const tier = auditDefinition(log.action_type).tier;
  const attention = highRiskActions.has(log.action_type) || !!log.error_message || isUnresolvedAuditActor(log)
    || outcome === '失败' || outcome === '拒绝';
  const date = new Date(log.occurred_at || log.created_at);
  const object = objectSummary(log);
  const moduleLabel = AUDIT_MODULE_NAMES[log.module ?? ''] ?? '其他模块';
  const actor = displayAuditActor(log);
  const knownDetails = Object.entries(log.details ?? {}).filter(([key]) => DETAIL_LABELS[key]).slice(0, 8);
  const before = log.old_values ?? {};
  const after = log.new_values ?? {};
  const diff=log.details?.changed_fields;
  const keys=diff && typeof diff==='object' && !Array.isArray(diff) ? Object.keys(diff) : [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changes = keys
    .filter(key => FIELD_NAMES[key] && JSON.stringify(before[key]) !== JSON.stringify(after[key]));

  function toggleDetails() {
    setFull(null);
    setDetailError('');
    setExpanded(value => !value);
  }

  return <article className={styles.record} data-attention={attention || undefined}>
    <div className={styles.recordGrid}>
      <div className={styles.recordAction}>
        <button type="button" className={styles.summaryButton} aria-expanded={expanded} onClick={toggleDetails}>
          <span>{isDemo ? badge.label : parseAuditLog(log.action_type, log.details)}</span>
          <ChevronDown size={17} aria-hidden="true" />
        </button>
        <div className={styles.recordTags}><span>{moduleLabel}</span><span>{badge.label}</span></div>
      </div>
      {log.user_id ? <button type="button" className={styles.person} onClick={() => onPerson(log.user_id)}
        aria-label={isDemo ? '只看此人的操作' : `只看 ${actor} 的操作`}><MaskedText forceMask={isDemo}>{isDemo ? '操作人' : actor}</MaskedText></button>
        : <span className={styles.person}><MaskedText forceMask={isDemo}>{isDemo ? '操作人' : actor}</MaskedText></span>}
      <span className={styles.object}>{isDemo && object !== '—' ? '***' : object}</span>
      <time className={styles.recordTime} dateTime={date.toISOString()}>{shortTime.format(date)}</time>
      <span className={styles.recordOutcome} data-attention={attention || undefined}>{outcome} · {tier === 'C' ? '查阅' : riskNames[tier]}</span>
    </div>
    {expanded && <div className={styles.recordDetail}>
      {detailError && <p role="alert" className={styles.error}>{detailError}</p>}
      {!full && !detailError && <p role="status">正在读取详情…</p>}
      {!isDemo&&Boolean(owner)&&<p>原归属人　{String(owner)}</p>}
      {changes.length > 0 && <section aria-label="字段变更">
        <h3>字段变更</h3>
        <dl className={styles.changes}>
          {changes.map(key => <div key={key}>
            <dt>{FIELD_NAMES[key]}</dt>
            <dd><span>改前</span> {isDemo ? '***' : formatValue(status(key,before[key]))}</dd>
            <dd><span>改后</span> {isDemo ? '***' : formatValue(status(key,after[key]))}</dd>
          </div>)}
        </dl>
      </section>}
      {knownDetails.length > 0 && !isDemo && <dl className={styles.detailFields}>{knownDetails.map(([key, value]) => <div key={key}><dt>{DETAIL_LABELS[key]}</dt><dd>{formatValue(value)}</dd></div>)}</dl>}
      <dl className={styles.detailFields}>
        <div><dt>发生时间</dt><dd>{fullTime.format(date)}</dd></div>
        <div><dt>记录来源</dt><dd>{sourceLabel(log.request_source, log.actor_kind)}</dd></div>
        {log.actor_role && <div><dt>操作时角色</dt><dd>{log.actor_role === 'admin' || log.actor_role === 'super_admin' ? '管理员' : log.actor_role === 'editor' ? '编辑人员' : log.actor_role === 'viewer' ? '查看人员' : '其他角色'}</dd></div>}
        {log.ip_address && <div><dt>IP 地址</dt><dd>{isDemo ? '***' : log.ip_address}</dd></div>}
      </dl>
      {log.error_message && !isDemo && <p className={styles.error}>失败原因 · {log.error_message}</p>}
      {log.target_table && log.target_id && <button type="button" className={styles.control}
        onClick={() => onObject(log.target_table!, log.target_id!)}>查看此对象时间线</button>}
      {full && !isDemo && <details className={styles.raw}>
        <summary>原始记录</summary>
        <pre>{JSON.stringify({
          id: log.id, user_id: log.user_id, actor_kind: log.actor_kind, actor_role_at_ingestion: log.actor_role,
          action_type: log.action_type, request_source: log.request_source, created_at: log.created_at, details: log.details,
          target_table: log.target_table, target_id: log.target_id, page_url: log.page_url, old_values: log.old_values,
          new_values: log.new_values, ip_address: log.ip_address, ip_country: log.ip_country, ip_region: log.ip_region,
          ip_city: log.ip_city, client_device_id: log.client_device_id, auth_session_id: log.auth_session_id,
          browser_name: log.browser_name, browser_version: log.browser_version, os_name: log.os_name, os_version: log.os_version,
          device_type: log.device_type, user_agent: log.user_agent,
        }, null, 2)}</pre>
      </details>}
    </div>}
  </article>;
}
