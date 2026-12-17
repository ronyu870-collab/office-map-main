// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluatePermission, evaluateTargetRoleCapability, explainPermission } from '@/src/lib/permissions';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { ImpersonationBanner } from '@/src/components/ImpersonationBanner';

const impState = vi.hoisted(() => ({
  isImpersonating: true,
  targetEmail: 'cecelia.zhai@colliers.com',
  targetDisplayName: '翟雨楠',
  targetRole: 'editor',
  isStopping: false,
  stopImpersonation: vi.fn(),
}));

vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => impState,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Impersonation Scheme A', () => {
  it('keeps server-grade evaluatePermission fail-closed while evaluateTargetRoleCapability and explainPermission reflect target role truth', () => {
    const simulatedAdmin = { ...permissionFixture('admin', true), isImpersonating: true };
    expect(evaluatePermission(simulatedAdmin, 'ai_chat')).toBe(false);
    expect(evaluatePermission(simulatedAdmin, 'ppt_studio')).toBe(false);
    expect(evaluateTargetRoleCapability(simulatedAdmin, 'ai_chat')).toBe(true);
    expect(evaluateTargetRoleCapability(simulatedAdmin, 'ppt_studio')).toBe(true);
    expect(explainPermission(simulatedAdmin, 'ai_chat')).toEqual({ allowed: true, reason: '已开放' });

    const simulatedEditorDefault = { ...permissionFixture('editor', false), isImpersonating: true };
    expect(evaluateTargetRoleCapability(simulatedEditorDefault, 'ai_chat')).toBe(false);
    expect(explainPermission(simulatedEditorDefault, 'ai_chat')).toEqual({
      allowed: false,
      reason: '全站设为仅管理员可用',
    });

    const simulatedViewer = { ...permissionFixture('viewer', true), isImpersonating: true };
    expect(evaluateTargetRoleCapability(simulatedViewer, 'business_write')).toBe(false);
    expect(explainPermission(simulatedViewer, 'business_write')).toEqual({
      allowed: false,
      reason: '查看用户仅支持只读查阅',
    });
  });

  it('renders localized Chinese role label on ImpersonationBanner instead of raw English role', () => {
    render(<ImpersonationBanner />);
    expect(screen.getByText(/编辑用户 · 只读模拟/)).toBeVisible();
    expect(screen.queryByText(/^editor\b/i)).not.toBeInTheDocument();
  });
});
