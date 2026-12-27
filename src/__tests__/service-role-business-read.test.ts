// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as teamSubmissions } from '@/src/app/api/lease-submission/team-submissions/route';
import { GET as personalSubmissions } from '@/src/app/api/submissions/route';
import { GET as brokers } from '@/src/app/api/brokers/route';
import { GET as mentions } from '@/src/app/api/communication/route';
import { GET as fuzzySearch } from '@/src/app/api/lease-submission/fuzzy-search/route';
import { GET as map } from '@/src/app/api/map/data/route';
import { GET as submarket } from '@/src/app/api/map/submarket/route';
import { GET as submarketCover } from '@/src/app/api/map/submarket-cover/route';
import { GET as buildingPhoto } from '@/src/app/api/map/building-photos/route';
import { GET as submarketAtlas } from '@/src/app/api/research/submarkets/route';
import { GET as assetDossier } from '@/src/app/api/research/buildings/[id]/route';
import { GET as report } from '@/src/app/api/research/ai/[id]/route';
import { GET as reportCatalog } from '@/src/app/api/research/ai/route';
import { GET as legacyQuarterly } from '@/src/app/api/quarterly-research/route';
import { GET as quarterly } from '@/src/app/api/quarterly-research/v2/route';
import { GET as ossList, POST as ossAccess } from '@/src/app/api/oss/route';
import { GET as provenance } from '@/src/app/api/update/preview-provenance/route';
import { permissionFixture, simulationFixture, isProjectedFixture, simulatedEmployee, type ClientFixtureOptions } from '@/src/lib/permissions/testing';
import type { UserRole } from '@/src/types/auth';

const fixture = vi.hoisted(() => ({
  role: 'viewer' as 'viewer' | 'editor' | 'admin',
  deniedRole: 'viewer' as 'viewer' | 'editor',
  businessRead: vi.fn(),
  listUsers: vi.fn(),
  listObjects: vi.fn(),
  signObject: vi.fn(),
  authority: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options?: ClientFixtureOptions) => {
    const authority = async (name: string) => {
      const token = await options?.accessToken?.();
      fixture.authority(name, token);
      const projected = isProjectedFixture(options);
      if (projected && name === 'impersonation_target_v1' && token === 'synthetic-token') {
        return { data: simulatedEmployee, error: null };
      }
      if (name !== 'unified_permission_context' || token !== 'synthetic-token') {
        fixture.businessRead(name);
        throw new Error('Expected authorization with the bearer token before reading records');
      }
      const context = permissionFixture(projected ? fixture.deniedRole : fixture.role);
      context.config.role_ai_policy[fixture.deniedRole].business_read = false;
      return { data: context, error: null };
    };
    return {
      auth: {
        getUser: async () => ({ data: { user: { id: 'operator' } }, error: null }),
        admin: {
          listUsers: fixture.listUsers,
          getUserById: async (id: string) => ({ data: { user: { id } }, error: null }),
        },
      },
      from: (table: string) => {
        if (table !== 'user_roles') {
          fixture.businessRead(table);
          throw new Error('Business query was attempted before permission was granted');
        }
        return {
          select: (columns: string) => {
            if (!['role,session_id,is_offboarded', 'user_id,role,email,chinese_name,full_name,is_offboarded',
              'role,is_offboarded'].includes(columns)) {
              fixture.businessRead(table);
              throw new Error('Account directory query was attempted before permission was granted');
            }
            return {
              eq: (_column: string, id: string) => ({
                maybeSingle: async () => ({
                  data: { user_id: id, role: id === 'operator' ? fixture.role : fixture.deniedRole,
                    session_id: 'active-session', is_offboarded: false },
                  error: null,
                }),
              }),
            };
          },
        };
      },
      rpc: (name: string) => ({
        abortSignal: () => authority(name),
        then: (resolve: (result: unknown) => void, reject: (error: unknown) => void) =>
          authority(name).then(resolve, reject),
      }),
    };
  },
}));

vi.mock('ali-oss', () => ({
  default: class {
    list = fixture.listObjects;
    signatureUrl = fixture.signObject;
  },
}));

const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const context = (id: string) => ({ params: Promise.resolve({ id }) });
type Endpoint = readonly [path: string, handle: (request: NextRequest) => Promise<Response>, method?: 'POST'];
const reads: Endpoint[] = [
  ['/lease-submission/team-submissions', teamSubmissions],
  ['/submissions', personalSubmissions],
  ['/brokers', brokers],
  ['/communication?name=Alice', mentions],
  ['/lease-submission/fuzzy-search?q=CBD', fuzzySearch],
  ['/map/data?mode=compare', map],
  ['/map/submarket?submarket=CBD', submarket],
  ['/map/submarket-cover?submarket=CBD', submarketCover],
  [`/map/building-photos?building_id=${uuid}&photo_id=${uuid}`, buildingPhoto],
  ['/research/submarkets', submarketAtlas],
  [`/research/buildings/${uuid}`, request => assetDossier(request, context(uuid))],
  ['/research/ai/synthetic-report', request => report(request, context('synthetic-report'))],
  ['/research/ai', reportCatalog],
  ['/quarterly-research', legacyQuarterly],
  ['/quarterly-research/v2', quarterly],
  ['/oss?action=get-list', ossList],
  ['/oss?action=access', ossAccess, 'POST'],
];

function request(path: string, method = 'GET', target?: string) {
  const headers: Record<string, string> = { authorization: 'Bearer synthetic-token' };
  if (target) Object.assign(headers, simulationFixture, { 'X-Colliers-Impersonate-User': target });
  return new NextRequest('https://synthetic.invalid/api' + path, {
    headers,
    method,
    ...(method === 'POST' && { body: JSON.stringify({ file_name: 'synthetic.pdf' }) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-publishable-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-service-key');
  vi.stubEnv('NEW_OSS_AK', 'synthetic-access-key');
  vi.stubEnv('NEW_OSS_SK', 'synthetic-secret');
});
afterEach(() => vi.unstubAllEnvs());

function expectNoBusinessReads() {
  expect(fixture.authority).toHaveBeenCalledWith('unified_permission_context', 'synthetic-token');
  expect(fixture.businessRead).not.toHaveBeenCalled();
  expect(fixture.listUsers).not.toHaveBeenCalled();
  expect(fixture.listObjects).not.toHaveBeenCalled();
  expect(fixture.signObject).not.toHaveBeenCalled();
}

describe.each(['viewer', 'editor'] satisfies UserRole[])('business_read disabled for %s', role => {
  beforeEach(() => {
    fixture.role = role;
    fixture.deniedRole = role;
  });

  it.each(reads.map(([path, handler, method]) => ({ path, handler, method })))(
    'returns 403 and no records from $path', async ({ path, handler, method }) => {
      const response = await handler(request(path, method));
      expect(response.status).toBe(403);
      const body = await response.json();
      for (const field of ['payload', 'submissions', 'records', 'members', 'brokers', 'data', 'url']) {
        expect(body).not.toHaveProperty(field);
      }
      expectNoBusinessReads();
    },
  );

  it('reports denied team access without querying team data', async () => {
    const response = await teamSubmissions(request('/lease-submission/team-submissions?access=1'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ canViewTeamSubmissions: false });
    expectNoBusinessReads();
  });

  it('applies the simulated role permission to team data and quarterly submission provenance', async () => {
    fixture.role = 'admin';
    for (const [path, handler] of [
      ['/lease-submission/team-submissions', teamSubmissions],
      ['/update/preview-provenance?year=2026&quarter=4', provenance],
    ] as const) {
      const result = await handler(request(path, 'GET', simulatedEmployee));
      expect(fixture.authority).toHaveBeenCalledWith('impersonation_target_v1', 'synthetic-token');
      expect(result.status).toBe(403);
      expect(await result.json()).toEqual(expect.objectContaining({ error: expect.any(String) }));
      expectNoBusinessReads();
    }
  });
});
