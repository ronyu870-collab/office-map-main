// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import guide from '@/data/submarket-research/2026-12-03/cbd.json';
import { GET } from '../route';
import { permissionFixture, simulationFixture, withProjectionFixture, type ClientFixtureOptions } from '@/src/lib/permissions/testing';

const mocks = vi.hoisted(() => ({
  authUser: vi.fn(), profiles: vi.fn(), lookupRole: vi.fn(), permission: vi.fn(),
  from: vi.fn(), bucket: vi.fn(), download: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options?: ClientFixtureOptions) => ({
    auth: { getUser: mocks.authUser, admin: { getUserById: async (id: string) => ({ data: { user: { id } } }) } },
    rpc: withProjectionFixture(options, () => ({ abortSignal: mocks.permission })),
    from: mocks.from,
    storage: { from: mocks.bucket },
  }),
}));

const url = 'https://synthetic.invalid/api/map/submarket-cover?submarket=CBD';
const path = 'submarket-covers/v1/cbd/cover.webp';
const published = { is_published: true, cover_storage_path: path, research: guide };
const get = (headers?: HeadersInit) => GET(new NextRequest(url, { headers }));
const auth = { Authorization: 'Bearer test-token' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-secret');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-publishable');
  mocks.authUser.mockResolvedValue({ data: { user: { id: 'caller' } }, error: null });
  mocks.lookupRole.mockResolvedValue({ data: { role: 'viewer', session_id: 'active' }, error: null });
  mocks.permission.mockResolvedValue({ data: permissionFixture('viewer'), error: null });
  mocks.profiles.mockResolvedValue({ data: published, error: null });
  mocks.from.mockImplementation(table => ({
    select: () => ({ eq: (key: string, value: string) => {
      if (table === 'user_roles') return { maybeSingle: () => mocks.lookupRole(value) };
      expect(table).toBe('map_submarket_profiles');
      expect([key, value]).toEqual(['submarket', 'CBD']);
      return { maybeSingle: mocks.profiles };
    } }),
  }));
  mocks.bucket.mockReturnValue({ download: mocks.download });
  mocks.download.mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe('submarket cover', () => {
  it('requires login before looking up a cover', async () => {
    expect((await get()).status).toBe(401);
    expect(mocks.profiles).not.toHaveBeenCalled();
  });

  it('streams the published cover without retaining a cached copy after access is revoked', async () => {
    const response = await get(auth);
    expect(response.status).toBe(200);
    expect(mocks.bucket).toHaveBeenCalledWith('building-sales-materials');
    expect(mocks.download).toHaveBeenCalledWith(path);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('vary')?.toLowerCase().split(', ')).toEqual(['authorization', 'x-colliers-impersonate-user']);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('withholds image bytes if access is revoked while reading storage', async () => {
    mocks.download.mockImplementationOnce(async () => {
      const context = permissionFixture('viewer');
      context.config.role_ai_policy.viewer.business_read = false;
      mocks.permission.mockResolvedValue({ data: context, error: null });
      return { data: new Blob([new Uint8Array([1, 2, 3])]), error: null };
    });
    const response = await get(auth);
    expect(mocks.download).toHaveBeenCalledOnce();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });

  it.each([
    null,
    { ...published, cover_storage_path: null },
    { ...published, cover_storage_path: 'building-photos/v1/cbd/cover.webp' },
    { ...published, cover_storage_path: 'submarket-covers/v1/lize/cover.webp' },
    { ...published, cover_storage_path: path + '\n' },
    { ...published, is_published: false },
    { ...published, research: null },
  ])('hides missing, misplaced or nonpublic covers (%#)', async row => {
    mocks.profiles.mockResolvedValue({ data: row, error: null });
    expect((await get(auth)).status).toBe(404);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('allows a direct admin to access a draft but enforces publication during impersonation', async () => {
    mocks.lookupRole.mockImplementation(async (id: string) => ({
      data: { user_id: id, session_id: 'active', role: id === 'caller' ? 'admin' : 'viewer', is_offboarded: false }, error: null,
    }));
    mocks.permission.mockResolvedValue({ data: permissionFixture('viewer'), error: null });
    mocks.profiles.mockResolvedValue({ data: { ...published, is_published: false }, error: null });
    expect((await get({ ...auth, ...simulationFixture })).status).toBe(404);
    expect(mocks.download).not.toHaveBeenCalled();
    mocks.permission.mockResolvedValue({ data: permissionFixture('admin'), error: null });
    expect((await get(auth)).status).toBe(200);
  });
});
