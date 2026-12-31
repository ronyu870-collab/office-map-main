import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const readingAudit=vi.hoisted(()=>vi.fn());
vi.mock('@/src/utils/audit',()=>({logAction:readingAudit}));
vi.mock('@/src/services/Auth', () => ({
  getSessionFast: async () => ({ user: { id: 'synthetic-admin' }, role: 'admin', session: { access_token: 'synthetic-token' } }),
}));
vi.mock('@/src/services/impersonationHeaders', async (load) => ({
  ...await load<object>(),
  withImpersonationHeaders: (headers: HeadersInit) => new Headers(headers),
}));
vi.mock('@/src/components/ui', () => ({
  AppHeader: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
  LoadingState: ({ label }: { label: string }) => <span>{label}</span>,
  Button: ({ children, size: _size, variant: _variant, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string }) =>
    <button {...rest}>{children}</button>,
}));
import LeaseHistoryPage from '../page';
import { PitchHandoffProvider, readPitchHandoff } from '@/src/components/pitch-shared/PitchHandoffLink';

const access = { canReadHistory: true, effectiveRole: 'admin', effectiveSource: 'all', impersonating: false };
const records = [
  { read_id: 'syn-1', company: '合成甲企业', record_source: 'live', building_match_scope: 'exact', new_building: '甲楼', transaction_year: 2026, transaction_quarter: 'Q3', area_sqm: 120 },
  { read_id: 'syn-2', company: '合成乙企业', record_source: 'live', building_match_scope: 'unmapped', new_building: '乙楼', transaction_year: 2026, transaction_quarter: 'Q3', area_sqm: 180 },
];

beforeEach(() => {
  readingAudit.mockClear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/lease-submission/history');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const params = new URL(url, 'https://synthetic.invalid').searchParams;
    const company = params.get('company') ?? '';
    const filtered = records.filter(record => record.company.includes(company));
    return {
      ok: true, status: 200,
      json: async () => ({ records: params.has('count_only') ? [] : filtered, count: params.has('count_only') ? filtered.length : null, access }),
    };
  }));
});

describe('lease history search and focus', () => {
  it('preserves the history company input caret and focus when filtered results return', async () => {
    render(<LeaseHistoryPage />);
    await screen.findByText('合成甲企业');
    const input = screen.getByRole('textbox', { name: '搜索公司名称' }) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '合成乙' } });
    input.setSelectionRange(3, 3);
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(screen.getByText('合成乙企业')).toBeInTheDocument());
    expect(screen.queryByText('合成甲企业')).toBeNull();
    expect(input).toHaveFocus();
    expect(input.value).toBe('合成乙');
    expect(input.selectionStart).toBe(3);
  });

  it('marks unconfirmed buildings only in the selected record details', async () => {
    render(<LeaseHistoryPage />);
    const unconfirmed = await screen.findByText('合成乙企业');
    const label = '楼宇归属待确认';
    expect(screen.queryByText(label)).not.toBeInTheDocument();
    fireEvent.click(unconfirmed);
    const drawer = within(screen.getByRole('dialog', { name: '成交详情' }));
    expect(drawer.getByText('乙楼', { exact: true }).parentElement).toContainElement(drawer.getByText(label));
    fireEvent.click(drawer.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByText('合成甲企业'));
    expect(screen.queryByText(label)).not.toBeInTheDocument();
  });
});

it('keeps the first records actionable, retries count alone, and ignores a late count after a newer search', async () => {
  const pending: Array<{ signal?: AbortSignal; resolve: (response: Response) => void }> = [];
  const reads = vi.fn(async (url: string, init: RequestInit) => {
    const params = new URL(url, 'https://synthetic.invalid').searchParams;
    const filtered = records.filter(record => record.company.includes(params.get('company') || ''));
    if (params.has('count_only')) return new Promise<Response>(resolve => pending.push({ signal: init.signal ?? undefined, resolve }));
    return new Response(JSON.stringify({ records: filtered, count: null, access }));
  });
  vi.stubGlobal('fetch', reads);
  render(<LeaseHistoryPage />);

  fireEvent.click(await screen.findByText('合成甲企业'));
  expect(screen.getByRole('dialog', { name: '成交详情' })).toBeInTheDocument();
  expect(screen.getByText('正在统计总数…')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  expect(screen.queryByText('0 条')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^关闭$/ }));
  await act(async () => pending[0].resolve(new Response('{}', { status: 500 })));
  fireEvent.click(await screen.findByRole('button', { name: '重试总数' }));
  expect(reads.mock.calls.map(([url]) => url.includes('count_only'))).toEqual([false, true, true]);

  const input = screen.getByRole('textbox', { name: '搜索公司名称' }) as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: '乙' } });
  fireEvent.submit(input.closest('form')!);
  await waitFor(() => expect(pending).toHaveLength(3));
  expect(pending[1].signal?.aborted).toBe(true);
  await act(async () => pending[1].resolve(new Response(JSON.stringify({ count: 999, access }))));
  expect(screen.queryByText('999 条')).toBeNull();
  expect(screen.getByText('合成乙企业')).toBeInTheDocument();
  expect(screen.queryByText('合成甲企业')).toBeNull();
  await act(async () => pending[2].resolve(new Response(JSON.stringify({ count: 1, access }))));
  expect(screen.getByText('1 条')).toBeInTheDocument();
  expect(input).toHaveFocus();
});

it('removes previously loaded records when the count endpoint reports narrower permission', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('count_only')
    ? { count: 2, access: { ...access, canReadHistory: false, effectiveRole: 'viewer', effectiveSource: 'live' } }
    : { records, count: null, access }))));
  render(<LeaseHistoryPage />);
  expect(await screen.findByText('读取权限已变化，请重新加载')).toBeInTheDocument();
  expect(screen.queryByText('合成甲企业')).toBeNull();
  expect(screen.queryByText('2 条')).toBeNull();
});

it('records completed queries and selected detail, never count-only refreshes or unfinished typing',async()=>{
 render(<LeaseHistoryPage/>);fireEvent.click(await screen.findByText('合成甲企业'));
 expect(readingAudit).toHaveBeenCalledWith(undefined,'VIEW_LEASE_TRANSACTION',expect.objectContaining({target_id:'syn-1',record_source:'live'}));
 const queries=()=>readingAudit.mock.calls.filter(call=>call[1]==='LEASE_HISTORY_QUERY');expect(queries()).toHaveLength(1);
 fireEvent.change(screen.getByRole('textbox',{name:'搜索公司名称'}),{target:{value:'未提交的条件'}});
 expect(queries()).toHaveLength(1);expect(JSON.stringify(readingAudit.mock.calls)).not.toContain('synthetic-token');
});


it('carries the applied time and source scope, and withholds handoff when a company filter cannot be preserved', async () => {
  window.history.replaceState(null, '', '/lease-submission/history?resume=1&year_from=2020&year_to=2026&record_source=history');
  render(<PitchHandoffProvider enabled><LeaseHistoryPage /></PitchHandoffProvider>);
  const name = '将筛选范围的代表成交加入 Pitch';
  const link = await screen.findByRole('link', { name });
  const url = new URL(link.getAttribute('href')!, 'https://synthetic.invalid');
  expect(readPitchHandoff(url.hash)).toEqual({ source: {
    kind: 'lease-search', dataset: 'history', from: '2020-01-01', to: '2026-12-31',
    buildingIds: [], submarkets: [], view: 'transactions', direction: 'desc',
  } });

  const input = screen.getByRole('textbox', { name: '搜索公司名称' });
  fireEvent.change(input, { target: { value: '合成乙' } });
  expect(screen.getByRole('link', { name })).toHaveAttribute('href', link.getAttribute('href'));
  fireEvent.submit(input.closest('form')!);
  await screen.findByText('合成乙企业');
  expect(screen.queryByRole('link', { name })).toBeNull();
  expect(screen.getByText('Pitch 支持的筛选')).toBeInTheDocument();
});

vi.mock('@/src/lib/system-config/client', async original => ({
  ...await original<typeof import('@/src/lib/system-config/client')>(),
  usePermissionContext: () => adminPermissions,
}));
import { adminPermissions } from '@/src/lib/permissions/testing';

it('恢复到已无记录的页码时保留筛选、回到首页并定位仍在的成交', async () => {
  window.history.replaceState(null, '', '/lease-submission/history?resume=1&page=3&company=合成&year_from=2020&record_source=live&detail=syn-2');
  const requests: URLSearchParams[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const params = new URL(url, 'https://synthetic.invalid').searchParams;
    requests.push(params);
    return Response.json(params.has('count_only') ? { count: 2, access }
      : { records: params.get('offset') === '0' ? records : [], access });
  }));
  render(<LeaseHistoryPage />);
  const drawer = await screen.findByRole('dialog', { name: '成交详情' });
  expect(within(drawer).getByText('合成乙企业')).toBeVisible();
  fireEvent.click(within(drawer).getByRole('button', { name: '关闭' }));
  expect(screen.getByText(/第 4 页已无记录.*第 1 页/)).toBeVisible();
  expect(screen.getByText('1–2 / 2')).toBeVisible();
  expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  expect(requests.map(p => p.get('offset') ?? 'count')).toEqual(['150', '0', 'count']);
  for (const p of requests) {
    expect(p.get('company')).toBe('合成');
    expect(p.get('year_from')).toBe('2020');
    expect(p.get('record_source')).toBe('live');
  }
  const shown = readingAudit.mock.calls.filter(call => call[1] === 'LEASE_HISTORY_QUERY');
  expect(shown).toHaveLength(1);
  expect(shown[0][2]).toMatchObject({ offset: 0, record_count: 2 });
});

it('后页失效且首屏也无结果时只回退一次，下一次查询正常', async () => {
  window.history.replaceState(null, '', '/lease-submission/history?resume=1&page=1&company=无匹配');
  render(<LeaseHistoryPage />);
  await screen.findByText('没有符合条件的成交记录');
  await screen.findByText('0 条');
  expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole('button', { name: '恢复默认条件' }));
  expect(await screen.findByText('合成甲企业')).toBeVisible();
  expect(screen.queryByText(/已无记录.*第 1 页/)).toBeNull();
});

it('翻页时成交减少，忽略之前的总数，回到首页后重新统计', async () => {
  let counts = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const params = new URL(url, 'https://synthetic.invalid').searchParams;
    if (params.has('count_only')) return Response.json({ count: ++counts === 1 ? 51 : 2, access });
    return Response.json({ records: params.get('offset') === '0' ? records : [], access });
  }));
  render(<LeaseHistoryPage />);
  await screen.findByText('51 条');
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(await screen.findByText('2 条')).toBeVisible();
  expect(screen.getByText(/第 2 页已无记录/)).toBeVisible();
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  const company = screen.getByRole('textbox', { name: '搜索公司名称' });
  fireEvent.submit(company.closest('form')!);
  await screen.findByText('2 条');
  expect(screen.queryByText(/已无记录/)).toBeNull();
});

it('旧页读取失败时保留重试入口，不将错误视作空页', async () => {
  window.history.replaceState(null, '', '/lease-submission/history?resume=1&page=1');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: '稍后再试' }, { status: 503 })));
  render(<LeaseHistoryPage />);
  expect(await screen.findByText('稍后再试')).toBeVisible();
  expect(screen.getByRole('button', { name: '重新加载' })).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(1);
});
