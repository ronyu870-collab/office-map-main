import type { SupabaseClient } from '@supabase/supabase-js';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_PLAN, type DevPlan } from './model';
import { handleDevPlanRequest } from './server';

vi.mock('server-only', () => ({}));

const id = '11111111-1111-4111-8111-111111111111';
const imageId = '22222222-2222-4222-8222-222222222222';
const revision = '2026-12-11T02:30:00+00:00';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYvcAAAAASUVORK5CYII=', 'base64');
const image = { id: imageId, file_name: '../../侧栏.png', caption: '参考布局', mime_type: 'image/png' as const, size_bytes: png.length, sort_order: 1 };

function request(method: string, body?: object, token = 'fixture', extra: Record<string, string> = {}) {
  return new Request('http://localhost/api/admin/dev-plans', {
    method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function fixture(role = 'admin', expired = false) {
  let plan: DevPlan = {
    ...EMPTY_PLAN, id, plan_code: 'DEV-001', source_issue_id: null,
    title: '../导航 / 方案', prompt_body: '执行真实正文', notes: '验收记录', created_at: revision, updated_at: revision, images: [],
  };
  const rpc = vi.fn(async (_name: string, args: { p_action: string; p_input: Record<string, unknown> }) => {
    const input = args.p_input;
    if (args.p_action === 'patch') plan = { ...plan, ...input };
    if (args.p_action === 'convert') plan = { ...plan, source_issue_id: input.source_issue_id as string, status: 'draft' };
    if (args.p_action === 'complete') plan = { ...plan, images: [image] };
    if (args.p_action === 'order') plan = { ...plan, images: [{ ...image, caption: '新图注' }] };
    if (args.p_action === 'delete_image') plan = { ...plan, images: [] };
    return { data: args.p_action === 'cleanup' ? [] : args.p_action === 'reserve' ? { id: imageId, storage_path: 'private/object' } : { id, created: true, removed_paths: ['private/object'] }, error: null };
  });
  const signed = vi.fn(async () => ({ data: { path: 'private/object', token: 'fixture-upload-token' }, error: null }));
  const remove = vi.fn(async () => ({ data: [], error: null }));
  const makeClient = () => ({
    auth: { getUser: async () => expired
      ? { data: { user: null }, error: { status: 401 } }
      : { data: { user: { id } }, error: null } },
    from(table: string) {
      const current = table === 'user_roles' ? { role, session_id: 'active' } : table === 'admin_dev_plan_images'
        ? { ...image, storage_path: 'private/object', uploaded_at: plan.images.length ? revision : null } : plan;
      const query = {
        select: () => query, eq: () => query, not: () => query, order: () => query, range: () => query,
        maybeSingle: () => query, returns: async () => ({ data: current, error: null }),
        then: (resolve: (result: object) => unknown) => Promise.resolve({ data: current, error: null }).then(resolve),
      };
      return query;
    },
    rpc,
    storage: { from: () => ({
      createSignedUploadUrl: signed,
      download: async () => ({ data: new Blob([png]), error: null }),
      remove,
    }) },
  }) as unknown as SupabaseClient;
  return { makeClient, rpc, signed, remove };
}

describe('development plan API', () => {
  it.each([['GET', []], ['POST', []], ['PATCH', [id]], ['DELETE', [id]], ['POST', [id, 'images']], ['GET', [id, 'images', imageId]], ['POST', [id, 'export']]] as const)
    ('rejects missing auth, simulated admins and viewers for %s %j', async (method, segments) => {
      const { makeClient, rpc } = fixture('viewer');
      const path = [...segments];
      expect((await handleDevPlanRequest(request(method, undefined, ''), path, makeClient)).status).toBe(401);
      expect((await handleDevPlanRequest(request(method, undefined, 'fixture', { 'x-colliers-impersonate-user': id }), path, makeClient)).status).toBe(403);
      expect((await handleDevPlanRequest(request(method), path, makeClient)).status).toBe(403);
      expect(rpc).not.toHaveBeenCalled();
    });

  it('creates and edits a plan, converts a feedback ID, sorts and deletes a verified attachment', async () => {
    const { makeClient, rpc, signed, remove } = fixture();
    const call = (method: string, path: string[], body?: object) => handleDevPlanRequest(request(method, body), path, makeClient);
    expect((await call('POST', [], { id, title: '新计划' })).status).toBe(201);
    const patched = await (await call('PATCH', [id], { status: 'in_progress', updated_at: revision })).json();
    expect(patched).toMatchObject({ status: 'in_progress', prompt_body: '执行真实正文' });
    expect(rpc).toHaveBeenCalledWith('admin_dev_plan_action', expect.objectContaining({ p_action: 'patch', p_input: { status: 'in_progress', updated_at: revision } }));
    const converted = await (await call('POST', [], { source_issue_id: imageId })).json();
    expect(converted).toMatchObject({ source_issue_id: imageId, status: 'draft' });

    const reserved = await (await call('POST', [id, 'images'], { file_name: image.file_name, mime_type: image.mime_type, size_bytes: png.length })).json();
    expect(reserved).toMatchObject({ id: imageId, token: 'fixture-upload-token' });
    expect(signed).toHaveBeenCalledWith('private/object');
    const completed = await (await call('POST', [id, 'images', imageId])).json();
    expect(completed.images).toHaveLength(1);
    expect(Buffer.from(await (await call('GET', [id, 'images', imageId])).arrayBuffer()).equals(png)).toBe(true);
    const ordered = await (await call('PATCH', [id, 'images'], { updated_at: revision, images: [{ id: imageId, caption: '新图注' }] })).json();
    expect(ordered.images[0].caption).toBe('新图注');

    const exported = await call('POST', [id, 'export']);
    expect(exported.headers.get('Content-Type')).toBe('application/zip');
    const zip = await JSZip.loadAsync(await exported.arrayBuffer());
    const markdownName = Object.keys(zip.files).find(name => name.endsWith('.md'));
    expect(markdownName).toBe('DEV-001-导航-方案.md');
    const markdown = await zip.file(markdownName!)?.async('string');
    expect(markdown).toContain('![图 1：新图注](./images/01-侧栏.png)');
    expect(markdown).toContain('执行真实正文');
    expect(markdown).toContain('验收记录');
    expect(Buffer.from((await zip.file('images/01-侧栏.png')?.async('uint8array'))!).equals(png)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('admin_dev_plan_action', expect.objectContaining({ p_action: 'export', p_actor: id }));

    expect((await (await call('DELETE', [id, 'images', imageId])).json()).images).toEqual([]);
    expect(remove).toHaveBeenCalledWith(['private/object']);
    const standalone = await call('POST', [id, 'export']);
    expect(standalone.headers.get('Content-Type')).toContain('text/markdown');
    expect(await standalone.text()).toContain('执行真实正文');
    expect((await call('DELETE', [id])).status).toBe(204);
  });
});

it.each([
  ['DELETE', [id], 'delete'],
  ['DELETE', [id, 'images', imageId], 'delete_image'],
  ['POST', [id, 'images', imageId], 'complete'],
] as const)('开发计划 %s %j 需要原版本号，冲突时不清理原件', async (method, path, action) => {
  const { makeClient, rpc, remove } = fixture();
  const client = makeClient();
  const guarded = vi.fn().mockResolvedValue({ data: null, error: { code: '40001' } });
  client.rpc = guarded;
  const res = await handleDevPlanRequest(request(method, { updated_at: revision }), [...path], () => client);
  expect(res.status).toBe(409);
  expect(guarded).toHaveBeenCalledExactlyOnceWith('admin_dev_plan_versioned_action',
    expect.objectContaining({ p_plan: id, p_actor: id, p_action: action, p_expected_updated_at: revision }));
  expect(rpc).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it.each([
  ['DELETE', [id], 'delete'],
  ['DELETE', [id, 'images', imageId], 'delete_image'],
  ['POST', [id, 'images', imageId], 'complete'],
] as const)('兼容旧版 %s %j 的空流，不跳过原版本冲突校验', async (method, path, action) => {
  const { makeClient, remove } = fixture();
  const client = makeClient();
  const guarded = vi.fn().mockResolvedValue({ data: null, error: { code: '40001' } });
  client.rpc = guarded;
  const send = (body: string) => handleDevPlanRequest(new Request(request(method), {body}), [...path], () => client);
  for (const bad of [' ', 'null', '{}', '{"updated_at":']) {
    expect((await send(bad)).status).toBe(400);
  }
  expect(guarded).not.toHaveBeenCalled();
  expect((await send('')).status).toBe(409);
  expect(guarded).toHaveBeenCalledExactlyOnceWith('admin_dev_plan_versioned_action',
    expect.objectContaining({ p_plan: id, p_actor: id, p_action: action, p_expected_updated_at: revision }));
  expect(remove).not.toHaveBeenCalled();
});

it.each([
  ['editor',false,403], ['admin',true,401], ['admin',false,204],
] as const)('开发计划旧版空流和新版修订请求保留相同的 %s 权限，失效 %s', async (role, expired, status) => {
  for (const body of ['',JSON.stringify({updated_at:revision})]) {
    const {makeClient,rpc,remove} = fixture(role,expired);
    const response = await handleDevPlanRequest(new Request(request('DELETE'),{body}),[id],makeClient);
    expect(response.status).toBe(status);
    if (status === 204) {
      expect(rpc).toHaveBeenCalledWith('admin_dev_plan_versioned_action',
        expect.objectContaining({p_plan:id,p_actor:id,p_expected_updated_at:revision}));
    } else {
      expect(rpc).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    }
  }
});
