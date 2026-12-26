// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, PATCH, POST } from './route';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc }) }));

beforeEach(() => { rpc.mockReset(); });
it('keeps the per-building destinations returned by the personal inbox', async () => {
  const id = randomUUID();
  const target_href = `/update?buildingId=${id}&kind=stock`;
  const quarter_buildings = [{ id, name: '朝阳商务楼', target_href }];
  rpc.mockResolvedValueOnce({ data: { unreadCount: 1, notifications: [{
    id: randomUUID(), title: '季度填报已开放', category: 'quarter_open', summary: '名下还有 1 栋楼宇待提交',
    is_read: false, read_at: null, created_at: '2026-12-16T00:00:00Z', target_href, quarter_buildings,
  }] } });
  const response = await GET(new Request('https://example.test/api/notifications', {
    headers: { authorization: 'Bearer fixture' },
  }));
  expect(response.status).toBe(200);
  expect((await response.json()).notifications[0]).toMatchObject({ quarter_buildings });
});

const target = randomUUID();
const session = randomUUID();
const simulation = { [IMPERSONATION_REQUEST_HEADER]: target, [IMPERSONATION_SESSION_HEADER]: session };
function request(headers: Record<string, string>) {
  return new Request('https://example.test/api/notifications', { headers: { authorization: 'Bearer fixture', ...headers } });
}

it('reads a validated simulation only via its two-header stable GET, preserving the full count and link', async () => {
  const data = { unreadCount: 102, notifications: [{
    category: 'lease_transfer_mention', id: randomUUID(), title: '收到提及', summary: '旧帖',
    target_href: '/?message=8', is_read: false, read_at: null, created_at: '2026-12-15T06:00:00Z',
  }] };
  const setHeader = vi.fn().mockReturnThis();
  rpc.mockReturnValue({ data, setHeader });
  const result = await GET(request(simulation));
  expect(result.status).toBe(200);
  expect(result.headers.get('Cache-Control')).toContain('no-store');
  expect(await result.json()).toEqual(data);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('impersonation_user_inbox_v1', {}, { get: true });
  expect(setHeader.mock.calls).toEqual([[IMPERSONATION_REQUEST_HEADER, target], [IMPERSONATION_SESSION_HEADER, session]]);
});

it('rejects receipts and incomplete simulation headers before querying', async () => {
  for (const route of [PATCH, POST]) expect((await route(request(simulation))).status).toBe(403);
  for (const header of Object.keys(simulation)) expect((await GET(request({ [header]: target }))).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

it('fails closed on a rejected preview without a personal inbox retry', async () => {
  rpc.mockReturnValue({ setHeader: vi.fn().mockReturnThis(), error: { code: '42501' } });
  expect((await GET(request(simulation))).status).toBe(403);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('impersonation_user_inbox_v1', {}, { get: true });
});
