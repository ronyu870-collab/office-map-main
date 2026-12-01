import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RecommendationBuildingSource } from '@/src/lib/intelligence/recommendationEngine';
import type { ProposalDraft } from '@/src/lib/intelligence/proposalDraft';
import type { AuthSessionResult } from '@/src/services/Auth';

const fixture = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  read: vi.fn<(reference: string, ids: string[], token: string, signal: AbortSignal) => Promise<RecommendationBuildingSource[]>>(),
  user: 'operator-one', operator: 'operator-one', token: 'token-one', login: 'login-one', role: 'admin',
}));
function currentSession() {
  return {
    user: { id: fixture.user, email: 'proposal@example.test' },
    session: { access_token: fixture.token, user: { id: fixture.operator } },
    role: fixture.role, sessionId: fixture.login,
  } as AuthSessionResult;
}
vi.mock('next/navigation', () => ({ useRouter: () => fixture.router }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({ status: 'authenticated', session: currentSession() }) }));
vi.mock('@/src/services/intelligenceApi', () => ({ readProposalCandidates: fixture.read }));
vi.mock('@/src/utils/audit', () => ({ logAction: vi.fn() }));
import { getProposalDraftScope, PROPOSAL_DRAFT_EVENT } from '@/src/lib/intelligence/proposalDraft';
import { PROPOSAL_DRAFT_STORAGE_KEY } from '@/src/lib/intelligence/proposalDraftStorage';
import { ProposalWorkspace } from '../ProposalWorkspace';

const draft: ProposalDraft = { version: 1, clientName: '', requirementFingerprint: 'fixture', proposalReference: 'original-result', updatedAt: '2026-11-10T00:00:00Z',
  requirement: { parsed: { city: '北京', locations: [], area: { minSqm: null, maxSqm: null }, rent: { minDailyRmbSqm: null, maxDailyRmbSqm: null, basis: 'unspecified' },
    moveInMonth: null, grades: [], metro: { preferred: false, maxDistanceMeters: null }, greenCertifications: [], otherPreferences: [], unresolved: [] },
    capabilities: [], appliedCapabilities: [], evaluationCapabilities: [] },
  items: [{ buildingId: 'alpha', buildingName: '合成甲楼', addedAt: '2026-11-10' }, { buildingId: 'beta', buildingName: '合成乙楼', addedAt: '2026-11-10' }],
};
function setDraft(next = draft) {
  window.sessionStorage.setItem(PROPOSAL_DRAFT_STORAGE_KEY, JSON.stringify({ scope: getProposalDraftScope(currentSession()), draft: next }));
  window.dispatchEvent(new Event(PROPOSAL_DRAFT_EVENT));
}
const names = () => screen.getAllByRole('article').map(article => within(article).getByRole('heading').textContent);
function candidate(id: string, name: string): RecommendationBuildingSource {
  return { id, name, grade: 'A', submarket: '', district: '', metricPeriod: '2026 Q3', brochure: null,
    metrics: { netEffectiveRentMonthly: 100, askingRentMonthly: null, vacancyRate: null, managementFee: null } };
}
beforeEach(() => {
  fixture.user = 'operator-one'; fixture.operator = 'operator-one'; fixture.token = 'token-one'; fixture.login = 'login-one'; fixture.role = 'admin';
  fixture.read.mockReset().mockImplementation(async (_reference, ids) => ids.map(id => candidate(id, id === 'alpha' ? '合成甲楼' : '合成乙楼')));
  window.sessionStorage.clear(); setDraft();
});
afterEach(cleanup);

it('keeps selected facts while renaming the client and reordering the same buildings', async () => {
  render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  const input = screen.getByPlaceholderText('例如：XX科技有限公司');
  fireEvent.change(input, { target: { value: '合成客户' } });
  await act(async () => { fireEvent.blur(input); });
  expect(fixture.read).toHaveBeenCalledTimes(1);
  expect(input).toHaveValue('合成客户');
  await act(async () => { fireEvent.click(within(screen.getAllByRole('article')[0]).getByRole('button', { name: '下移' })); });
  expect(names()).toEqual(['合成乙楼', '合成甲楼']);
  expect(fixture.read).toHaveBeenCalledTimes(1);
});

it('re-reads a changed set and does not show older results after a token refresh in the same login', async () => {
  const view = render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  await act(async () => setDraft({ ...draft, items: draft.items.slice(0, 1) }));
  expect(names()).toEqual(['合成甲楼']);
  expect(fixture.read).toHaveBeenLastCalledWith('original-result', ['alpha'], 'token-one', expect.any(AbortSignal));
  fixture.token = 'token-refreshed';
  let finish!: (value: RecommendationBuildingSource[]) => void;
  fixture.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  view.rerender(<ProposalWorkspace />);
  expect(screen.queryByRole('heading', { name: '合成甲楼' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '打印 / 导出 PDF' })).toBeDisabled();
  await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(3));
  await act(async () => finish([candidate('alpha', '另一个会话的结果')]));
  expect(await screen.findByRole('heading', { name: '另一个会话的结果' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '打印 / 导出 PDF' })).toBeEnabled();
});

it('never shows a previous account’s client name or re-reads its candidate IDs', async () => {
  const view = render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  const name = screen.getByPlaceholderText('例如：XX科技有限公司');
  fireEvent.change(name, { target: { value: '上一账号的合成客户' } });
  await act(async () => { fireEvent.blur(name); });
  expect(name).toHaveValue('上一账号的合成客户');

  fixture.user = 'operator-two'; fixture.operator = 'operator-two'; fixture.token = 'token-two'; fixture.login = 'login-two';
  view.rerender(<ProposalWorkspace />);
  expect(await screen.findByText('还没有客户方案草稿')).toBeInTheDocument();
  expect(screen.queryByDisplayValue('上一账号的合成客户')).not.toBeInTheDocument();
  expect(window.sessionStorage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).toBeNull();
  expect(fixture.read).toHaveBeenCalledTimes(1);
});

it.each(['simulated identity', 'new login', 'changed role'])('scopes the draft separately after a %s', async transition => {
  const view = render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  if (transition === 'simulated identity') fixture.user = 'simulated-user';
  if (transition === 'new login') fixture.login = 'login-two';
  if (transition === 'changed role') fixture.role = 'viewer';
  view.rerender(<ProposalWorkspace />);
  expect(await screen.findByText(transition !== 'new login' ? '当前账号未开放业务智能试用功能。' : '还没有客户方案草稿')).toBeInTheDocument();
  expect(fixture.read).toHaveBeenCalledTimes(1);
});

it('discards an unowned draft from the older browser storage format', async () => {
  const legacy = 'colliers:intelligence-proposal-draft:v1';
  window.sessionStorage.clear();
  window.sessionStorage.setItem(legacy, JSON.stringify(draft));
  render(<ProposalWorkspace />);
  expect(await screen.findByText('还没有客户方案草稿')).toBeInTheDocument();
  expect(window.sessionStorage.getItem(legacy)).toBeNull();
  expect(fixture.read).not.toHaveBeenCalled();
});


it('keeps old drafts but refuses to silently assign the current quarter to them', async () => {
  setDraft({ ...draft, proposalReference: undefined });
  render(<ProposalWorkspace />);
  await screen.findByText(/草稿缺少可核验的季度引用/);
  expect(fixture.read).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '打印 / 导出 PDF' })).toBeDisabled();
});
