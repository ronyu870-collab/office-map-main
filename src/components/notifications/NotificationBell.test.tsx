import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SWRConfig } from 'swr';
import { NotificationBell } from './NotificationBell';
import { AppHeader } from '@/src/components/ui/AppHeader';
import styles from './NotificationBell.module.css';
import { IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER, STORAGE_KEY } from '@/src/services/impersonationHeaders';

const mocks = vi.hoisted(() => ({
  push: vi.fn(), role: 'admin', impersonating: false, target: null as string | null,
  channel: vi.fn(), on: vi.fn(), subscribe: vi.fn(), removeChannel: vi.fn(),
}));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { channel: mocks.channel, removeChannel: mocks.removeChannel },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => ({ status: 'authenticated', session: {
    user: { id: mocks.target ?? 'owner' }, role: mocks.role, sessionId: 'session',
    session: { user: { id: 'owner' }, access_token: 'test-token' },
  } }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({
  useImpersonation: () => ({ isImpersonating: mocks.impersonating, targetUserId: mocks.target }),
}));

const make = (category: string, title: string, index = 1) => ({
  category, title, summary: '摘要' + index, id: 'test-' + index,
  target_href: '/update', created_at: '2026-12-15T0' + index + ':00:00Z', is_read: false,
});
const quarter = make('quarter_open', '新季度开放');
const feedback = make('admin_feedback', '收到用户反馈', 3);
const request = vi.fn();
let realtimeRefresh: (() => Promise<unknown>) | undefined;
type Row = ReturnType<typeof make> & { quarter_buildings?: { id: string; name: string; target_href: string }[] };
let rows: Row[];
function mount(header = false) {
  return render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
    {header ? <AppHeader title="业务页" /> : <NotificationBell />}
  </SWRConfig>);
}
const openInbox = async () => {
  const trigger = await screen.findByRole('button', { name: '消息提醒，有未读' });
  fireEvent.click(trigger);
  return screen.findByRole('dialog', { name: '消息提醒' });
};

describe('NotificationBell', () => {
  beforeEach(() => {
    rows = [];
    realtimeRefresh = undefined;
    mocks.channel.mockReset().mockReturnValue({ on: mocks.on });
    mocks.on.mockReset().mockImplementation((_event, _filter, refresh) => {
      realtimeRefresh = refresh;
      return { subscribe: mocks.subscribe };
    });
    mocks.subscribe.mockReset().mockReturnValue({ topic: 'personal-inbox' });
    mocks.removeChannel.mockReset().mockResolvedValue('ok');
    mocks.push.mockReset();
    mocks.role = 'admin';
    mocks.impersonating = false;
    mocks.target = null;
    request.mockReset().mockImplementation(async (_url, options) => {
      if (options.body) {
        const receipt = JSON.parse(options.body);
        rows = rows.map(row => receipt.all || receipt.id === row.id ? { ...row, is_read: true } : row);
      }
      return Response.json({ notifications: rows, unreadCount: rows.filter(row => !row.is_read).length });
    });
    vi.stubGlobal('fetch', request);
  });
  afterEach(() => { cleanup(); sessionStorage.removeItem(STORAGE_KEY); vi.unstubAllGlobals(); });

  it('renders only a muted icon without a badge on the shared header and restores focus on Escape', async () => {
    mount(true);
    const trigger = screen.getByRole('button', { name: '消息提醒' });
    expect(trigger).toHaveClass(styles.bell);
    expect(trigger.querySelector('span')).toBeNull();
    expect(trigger.textContent).toBe('');
    fireEvent.click(trigger);
    expect(await screen.findByText('暂时没有提醒')).toBeVisible();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows only a tiny decorative dot and acknowledges the selected item before navigating', async () => {
    rows = [quarter];
    mount();
    const trigger = await screen.findByRole('button', { name: '消息提醒，有未读' });
    expect(trigger.textContent).toBe('');
    expect(trigger.querySelector('span')).toHaveClass(styles.dot);
    expect(trigger.querySelector('span')).toHaveAttribute('aria-hidden', 'true');
    const dialog = await openInbox();
    expect(within(dialog).getByText('摘要1')).toBeVisible();
    expect(dialog.querySelector('time')).toHaveAttribute('datetime', quarter.created_at);
    fireEvent.click(within(dialog).getByRole('link'));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/update'));
    expect(request).toHaveBeenCalledWith('/api/notifications', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ id: quarter.id }), headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
    }));
    expect(trigger.querySelector('span')).toBeNull();
    expect(dialog).not.toBeInTheDocument();
  });

  it('orders all five categories by timestamp even across read states and marks all read', async () => {
    rows = [quarter, make('admin_override', '成交已作废', 2), feedback, make('lease_transfer_mention', '提到了你', 4),
      { ...make('tour_request', '客户预约', 5), is_read: true }];
    mount();
    const dialog = await openInbox();
    const links = within(dialog).getAllByRole('link');
    expect(links).toHaveLength(5);
    expect(links[0]).toHaveTextContent('客户预约');
    expect(links[2]).toHaveTextContent('收到用户反馈');
    fireEvent.click(within(dialog).getByRole('button', { name: '全部标为已读' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '消息提醒' })).toBeVisible());
    expect(request).toHaveBeenCalledWith('/api/notifications', expect.objectContaining({ method: 'POST', body: '{"all":true}' }));
    expect(within(dialog).getByRole('button', { name: '全部标为已读' })).toBeDisabled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('shows three named open projects and marks the reminder read before opening the selected building', async () => {
    const buildings = ['国贸一期', '数码大厦', '东郊产业园'].map((name, index) => ({
      id: 'project-' + index, name, target_href: '/update?buildingId=project-' + index + '&kind=' + (index === 2 ? 'future' : 'stock'),
    }));
    rows = [{ ...quarter, summary: '名下还有 7 栋楼宇待提交', target_href: buildings[0].target_href, quarter_buildings: buildings }];
    mount();
    const dialog = within(await openInbox());
    expect(dialog.getByText('名下还有 7 栋楼宇待提交')).toBeVisible();
    for (const building of buildings) {
      expect(dialog.getByRole('link', { name: building.name })).toHaveAttribute('href', building.target_href);
    }
    fireEvent.click(dialog.getByRole('link', { name: buildings[2].name }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(buildings[2].target_href));
    expect(request).toHaveBeenLastCalledWith('/api/notifications',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ id: quarter.id }) }));
  });

  it('acknowledges an administrator notification and preserves the exact feedback ID', async () => {
    const href = '/admin?section=operations&tab=feedback&issueId=13000000-0000-4000-8000-000000000031';
    rows = [{ ...feedback, target_href: href }];
    mount();
    const dialog = await openInbox();
    fireEvent.click(within(dialog).getByRole('link', { name: /收到用户反馈/ }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(href));
    expect(request).toHaveBeenLastCalledWith('/api/notifications',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ id: feedback.id }) }));
  });

  it.each(['viewer', 'editor'])('hides admin feedback and its unread indicator for %s', async role => {
    mocks.role = role;
    rows = [feedback, { ...quarter, is_read: true }];
    mount();
    fireEvent.click(screen.getByRole('button', { name: '消息提醒' }));
    await screen.findByText(quarter.title);
    expect(screen.queryByText(feedback.title)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '消息提醒' }).querySelector('span')).toBeNull();
  });

  it.each(['admin', 'editor'])('opens the exact appointment and acknowledges the tour reminder for %s', async role => {
    mocks.role = role;
    const tour = { ...make('tour_request', '收到客户看房预约'), target_href: '/intelligence/pitch/shares?requestId=appointment-id' };
    rows = [tour];
    mount();
    const dialog = await openInbox();
    fireEvent.click(within(dialog).getByRole('link', { name: /收到客户看房预约/ }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(tour.target_href));
    expect(request).toHaveBeenLastCalledWith('/api/notifications',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ id: tour.id }) }));
    expect(screen.getByRole('button', { name: '消息提醒' }).querySelector('span')).toBeNull();
  });

  it('fetches the scoped inbox on a realtime insert and unsubscribes on unmount', async () => {
    rows = [{ ...quarter, is_read: true }];
    const view = mount();
    fireEvent.click(screen.getByRole('button', { name: '消息提醒' }));
    const dialog = await screen.findByRole('dialog', { name: '消息提醒' });
    expect(await within(dialog).findByText(quarter.title)).toBeInTheDocument();
    expect(mocks.on).toHaveBeenCalledWith('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'user_notifications', filter: 'user_id=eq.owner',
    }, expect.any(Function));

    const readsBeforeInsert = request.mock.calls.length;
    rows = [make('tour_request', '收到看房预约')];
    await act(async () => { await realtimeRefresh?.(); });
    await waitFor(() => {
      expect(request.mock.calls.length).toBeGreaterThan(readsBeforeInsert);
      expect(screen.getByRole('button', { name: '消息提醒，有未读' })).toBeInTheDocument();
    });
    view.unmount();
    expect(mocks.removeChannel).toHaveBeenCalledWith({ topic: 'personal-inbox' });
  });

  function preview(targetUserId: string) {
    mocks.impersonating = true;
    mocks.target = targetUserId;
    mocks.role = 'editor';
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ targetUserId, sessionId: 'preview-' + targetUserId }));
  }

  it('uses the complete employee count, keeps the dot and follows links without posting a receipt', async () => {
    preview('employee');
    const mention = { ...make('lease_transfer_mention', '收到提及'), target_href: '/?message=108' };
    request.mockImplementation(async () => Response.json({ notifications: [mention], unreadCount: 102 }));
    mount();
    for (let i = 0; i < 2; i++) {
      const dialog = within(await openInbox());
      expect(dialog.getByText(/102 条未读/)).toBeVisible();
      expect(dialog.getByRole('button', { name: '全部标为已读' })).toBeDisabled();
      const destination = dialog.getByRole('link', { name: /收到提及/ });
      expect(destination).toHaveAttribute('data-unread', 'true');
      fireEvent.click(destination);
      expect(mocks.push).toHaveBeenLastCalledWith(mention.target_href);
    }
    expect(mocks.channel).not.toHaveBeenCalled();
    for (const [url, options] of request.mock.calls) {
      expect(url).toBe('/api/notifications');
      expect(options).toMatchObject({ method: 'GET', cache: 'no-store', headers: {
        [IMPERSONATION_REQUEST_HEADER]: 'employee', [IMPERSONATION_SESSION_HEADER]: 'preview-employee',
      } });
      expect(options.body).toBeUndefined();
    }
  });

  it('clears the old inbox immediately when switching employees with a shared cache', async () => {
    preview('first');
    rows = [{ ...quarter, title: '第一位员工的提醒' }];
    const cache = new Map();
    const ui = () => <SWRConfig value={{ provider: () => cache }}><NotificationBell /></SWRConfig>;
    const view = render(ui());
    const first = await openInbox();
    expect(within(first).getByText(rows[0].title)).toBeVisible();
    preview('second');
    rows = [{ ...quarter, title: '第二位员工的提醒', is_read: true }];
    view.rerender(ui());
    expect(screen.queryByText('第一位员工的提醒')).toBeNull();
    const next = screen.getByRole('button', { name: '消息提醒' });
    expect(next.querySelector('span')).toBeNull();
    fireEvent.click(next);
    expect(await screen.findByText(rows[0].title)).toBeVisible();
    expect(request.mock.lastCall?.[1]?.headers).toMatchObject({
      [IMPERSONATION_REQUEST_HEADER]: 'second', [IMPERSONATION_SESSION_HEADER]: 'preview-second',
    });
  });

  it('never falls back to a personal inbox while the simulation identity is incomplete', () => {
    mocks.impersonating = true;
    mount();
    expect(screen.queryByRole('button')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('retains unread status and offers another attempt if the receipt fails', async () => {
    rows = [quarter];
    mount();
    const dialog = await openInbox();
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    fireEvent.click(within(dialog).getByRole('link'));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: '消息提醒，有未读' })).toBeVisible();
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('link'));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/update'));
  });

  it('docks the notification popover flush to an enclosing header bottom edge without overlapping or gapping', async () => {
    const view = render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <header data-testid="nav-header">
          <NotificationBell />
        </header>
      </SWRConfig>,
    );
    const header = view.getByTestId('nav-header');
    const trigger = screen.getByRole('button', { name: '消息提醒' });
    vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({
      top: 0, bottom: 59, left: 0, right: 1280, width: 1280, height: 59, x: 0, y: 0, toJSON: () => ({}),
    });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      top: 10, bottom: 48, left: 1080, right: 1118, width: 38, height: 38, x: 1080, y: 10, toJSON: () => ({}),
    });

    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: '消息提醒' });
    expect(Number.parseFloat(dialog.style.top)).toBe(59);
    expect(dialog.dataset.docked).toBe('true');
  });
});
