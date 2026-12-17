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
    session?: { user: { id: string }; access_token: string };
    role: 'viewer' | 'editor' | 'admin';
    displayName: string;
  },
  status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated',
  impersonating: false,
  earlyNavigation: false,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: state.routerReplace }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: React.ReactNode; prefetch?: boolean }) => {
    delete props.prefetch;
    return <a href={href} {...props}>{children}</a>;
  },
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean; unoptimized?: boolean }) => {
    delete props.priority;
    delete props.unoptimized;
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt={alt} {...props} />;
  },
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
vi.mock('@/src/components/CommunicationBoard', () => ({
  CommunicationBoard: ({ headerExtra }: { headerExtra?: React.ReactNode }) => <div>communication{headerExtra}</div>,
}));
vi.mock('@/src/components/NoticeBanner', () => ({ NoticeBanner: () => <div>notice</div> }));
vi.mock('@/src/services/Auth', () => ({ signOut: state.signOut }));
vi.mock('@/src/features/colliers-ai/client/http', () => ({
  fetchAiStatus: async () => ({ enabled: false }),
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

  it.each(['admin', 'editor', 'viewer'] as const)('matches the Pitch entry gate for %s including read-only role preview during simulation', role => {
    setSession(role);
    const { rerender } = render(<HomeWorkspace />);
    expect(screen.queryByRole('link', { name: /PPT Studio/ })).not.toBeInTheDocument();
    rerender(<HomeWorkspace pitchStudioVisible />);
    const pitchLink = screen.queryByRole('link', { name: /PPT Studio/ });
    if (role === 'admin') expect(pitchLink).toHaveAttribute('href', '/intelligence/pitch');
    else expect(pitchLink).not.toBeInTheDocument();
    expect(screen.queryByText('内部试点')).not.toBeInTheDocument();
    state.impersonating = true;
    rerender(<HomeWorkspace pitchStudioVisible />);
    const simulatedPitchLink = screen.queryByRole('link', { name: /PPT Studio/ });
    if (role === 'admin') expect(simulatedPitchLink).toHaveAttribute('href', '/intelligence/pitch');
    else expect(simulatedPitchLink).not.toBeInTheDocument();
  });

  it('does not request a personal grant for editors during the trial', () => {
    setSession('editor');
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    try {
      render(<HomeWorkspace pitchStudioVisible />);
      expect(screen.queryByRole('link', { name: 'PPT Studio' })).not.toBeInTheDocument();
      expect(request).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('makes just the map link actionable during profile recovery and keeps its keyboard focus when the profile arrives', () => {
    state.status = 'loading';
    state.session = null;
    const { rerender } = render(<HomeWorkspace />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    state.earlyNavigation = true;
    rerender(<HomeWorkspace />);
    const map = screen.getByRole('link', { name: /地图探索，北京办公楼市场地图/ });
    map.focus();
    expect(map).toHaveAttribute('href', '/map');
    expect(fireEvent.click(map)).toBe(true);
    expect(screen.getAllByRole('link')).toEqual([map]);
    expect(screen.queryByRole('button', { name: '用户菜单' })).not.toBeInTheDocument();

    setSession('viewer');
    state.status = 'authenticated';
    rerender(<HomeWorkspace />);
    expect(screen.getByRole('link', { name: /地图探索，北京办公楼市场地图/ })).toBe(map);
    expect(map).toHaveFocus();
    expect(screen.getByRole('link', { name: '租赁成交填报' })).toBeInTheDocument();
  });

  it.each(['admin', 'editor', 'viewer'] as const)('keeps the new query unavailable for %s without replacing existing navigation', (role) => {
    setSession(role);
    render(<HomeWorkspace />);
    expect(screen.queryByRole('textbox', { name: /输入研究问题|向 Colliers AI 提问/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '发送问题' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /地图探索，北京办公楼市场地图/ })).toHaveAttribute('href', '/map');
    expect(screen.getByRole('link', { name: '季度数据填报' })).toHaveAttribute('href', '/update');
    expect(screen.queryByRole('link', { name: 'AI 选址' })).not.toBeInTheDocument();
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
    await waitFor(() => expect(screen.getByRole('link', { name: /Explore Map，Beijing Office Market Map/ })).toBeInTheDocument());
    expect(window.localStorage.getItem('colliers.interface-language.v1')).toBe('en-US');
    const englishTrigger = screen.getByRole('button', { name: 'User Menu' });
    expect(englishTrigger).toHaveFocus();
    fireEvent.click(englishTrigger);
    expect(screen.getByRole('menuitem', { name: 'Change Password' })).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('menuitemradio', { name: '中文' }));
    expect(screen.getByRole('link', { name: /地图探索，北京办公楼市场地图/ })).toBeInTheDocument();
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
  ] as const)('shows shared business entries without restricted tools to a %s', (role, email) => {
    setSession(role, email);
    render(<HomeWorkspace />);

    const navigation = within(screen.getByRole('navigation', { name: '业务入口' }));
    expect(navigation.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/map', '/research', '/oss', '/lease-submission', '/update',
    ]);
  });

  it('leads with the map and keeps the shared business entries in order for admins', () => {
    render(<HomeWorkspace />);

    const navigation = within(screen.getByRole('navigation', { name: '业务入口' }));
    expect(navigation.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/map', '/research', '/oss', '/lease-submission', '/update',
    ]);
    expect(navigation.getByRole('link', { name: '研究报告中心' })).toHaveAttribute('href', '/research');
    expect(navigation.queryByRole('link', { name: '北京写字楼季度研究' })).not.toBeInTheDocument();
    expect(navigation.queryByRole('link', { name: '企业选址洞察报告' })).not.toBeInTheDocument();
  });

  it.each(['admin', 'editor', 'viewer'] as const)('keeps line icons and consolidated report destinations for %s', role => {
    setSession(role);
    render(<HomeWorkspace pitchStudioVisible />);

    const navigation = within(screen.getByRole('navigation', { name: '业务入口' }));
    const pitchLink = navigation.queryByRole('link', { name: 'PPT Studio' });
    if (role === 'admin') {
      expect(pitchLink).toHaveAttribute('href', '/intelligence/pitch');
      expect(navigation.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
        '/map', '/intelligence/pitch', '/research', '/oss', '/lease-submission', '/update',
      ]);
    }
    else {
      expect(pitchLink).not.toBeInTheDocument();
      expect(navigation.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
        '/map', '/research', '/oss', '/lease-submission', '/update',
      ]);
    }
    expect(navigation.getByRole('link', { name: '研究报告中心' })).toHaveAttribute('href', '/research');
    expect(navigation.queryByRole('link', { name: /北京写字楼季度研究|企业选址洞察报告/ })).not.toBeInTheDocument();

    for (const link of navigation.getAllByRole('link')) {
      expect(link.getAttribute('href')).not.toMatch(/^\/(quarterly-research|occupier-insights)(?:[/?]|$)/);
      expect(link.querySelector('img')).toBeNull();
      const icons = link.querySelectorAll('svg');
      expect(icons).toHaveLength(1);
      expect(icons[0]).toHaveAttribute('stroke', 'currentColor');
      expect(icons[0]).toHaveAttribute('fill', 'none');
    }
  });

  it('connects the feedback dialog, search and administration to their real entries without duplicating admin in the top bar', async () => {
    render(<HomeWorkspace pitchStudioVisible />);
    expect(screen.getByRole('link', { name: '统一搜索' })).toHaveAttribute('href', '/search');
    expect(screen.queryByRole('link', { name: '系统管理' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '用户菜单' }));
    expect(screen.getByRole('menuitem', { name: '系统管理' })).toHaveAttribute('href', '/admin');
    expect(screen.queryByRole('link', { name: '楼宇对比' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '租约到期' })).not.toBeInTheDocument();
    const trigger = await screen.findByRole('button', { name: '问题与建议' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(trigger);
    expect(await screen.findByRole('dialog', { name: '问题与建议' })).toBeInTheDocument();
  });

  it('does not expose the admin entry while impersonating', () => {
    state.impersonating = true;
    render(<HomeWorkspace />);

    fireEvent.click(screen.getByRole('button', { name: '用户菜单' }));
    expect(screen.queryByRole('link', { name: '系统管理' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '租约到期' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '系统管理' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '北京写字楼季度研究' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '企业选址洞察报告' })).not.toBeInTheDocument();
  });
});
