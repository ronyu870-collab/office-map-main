// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const database = vi.hoisted(() => ({ connect: vi.fn(), rpc: vi.fn(), abort: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: database.connect }));

const shareId = '12345678-1111-4111-8111-111111111111';
const requestId = '12345678-1111-4111-8111-111111111112';
const assignee = '12345678-1111-4111-8111-111111111113';
const timestamp = '2026-12-15T13:00:00Z';
const snapshot = { canAssign: false, shares: [], bookings: [], advisors: [] };
const url = 'http://localhost/api/intelligence/pitch/v2/shares';

function request(body?: unknown, headers: HeadersInit = { authorization: 'Bearer editor-token' }) {
  return new Request(url, {
    headers, method: body === undefined ? 'GET' : 'POST', ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  database.connect.mockReturnValue({ rpc: database.rpc });
  database.rpc.mockReturnValue({ abortSignal: database.abort });
});

describe('share management API', () => {
  it('requires the actual account and sends list reads through its JWT', async () => {
    expect((await GET(request(undefined, {}))).status).toBe(401);
    expect((await GET(request(undefined, { authorization: 'Bearer editor-token', 'x-colliers-impersonate-user': assignee }))).status).toBe(403);
    expect(database.connect).not.toHaveBeenCalled();
    database.abort.mockResolvedValue({ data: snapshot, error: null });
    const result = await GET(request());
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(await result.json()).toEqual(snapshot);
    expect(database.connect).toHaveBeenCalledWith('editor-token');
    expect(database.rpc).toHaveBeenCalledWith('pitch_v2_share_management_list_v1');
  });

  it('validates the write and invokes the audited revocation RPC', async () => {
    expect((await POST(request({ action: 'revoke', shareId: 'bad' }))).status).toBe(400);
    expect(database.rpc).not.toHaveBeenCalled();
    database.abort.mockResolvedValue({ data: { id: shareId, revokedAt: timestamp }, error: null });
    expect((await POST(request({ action: 'revoke', shareId, reason: '  分享已结束  ' }))).status).toBe(200);
    expect(database.rpc).toHaveBeenCalledWith('pitch_v2_share_revoke_v1', { p_share_id: shareId, p_reason: '分享已结束' });
  });

  it('preserves omitted fields and distinguishes clearing a note from changing a status', async () => {
    const data = { id: requestId, assignedTo: assignee, assigneeName: '顾问', followUpStatus: 'scheduled', followUpNote: null, updatedAt: timestamp };
    database.abort.mockResolvedValue({ data, error: null });
    expect(await (await POST(request({ action: 'update_booking', requestId, followUpStatus: 'scheduled' }))).json()).toEqual(data);
    expect(database.rpc).toHaveBeenLastCalledWith('pitch_v2_tour_request_update_v1', { p_request_id: requestId, p_follow_up_status: 'scheduled' });
    await POST(request({ action: 'update_booking', requestId, followUpStatus: 'scheduled', assignedTo: assignee, followUpNote: ' ' }));
    expect(database.rpc).toHaveBeenLastCalledWith('pitch_v2_tour_request_update_v1', {
      p_request_id: requestId, p_follow_up_status: 'scheduled', p_assigned_to: assignee, p_follow_up_note: '',
    });
    expect((await POST(request({ action: 'update_booking', requestId, followUpStatus: 'done' }))).status).toBe(400);
  });

  it('returns scoped 404 and 403 errors without returning SQL details', async () => {
    database.abort.mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'PITCH_SHARE_MANAGEMENT_NOT_FOUND' } });
    const result = await POST(request({ action: 'revoke', shareId }));
    expect(result.status).toBe(404);
    expect(await result.json()).toEqual({ error: '这条记录已不可用，请刷新列表。' });
    database.abort.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'private policy' } });
    expect((await GET(request())).status).toBe(403);
  });
});
