import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareManagementSnapshot } from '@/src/lib/pitch-v2/share-management';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { ShareAndBookingManager } from '../ShareAndBookingManager';

const mocks = vi.hoisted(() => ({ role: 'admin', request: vi.fn() }));
vi.mock('@/src/components/SessionProvider', () => ({
  useAppSession: () => ({ status: 'authenticated', session: { role: mocks.role, sessionId: 'session', user: { id: 'actor' } } }),
}));
vi.mock('@/src/contexts/ImpersonationContext', () => ({ useImpersonation: () => ({ isImpersonating: false }) }));
vi.mock('../client', async () => {
  const { useRef } = await import('react');
  return {
    pitchRequest: mocks.request,
    usePitchRequestLifetime: () => useRef(new AbortController()),
    PitchRequestError: Error,
  };
});

const shareId = '12345678-1111-4111-8111-111111111111';
const bookingId = '12345678-1111-4111-8111-111111111112';
const advisor = { id: '12345678-1111-4111-8111-111111111113', name: '陆顾问' };
const timestamp = '2026-12-15T13:00:00Z';
const snapshot: ShareManagementSnapshot = {
  canAssign: true,
  shares: [{
    id: shareId, title: '国贸选址建议', creatorName: '周顾问', edition: 'client', createdAt: timestamp,
    expiresAt: timestamp, status: 'active', viewCount: 9, bookingCount: 1,
  }],
  bookings: [{
    id: bookingId, shareId, shareTitle: '国贸选址建议', name: '陈女士', company: '春和咨询',
    contact: 'chen@example.test', buildings: ['正大中心'], slot: 'weekday-afternoon',
    followUpStatus: 'pending', assignedTo: null, assigneeName: null, followUpNote: null,
    createdAt: timestamp, updatedAt: timestamp,
  }],
  advisors: [advisor],
};

beforeEach(() => {
  mocks.role = 'admin';
  mocks.request.mockReset().mockResolvedValueOnce(snapshot);
});

afterEach(cleanup);

describe('ShareAndBookingManager', () => {
  it('focuses the requested booking, updates status and lets an admin reassign and save a note', async () => {
    render(<ShareAndBookingManager requestId={bookingId} />);
    const heading = await screen.findByRole('heading', { name: '陈女士' });
    const row = heading.closest('li')!;
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveAttribute('data-selected', 'true');
    expect(within(row).getByText('工作日下午')).toBeInTheDocument();
    const booking = snapshot.bookings[0];
    mocks.request.mockResolvedValueOnce({ ...booking, followUpStatus: 'contacted' });
    fireEvent.change(within(row).getByLabelText('跟进状态 · 陈女士'), { target: { value: 'contacted' } });
    expect(await screen.findByText('跟进状态已更新')).toBeVisible();

    mocks.request.mockResolvedValueOnce({ ...booking, followUpStatus: 'contacted', assignedTo: advisor.id, assigneeName: advisor.name });
    fireEvent.change(within(row).getByLabelText('负责顾问 · 陈女士'), { target: { value: advisor.id } });
    expect(await screen.findByText('负责顾问已更新')).toBeVisible();
    expect(mocks.request).toHaveBeenLastCalledWith('shares',
      { action: 'update_booking', requestId: bookingId, followUpStatus: 'contacted', assignedTo: advisor.id }, expect.any(AbortSignal));

    const note = '客户已确认次日下午到访';
    mocks.request.mockResolvedValueOnce({ ...booking, followUpStatus: 'contacted', assignedTo: advisor.id, assigneeName: advisor.name, followUpNote: note });
    fireEvent.click(within(row).getByText('跟进备注'));
    fireEvent.change(within(row).getByLabelText('跟进备注 · 陈女士'), { target: { value: note } });
    fireEvent.click(within(row).getByRole('button', { name: '保存备注' }));
    expect(await screen.findByText('跟进备注已保存')).toBeVisible();
    expect(mocks.request).toHaveBeenLastCalledWith('shares',
      { action: 'update_booking', requestId: bookingId, followUpStatus: 'contacted', followUpNote: note }, expect.any(AbortSignal));
  });

  it('waits for revocation confirmation and removes the active client link on success', async () => {
    render(<ShareAndBookingManager />);
    const revoke = await screen.findByRole('button', { name: '撤销链接 · 国贸选址建议' });
    expect(screen.getByRole('link', { name: '国贸选址建议' })).toHaveAttribute('href', '/intelligence/pitch/shared/' + shareId);
    fireEvent.click(revoke);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    const dialog = await screen.findByRole('dialog', { name: '撤销分享链接' });
    fireEvent.change(within(dialog).getByLabelText('撤销原因（选填）'), { target: { value: '已发新版' } });
    mocks.request.mockResolvedValueOnce({ id: shareId, revokedAt: timestamp });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认撤销' }));
    expect(await screen.findByText('分享链接已撤销')).toBeVisible();
    expect(screen.queryByRole('link', { name: '国贸选址建议' })).not.toBeInTheDocument();
    expect(mocks.request).toHaveBeenLastCalledWith('shares',
      { action: 'revoke', shareId, reason: '已发新版' }, expect.any(AbortSignal));
  });

  it('shows the Editor their booking with no reassignment action', async () => {
    mocks.role = 'editor';
    mocks.request.mockReset().mockResolvedValueOnce({ ...snapshot, canAssign: false, advisors: [] });
    render(<ShareAndBookingManager />);
    expect(await screen.findByRole('heading', { name: '陈女士' })).toBeVisible();
    expect(screen.queryByLabelText('负责顾问 · 陈女士')).not.toBeInTheDocument();
    expect(screen.getByLabelText('跟进状态 · 陈女士')).toBeEnabled();
  });
});

it('打开带看记录本身没有草稿请求，展开备注后恢复但不替顾问提交', async () => {
  const ws = formHarness();
  try {
    ws.seed(formDraft('pitchFollowUp', bookingId), { note: '周一再联系' });
    const page = render(<ShareAndBookingManager requestId={bookingId} />);
    const heading = await screen.findByRole('heading', { name: '陈女士' });
    const row = within(heading.closest('li')!);
    expect(ws.actions).toHaveLength(0);
    fireEvent.click(row.getByText('跟进备注'));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(row.getByLabelText('跟进备注 · 陈女士')).toHaveValue('周一再联系');
    expect(mocks.request).toHaveBeenCalledTimes(1);
    page.unmount();
  } finally { ws.restore(); }
});
