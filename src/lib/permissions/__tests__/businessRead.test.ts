import { expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EffectiveRequestIdentity } from '../../server/impersonationAuth';
import { canReadBusiness } from '../businessRead';
import { permissionFixture } from '../testing';

const query = vi.hoisted(() => vi.fn());
vi.mock('../../system-config/service', () => ({ configClient: () => ({ rpc: () => ({ abortSignal: query }) }) }));
it('requires both a live administrator and a currently authorized simulated account', async () => {
  const context = permissionFixture('editor');
  query.mockResolvedValue({ data: context });
  const profile = { role: 'editor', is_offboarded: false };
  const target: { id: string; app_metadata: { must_change_password: boolean }; banned_until?: string | null } = {
    id: 'target', app_metadata: { must_change_password: false }, banned_until: null,
  };
  const admin = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile }) }) }) }),
    auth: { admin: { getUserById: async () => ({ data: { user: target } }) } },
  } as unknown as SupabaseClient;
  const request = new Request('https://example.test/', { headers: { authorization: 'Bearer operator',
    'X-Colliers-Impersonate-User': target.id, 'X-Colliers-Impersonate-Session': 'binding' } });
  const identity = { callerRole: 'admin', effectiveUserId: target.id, effectiveRole: 'editor', isImpersonating: true, impersonationSessionId: 'binding' } as EffectiveRequestIdentity;
  const allowed = () => canReadBusiness(request, identity, admin);
  expect(await allowed()).toBe(true);
  expect(await canReadBusiness(request, { ...identity, isImpersonating: false }, admin)).toBe(false);
  expect(await canReadBusiness(new Request(request.url, { headers: { authorization: 'Bearer operator' } }), identity, admin)).toBe(false);
  context.config.role_ai_policy.editor.business_read = false;
  expect(await allowed()).toBe(false);
  context.config.role_ai_policy.editor.business_read = true;
  target.app_metadata.must_change_password = true;
  expect(await allowed()).toBe(false);
  target.app_metadata.must_change_password = false;
  target.banned_until = '2099-01-01T00:00:00Z';
  expect(await allowed()).toBe(false);
  target.banned_until = null;
  target.app_metadata.must_change_password = false;
  profile.role = 'viewer';
  expect(await allowed()).toBe(false);
  profile.role = 'editor';
  profile.is_offboarded = true;
  expect(await allowed()).toBe(false);
  profile.is_offboarded = false;
  expect(await canReadBusiness(request, { ...identity, impersonationSessionId: 'stale' }, admin)).toBe(false);
  context.role = 'admin';
  expect(await allowed()).toBe(false);
  context.role = 'editor';
  context.active = false;
  expect(await allowed()).toBe(false);
});
