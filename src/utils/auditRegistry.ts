/** Shared event semantics. Classification never grants authority to a browser event. */
export const AUDIT_SCHEMA_VERSION = 4;
export type AuditTier = 'A' | 'B' | 'C';
export type AuditDelivery = 'transaction' | 'server-durable' | 'managed-best-effort' | 'client-batch' | 'suppressed';
export interface AuditDefinition { tier: AuditTier; label: string; delivery: AuditDelivery }
const critical = (label: string, delivery: AuditDelivery = 'server-durable'): AuditDefinition => ({ tier: 'A', label, delivery });
const serverOrdinary = (label: string, delivery: AuditDelivery = 'server-durable'): AuditDefinition => ({ tier: 'B', label, delivery });
const suppressed = (label: string): AuditDefinition => ({ tier: 'C', label, delivery: 'suppressed' });
const ordinary = (label: string): AuditDefinition => ({ tier: 'B', label, delivery: 'client-batch' });
export const AUDIT_EVENT_REGISTRY: Readonly<Record<string, AuditDefinition>> = {
  DRAFT_CREATE: serverOrdinary('创建草稿', 'transaction'),
  DRAFT_RESTORE: critical('恢复草稿版本', 'transaction'),
  DRAFT_AUTHORIZE_RESTORE: critical('授权管理员恢复草稿', 'transaction'),
  DRAFT_ADMIN_RESTORE: critical('管理员恢复草稿', 'transaction'),
  DRAFT_ARCHIVE: critical('归档草稿', 'transaction'),
  DRAFT_DISCARD: critical('弃用草稿', 'transaction'),
  DRAFT_CONFLICT: serverOrdinary('保留冲突副本', 'transaction'),
  DRAFT_RESOLVE_CONFLICT: serverOrdinary('处理草稿冲突', 'transaction'),
  DRAFT_FILE_PREPARE: serverOrdinary('准备草稿附件', 'transaction'),
  DRAFT_FILE_COMPLETE: serverOrdinary('保存草稿附件', 'transaction'),
  DRAFT_SUBMIT: critical('提交草稿', 'transaction'),
  DRAFT_RECOVERY: ordinary('找回本地草稿'),
  DRAFT_SAVE_FAILED: serverOrdinary('草稿保存失败', 'managed-best-effort'),
  DRAFT_PERMISSION_DENIED: critical('拒绝草稿访问'),
  DRAFT_QUOTA_EXCEEDED: ordinary('本机草稿空间不足'),
  DRAFT_AUTOSAVE: suppressed('自动保存草稿'),
  DRAFT_SAVE_BATCH: suppressed('自动保存多份草稿'),
  QUARTERLY_BACKFILL_DRAFT: suppressed('自动保存历史补录草稿'),
  QUARTERLY_BACKFILL: critical('提交历史补录', 'transaction'),
  QUARTERLY_BACKFILL_SYNC: critical('同步历史补录指标', 'transaction'),
  PPT_STUDIO_PDF_JOB: serverOrdinary('处理 PDF 生成任务', 'managed-best-effort'),
  PPT_STUDIO_EXPORT: critical('导出 PPT Studio 文件'),
  PITCH_EXPORT: critical('导出 Pitch Studio 提案'),
  PITCH_SHARE_CREATE: critical('创建客户分享链接','transaction'),
  PITCH_SHARE_UPDATE: critical('修改客户分享链接','transaction'),
  PITCH_SHARE_REVOKE: critical('撤销客户分享链接','transaction'),
  PPT_TEAM_SLIDE_MUTATION: serverOrdinary('保存团队范例','transaction'),
  PPT_TEAM_SLIDE_DELETE: critical('删除团队范例','transaction'),
  PITCH_WORKSPACE_MUTATION: serverOrdinary('更新提案模板或素材','transaction'),
  PITCH_WORKSPACE_DELETE: critical('删除提案草稿或素材','transaction'),
  RESEARCH_REPORT_EXPORT: critical('导出研究报告或底稿'),
  RESEARCH_AI_GENERATE: serverOrdinary('生成 AI 研究报告', 'managed-best-effort'),
  AI_FEEDBACK_REVIEW_UPDATE: critical('复盘 AI 回答差评','transaction'),
  AI_CONFIG_UPDATE: critical('修改 AI 设置','transaction'),
  AI_GRANT_UPDATE: critical('修改 AI 权限','transaction'),
  AI_ARTIFACT_JOB: serverOrdinary('处理 AI 文件任务', 'managed-best-effort'),
  AI_ARTIFACT_DOWNLOAD: critical('下载 AI 产物'),
  AI_KNOWLEDGE_MUTATION: serverOrdinary('同步知识库索引','transaction'),
  DB_INSERT: critical('新增业务数据', 'transaction'), DB_UPDATE: critical('修改业务数据', 'transaction'), DB_DELETE: critical('删除业务数据', 'transaction'),
  ADMIN_FIELD_CHANGE: critical('关键业务字段变更', 'transaction'),
  QUARTERLY_RECORD_INSERT: critical('新增季度记录', 'transaction'), QUARTERLY_RECORD_UPDATE: critical('修正季度记录', 'transaction'), QUARTERLY_RECORD_DELETE: critical('删除季度记录', 'transaction'),
  BUILDING_INSERT: critical('新增楼宇', 'transaction'), BUILDING_UPDATE: critical('修改楼宇', 'transaction'), BUILDING_DELETE: critical('删除楼宇', 'transaction'),
  METRICS_INSERT: critical('新增季度指标', 'transaction'), METRICS_UPDATE: critical('修改季度指标', 'transaction'), METRICS_DELETE: critical('删除季度指标', 'transaction'),
  LEASE_TRANSACTION_INSERT: critical('新增成交', 'transaction'), LEASE_TRANSACTION_DELETE: critical('删除成交', 'transaction'),
  USER_PERMISSION_CHANGE: critical('修改用户权限', 'transaction'), EXPORT_LEASE_TRANSACTIONS: critical('导出成交'),
  AI_FIELD_FILL: critical('AI 楼宇数据补齐', 'transaction'),
  BUILDING_PHOTO_STORAGE_BACKFILL: critical('迁移楼宇图片至私有存储'),
  BUILDING_PHOTO_STORAGE_BACKFILL_RECEIPT: critical('记录楼宇图片迁移凭据'),
  BUILDING_PHOTO_STORAGE_BACKFILL_BACKUP: critical('备份楼宇图片迁移数据'),
  BUILDING_PHOTO_IMPORT: critical('导入楼宇图片'), SALES_MATERIAL_IMPORT: critical('导入项目资料'), SALES_MATERIAL_DOWNLOAD: critical('下载项目原件'),
  PROJECT_MATERIAL_LIBRARY_IMPORT: critical('归档原始资料'), PROJECT_MATERIAL_PAGE_IMPORT: critical('保存资料页证据'),
  EXPORT_DATA: critical('导出业务数据'), EXPORT_REPORT: ordinary('导出业务报告'), EXPORT_TEMPLATE: ordinary('下载空白模板'), EXPORT_MAP_DATA: critical('导出地图数据'), EXPORT_BUILDING_COMPARISON: critical('导出楼宇对比'),
  CHANGELOG_DELETE: critical('删除更新记录'), DELETE_NOTICE: critical('删除公告'),
  OSS_CREATE_FOLDER: critical('创建资料目录'), OSS_FILE_DOWNLOAD: critical('下载研究资料'),
  CREATE_USER: critical('创建账号'), UPDATE_USER: critical('修改账号权限'), DELETE_USER: critical('删除账号'),
  CHANGE_PASSWORD: critical('修改账号安全设置'), PASSWORD_RESET_REQUEST: critical('申请重置密码'), CONFIG_CHANGE: critical('修改配置'),
  IMPERSONATE_START: critical('开始身份模拟'), IMPERSONATE_END: critical('结束身份模拟'),
  DATA_DELETE: critical('删除业务数据'), DELETE_PROJECT: critical('删除楼宇'),
  SYSTEM_CONFIG_UPDATE: critical('修改系统设置与业务字典', 'transaction'),
  IMPORT_DATA: critical('批量导入'), ADMIN_DATA_OPERATION: critical('后台数据操作'),
  SUBMIT_QUARTERLY_DATA: critical('提交季度数据', 'transaction'), SUBMIT_DATA: critical('提交季度数据', 'transaction'),
  SUBMIT_LEASE_TRANSACTION: critical('新增成交'), LEASE_TRANSACTION_UPDATE: critical('修改成交', 'transaction'),
  USER_OFFBOARDED_AND_RELEASED: critical('员工离职并释放项目', 'transaction'),
  BUILDING_SORT_REORDER: critical('调整楼宇顺序', 'transaction'),
  BUILDING_SORT_IMPORT: critical('导入楼宇基准顺序', 'transaction'),
  PROJECTS_ASSIGNED: critical('指派项目', 'transaction'),
  QUARTERLY_PUBLISH: critical('发布季度指标', 'transaction'),
  QUARTERLY_PATCH: critical('勘误单栋指标', 'transaction'),
  QUARTERLY_ROLLBACK: critical('回滚季度指标', 'transaction'),
  ADMIN_QUARTERLY_OVERRIDE: critical('管理员代改季度填报','transaction'),
  LEASE_TRANSACTION_REVISE: critical('修订租赁成交','transaction'),
  LEASE_TRANSACTION_VOID: critical('作废租赁成交', 'transaction'),
  LEASE_TRANSACTION_RESTORE: critical('恢复租赁成交', 'transaction'),
  LEASE_EXPIRY_REVIEW_SAVE: critical('保存租约核实', 'transaction'),
  OSS_UPLOAD: critical('上传资料'), OSS_DELETE: critical('删除资料'), OSS_BATCH_DELETE: critical('批量删除资料'),
  OSS_MOVE: critical('移动资料'), EXPORT_BACKUP: critical('导出备份'),
  AUDIT_EXPORT: critical('导出业务审计', 'transaction'), AUDIT_ACCESS_CHANGE: critical('修改审计资格', 'transaction'),
  AI_AUDIT_EXPORT: critical('导出 AI 审计', 'transaction'),
  AI_REQUIREMENT_PARSE: {tier:'B',label:'解析选址需求摘要',delivery:'managed-best-effort'}, AI_RECOMMENDATION: {tier:'B',label:'生成选址推荐摘要',delivery:'managed-best-effort'},
  VIEW_BUILDING: ordinary('查看楼宇'), PAGE_VIEW: ordinary('浏览页面'), ENTER_MODULE: ordinary('进入模块'),
  VIEW_BUILDING_CONTACT: ordinary('查看楼宇联系人'), VIEW_BUILDING_TREND: ordinary('查看楼宇趋势'),
  VIEW_BUILDING_SECTION: ordinary('切换楼宇分区'), VIEW_BUILDING_MATERIALS: ordinary('查看楼宇资料分区'),
  BUILDING_PHOTO_DOWNLOAD: critical('下载楼宇原图'),
  STACKING_PLAN_EXPORT: critical('导出 Stacking Plan'),
  STACKING_PLAN_ORIGINAL_DOWNLOAD: critical('下载 Stacking Plan 原件'),
  VIEW_BUILDING_PHOTO: ordinary('查看楼宇图片内容'),
  VIEW_MATERIAL_CONTENT: ordinary('查看项目资料内容'),
  LEASE_HISTORY_QUERY: ordinary('查询历史成交'), VIEW_LEASE_TRANSACTION: ordinary('查看成交详情'),
  VIEW_RESEARCH_REPORT: ordinary('查看研究报告版本'), VIEW_RESEARCH_SECTION: ordinary('查看研究报告章节'),
  VIEW_BUILDING_COMPARISON: ordinary('查看楼宇对比'), VIEW_SUBMARKET: ordinary('查看子市场分析'),
  VIEW_MATERIAL_ORIGINAL: ordinary('打开项目资料原件'),
  SEARCH: ordinary('完成搜索'), FILTER: ordinary('完成筛选'), MAP_FILTER: ordinary('完成地图筛选'),
  BUILDING_PHOTO_ACCESS: { tier: 'B', label: '访问楼宇图片', delivery: 'managed-best-effort' },
  SALES_MATERIAL_ACCESS: { tier: 'B', label: '访问项目资料', delivery: 'managed-best-effort' },
  OSS_FILE_ACCESS: { tier: 'B', label: '访问研究资料', delivery: 'managed-best-effort' },
  ACCESS_DENIED: ordinary('界面拒绝访问'),
  BUSINESS_ACCESS_DENIED: serverOrdinary('请求被拒绝', 'managed-best-effort'),
  BUSINESS_REQUEST_FAILED: serverOrdinary('业务请求失败', 'managed-best-effort'),
  CLIENT_ACCESS_DENIED: ordinary('前端收到拒绝响应'),
  CLIENT_MUTATION_FAILED: ordinary('前端收到写入失败响应'),
  CLIENT_MUTATION_UNCONFIRMED: ordinary('前端未收到写入结果'),
  CLIENT_MUTATION_OBSERVED: ordinary('客户端观察到写请求响应'),
  ...Object.fromEntries(['MAP_MOVE', 'MAP_ZOOM', 'HOVER', 'SCROLL', 'INPUT_CHANGE', 'POINTER_MOVE'].map(action =>
    [action, { tier: 'C', label: '高频交互', delivery: 'suppressed' } as AuditDefinition])),
};
export function auditDefinition(action: string): AuditDefinition {
  const name = action.trim().toUpperCase();
  return AUDIT_EVENT_REGISTRY[name] ?? (/DELETE|PERMISSION|GRANT|REVOKE|IMPORT|PASSWORD|BACKUP|CONFIG|ROLE|EXPORT/.test(name)
    ? critical(name) : ordinary(name));
}
export type AuditEvidence = 'server_authoritative' | 'client_observed';
export function auditEvidence(event: { request_source?: string; evidence?: string }): AuditEvidence | undefined {
  if (event.request_source === 'frontend' || event.evidence === 'client_observed') return 'client_observed';
  if (event.evidence === 'server_authoritative' || ['server','server_rpc','database_trigger'].includes(event.request_source ?? '')) return 'server_authoritative';
  return undefined;
}
export function auditOutcome(event: { action_type?: string; evidence?: string; audit_outcome?: string; request_source?: string; error_message?: string; details?: Record<string, unknown> }): string {
  const details = event.details || {};
  if (auditEvidence(event) === 'client_observed' || event.audit_outcome === 'observed') {
    if (event.action_type === 'CLIENT_ACCESS_DENIED' || event.action_type === 'ACCESS_DENIED') return '前端报告拒绝';
    if (event.action_type === 'CLIENT_MUTATION_FAILED') return '前端报告失败';
    if (event.action_type === 'CLIENT_MUTATION_UNCONFIRMED') return '结果待确认';
    return '客户端报告';
  }
  if (event.audit_outcome === 'failed') return '失败';
  if (event.audit_outcome === 'denied') return '拒绝';
  if (event.audit_outcome === 'partial') return '部分完成';
  if (event.audit_outcome === 'success') return '已确认';
  if (details.business_outcome === 'partial' || details.outcome === 'partial') return '部分完成';
  if (details.business_outcome === 'denied' || details.outcome === 'denied' || details.blocked === true) return '拒绝';
  if (event.error_message || details.business_outcome === 'failed' || details.success === false || ['failed', 'failure', 'error'].includes(String(details.outcome))) return '失败';
  if (['success', 'succeeded'].includes(String(details.outcome)) || event.request_source === 'database_trigger') return '已确认';
  return '已记录';
}

/** File filters and action selectors share the event registry, retaining legacy names. */
export const READING_FILE_ACTIONS = ['STACKING_PLAN_EXPORT','BUILDING_PHOTO_ACCESS','BUILDING_PHOTO_DOWNLOAD','VIEW_BUILDING_PHOTO','VIEW_MATERIAL_CONTENT','STACKING_PLAN_ORIGINAL_DOWNLOAD','SALES_MATERIAL_DOWNLOAD','OSS_FILE_DOWNLOAD'] as const;
export const READING_TRAIL_ACTIONS = ['VIEW_BUILDING_PHOTO','VIEW_MATERIAL_CONTENT','LEASE_HISTORY_QUERY','VIEW_LEASE_TRANSACTION','VIEW_RESEARCH_REPORT','VIEW_RESEARCH_SECTION','VIEW_BUILDING_COMPARISON','VIEW_SUBMARKET'] as const;
