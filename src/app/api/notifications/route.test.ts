// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { GET } from './route';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc }) }));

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
