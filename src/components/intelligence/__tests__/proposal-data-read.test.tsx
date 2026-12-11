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
import { proposalDraftStorageKey } from '@/src/lib/intelligence/proposalDraftStorage';
import { ProposalWorkspace } from '../ProposalWorkspace';

const draft: ProposalDraft = { version: 1, clientName: '', requirementFingerprint: 'fixture', proposalReference: 'original-result', updatedAt: '2026-11-10T00:00:00Z',
  requirement: { parsed: { city: '北京', locations: [], area: { minSqm: null, maxSqm: null }, rent: { minDailyRmbSqm: null, maxDailyRmbSqm: null, basis: 'unspecified' },
    moveInMonth: null, grades: [], metro: { preferred: false, maxDistanceMeters: null }, greenCertifications: [], otherPreferences: [], unresolved: [] },
    capabilities: [], appliedCapabilities: [], evaluationCapabilities: [] },
  items: [{ buildingId: 'alpha', buildingName: '合成甲楼', addedAt: '2026-11-10' }, { buildingId: 'beta', buildingName: '合成乙楼', addedAt: '2026-11-10' }],
};
function setDraft(next = draft) {
  const scope = getProposalDraftScope(currentSession())!;
  window.sessionStorage.setItem(proposalDraftStorageKey(scope), JSON.stringify({ scope, draft: next }));
  window.dispatchEvent(new Event(PROPOSAL_DRAFT_EVENT));
}
const names = () => screen.getAllByRole('article').map(article => within(article).getByRole('heading', { level: 2 }).textContent);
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

it('keeps selected facts and prints the current order after editing the draft', async () => {
  render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  const firstCandidate = within(screen.getAllByRole('article')[0]);
  expect(screen.getAllByText('数据期 2026 Q3')).toHaveLength(1);
  expect(firstCandidate.queryByText(/数据期/)).not.toBeInTheDocument();
  expect(firstCandidate.getByText('100 元/㎡/月')).toBeVisible();
  expect(screen.queryByRole('heading', { name: '客户需求' })).not.toBeInTheDocument();
  expect(firstCandidate.queryByRole('heading', { name: '需求匹配' })).not.toBeInTheDocument();
  expect(firstCandidate.queryByRole('heading', { name: '项目亮点' })).not.toBeInTheDocument();
  const input = screen.getByRole('textbox', { name: '客户 / 项目名称' });
  fireEvent.change(input, { target: { value: '合成客户' } });
  await act(async () => { fireEvent.blur(input); });
  expect(fixture.read).toHaveBeenCalledTimes(1);
  expect(input).toHaveValue('合成客户');
  await act(async () => { fireEvent.click(within(screen.getAllByRole('article')[0]).getByRole('button', { name: '下移' })); });
  expect(names()).toEqual(['合成乙楼', '合成甲楼']);
  expect(fixture.read).toHaveBeenCalledTimes(1);

  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  try {
    fireEvent.click(screen.getByRole('button', { name: '打印 / 导出 PDF' }));
    const review = await screen.findByRole('dialog', { name: '核对打印 / PDF' });
    expect(review).toHaveTextContent('合成客户 · 2 个候选，按当前顺序：合成乙楼、合成甲楼');
    fireEvent.click(within(review).getByRole('button', { name: '打开打印预览' }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  } finally {
    print.mockRestore();
  }
});

it('shows different quarters on their own buildings and keeps only additional facts in highlights', async () => {
  setDraft({
    ...draft,
    requirement: {
      ...draft.requirement,
      parsed: { ...draft.requirement.parsed, grades: ['A'] },
      capabilities: [{ key: 'grade', label: '项目等级', value: '甲级', status: 'supported', explanation: '', dataBasis: null }],
      evaluationCapabilities: ['grade'],
    },
  });
  fixture.read.mockResolvedValueOnce([
    {
      ...candidate('alpha', '合成甲楼'),
      district: '朝阳区',
      submarket: 'CBD',
      metrics: { netEffectiveRentMonthly: 100, vacancyRate: 0.12, managementFee: 30 },
      brochure: {
        address: '建国路 1 号', developer: '合成开发公司', metroAccess: '国贸站步行 5 分钟',
        standardFloorArea: 2000, propertyManagement: null, leedCertification: '金级',
        wellCertification: null, greenBuildingStandard: null, completionDate: null,
      },
    },
    { ...candidate('beta', '合成乙楼'), metricPeriod: '2026 Q2' },
  ]);
  render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  const [first, second] = screen.getAllByRole('article');
  expect(within(first).getByText('数据期 2026 Q3')).toBeVisible();
  expect(within(second).getByText('数据期 2026 Q2')).toBeVisible();
  expect(screen.getAllByText(/^数据期/)).toHaveLength(2);
  expect(screen.getByRole('heading', { name: '客户需求' })).toBeVisible();
  expect(within(first).getByRole('heading', { name: '需求匹配' })).toBeVisible();
  const highlights = within(first).getByRole('heading', { name: '项目亮点' }).parentElement;
  expect(highlights).toHaveTextContent('合成开发公司');
  expect(highlights).toHaveTextContent('国贸站步行 5 分钟');
  expect(highlights).toHaveTextContent('LEED金级');
  expect(highlights).not.toHaveTextContent(/朝阳区|CBD|净有效租金|空置率|标准层面积|物业费/);
  expect(within(second).queryByRole('heading', { name: '项目亮点' })).not.toBeInTheDocument();
});

it('distinguishes an unverified building grade from a confirmed mismatch', async () => {
  setDraft({
    ...draft,
    requirement: {
      ...draft.requirement,
      parsed: { ...draft.requirement.parsed, grades: ['A'] },
      capabilities: [{ key: 'grade', label: '项目等级', value: '甲级', status: 'supported', explanation: '', dataBasis: null }],
      evaluationCapabilities: ['grade'],
    },
  });
  fixture.read.mockResolvedValueOnce([
    { ...candidate('alpha', '合成甲楼'), grade: '' },
    { ...candidate('beta', '合成乙楼'), grade: 'B' },
  ]);
  render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  const [unverified, mismatch] = screen.getAllByRole('article');
  expect(within(unverified).getByText('待核验')).toBeVisible();
  expect(within(unverified).queryByText('未匹配')).not.toBeInTheDocument();
  expect(within(mismatch).getByText('未匹配')).toBeVisible();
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

  const previousScope = getProposalDraftScope(currentSession())!;
  fixture.user = 'operator-two'; fixture.operator = 'operator-two'; fixture.token = 'token-two'; fixture.login = 'login-two';
  view.rerender(<ProposalWorkspace />);
  expect(await screen.findByText('还没有客户方案草稿')).toBeInTheDocument();
  expect(screen.queryByDisplayValue('上一账号的合成客户')).not.toBeInTheDocument();
  expect(window.sessionStorage.getItem(proposalDraftStorageKey(previousScope))).toContain('上一账号的合成客户');
  expect(window.sessionStorage.getItem(proposalDraftStorageKey(getProposalDraftScope(currentSession())!))).toBeNull();
  expect(fixture.read).toHaveBeenCalledTimes(1);
});

it.each(['simulated identity', 'new login', 'changed role'])('scopes the draft separately after a %s', async transition => {
  const view = render(<ProposalWorkspace />);
  await screen.findByRole('heading', { name: '合成甲楼' });
  if (transition === 'simulated identity') fixture.user = 'simulated-user';
  if (transition === 'new login') fixture.login = 'login-two';
  if (transition === 'changed role') fixture.role = 'viewer';
  view.rerender(<ProposalWorkspace />);
  if (transition === 'new login') expect(await screen.findByText('还没有客户方案草稿')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: '合成甲楼' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '打印 / 导出 PDF' })).not.toBeInTheDocument();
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

it('keeps the client name input focused across draft updates', async () => {
  setDraft(draft);
  render(<ProposalWorkspace />);
  const input = await screen.findByLabelText('客户 / 项目名称') as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: '星辰科技' } });
  expect(input).toHaveFocus();
  expect(input.value).toBe('星辰科技');
});
