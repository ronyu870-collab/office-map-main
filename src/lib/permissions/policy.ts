import type { Capability, PermissionContext } from './types';

export function evaluatePermission(context: PermissionContext, capability: Capability): boolean {
  const { role, active, config, isImpersonating, aiPaused, budgetExhausted } = context;
  if (active !== true || (role !== 'admin' && role !== 'viewer' && role !== 'editor')) return false;
  const policy = config.role_ai_policy[role];
  if (!policy) return false;
  const read = capability === 'business_read' || capability === 'building_library' || capability === 'building_photo_previews';
  if (!read && (role === 'viewer' || isImpersonating !== false)) return false;
  const moduleAllowed = (key: keyof typeof config.module_flags) =>
    config.module_flags[key] === 'role_based' || (config.module_flags[key] === 'admin_only' && role === 'admin');
  const available = aiPaused === false && budgetExhausted === false;
  switch (capability) {
    case 'manage': return role === 'admin' && policy.manage;
    case 'ai_chat': case 'ai_model': return available && policy.ai_chat && moduleAllowed('ai_entry');
    case 'knowledge': return policy.knowledge && evaluatePermission(context, 'ai_chat');
    case 'ppt_studio': case 'ppt_model': case 'draft_write': case 'draft_delete':
      return available && policy.ppt_studio && moduleAllowed('ppt_studio');
    case 'lease_expiry': case 'company_lookup': case 'building_photo_previews':
      return policy[capability] && moduleAllowed(capability);
    case 'business_read': case 'business_write': case 'building_library': return policy[capability] === true;
    default: return false;
  }
}

export function evaluateTargetRoleCapability(context: PermissionContext, capability: Capability): boolean {
  return evaluatePermission({ ...context, isImpersonating: false }, capability);
}

export function explainPermission(context: PermissionContext, capability: Capability): { allowed: boolean; reason: string } {
  const { role, active, config, aiPaused, budgetExhausted } = context;
  if (active !== true) return { allowed: false, reason: '账号未激活或权限配置未就绪' };
  if (role !== 'admin' && role !== 'viewer' && role !== 'editor') return { allowed: false, reason: '未分配有效角色' };
  const policy = config.role_ai_policy[role];
  if (!policy) return { allowed: false, reason: '缺少角色权限配置' };

  if (capability === 'manage') {
    return role === 'admin' && policy.manage
      ? { allowed: true, reason: '已开放' }
      : { allowed: false, reason: '仅管理员可用' };
  }

  const normalized: Capability =
    capability === 'ppt_model' || capability === 'draft_write' || capability === 'draft_delete'
      ? 'ppt_studio'
      : capability === 'ai_model'
        ? 'ai_chat'
        : capability;

  if (role === 'viewer' && normalized !== 'business_read' && normalized !== 'building_library' && normalized !== 'building_photo_previews') {
    return { allowed: false, reason: '查看用户仅支持只读查阅' };
  }

  if (normalized === 'knowledge') {
    if (!policy.knowledge) return { allowed: false, reason: '该角色未开放知识库' };
    const aiResult = explainPermission(context, 'ai_chat');
    if (!aiResult.allowed) return { allowed: false, reason: `需先开放 Colliers AI（${aiResult.reason}）` };
    return { allowed: true, reason: '已开放' };
  }

  const moduleKey: keyof typeof config.module_flags | null =
    normalized === 'ai_chat'
      ? 'ai_entry'
      : normalized === 'ppt_studio' || normalized === 'lease_expiry' || normalized === 'building_photo_previews' || normalized === 'company_lookup'
        ? normalized
        : null;

  if (moduleKey) {
    const flag = config.module_flags[moduleKey];
    if (flag === 'off') return { allowed: false, reason: '全站入口已关闭' };
    if (flag === 'admin_only' && role !== 'admin') return { allowed: false, reason: '全站设为仅管理员可用' };
  }

  if ((normalized === 'ai_chat' || normalized === 'ppt_studio') && aiPaused !== false) {
    return { allowed: false, reason: 'AI 全局急停已开启' };
  }
  if ((normalized === 'ai_chat' || normalized === 'ppt_studio') && budgetExhausted !== false) {
    return { allowed: false, reason: 'AI 预算已用尽' };
  }

  if (policy[normalized] !== true) {
    return { allowed: false, reason: '该角色未开启此功能' };
  }

  return { allowed: true, reason: '已开放' };
}

export function canDeleteDraft(context: PermissionContext, actorId: string, ownerId: string) {
  return !!actorId && !!ownerId && evaluatePermission(context, 'draft_delete')
    && (actorId === ownerId || evaluatePermission(context, 'manage'));
}

export function canReadKnowledgeDocument(context: PermissionContext, document: { ai_enabled: boolean; ai_visibility: string }) {
  return evaluatePermission(context, 'knowledge') && document.ai_enabled === true
    && (document.ai_visibility === 'all' || (document.ai_visibility === 'admin_only' && context.role === 'admin'));
}
