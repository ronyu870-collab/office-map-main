import { afterEach, describe, expect, it, vi } from 'vitest';
import { canDeleteDraft, canReadKnowledgeDocument, evaluatePermission, type Capability } from '..';
import { permissionFixture } from '../testing';
import { resolvePermissionContext } from '../server';
import { rolePolicySchema } from '../../system-config/schema';

const context = (role: 'admin' | 'editor' | 'viewer', enabled = false) => resolvePermissionContext(permissionFixture(role, enabled));
const paid: Capability[] = ['ai_chat','ai_model','ppt_studio','ppt_model','knowledge','draft_write','draft_delete'];
afterEach(() => vi.unstubAllEnvs());
describe('三档角色统一权限', () => {
  it('数据库即使误传 active=true，离职标识也会独立阻止管理和业务读写', () => {
    const denied = resolvePermissionContext({ ...permissionFixture('admin'), active:true, is_offboarded:true });
    for (const cap of ['manage','business_write','business_read','draft_write'] as const)
      expect(evaluatePermission(denied,cap)).toBe(false);
  });
  it('只有三档角色，禁止角色外或账号级覆盖', () => {
    const policy = context('admin').config.role_ai_policy;
    for (const invalid of [{ ...policy, super_admin: policy.admin }, { ...policy, viewer: policy.admin },
      { ...policy, editor: { ...policy.editor, overrides: {} } }, { admin: policy.admin }]) {
      expect(rolePolicySchema.safeParse(invalid).success).toBe(false);
    }
  });
  it('查看用户只读，编辑试跑关闭 AI 和 PPT，管理能力不可越权', () => {
    for (const role of ['viewer','editor','admin'] as const) {
      const c = context(role);
      expect(evaluatePermission(c, 'business_read')).toBe(true);
      expect(evaluatePermission(c, 'business_write')).toBe(role !== 'viewer');
      expect(evaluatePermission(c, 'manage')).toBe(role === 'admin');
      for (const capability of paid) expect(evaluatePermission(c, capability)).toBe(role === 'admin');
    }
  });
  it('获权编辑共享楼宇、模型和个人草稿操作，不得删除他人草稿', () => {
    const c = context('editor', true);
    for (const capability of [...paid, 'building_library'] as const) {
      for (const id of ['first', 'second']) {
        const actor = { ...c, id };
        expect(evaluatePermission(actor, capability)).toBe(true);
      }
    }
    expect(canDeleteDraft(c, 'a', 'a')).toBe(true);
    expect(canDeleteDraft(c, 'a', 'b')).toBe(false);
    expect(canDeleteDraft(context('admin'), 'a', 'b')).toBe(true);
    c.config.module_flags.ppt_studio = 'off';
    expect(canDeleteDraft(c, 'a', 'a')).toBe(false);
  });
  it('未知、停用、模拟身份拒绝敏感操作', () => {
    const c = context('admin');
    for (const invalid of [{ ...c, role: 'owner' }, { ...c, active: false }, { ...c, role: undefined }]) {
      expect(evaluatePermission(invalid, 'business_read')).toBe(false);
      expect(evaluatePermission(invalid, 'manage')).toBe(false);
    }
    for (const cap of [...paid, 'manage', 'business_write'] as const) {
      expect(evaluatePermission({ ...c, isImpersonating: true }, cap)).toBe(false);
    }
  });
  it('急停和硬预算覆盖管理员，仍可管理和恢复', () => {
    const c = context('admin');
    vi.stubEnv('COLLIERS_AI_V2_PAUSED', 'true');
    for (const blocked of [{ ...c, budgetExhausted: true }, { ...c, aiPaused: true }, context('admin')]) {
      for (const cap of paid) expect(evaluatePermission(blocked, cap)).toBe(false);
      expect(evaluatePermission(blocked, 'manage')).toBe(true);
    }
  });
  it('文档启用、可见性和角色同时生效', () => {
    for (const role of ['admin','editor','viewer'] as const) {
      const c = context(role, true);
      expect(canReadKnowledgeDocument(c, { ai_enabled: false, ai_visibility: 'all' })).toBe(false);
      expect(canReadKnowledgeDocument(c, { ai_enabled: true, ai_visibility: 'all' })).toBe(role !== 'viewer');
      expect(canReadKnowledgeDocument(c, { ai_enabled: true, ai_visibility: 'admin_only' })).toBe(role === 'admin');
      expect(canReadKnowledgeDocument(c, { ai_enabled: true, ai_visibility: 'invalid' })).toBe(false);
    }
  });
});
