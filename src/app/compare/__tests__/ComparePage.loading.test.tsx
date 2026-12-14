import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.search) }));
vi.mock('next/dynamic', () => ({ default: (_loader: unknown, options: { loading: () => React.ReactNode }) => options.loading }));
import ComparePage from '../page';

it('preserves the map project and resume address while comparison code is loading', () => {
  const back = '/map?building=project-a&resume=return-token';
  state.search = new URLSearchParams({ back }).toString();
  render(<ComparePage />);
  expect(screen.getByRole('link', { name: '返回地图' })).toHaveAttribute('href', back);
  expect(screen.getByRole('status')).toHaveTextContent('正在加载楼宇对比');
});
it('rejects an external return address while comparison code is loading', () => {
  state.search = new URLSearchParams({ back: 'https://external.invalid/map' }).toString();
  render(<ComparePage />);
  expect(screen.getByRole('link', { name: '返回地图' })).toHaveAttribute('href', '/map');
});

it.each([
  ['/', '返回首页'],
  ['/search?q=华贸', '返回搜索'],
  ['//external.invalid/search', '返回地图'],
  ['/intelligence/../search', '返回地图'],
])('validates the returnTo destination %s during loading', (returnTo, label) => {
  state.search = new URLSearchParams({ returnTo }).toString();
  render(<ComparePage />);
  expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', label === '返回地图' ? '/map' : returnTo);
});

it.each([
  ['/ai', '/ai'],
  ['/ai?conversation=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/ai?conversation=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
  ['/ai?conversation=invalid', '/map'],
  ['/ai?conversation=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&back=https://external.invalid', '/map'],
])('allows only the AI workspace and its conversation URL as a back link (%s)', (back, expected) => {
  state.search = new URLSearchParams({ back }).toString();
  render(<ComparePage />);
  expect(screen.getByRole('link', { name: expected === '/map' ? '返回地图' : '返回 Colliers AI' })).toHaveAttribute('href', expected);
});

it('returns legacy site selection links to AI without forwarding client details', () => {
  state.search = new URLSearchParams({ returnTo: '/intelligence?proposal=client-a' }).toString();
  render(<ComparePage />);
  expect(screen.getByRole('link', { name: '返回 Colliers AI' })).toHaveAttribute('href', '/ai');
});
