/** Scope names mirror private.workspace_allowed. Register a module on both sides before use. */
export const DRAFT_MODULES = {
  update: '季度填报', quarterly: '季度数据', backfill: '历史补录',
  'lease-submission': '租赁填报', lease: '租赁成交', 'lease-expiry': '租约到期',
  buildings: '楼宇资料', 'future-supply': '未来供应', 'stacking-plan': '楼层图',
  map: '地图', research: '研究', feedback: '反馈', admin: '管理后台', notice: '通知',
  settings: '设置', assignments: '项目分配', pitch: '提案', 'ppt-studio': '提案工作室',
  'pitch-management': '客户跟进', 'pitch-trial': '现场试算', ai: 'AI 工作区', 'colliers-ai': '高力 AI',
} as const;

export type DraftModule = keyof typeof DRAFT_MODULES;
export const DRAFT_ACTIONS = {
  center: 'draft_center', restart: 'draft_restart', get: 'draft_get', list: 'draft_list', save: 'draft_save', 'save-batch': 'draft_save_batch',
  versions: 'draft_versions', restore: 'draft_restore', 'resolve-conflict': 'draft_resolve_conflict',
  archive: 'draft_archive', 'submission-status': 'draft_submission_status',
  'file-prepare': 'draft_file_prepare', 'file-complete': 'draft_file_complete',
  'authorize-restore': 'draft_authorize_restore',
} as const;
export type DraftAction = keyof typeof DRAFT_ACTIONS;
export const DRAFT_BODY_LIMIT = 2 * 1024 * 1024;
export const DRAFT_ID = /^(?!(?:eyJ|sk-|ghp_|github_pat_))[a-z0-9:_-]{1,128}$/i;
export const DRAFT_ORG = /^[a-zA-Z0-9:_-]{1,128}$/;

/** Owner and organisation are provided by useCloudDraft. Never put a display
 * name, a filter string, an address or an entered value into the business key. */
export const DRAFT_FORMS = {
  adminQuarter: ['admin', 'override', '季度代改与主档'],
  quarterlyImport: ['admin', 'import', '季度总表导入'],
  quarter: ['update', 'quarter', '季度与未来供应'],
  quarterPaste: ['update', 'paste', '批量填写预览'],
  backfill: ['backfill', 'self', '历史补录与导入'],
  adminBackfill: ['admin', 'backfill', '管理员历史补录与导入'],
  leaseNew: ['lease-submission', 'new', '新增成交'],
  leaseEdit: ['lease-submission', 'edit', '编辑成交'],
  leaseTransfer: ['lease-submission', 'transfer', '成交转交接收人'],
  leaseVoid: ['admin', 'lease-void', '成交作废原因'],
  buildingNew: ['buildings', 'new', '新增楼宇'],
  buildingEdit: ['buildings', 'edit', '楼宇基本信息'],
  buildingDetail: ['buildings', 'detail', '楼宇详情'],
  coordinates: ['buildings', 'coordinates', '楼宇坐标'],
  submarket: ['research', 'profile', '商圈资料与深度研究'],
  gridNew: ['admin', 'grid-new', '新增记录'],
  gridEdit: ['admin', 'grid-edit', '编辑记录'],
  gridVoid: ['admin', 'grid-void', '表格作废原因'],
  gridImport: ['admin', 'grid-import', '表格上传预览'],
  stackingInit: ['stacking-plan', 'setup', '楼座与楼层初始化'],
  stackingUnit: ['stacking-plan', 'unit', '单元及租赁资料'],
  pitchEditor: ['pitch', 'editor', '提案需求与大纲'],
  pitchCanvas: ['pitch', 'canvas', '提案画布编辑'],
  pitchRename: ['pitch', 'rename', '提案名称'],
  pitchExample: ['pitch', 'example', '团队范例页'],
  pitchProjects: ['pitch', 'projects', '客户提案项目'],
  pitchFollowUp: ['pitch-management', 'followup', '带看跟进'],
  pitchRevoke: ['pitch-management', 'revoke', '撤销分享原因'],
  pitchCalculator: ['pitch-trial', 'calculator', '面积和成本测算'],
  aiQuestion: ['colliers-ai', 'question', '研究问题'],
  aiImport: ['colliers-ai', 'import', '需求文件解析'],
  aiFeedback: ['colliers-ai', 'rating', '回答反馈'],
  knowledge: ['admin', 'knowledge', '楼宇知识台账'],
  buildingMedia: ['admin', 'media', '楼宇实景照片'],
  buildingReview: ['admin', 'building-review', '楼宇资料核验'],
  ossFolder: ['admin', 'oss-folder', '资料库新建文件夹'],
  ossRename: ['admin', 'oss-rename', '资料重命名与移动'],
  ossUpload: ['admin', 'oss-upload', '资料库上传'],
  quarterlyPublish: ['admin', 'publish', '季报发布设置'],
  quarterlyRestore: ['admin', 'restore', '恢复楼宇版本'],
  quarterlyRollback: ['admin', 'rollback', '整季回滚原因'],
  submissionPeriod: ['admin', 'period', '填报周期调整'],
  expiryReview: ['lease-expiry', 'review', '到期线索核实'],
  expiryAssign: ['lease-expiry', 'assign', '到期线索分派'],
  buildingSort: ['admin', 'building-sort', '楼宇排序'],
  baselineImport: ['admin', 'baseline', '楼宇基准表导入'],
  projectAssignment: ['assignments', 'projects', '项目分配'],
  displayOverride: ['admin', 'display', '展示字段覆盖'],
  feedback: ['feedback', 'new', '问题反馈'],
  feedbackReply: ['feedback', 'reply', '反馈追问'],
  issue: ['admin', 'issue', '后台事项'],
  issueReply: ['admin', 'reply', '处理说明与回复'],
  communication: ['feedback', 'message', '内部沟通'],
  devPlan: ['admin', 'dev-plan', '开发计划与执行记录'],
  roadmap: ['admin', 'roadmap', '路线图与工作重点'],
  notice: ['notice', 'board', '首页公告'],
  noticeEdit: ['notice', 'edit', '编辑已发布公告'],
  changelog: ['admin', 'changelog', '更新日志'],
  adminMemo: ['admin', 'memo', '管理员备忘录'],
  markdownMemo: ['admin', 'markdown', '图文备忘录'],
  userCreate: ['admin', 'user-new', '新增用户'],
  userEdit: ['admin', 'user-edit', '用户资料与角色'],
  rolePermission: ['settings', 'roles', '角色权限调整'],
  moduleFlags: ['settings', 'flags', '模块开关'],
  submarketOrder: ['settings', 'submarkets', '商圈与顺序'],
  monitorExclusions: ['settings', 'exclusions', '团队监控排除名单'],
  anomalyThresholds: ['settings', 'thresholds', '季度异常提醒'],
  industry: ['settings', 'industry', '行业和需求字典'],
  aiControl: ['admin', 'ai-control', 'AI 配置与预算'],
  aiModel: ['admin', 'ai-model', '候选模型'],
  aiAlert: ['admin', 'ai-alert', '告警规则与原因'],
  aiSimulation: ['admin', 'ai-simulation', '路由模拟问题'],
  aiEvaluation: ['admin', 'ai-evaluation', '模型测试设置'],
  aiTrace: ['admin', 'ai-trace', '反馈复盘'],
  aiEmergency: ['admin', 'ai-emergency', '紧急操作原因'],
  aiRollback: ['admin', 'ai-rollback', '配置回滚原因'],
  quarterLock: ['admin', 'quarter-lock', '季度锁定与解锁'],
  rowUnlock: ['admin', 'row-unlock', '锁定记录编辑原因'],
  auditRetention: ['admin', 'retention', '审计保留期限'],
  pitchShare: ['pitch-management', 'share', '客户分享设置'],
} as const satisfies Record<string, readonly [DraftModule, string, string]>;
export type DraftForm = keyof typeof DRAFT_FORMS;

export function businessKeyPart(value: string | number): string {
  const part = String(value);
  if (/^[a-zA-Z0-9_-]{1,40}$/.test(part) && !part.startsWith('x_')) return part;
  // Composite grid identifiers and Chinese market names are not legal draft IDs.
  // Length and independent accumulators keep their representation bounded.
  let a = 2166136261, b = 5381, c = 2246822519;
  for (let i = 0; i < part.length; i++) {
    const unit = part.charCodeAt(i);
    a = Math.imul(a ^ unit, 16777619);
    b = Math.imul(b, 33) ^ unit;
    c = Math.imul(c ^ unit, 3266489917);
  }
  return 'x_' + [part.length, a >>> 0, b >>> 0, c >>> 0].map(n => n.toString(36)).join('_');
}

export function formDraft(form: DraftForm, ...parts: (string | number)[]) {
  const [module, kind, title] = DRAFT_FORMS[form];
  const draftId = [kind, ...parts.map(businessKeyPart)].join(':');
  if (!DRAFT_ID.test(draftId)) throw new Error('DRAFT_INVALID_IDENTITY');
  return { module, draftId, title };
}
export type FormDraft = ReturnType<typeof formDraft>;

export function draftFormFor(item: { draft_id: string; module: DraftModule }): DraftForm | undefined {
  const prefix = item.draft_id.split(':', 1)[0];
  return (Object.keys(DRAFT_FORMS) as DraftForm[]).find(name => {
    const [module, key] = DRAFT_FORMS[name];
    return module === item.module && key === prefix;
  });
}
