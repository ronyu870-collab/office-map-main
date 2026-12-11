import { caseCompareHref } from '@/src/lib/pitch-shared/comparison';
import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MapReadingContext } from '../workspace/continuity';
import { MapBuildingCompareBridge } from '../MapBuildingCompareBridge';

const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockClear();
  router.prefetch.mockClear();
  window.history.replaceState(null, '', '/map?resume=owned-reading');
});
afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, '', '/'); });
function ui(id = 'stock-a', name = '甲楼') {
  return <><section className="building-popup" data-building-id={id} data-building-name={name}><button type="button" data-map-action="building-compare">楼宇对比</button></section><MapBuildingCompareBridge /></>;
}
it('reads the current project identity on click and carries its saved reading return', () => {
  const view = render(ui());
  view.rerender(ui('stock-b', '乙楼'));
  window.history.replaceState(null, '', '/map?building=stock-b&resume=owned-reading');
  fireEvent.click(screen.getByRole('button', { name: '楼宇对比' }));
  const href = new URL(router.push.mock.calls[0][0], 'https://isolated.invalid');
  expect(href.pathname).toBe('/compare');
  expect(Object.fromEntries(href.searchParams)).toEqual({ buildingId: 'stock-b', name: '乙楼', returnTo: '/map?building=stock-b&resume=owned-reading' });
  fireEvent.click(screen.getByRole('button', { name: '楼宇对比' }));
  expect(router.push).toHaveBeenCalledOnce();
  vi.runOnlyPendingTimers();
});
it('removes the in-flight navigation timer and delegated events when leaving the map', () => {
  const view = render(ui());
  fireEvent.click(screen.getByRole('button', { name: '楼宇对比' }));
  expect(vi.getTimerCount()).toBe(1);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  window.dispatchEvent(new CustomEvent('map-building-compare-request', { detail: { buildingId: 'late' } }));
  expect(router.push).toHaveBeenCalledOnce();
});
it('rejects a compare action without a current project context', () => {
  render(<><button data-map-action="building-compare">无项目比较</button><MapBuildingCompareBridge /></>);
  fireEvent.click(screen.getByRole('button', { name: '无项目比较' }));
  expect(router.push).not.toHaveBeenCalled();
});

it('includes the checked stock projects and excludes the target and future supply', () => {
  const checked = ['existing:stock-a', 'future:future-1', 'existing:stock-b', 'existing:stock-c'];
  // Fixture passes the same reading store used by the map's project list.
  render(<MapReadingContext.Provider value={{ comparisonIds: checked }}>{ui()}</MapReadingContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: '楼宇对比' }));
  const href = new URL(router.push.mock.calls[0][0], 'https://isolated.invalid');
  expect(href.searchParams.get('competitors')).toBe('stock-b,stock-c');
  expect(href.searchParams.get('returnTo')).toBe('/map?resume=owned-reading');
});


it('returns a subset of a larger saved case to its original Pitch without replacing the full shortlist', () => {
  const project = '16666666-1111-4111-8111-111111111111';
  const ids = Array.from({ length: 7 }, (_, i) => '15555555-1111-4111-8111-11111111111' + i);
  const map = caseCompareHref(ids, project)!;
  expect(new URL(map, location.origin).searchParams.getAll('candidate')).toEqual(ids);
  window.history.replaceState(null, '', map);
  render(ui(ids[0]));
  fireEvent.click(screen.getByRole('button', { name: '楼宇对比' }));
  const destination = new URL(router.push.mock.calls[0][0], location.origin);
  expect(destination.searchParams.get('caseProject')).toBe(project);
  expect(destination.searchParams.get('caseSubset')).toBe('1');
});
