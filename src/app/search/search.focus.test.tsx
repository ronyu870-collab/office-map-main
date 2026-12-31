// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import SearchPage from './page';

const mock = vi.hoisted(() => ({ companies: vi.fn(), buildings: vi.fn(), future: vi.fn(), status: 'authenticated', token: 'token-1' }));
vi.mock('next/navigation', async original => ({
  ...await original<typeof import('next/navigation')>(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/src/services/apiClient', () => ({ getBuildings: mock.buildings }));
vi.mock('@/src/services/mapDataClient', () => ({ fetchFutureSupplyPayload: mock.future }));
vi.mock('@/src/services/leaseCompanyLookupClient', () => ({ searchLeaseCompanies: mock.companies }));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => ({ status: mock.status, session: { role: 'editor', user: { id: 'test', app_metadata: {} }, session: { access_token: mock.token, user: { id: 'test' } } } }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ targetUserId: null, targetRole: null }) }));

beforeEach(() => {
  window.history.replaceState(null, '', '/search');
  mock.status = 'authenticated';
  mock.token = 'token-1';
  mock.companies.mockReset().mockResolvedValue({ suggestions: [] });
  mock.buildings.mockReset().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111', name: '示范中心东座', former_names: ['合成老楼'], lng: 116, lat: 39 }]);
  mock.future.mockReset().mockResolvedValue([{ id: '22222222-2222-4222-8222-222222222222', name: '合成项目', location_lng: 116, location_lat: 39 }]);
});

it('keeps unified search focus and caret across loading, results, and Chinese composition', async () => {
  render(<SearchPage />);
  const input = screen.getByRole('textbox', { name: '楼宇、项目或企业' }) as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: '合' } });
  await screen.findByText('示范中心东座');
  await waitFor(() => expect(mock.companies).toHaveBeenCalledWith('合', expect.any(AbortSignal)));
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(1);
  fireEvent.change(input, { target: { value: '合老楼' } });
  input.setSelectionRange(1, 1);
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: '合cheng老楼' } });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
  expect(mock.companies).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: '合成老楼' } });
  input.setSelectionRange(2, 2);
  fireEvent.compositionEnd(input);
  await waitFor(() => expect(mock.companies).toHaveBeenCalledWith('合成老楼', expect.any(AbortSignal)));
  expect(screen.getByRole('link', { name: /示范中心东座/ })).toHaveAttribute('href', expect.stringContaining('building=11111111-1111-4111-8111-111111111111'));
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(2);
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.change(input, { target: { value: '项目' } });
  expect(screen.getByRole('link', { name: /合成项目/ })).toHaveAttribute('href', expect.stringContaining('future=22222222-2222-4222-8222-222222222222'));
});

it('never starts catalogs or company reads for an anonymous session', () => {
  mock.status = 'unauthenticated';
  render(<SearchPage />);
  expect(screen.getByRole('link', { name: '登录后使用统一搜索' })).toBeInTheDocument();
  expect(mock.buildings).not.toHaveBeenCalled();
  expect(mock.future).not.toHaveBeenCalled();
  expect(mock.companies).not.toHaveBeenCalled();
});

it('ranks both catalogs before paging and opens an unlocated stock building by its ID', async () => {
  mock.buildings.mockResolvedValue([
    ...Array.from({ length: 22 }, (_, i) => ({ id: `partial-${i}`, name: `北京国贸${i}` })),
    { id: 'alias', name: '旧址', former_names: ['国贸'] },
    { id: 'prefix', name: '国贸西座' },
  ]);
  mock.future.mockResolvedValue([{ id: 'future', name: '国贸', type: '办公' }]);
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '国贸' } });
  const region = within(screen.getByRole('region', { name: '楼宇与项目' }));
  await region.findByRole('link', { name: /未来供应/ });
  const rows = region.getAllByRole('listitem');
  expect(rows).toHaveLength(20);
  const links = rows.slice(0, 3).map(row => within(row).getAllByRole('link')[0]);
  expect(links.map(link => link.getAttribute('href')?.split('&')[0])).toEqual(['/map?future=future', '/map?building=alias', '/map?building=prefix']);
  expect(links[1]).toHaveTextContent('暂无地图坐标');
  expect(links[1]).toHaveAttribute('href', expect.stringContaining('back='));
  fireEvent.click(region.getByRole('button', { name: /查看更多/ }));
  expect(region.getAllByRole('listitem')).toHaveLength(25);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '北京' } });
  expect(region.getAllByRole('listitem')).toHaveLength(20);
});

it('keeps the active search and expanded results mounted across token renewal', async () => {
  mock.buildings.mockResolvedValue(Array.from({ length: 22 }, (_, index) => ({
    id: `fixture-${index}`, name: `国贸 ${index}`,
  })));
  const view = render(<SearchPage />);
  const input = screen.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '国贸' } });
  fireEvent.click(await screen.findByRole('button', { name: /查看更多/ }));
  await screen.findByText('可查看的成交库中没有匹配企业。');
  input.focus();
  input.setSelectionRange(1, 1);
  const region = screen.getByRole('region', { name: '楼宇与项目' });

  mock.token = 'token-2';
  view.rerender(<SearchPage />);

  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('国贸');
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(1);
  expect(screen.getByRole('region', { name: '楼宇与项目' })).toBe(region);
  expect(within(region).getAllByRole('listitem')).toHaveLength(22);
  expect(mock.buildings).toHaveBeenCalledOnce();
  expect(mock.future).toHaveBeenCalledOnce();
  expect(mock.companies).toHaveBeenCalledOnce();
});

it('renders stock while future supply is pending and retries only the failed source', async () => {
  let failFuture!: (error: Error) => void;
  mock.future.mockImplementationOnce(() => new Promise((_, reject) => { failFuture = reject; }));
  mock.companies.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ suggestions: [{ company: '合成企业' }] });
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '合成' } });
  await screen.findByRole('link', { name: /示范中心东座/ });
  expect(screen.getByText('正在读取未来供应…')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: '重试企业' }));
  expect(screen.getByText('正在查询企业…')).toBeVisible();
  await screen.findByRole('link', { name: /合成企业/ });
  await act(async () => failFuture(new Error('offline')));
  fireEvent.click(screen.getByRole('button', { name: '重试未来供应' }));
  await screen.findByRole('link', { name: /合成项目/ });
  expect(mock.companies).toHaveBeenCalledTimes(2);
  expect(mock.future).toHaveBeenCalledTimes(2);
  expect(mock.buildings).toHaveBeenCalledOnce();
});

it('keeps future projects available while retrying stock', async () => {
  mock.buildings.mockRejectedValueOnce(new Error('offline'));
  render(<SearchPage />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '合成' } });
  const project = await screen.findByRole('link', { name: /合成项目/ });
  fireEvent.click(await screen.findByRole('button', { name: '重试存量楼宇' }));
  await screen.findByRole('link', { name: /示范中心东座/ });
  expect(project).toBeVisible();
  expect(mock.future).toHaveBeenCalledOnce();
});

it('restores the expanded result and the exact building when returning from a detail link', async () => {
  const rows = Array.from({ length: 45 }, (_, index) => ({ id: 'b-' + index, name: '示范楼' + String(index).padStart(2, '0') }));
  mock.buildings.mockResolvedValue(rows);
  const view = render(<SearchPage />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '示范' } });
  fireEvent.click(await screen.findByRole('button', { name: /查看更多/ }));
  const expandedUrl = window.location.pathname + window.location.search;
  const result = screen.getByRole('link', { name: /示范楼32/ });
  const row = within(result.closest('li')!);
  const paths = row.getAllByRole('link').map(link => new URL(link.getAttribute('href')!, window.location.origin).searchParams.get('back'));
  expect(paths).toHaveLength(3);
  expect(new Set(paths).size).toBe(1);
  view.unmount();

  window.history.replaceState(null, '', paths[0]!);
  const returned = render(<SearchPage />);
  const target = await screen.findByRole('link', { name: /示范楼32/ });
  expect(screen.getAllByRole('listitem')).toHaveLength(40);
  expect(target).toHaveFocus();
  returned.unmount();

  window.history.replaceState(null, '', expandedUrl);
  render(<SearchPage />);
  await screen.findByRole('link', { name: /示范楼32/ });
  expect(screen.getAllByRole('listitem')).toHaveLength(40);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '示范楼' } });
  expect(screen.getAllByRole('listitem')).toHaveLength(20);
  expect(window.location.search).toBe('?' + new URLSearchParams({ q: '示范楼' }));
});

it('keeps focus in the search field if the user starts editing while return results load', async () => {
  let resolve!: (rows: unknown[]) => void;
  mock.buildings.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  window.history.replaceState(null, '', '/search?q=楼&shown=40&at=stock%3Atest');
  render(<SearchPage />);
  const input = screen.getByRole('textbox');
  input.focus();
  fireEvent.change(input, { target: { value: '楼宇' } });
  await act(async () => resolve([{ id: 'test', name: '楼宇甲' }]));
  expect(await screen.findByRole('link', { name: /楼宇甲/ })).toBeVisible();
  expect(input).toHaveFocus();
  expect(input).toHaveValue('楼宇');
});

it('waits for both catalogs and distinguishes future supply from a stock building with the same id', async () => {
  let resolve!: (rows: unknown[]) => void;
  mock.buildings.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  mock.future.mockResolvedValue([{ id: 'same', name: '示范新楼' }]);
  window.history.replaceState(null, '', '/search?q=示范&at=future%3Asame&shown=21');
  render(<SearchPage />);
  const future = await screen.findByRole('link', { name: /示范新楼/ });
  expect(future).not.toHaveFocus();
  await act(async () => resolve([{ id: 'same', name: '示范老楼' }]));
  expect(screen.getByRole('link', { name: /示范老楼/ })).not.toHaveFocus();
  expect(future).toHaveFocus();
  expect(future.getAttribute('href')).not.toContain('shown');
});

it('reveals the original result if a later catalog pushes it past the previous page boundary', async () => {
  let resolve!: (rows: unknown[]) => void;
  mock.buildings.mockResolvedValue(Array.from({ length: 45 }, (_, i) => ({ id: 'b' + i, name: '办公楼' + String(i).padStart(2, '0') })));
  mock.future.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  window.history.replaceState(null, '', '/search?q=办公楼&at=stock%3Ab19');
  render(<SearchPage />);
  const target = await screen.findByRole('link', { name: /办公楼19/ });
  expect(target).not.toHaveFocus();
  await act(async () => resolve([{ id: 'new', name: '办公楼' }]));
  expect(target).toHaveFocus();
  expect(screen.getAllByRole('listitem')).toHaveLength(40);
  expect(screen.getByRole('button', { name: /剩余 6 项/ })).toBeVisible();
});
