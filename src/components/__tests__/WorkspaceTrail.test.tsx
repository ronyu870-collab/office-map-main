import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTrail, useWorkspaceOrigin } from '../WorkspaceTrail';

const app = vi.hoisted(() => ({ account: 'alice', path: '/map' }));
vi.mock('next/navigation', () => ({ usePathname: () => app.path }));
vi.mock('../SessionProvider', () => ({
  useAppSession: () => ({ session: { user: { id: app.account }, role: 'admin' } }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ targetUserId: null }),
}));

afterEach(() => { cleanup(); history.replaceState(null, '', '/'); });

function Screen() {
  const origin = useWorkspaceOrigin();
  return <>
    <a href="/oss">资料库</a><a href="/occupier-insights">洞察</a>
    <a href={origin.href}>{origin.label}</a><a href={origin.mapHref}>地图核验</a>
  </>;
}

it('returns through the real module chain with the selected buildings and report section, isolated to the account', () => {
  app.account = 'alice';
  app.path = '/map';
  history.replaceState(null, '', '/map?candidate=west&candidate=east&caseProject=8fa5b1c6-b577-432b-949b-9232dba3eafa&access_token=private');
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  const visit = (label: string, path: string, hash = '') => {
    const link = screen.getByRole('link', { name: label });
    fireEvent.click(link);
    history.pushState(null, '', link.getAttribute('href') + hash);
    app.path = path;
    view.rerender(tree());
  };
  visit('洞察', '/occupier-insights', '#cost');
  expect(screen.getByText('返回地图')).toHaveAttribute('href', '/map?candidate=west&candidate=east&caseProject=8fa5b1c6-b577-432b-949b-9232dba3eafa');
  visit('资料库', '/oss');
  expect(screen.getByText('返回企业选址洞察')).toHaveAttribute('href', '/occupier-insights#cost');
  expect(screen.getByText('地图核验')).toHaveAttribute('href', '/map?candidate=west&candidate=east&caseProject=8fa5b1c6-b577-432b-949b-9232dba3eafa');
  visit('返回企业选址洞察', '/occupier-insights');
  expect(screen.getByText('返回地图')).toBeInTheDocument();
  app.account = 'bob';
  view.rerender(tree());
  expect(screen.getByText('返回首页')).toHaveAttribute('href', '/');
  expect(screen.getByText('地图核验')).toHaveAttribute('href', '/map');
});

it('keeps the selected quarterly chart in the return link and drops unrelated query parameters', () => {
  app.account = 'alice';
  app.path = '/quarterly-research/v2';
  history.replaceState(null, '', '/quarterly-research/v2?section=scene-history&chart=rent-vacancy&point=2026Q2&access_token=private');
  const tree = () => <WorkspaceTrail><Screen /></WorkspaceTrail>;
  const view = render(tree());
  fireEvent.click(screen.getByRole('link', { name: '资料库' }));
  history.pushState(null, '', '/oss');
  app.path = '/oss';
  view.rerender(tree());
  expect(screen.getByText('返回季度研报')).toHaveAttribute('href', '/quarterly-research/v2?section=scene-history&chart=rent-vacancy&point=2026Q2');
});
