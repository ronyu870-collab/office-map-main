import { describe, expect, it, vi } from 'vitest';

import {
  denyImpersonatedMutation,
  IMPERSONATION_REQUEST_HEADER,
  resolveEffectiveRequestIdentity,
  type EffectiveRequestIdentity,
} from '../impersonationAuth';

const targetId = '22222222-2222-4222-8222-222222222222';
const sessionId = '33333333-3333-4333-8333-333333333333';
vi.mock('../../system-config/service', () => ({ configClient: () => ({
  rpc: () => ({ abortSignal: async () => ({ data: targetId, error: null }) }),
}) }));

function createClient(params: {
  callerId?: string;
  callerRole: string;
  invalid?: { must_change_password?:boolean; session_id?:null; is_offboarded?:boolean; banned_until?:string };
  target?: {
    user_id: string;
    role: string;
    email?: string;
    chinese_name?: string;
    full_name?: string;
  } | null;
}) {
  let profileRead = 0;
  const maybeSingle = vi.fn(async () => {
    profileRead += 1;
    if (profileRead === 1) return { data: { role: params.callerRole, session_id:'device', ...params.invalid }, error: null };
    return { data: params.target ?? null, error: null };
  });
  const client = {
    auth: {
      getUser: vi.fn(async () => ({
        data: {
          user: {
            app_metadata:{must_change_password:params.invalid?.must_change_password},
            banned_until:params.invalid?.banned_until,
            id: params.callerId ?? 'admin-1',
            email: 'admin@colliers.test',
          },
        },
        error: null,
      })),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle })),
      })),
    })),
  };
  return { client: client as unknown as Parameters<typeof resolveEffectiveRequestIdentity>[1], maybeSingle };
}

describe('resolveEffectiveRequestIdentity', () => {
  it.each([{must_change_password:true},{session_id:null},{session_id:undefined},{is_offboarded:true},{banned_until:'2099-01-01T00:00:00Z'}])('rejects inactive callers with a valid JWT %j',async invalid=>{
    const {client}=createClient({callerRole:'admin',invalid});
    const result=await resolveEffectiveRequestIdentity(new Request('https://example.test/api',{headers:{Authorization:'Bearer verified-token'}}),client);
    expect('response' in result && result.response.status).toBe(403);
  });
  it('uses the real JWT identity when no simulation header is present', async () => {
    const { client } = createClient({ callerRole: 'admin' });
    const request = new Request('https://example.test/api', {
      headers: { Authorization: 'Bearer verified-token' },
    });

    const result = await resolveEffectiveRequestIdentity(request, client);
    expect('identity' in result).toBe(true);
    if (!('identity' in result)) return;
    expect(result.identity.effectiveUserId).toBe('admin-1');
    expect(result.identity.effectiveRole).toBe('admin');
    expect(result.identity.isImpersonating).toBe(false);
  });

  it('keeps the real admin authenticated while inheriting the simulated editor role', async () => {
    const { client } = createClient({
      callerRole: 'admin',
      target: {
        user_id: targetId,
        role: 'editor',
        email: 'editor@colliers.test',
        chinese_name: '编辑用户',
      },
    });
    const request = new Request('https://example.test/api/notifications', {
      headers: {
        Authorization: 'Bearer verified-token',
        'X-Colliers-Impersonate-User': targetId,
        'X-Colliers-Impersonate-Session': sessionId,
      },
    });

    const result = await resolveEffectiveRequestIdentity(request, client);
    expect('identity' in result).toBe(true);
    if (!('identity' in result)) return;
    expect(result.identity.caller.id).toBe('admin-1');
    expect(result.identity.callerRole).toBe('admin');
    expect(result.identity.effectiveUserId).toBe(targetId);
    expect(result.identity.impersonationSessionId).toBe(sessionId);
    expect(result.identity.effectiveRole).toBe('editor');
    expect(result.identity.isImpersonating).toBe(true);
    expect(result.identity.targetDisplayName).toBe('编辑用户');

    const invalid = createClient({callerRole:'admin'});
    request.headers.set('X-Colliers-Impersonate-User','!');
    const denied = await resolveEffectiveRequestIdentity(request, invalid.client);
    expect('response' in denied && denied.response.status).toBe(403);
    expect(invalid.maybeSingle).toHaveBeenCalledOnce();
  });

  it('rejects a simulation header from a non-admin real session', async () => {
    const { client, maybeSingle } = createClient({
      callerId: 'editor-real',
      callerRole: 'editor',
      target: { user_id: 'viewer-2', role: 'viewer' },
    });
    const request = new Request('https://example.test/api', {
      headers: {
        Authorization: 'Bearer verified-token',
        'X-Colliers-Impersonate-User': 'viewer-2',
      },
    });

    const result = await resolveEffectiveRequestIdentity(request, client);
    expect('response' in result).toBe(true);
    if (!('response' in result)) return;
    expect(result.response.status).toBe(403);
    expect(maybeSingle).toHaveBeenCalledTimes(1);
  });

  it('blocks privileged mutations whenever a simulation is active', () => {
    const identity: EffectiveRequestIdentity = {
      caller: { id: 'admin-1' } as EffectiveRequestIdentity['caller'],
      callerRole: 'admin',
      effectiveUserId: 'editor-7',
      effectiveRole: 'editor',
      isImpersonating: true,
      targetEmail: null,
      targetDisplayName: null,
    };

    expect(denyImpersonatedMutation(identity)?.status).toBe(403);
    expect(denyImpersonatedMutation({ ...identity, isImpersonating: false })?.status).toBe(403);
    const real = { ...identity, isImpersonating: false, effectiveUserId: 'admin-1', effectiveRole: 'admin' };
    expect(denyImpersonatedMutation({ ...real, impersonationSessionId: sessionId })?.status).toBe(403);
    expect(denyImpersonatedMutation(real)).toBeNull();
  });
});


describe('complete-password-change identity', () => {
  function requestPasswordChange(impersonation?: string) {
    const headers = new Headers({ authorization: 'Bearer verified-token' });
    if (impersonation !== undefined) headers.set(IMPERSONATION_REQUEST_HEADER, impersonation);
    return new Request('https://example.test/api/auth/complete-password-change', { method: 'POST', headers });
  }

  it('resolves a real account that is required to change its password', async () => {
    const { client } = createClient({ callerId: 'viewer-1', callerRole: 'viewer', invalid: { must_change_password: true } });
    const result = await resolveEffectiveRequestIdentity(requestPasswordChange(), client, 'complete-password-change');

    expect(result).toMatchObject({
      identity: { caller: { id: 'viewer-1' }, effectiveUserId: 'viewer-1', isImpersonating: false },
    });
  });

  it.each([
    { required: true, header: 'other' },
    { required: true, header: '' },
    { required: false, header: 'other' },
  ])('rejects requests carrying a simulation header (%j)', async ({ required, header }) => {
    const { client, maybeSingle } = createClient({ callerRole: 'admin', invalid: { must_change_password: required } });
    const result = await resolveEffectiveRequestIdentity(requestPasswordChange(header), client, 'complete-password-change');

    expect('response' in result && result.response.status).toBe(403);
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it.each([
    { session_id: null },
    { is_offboarded: true },
    { banned_until: '2099-01-01T00:00:00Z' },
  ])('rejects inactive accounts even when a password change is mandatory (%j)', async (invalid) => {
    const { client } = createClient({ callerRole: 'viewer', invalid: { must_change_password: true, ...invalid } });
    const result = await resolveEffectiveRequestIdentity(requestPasswordChange(), client, 'complete-password-change');

    expect('response' in result && result.response.status).toBe(403);
  });

  it('keeps business reads blocked for accounts that still need to change their password', async () => {
    const { client, maybeSingle } = createClient({ callerRole: 'admin', invalid: { must_change_password: true } });
    const request = new Request('https://example.test/api/brokers', { headers: { authorization: 'Bearer verified-token' } });
    const result = await resolveEffectiveRequestIdentity(request, client, 'business-read');

    expect('response' in result && result.response.status).toBe(403);
    expect(maybeSingle).not.toHaveBeenCalled();
  });
});
