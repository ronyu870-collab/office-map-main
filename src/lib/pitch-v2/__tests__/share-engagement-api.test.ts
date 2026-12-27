// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as telemetry } from '@/src/app/api/intelligence/pitch/shared/[shareId]/telemetry/route';
import { POST as booking } from '@/src/app/api/intelligence/pitch/shared/[shareId]/tour-request/route';
import { GET as insights } from '@/src/app/api/intelligence/pitch/v2/projects/route';

const mock = vi.hoisted(() => ({ rpc: vi.fn(), verify: vi.fn() }));
vi.mock('@/src/lib/pitch-shared/workspace/share-access', () => ({ accessShare: async () => ({ status: 'ready' }) }));
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/pitch-shared/data/store', async importOriginal => ({
  ...await importOriginal<typeof import('@/src/lib/pitch-shared/data/store')>(),
  pitchDependencies: () => ({ client: { rpc: mock.rpc } }),
  authorizePitch: async (request: Request) => {
    if (!mock.verify(request)) throw new Error('QUERY_UNAUTHENTICATED');
    return { client: { rpc: mock.rpc }, identity: { actorId: id, sessionId: visitId }, signal: request.signal };
  },
}));
vi.mock('../http', () => ({
  pitchJson: (data: unknown, status = 200) => Response.json(data, { status }),
  withPitchRequest: vi.fn(),
}));

const id = '12345678-abcd-4123-8123-123456789abc';
const visitId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const context = (shareId = id) => ({ params: Promise.resolve({ shareId }) });
const base = 'https://pitch.example/api/intelligence/pitch/';
const pulse = { visitId, requestId: id, page: 2, seconds: 16 };
const tour = { requestId: visitId, buildings: ['正大中心', '财富金融中心'], slot: 'weekday-afternoon', name: '陈女士', company: '春和咨询', contact: '13812345678' };
const send = (path: string, body: unknown, headers = {}) => new Request(base + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const respond = (code?: string, data = null as unknown) => ({ abortSignal: vi.fn().mockResolvedValue({
  data, error: code ? { code } : null,
}) });

beforeEach(() => {
  vi.stubEnv('PITCH_STUDIO_ENABLED', 'true');
  vi.stubEnv('PITCH_STUDIO_V2_ENABLED', 'true');
  mock.rpc.mockReset().mockReturnValue(respond()); mock.verify.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

it('匿名心跳严格检查 UUID、页码、秒数、来源和请求大小，失败写入交给数据库判定', async () => {
  const call = (body: unknown, share = id, headers = {}) => telemetry(send('shared/id/telemetry', body, headers), context(share));
  expect((await call(pulse, 'invalid')).status).toBe(404);
  expect((await call(pulse, id, { Origin: 'https://unrelated.example' })).status).toBe(403);
  expect((await call(pulse, id, { 'Content-Type': 'text/plain' })).status).toBe(415);
  expect((await call({ ...pulse, extra: 'x'.repeat(2049) })).status).toBe(413);
  for (const invalid of [{ seconds: -1 }, { seconds: 3601 }, { seconds: 1.5 }, { page: 0 }, { page: 51 }, { speakerNotes: 'secret' }]) {
    expect((await call({ ...pulse, ...invalid })).status).toBe(400);
  }
  expect(mock.rpc).not.toHaveBeenCalled();
  expect((await call({ ...pulse, seconds: 0 }, id.toUpperCase())).status).toBe(204);
  expect(mock.rpc).toHaveBeenCalledWith('pitch_v2_share_telemetry', { p_share: id, p_visit: visitId, p_request: id, p_page: 2, p_seconds: 0 });
  mock.rpc.mockReturnValueOnce(respond('P0002')).mockReturnValueOnce(respond('22023')).mockReturnValueOnce(respond('PGRST202'));
  expect((await call(pulse)).status).toBe(404);
  expect((await call(pulse)).status).toBe(400);
  expect((await call(pulse)).status).toBe(503);
});

it('带看仅接受允许的输入，重试复用请求 ID 并区分开关、过期和幂等冲突', async () => {
  const call = (body: unknown) => booking(send('shared/id/tour-request', body), context());
  for (const invalid of [{ buildings: [] }, { buildings: ['A', 'A'] }, { buildings: ['A', 'B', 'C'] },
    { slot: 'all day' }, { name: ' ' }, { name: '陈\n女士' }, { contact: 'x'.repeat(121) }, { requestId: 'xxx' }]) {
    expect((await call({ ...tour, ...invalid })).status).toBe(400);
  }
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockReturnValueOnce(respond('42501')).mockReturnValueOnce(respond('P0002')).mockReturnValueOnce(respond('22023'));
  expect((await call(tour)).status).toBe(403);
  expect((await call(tour)).status).toBe(404);
  expect((await call(tour)).status).toBe(400);
  expect((await call(tour)).status).toBe(204);
  expect((await call(tour)).status).toBe(204);
  expect(mock.rpc.mock.calls[3]).toEqual(mock.rpc.mock.calls[4]);
  expect(mock.rpc.mock.calls[4][1]).toEqual({ p_share: id, p_request: visitId, p_buildings: tour.buildings,
    p_slot: tour.slot, p_company: tour.company, p_name: tour.name, p_contact: tour.contact });
  mock.rpc.mockReturnValueOnce(respond('23505'));
  expect((await call({ ...tour, slot: 'flexible' })).status).toBe(409);
});

it('顾问洞察需要身份和数据库权限，查询边界先于 RPC', async () => {
  const url = base + `v2/projects?action=share_v2_insights&projectId=${id}&revision=3`;
  expect((await insights(new Request(url))).status).toBe(401);
  mock.verify.mockReturnValue(true);
  expect((await insights(new Request(url + '&shareId=invalid'))).status).toBe(400);
  expect((await insights(new Request(url + '&offset=1000001'))).status).toBe(400);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockReturnValueOnce(respond('42501'));
  expect((await insights(new Request(url))).status).toBe(403);
  const result = { activeLink: null, tourCount: 1, tours: [{ ...tour, shareId: id, createdAt: '2026-12-07T00:00:00+00:00' }] };
  mock.rpc.mockReturnValueOnce(respond(undefined, result));
  const response = await insights(new Request(url + '&offset=2'));
  expect(await response.json()).toEqual(result);
  expect(mock.rpc).toHaveBeenLastCalledWith('pitch_v2_share_insights', {
    p_actor: id, p_session: visitId, p_project: id, p_revision: 3, p_share: null, p_offset: 2,
  });
});

it('两个公开入口都把数据库频率及停留限额映射为 429，响应不含统计或联系信息', async () => {
  mock.rpc.mockReturnValue(respond('PT429'));
  for (const response of [
    await telemetry(send('shared/id/telemetry', pulse), context()),
    await booking(send('shared/id/tour-request', tour), context()),
  ]) {
    expect(response.status).toBe(429);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('');
  }
});

it('模拟标识不完整或缺登录时禁止公开分享写入', async () => {
  const headers = { 'x-colliers-impersonate-user': visitId };
  expect((await telemetry(send('shared/id/telemetry',pulse,headers),context())).status).toBe(403);
  expect((await booking(send('shared/id/tour-request',tour,headers),context())).status).toBe(403);
  expect(mock.rpc).not.toHaveBeenCalled();
});
