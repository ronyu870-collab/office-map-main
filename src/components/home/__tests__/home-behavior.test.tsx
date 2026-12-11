import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  routerReplace: vi.fn(),
  logAction: vi.fn(),
  logActionImmediate: vi.fn(),
  signOut: vi.fn(),
  session: null as null | {
    user: { email: string };
    role: 'viewer' | 'editor' | 'admin';
    displayName: string;
  },
  status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated',
  impersonating: false,
  earlyNavigation: false,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.routerReplace }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: React.ReactNode; prefetch?: boolean }) => (
    <a href={href} data-prefetch={prefetch} {...props}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt = '', priority, unoptimized, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean; unoptimized?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} data-priority={priority} data-unoptimized={unoptimized} {...props} />
  ),
}));

vi.mock('@/src/components/SessionProvider', () => ({
  useCanStartHomeNavigation: () => state.earlyNavigation,
  useAppSession: () => ({
    session: state.session,
    status: state.status,
    refreshSession: vi.fn(),
  }),
}));

vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ isImpersonating: state.impersonating }),
}));

vi.mock('@/src/config/demoMode', () => ({ isDemoMode: () => false }));
vi.mock('@/src/components/CommunicationBoard', () => ({ CommunicationBoard: () => <div>communication</div> }));
vi.mock('@/src/components/NoticeBanner', () => ({ NoticeBanner: () => <div>notice</div> }));
vi.mock('@/src/services/Auth', () => ({ signOut: state.signOut }));
vi.mock('@/src/services/trustedQueryClient', () => ({
  queryScopeKey: () => 'synthetic-home-session',
  trustedQueryClient: { capabilities: async () => ({ enabled: false, examples: [] }) },
}));
vi.mock('@/src/utils/audit', () => ({
  logAction: state.logAction,
  logActionImmediate: state.logActionImmediate,
}));

import { HomeWorkspace } from '@/src/components/home/HomeWorkspace';

function setSession(role: 'viewer' | 'editor' | 'admin', email = `${role}@colliers.com`) {
  state.session = {
    user: { email },
    role,
    displayName: `${role} user`,
  };
}

describe('Home workspace behavior', () => {
  beforeEach(() => {
    state.routerReplace.mockReset();
    state.logAction.mockReset();
    state.logActionImmediate.mockReset();
    state.signOut.mockReset();
    state.status = 'authenticated';
    state.impersonating = false;
    state.earlyNavigation = false;
    setSession('admin');
  });

  afterEach(() => cleanup());

  it('pairs each accessible business entrance with its own catalog artwork and keeps local backups', () => {
    const { container } = render(<HomeWorkspace pitchStudioVisible />);
    const entries = within(screen.getByRole('navigation', { name: '业务入口' })).getAllByRole('link');
    const images = entries.map(entry => entry.querySelector('img')!);
    expect(images.length).toBeGreaterThanOrEqual(7);
    for (const image of images) expect(image).toHaveAttribute('src', expect.stringContaining('/colliers-media-library/'));
    expect(new Set(images.map(image => image.src)).size).toBe(images.length);
    const map = container.querySelector('a[href="/map"] img')!;
    expect(map).toHaveAttribute('src', expect.stringContaining('/beijing-submarkets/'));
    const occupier = screen.getByRole('link', { name: '企业办公需求洞察' });
    expect(occupier).toHaveAttribute('href', '/occupier-insights/v2');
    const photo = occupier.querySelector('img')!;
    expect(photo).toHaveAttribute('src', expect.stringContaining('/workplace-interior/'));
    fireEvent.error(photo);
    expect(photo).toHaveAttribute('src', '/occupier-insights/office-cover.webp');
  });

  it.each(['admin', 'editor', 'viewer'] as const)('shows the independent Pitch pilot entrance to %s only when enabled and outside simulation', role => {
    setSession(role);
    const { rerender } = render(<HomeWorkspace />);
    expect(screen.queryByRole('link', { name: /PPT Studio/ })).not.toBeInTheDocument();
    rerender(<HomeWorkspace pitchStudioVisible />);
    expect(screen.getByRole('link', { name: /PPT Studio/ })).toHaveAttribute('href', '/intelligence/pitch');
    expect(screen.queryByText('内部试点')).not.toBeInTheDocument();
    state.impersonating = true;
    rerender(<HomeWorkspace pitchStudioVisible />);
    expect(screen.queryByRole('link', { name: /PPT Studio/ })).not.toBeInTheDocument();
  });

  it('makes just the map link actionable during profile recovery and keeps its keyboard focus when the profile arrives', () => {
    state.status = 'loading';
    state.session = null;
    const { rerender } = render(<HomeWorkspace />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    state.earlyNavigation = true;
    rerender(<HomeWorkspace />);
    const map = screen.getByRole('link', { name: '北京办公楼市场地图' });
    map.focus();
    expect(map).toHaveAttribute('href', '/map');
    expect(fireEvent.click(map)).toBe(true);
    expect(screen.getAllByRole('link')).toEqual([map]);
    expect(screen.queryByRole('button', { name: '用户菜单' })).not.toBeInTheDocument();

    setSession('viewer');
    state.status = 'authenticated';
    rerender(<HomeWorkspace />);
    expect(screen.getByRole('link', { name: '北京办公楼市场地图' })).toBe(map);
    expect(map).toHaveFocus();
    expect(screen.getByRole('link', { name: '租赁成交填报' })).toBeInTheDocument();
  });

  it.each(['admin', 'editor', 'viewer'] as const)('keeps the new query unavailable for %s without replacing existing navigation', (role) => {
    setSession(role);
    render(<HomeWorkspace />);
    const query = screen.queryByRole('textbox', { name: '向 Colliers AI 提问' });
    if (role === 'admin') {
      expect(query).toBeDisabled(); expect(query).toHaveValue('');
      expect(query).toHaveAttribute('placeholder', '对话查询尚未开放');
      expect(screen.getByRole('button', { name: '发送问题' })).toBeDisabled();
    } else { expect(query).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: '发送问题' })).not.toBeInTheDocument(); }
    expect(screen.getByRole('link', { name: '北京办公楼市场地图' })).toHaveAttribute('href', '/map');
    expect(screen.getByRole('link', { name: '季度数据填报' })).toHaveAttribute('href', '/update');
    const existingAI = screen.queryByRole('link', { name: 'AI 选址' });
    if (role === 'admin') expect(existingAI).toHaveAttribute('href', '/intelligence');
    else expect(existingAI).not.toBeInTheDocument();
  });

  it('implements the user-menu keyboard contract and returns focus on Escape', async () => {
    render(<HomeWorkspace />);

    const trigger = screen.getByRole('button', { name: '用户菜单' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const menu = await screen.findByRole('menu', { name: '账户操作' });
    const zhOption = screen.getByRole('menuitemradio', { name: '中文' });
    const enOption = screen.getByRole('menuitemradio', { name: 'English' });
    const settings = screen.getByRole('menuitem', { name: '修改密码' });
    const admin = screen.getByRole('menuitem', { name: '系统管理' });

    await waitFor(() => expect(zhOption).toHaveFocus());
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(enOption).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(settings).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(admin).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '账户操作' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('switches the actual Home menu to English and back without losing keyboard access', async () => {
    render(<HomeWorkspace />);
    const trigger = screen.getByRole('button', { name: '用户菜单' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Beijing Office Market Map' })).toBeInTheDocument());
    expect(window.localStorage.getItem('colliers.interface-language.v1')).toBe('en-US');
    const englishTrigger = screen.getByRole('button', { name: 'User Menu' });
    expect(englishTrigger).toHaveFocus();
    fireEvent.click(englishTrigger);
    expect(screen.getByRole('menuitem', { name: 'Change Password' })).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('menuitemradio', { name: '中文' }));
    expect(screen.getByRole('link', { name: '北京办公楼市场地图' })).toBeInTheDocument();
    expect(window.localStorage.getItem('colliers.interface-language.v1')).toBe('zh-CN');
  });

  it('lets a viewer enter the same business read workspaces as an editor', () => {
    setSession('viewer');
    render(<HomeWorkspace />);

    const lease = screen.getByRole('link', { name: '租赁成交填报' });
    expect(lease).not.toHaveAttribute('aria-disabled');
    expect(fireEvent.click(lease)).toBe(true);
    expect(state.logAction).not.toHaveBeenCalledWith(
      'viewer@colliers.com',
      'ACCESS_DENIED',
      expect.anything(),
    );
  });

  it.each([
    ['viewer', 'viewer@colliers.com'],
    ['editor', 'tony.yan@colliers.com'],
  ] as const)('shows the shared business entries to a %s', (role, email) => {
    setSession(role, email);
    render(<HomeWorkspace />);

    const navigation = within(screen.getByRole('navigation', { name: '业务入口' }));
    expect(navigation.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/map', '/lease-submission', '/update', '/oss', '/research', '/occupier-insights/v2',
    ]);
  });

  it('places site selection next to the map and keeps quarterly editions in the research hub', () => {
    render(<HomeWorkspace />);

    const navigation = within(screen.getByRole('navigation', { name: '业务入口' }));
    expect(navigation.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/map', '/intelligence', '/lease-submission', '/update', '/oss', '/research', '/occupier-insights/v2',
    ]);
    expect(navigation.getByRole('link', { name: 'AI 选址' })).toHaveAttribute('href', '/intelligence');
    expect(navigation.getByRole('link', { name: '研究报告中心' })).toHaveAttribute('href', '/research');
    expect(navigation.queryByRole('link', { name: '北京写字楼季度研究' })).not.toBeInTheDocument();
    expect(navigation.queryByRole('link', { name: '企业选址洞察报告' })).not.toBeInTheDocument();
  });

  it('does not expose the admin entry while impersonating', () => {
    state.impersonating = true;
    render(<HomeWorkspace />);

    fireEvent.click(screen.getByRole('button', { name: '用户菜单' }));
    expect(screen.queryByRole('menuitem', { name: '系统管理' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '北京写字楼季度研究' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '企业选址洞察报告' })).not.toBeInTheDocument();
  });
});
