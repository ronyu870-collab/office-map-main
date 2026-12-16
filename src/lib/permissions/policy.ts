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

export function canDeleteDraft(context: PermissionContext, actorId: string, ownerId: string) {
  return !!actorId && !!ownerId && evaluatePermission(context, 'draft_delete')
    && (actorId === ownerId || evaluatePermission(context, 'manage'));
}

export function canReadKnowledgeDocument(context: PermissionContext, document: { ai_enabled: boolean; ai_visibility: string }) {
  return evaluatePermission(context, 'knowledge') && document.ai_enabled === true
    && (document.ai_visibility === 'all' || (document.ai_visibility === 'admin_only' && context.role === 'admin'));
}
