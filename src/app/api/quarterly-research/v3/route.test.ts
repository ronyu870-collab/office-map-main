// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { quarterlyHeaders } from '@/src/lib/quarterly-research/dynamicPublications';
import { LATEST_RESEARCH_EDITION } from '@/src/config/quarterlyResearch';
import * as report from './route';
import * as history from './history/route';

const calls = vi.hoisted(() => ({
  files: [] as string[], tables: [] as string[], failFile: false, revoked: false,
}));

vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    async readFile(path: string, encoding: BufferEncoding) {
      calls.files.push(path);
      if (calls.failFile) throw new Error('private-path-should-not-leak');
      return real.readFile(path, encoding);
    },
  };
});

// 只替换外部服务。身份解析、强制改密、权限上下文、发布状态与两期原件均走实际实现。
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options: { accessToken?: () => Promise<string> }) => ({
    auth: {
      getUser: async (id: string) => id === 'expired'
        ? { data: { user: null }, error: { status: 401 } }
        : { data: { user: { id, app_metadata: { must_change_password: id === 'reset' } } }, error: null },
    },
    from: (table: string) => {
      calls.tables.push(table);
      if (table === 'user_roles') {
        return { select: () => ({ eq: (_: string, id: string) => ({
          maybeSingle: async () => ({
            data: {
              user_id: id, role: ['viewer', 'editor', 'unknown'].includes(id) ? id : 'admin',
              is_offboarded: id === 'offboarded', session_id: id === 'revoked' ? null : 'session',
            },
            error: null,
          }),
        }) }) };
      }
      if (table !== 'buildings' && table !== 'lease_building_name_map') throw new Error('意外的表读取');
      return {
        select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; },
        range: async () => ({ data: [], error: null }),
      };
    },
    rpc: async (name: string) => {
      if (name !== 'unified_permission_context') throw new Error('意外的权限请求');
      const id = await options.accessToken?.();
      if (!id || id === 'absent') return { data: null, error: null };
      if (id === 'failure') return { data: null, error: new Error('权限服务不可用') };
      const policy = structuredClone(DEFAULT_SYSTEM_CONFIG.role_ai_policy);
      if (id === 'invalid-policy') policy.admin.business_read = false;
      return {
        data: {
          role: id === 'mismatch' ? 'editor' : 'admin', active: id !== 'inactive' && !calls.revoked,
          aiPaused: false, budgetExhausted: false,
          config: { module_flags: DEFAULT_SYSTEM_CONFIG.module_flags, role_ai_policy: policy },
        },
        error: null,
      };
    },
  }),
}));

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-public');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-service');
  calls.files.length = 0;
  calls.tables.length = 0;
  calls.failFile = false;
  calls.revoked = false;
});
afterEach(() => vi.unstubAllEnvs());

function request(path: string, method: string, id: string | null = 'admin', query = '', target?: string) {
  const headers = new Headers();
  if (id) headers.set('Authorization', 'Bearer ' + id);
  if (target) headers.set('X-Colliers-Impersonate-User', target);
  return new NextRequest('https://synthetic.invalid/api/quarterly-research/v3' + path + query, { method, headers });
}

function checkHeaders(response: Response) {
  for (const [key, value] of Object.entries(quarterlyHeaders)) expect(response.headers.get(key)).toBe(value);
}

describe.each([
  { name: '正式季报', path: '', route: report },
  { name: '历史示意', path: '/history', route: history },
])('$name 的只读权限与隔离', ({ path, route }) => {
  it('只提供 GET 和 HEAD，强制按请求鉴权', () => {
    expect(Object.keys(route).sort()).toEqual(['GET', 'HEAD', 'dynamic', 'runtime']);
    expect(route.dynamic).toBe('force-dynamic');
    expect(route.runtime).toBe('nodejs');
  });

  it.each(['GET', 'HEAD'] as const)('%s 拒绝匿名、普通账号、强制改密、停用、模拟及权限失效', async method => {
    for (const [id, status, target] of [
      [null, 401], ['expired', 401], ['viewer', 403], ['editor', 403], ['unknown', 403],
      ['reset', 403], ['revoked', 403], ['offboarded', 403], ['inactive', 403], ['absent', 403],
      ['mismatch', 403], ['invalid-policy', 503], ['admin', 403, 'viewer'], ['admin', 403, 'another-admin'],
      ['editor', 403, 'admin'], ['failure', 503],
    ] as const) {
      const res = await route[method](request(path, method, id, '?edition=2026Q3&preview=1', target));
      expect(res.status, String(id) + '/' + target).toBe(status);
      checkHeaders(res);
      if (method === 'HEAD') expect(await res.text()).toBe('');
      else expect(await res.json()).not.toHaveProperty('payload');
    }
    expect(calls.files).toEqual([]);
    expect(calls.tables.every(table => table === 'user_roles')).toBe(true);
  });

  it.each(['GET', 'HEAD'] as const)('%s 拒绝空期次、格式错误、动态期次、重复参数和路径片段', async method => {
    for (const query of [
      '?edition=', '?edition=%20', '?edition=2026q3', '?edition=2026Q4', '?edition=2026FY',
      '?edition=2025Q4', '?edition=..%2F2026Q3', '?edition=2026Q3&edition=2026Q2',
    ]) {
      const response = await route[method](request(path, method, 'admin', query));
      expect([400, 404]).toContain(response.status);
      checkHeaders(response);
      if (method === 'HEAD') expect(await response.text()).toBe('');
      else expect(await response.json()).not.toHaveProperty('payload');
    }
    expect(calls.files).toHaveLength(0);
  });

  it.each(['2026Q2', '2026Q3'])('管理员本人可以读取 %s，HEAD 不加载报告，GET 只返回对应数据', async edition => {
    const query = '?edition=' + edition + '&dataset=history&preview=1';
    const head = await route.HEAD(request(path, 'HEAD', 'admin', query));
    expect(head.status).toBe(204);
    expect(await head.text()).toBe('');
    checkHeaders(head);
    expect(calls.files).toHaveLength(0);
    const response = await route.GET(request(path, 'GET', 'admin', query));
    expect(response.status).toBe(200);
    checkHeaders(response);
    const { payload } = await response.json();
    expect(payload.edition).toBe(edition);
    expect(calls.tables).not.toContain('quarterly_research_publications');
    if (!path) {
      expect(payload.submarketLevels).toHaveLength(8);
      expect(payload.cityComparison.current.supply).toBe(edition === '2026Q3' ? 56.9 : null);
      expect(JSON.stringify(payload)).not.toMatch(/history|illustrative|shares_?[ab]|citySeries|submarketSeries/i);
      expect(calls.files.some(file => file.endsWith('/demo.js'))).toBe(false);
      expect(calls.tables).toContain('buildings');
    } else {
      expect(payload.illustrative.periods).toHaveLength(29);
      expect(payload.reported.periods.at(-1)).toBe(edition);
      expect(payload).not.toHaveProperty('forecast');
      expect(payload).not.toHaveProperty('projects');
      expect(calls.files.some(file => file.endsWith('/demo.js'))).toBe(true);
      expect(calls.tables).not.toContain('buildings');
    }
  });

  it('未指定期次沿用默认期次，管理权限撤销后立即拒绝再次读取', async () => {
    const response = await route.GET(request(path, 'GET'));
    expect((await response.json()).payload.edition).toBe(LATEST_RESEARCH_EDITION);
    calls.revoked = true;
    expect((await route.HEAD(request(path, 'HEAD'))).status).toBe(403);
    expect((await route.GET(request(path, 'GET'))).status).toBe(403);
  });

  it('原件不可用时关闭读取，不暴露内部错误或改取其他期次', async () => {
    calls.failFile = true;
    const response = await route.GET(request(path, 'GET', 'admin', '?edition=2026Q2'));
    expect(response.status).toBe(503);
    checkHeaders(response);
    expect(await response.text()).not.toMatch(/private-path|payload|2026Q3/);
  });
});
