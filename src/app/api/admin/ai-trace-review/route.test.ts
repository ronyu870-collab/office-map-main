// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { permissionFixture } from '@/src/lib/permissions/testing';
import { GET, PATCH } from './route';
import { requestFor } from '@/src/features/colliers-ai/server/testFixture';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/src/lib/system-config/service', () => ({ configClient: () => ({ rpc }) }));
const url = '/api/admin/ai-trace-review';
afterEach(() => { rpc.mockReset(); vi.unstubAllEnvs(); });

it.each(['editor', 'viewer'] as const)('拒绝 %s 读写复盘，且不读取任何业务记录', async role => {
  rpc.mockResolvedValue({ data: permissionFixture(role, true) });
  expect((await GET(requestFor(url))).status).toBe(403);
  expect((await PATCH(requestFor(url, {}, { method: 'PATCH' }))).status).toBe(403);
  expect(rpc.mock.calls).toEqual([['unified_permission_context'], ['unified_permission_context']]);
});
it('拒绝模拟、跨站、越权字段与错误标签', async () => {
  const request = requestFor(url);
  request.headers.set('x-colliers-impersonate-user', 'other');
  expect((await GET(request)).status).toBe(403);
  expect((await PATCH(request)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ data: permissionFixture() });
  const cross = requestFor(url);
  cross.headers.set('origin', 'https://other.test');
  expect((await GET(cross)).status).toBe(403);
  expect((await GET(requestFor(url + '?days=0'))).status).toBe(400);
  expect((await PATCH(requestFor(url, { reviewed_by: 'user' }))).status).toBe(400);
  expect((await GET(requestFor(url + '?tag=unknown'))).status).toBe(400);
});
it.each([undefined, 'configured'])('密钥只返回配置状态 %s', async key => {
  vi.stubEnv('LANGFUSE_PUBLIC_KEY', 'test-public');
  vi.stubEnv('LANGFUSE_SECRET_KEY', key);
  rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({ data: { summary: {}, feedback: [], runs: [] } });
  const response = await GET(requestFor(url));
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ summary: {}, feedback: [], runs: [], jobs: [], job_total: 0, langfuse_configured: Boolean(key) });
});

it('整稿列表可独立翻页，保留当前账号与调用筛选', async () => {
  rpc.mockResolvedValueOnce({ data: permissionFixture() }).mockResolvedValueOnce({
    data: { summary: {}, feedback: [], runs: [], jobs: [], job_total: 7 },
  });
  const actor = 'ec76cf76-ddc2-497f-97c0-cc26e071f109';
  const response = await GET(requestFor(url + '?days=30&run_page=2&job_page=1&actor=' + actor));
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith('admin_ai_trace_review_v1', {
    p_days: 30, p_status: null, p_tag: null, p_run_page: 2, p_job_page: 1, p_feedback_page: 0, p_actor: actor,
  });
  expect(await response.json()).toMatchObject({ jobs: [], job_total: 7 });
});

it('复盘草稿请求让服务端定位反馈所在页，不接受冲突筛选或非法编号', async () => {
  const feedback = '3e80d38e-75b9-4e42-9c68-225723b1b56e';
  rpc.mockResolvedValueOnce({ data: permissionFixture() })
    .mockResolvedValueOnce({ data: { summary: {}, feedback: [{ id: feedback }], feedback_page: 2, runs: [] } })
    .mockResolvedValue({ data: permissionFixture() });
  const response = await GET(requestFor(url + '?feedback_id=' + feedback));
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith('admin_ai_trace_draft_v1', {
    p_feedback_id: feedback, p_actor: null, p_days: 7, p_run_page: 0, p_job_page: 0,
  });
  expect(await response.json()).toMatchObject({ feedback_page: 2 });
  expect((await GET(requestFor(url + '?feedback_id=' + feedback + '&status=pending'))).status).toBe(400);
  expect((await GET(requestFor(url + '?feedback_id=invalid'))).status).toBe(400);
});