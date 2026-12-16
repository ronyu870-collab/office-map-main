// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, PATCH } from '@/src/app/api/system-config/route';
import { DEFAULT_SYSTEM_CONFIG, isExcludedFromTeamView, quarterlyAnomalies, submarketRank } from '../defaults';
import { configUpdateSchema, systemConfigSchema } from '../schema';
import { getSystemConfig, getSystemConfigKey, parseSystemConfig } from '../service';
import { permissionFixture } from '../../permissions/testing';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe('全站配置', () => {
  it('校验六项默认值并与迁移预置逐项对照', () => {
    const sql = readFileSync('supabase/migrations/20261215060000_unified_system_config_and_role_permissions.sql', 'utf8');
    const defaults = systemConfigSchema.parse(DEFAULT_SYSTEM_CONFIG);
    expect(Object.keys(defaults)).toHaveLength(6);
    for (const [key, value] of Object.entries(defaults)) expect(sql).toContain("('" + key + "','" + JSON.stringify(value) + "'::jsonb)");
    expect(submarketRank('GradeA', 'CBD')).toBe(0);
    expect(submarketRank('P', '通州')).toBeLessThan(submarketRank('A', '未分类'));
    expect(submarketRank('BP', '上地')).toBe(2);
  });
  it.each([-1, 1])('按正负两个方向判断租金和空置率变化 %s', sign => {
    expect(quarterlyAnomalies(sign * 15, sign * 10)).toEqual({ rent: true, vacancy: true });
    expect(quarterlyAnomalies(sign * 14.99, sign * 9.99)).toEqual({ rent: false, vacancy: false });
  });
  it.each([NaN, Infinity, -1, 0, 101, '15', null])('拒绝非法阈值 %s', value => {
    const limits = { ...DEFAULT_SYSTEM_CONFIG.anomaly_thresholds, rent_qoq_pct: value };
    expect(configUpdateSchema.safeParse({ key: 'anomaly_thresholds', value: limits }).success).toBe(false);
    expect(parseSystemConfig([{ key: 'anomaly_thresholds', value: limits, schema_version: 1 }]).anomaly_thresholds.rent_qoq_pct).toBe(15);
  });
  it('名单优先匹配账号，旧记录可通过显示名排除', () => {
    const id = crypto.randomUUID();
    const exclusions = { user_ids: [id], display_names: ['测试账号'] };
    expect(isExcludedFromTeamView('改名', id, exclusions)).toBe(true);
    expect(isExcludedFromTeamView(' 测试账号 ', null, exclusions)).toBe(true);
    expect(isExcludedFromTeamView('Demo User', id, { ...exclusions, user_ids: [] })).toBe(false);
    expect(isExcludedFromTeamView('王楚涵')).toBe(true);
  });
  it('同一请求只读取一次，未知版本逐项兜底', async () => {
    const select = vi.fn().mockResolvedValue({ data: [{ key: 'module_flags', value: {}, schema_version: 2 }] });
    const client = { from: () => ({ select }) } as unknown as Parameters<typeof getSystemConfig>[0];
    expect(await getSystemConfig(client)).toEqual(DEFAULT_SYSTEM_CONFIG);
    expect(await getSystemConfigKey('module_flags', client)).toEqual(DEFAULT_SYSTEM_CONFIG.module_flags);
    expect(select).toHaveBeenCalledOnce();
  });
  it('实际 GET/PATCH 只允许真实管理员向 RLS 客户端提交完整的合法项', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://isolated.example.invalid');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic');
    let context = permissionFixture('editor');
    context.config.module_flags.ai_entry = 'role_based';
    const writes: unknown[] = [];
    const input = { key: 'module_flags', value: { ...DEFAULT_SYSTEM_CONFIG.module_flags, ai_entry: 'role_based' } };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).includes('unified_permission_context')) return Response.json(context);
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer verified');
      if (init.method === 'POST') {
        writes.push(JSON.parse(String(init.body)));
        return Response.json({ ...input, schema_version: 1 });
      }
      return Response.json([{ ...input, schema_version: 1 }]);
    }));
    const req = (value: unknown = input, simulated = false) => new Request('https://app.invalid/api/system-config', {
      method: 'PATCH', headers: { authorization: 'Bearer verified', ...(simulated && { 'x-colliers-impersonate-user': 'self' }) },
      body: JSON.stringify(value) });
    expect((await GET(new Request('https://app.invalid'))).status).toBe(401);
    expect(await (await GET(req())).json()).toMatchObject({ config: { module_flags: input.value } });
    expect((await PATCH(req())).status).toBe(403);
    context = permissionFixture();
    expect((await PATCH(req(input, true))).status).toBe(403);
    expect((await PATCH(req({ ...input, value: { ...input.value, actors: [] } }))).status).toBe(400);
    expect((await PATCH(req())).status).toBe(200);
    expect(writes).toEqual([{ ...input, schema_version: 1 }]);
  });
});

it('updates the two editor AI controls together using the operator session without personal grants', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://isolated.example.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic');
  const context = permissionFixture();
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (String(url).includes('unified_permission_context')) return Response.json(context);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer verified');
    const batch = JSON.parse(String(init.body));
    writes.push(batch);
    return Response.json(batch);
  }));
  const result = await PATCH(new Request('https://app.invalid/api/system-config', {
    method: 'PATCH', headers: { authorization: 'Bearer verified' }, body: JSON.stringify({ editorAi: true }),
  }));
  expect(result.status).toBe(200);
  expect(writes).toMatchObject([[
    { key: 'role_ai_policy', value: { viewer: { ai_chat: false }, editor: { ai_chat: true }, admin: { ai_chat: true } } },
    { key: 'module_flags', value: { ai_entry: 'role_based' } },
  ]]);
  const update = (body: unknown) => PATCH(new Request('https://app.invalid/api/system-config', {
    method: 'PATCH', headers: { authorization: 'Bearer verified' }, body: JSON.stringify(body),
  }));
  expect((await update({ editorPage: 'lease_expiry', enabled: true })).status).toBe(200);
  expect(writes[1]).toMatchObject([
    { key: 'role_ai_policy', value: { viewer: { lease_expiry: false }, editor: { lease_expiry: true } } },
    { key: 'module_flags', value: { lease_expiry: 'role_based' } },
  ]);
  expect((await update({ editorPage: 'manage', enabled: true })).status).toBe(400);
  context.config.module_flags.lease_expiry = 'off';
  expect((await update({ editorPage: 'lease_expiry', enabled: true })).status).toBe(409);
  context.config.module_flags.building_photo_previews = 'admin_only';
  expect((await update({ editorPage: 'building_photo_previews', enabled: true })).status).toBe(409);
  expect(writes).toHaveLength(2);
});
