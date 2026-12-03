import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildRecommendationPlan, type RecommendationResponse } from '@/src/lib/intelligence/recommendationEngine';
import { IntelligenceRecommendationWorkspace } from '../IntelligenceRecommendationWorkspace';

const state = vi.hoisted(() => ({
  userId: 'owner',
  push: vi.fn(),
  recommend: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({
  status: 'authenticated',
  session: { user: { id: state.userId }, session: { user: { id: state.userId }, access_token: 'token' }, role: 'admin' },
}) }));
vi.mock('@/src/config/intelligencePreview', () => ({ isIntelligencePreviewEnabled: () => true }));
vi.mock('@/src/services/impersonationHeaders', () => ({ getImpersonationTargetUserId: () => null }));
vi.mock('@/src/lib/intelligence/proposalDraft', () => ({ getProposalDraftScope: () => 'proposal-scope', beginProposalDraft: () => ({}) }));
vi.mock('@/src/services/intelligenceApi', () => ({ recommendIntelligenceBuildings: state.recommend }));

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const original = '优先成熟的物业管理';
const response: RecommendationResponse = {
  plan: buildRecommendationPlan({
    parsed: {
      city: '北京', locations: [], area: { minSqm: null, maxSqm: null }, rent: { minDailyRmbSqm: null, maxDailyRmbSqm: null, basis: 'unspecified' },
      moveInMonth: null, grades: [], metro: { preferred: false, maxDistanceMeters: null },
      greenCertifications: [], otherPreferences: ['成熟的物业管理'], unresolved: [],
    },
    capabilities: [],
    meta: { model: 'fixture', durationMs: 0, inputTokens: 0, outputTokens: 0 },
  }, original, ids.map((id, index) => ({
    id, name: `测试楼宇 ${index + 1}`, grade: 'A', district: '朝阳区', submarket: 'CBD', metricPeriod: null, metrics: {}, brochure: null,
  }))),
  meta: { generatedAt: '2026-12-02', universeCount: 2, latestMetricPeriod: null, returnedCount: 2, rankingVersion: 'fixture' },
};

beforeEach(() => {
  state.userId = 'owner';
  state.push.mockReset();
  state.recommend.mockReset().mockResolvedValue(response);
  sessionStorage.clear();
});
afterEach(cleanup);
const input = () => screen.getByRole('textbox', { name: '客户需求' });
async function generate() {
  fireEvent.change(input(), { target: { value: original } });
  fireEvent.click(screen.getByRole('button', { name: '开始推荐' }));
  await screen.findByRole('heading', { name: '测试楼宇 1' });
}

it('restores the text, generated candidates, selection and expanded analysis for the same account', async () => {
  const first = render(<IntelligenceRecommendationWorkspace />);
  await generate();
  fireEvent.click(screen.getAllByRole('button', { name: 'AI 预选' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '展开分析' })[0]);
  fireEvent.change(input(), { target: { value: '正在修改的客户需求' } });
  first.unmount();
  const second = render(<IntelligenceRecommendationWorkspace />);
  expect(input()).toHaveValue('正在修改的客户需求');
  expect(screen.getByRole('heading', { name: '测试楼宇 1' })).toBeVisible();
  expect(screen.getByText('方案候选 1 / 5')).toBeVisible();
  expect(screen.getByRole('button', { name: '收起分析' })).toBeVisible();
  state.userId = 'another-owner';
  second.rerender(<IntelligenceRecommendationWorkspace />);
  expect(input()).toHaveValue('');
  expect(screen.queryByRole('heading', { name: '测试楼宇 1' })).not.toBeInTheDocument();
});

it('can locate a selected soft-requirement candidate but blocks delivery when recalculation is needed', async () => {
  render(<IntelligenceRecommendationWorkspace />);
  await generate();
  fireEvent.click(screen.getByRole('button', { name: /在地图核验/ }));
  expect(new URL(state.push.mock.calls[0][0], location.origin).searchParams.getAll('candidate')).toEqual(ids);
  state.push.mockClear();
  fireEvent.click(screen.getAllByRole('button', { name: 'AI 预选' })[1]);
  fireEvent.click(screen.getByRole('button', { name: /在地图核验/ }));
  const href = state.push.mock.calls[0]?.[0];
  expect(href && new URL(href, location.origin).searchParams.get('building')).toBe(ids[0]);
  const requirement = input();
  requirement.focus();
  fireEvent.change(requirement, { target: { value: '改为关注交通' } });
  expect(screen.getByRole('heading', { name: '测试楼宇 1' })).toBeVisible();
  expect(screen.getByRole('button', { name: /在地图核验/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /生成方案/ })).toBeDisabled();
  let resolve!: (value: RecommendationResponse) => void;
  state.recommend.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  fireEvent.keyDown(requirement, { key: 'Enter', ctrlKey: true });
  expect(state.recommend).toHaveBeenLastCalledWith('改为关注交通', 'token', expect.any(AbortSignal));
  expect(screen.getByRole('button', { name: /在地图核验/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /生成方案/ })).toBeDisabled();
  await act(async () => resolve(response));
  expect(input()).toBe(requirement);
  expect(requirement).toHaveFocus();
  expect(requirement).toHaveValue('改为关注交通');
  expect(screen.getByRole('button', { name: /生成方案/ })).toBeEnabled();
});

it('shows every verification condition in engine priority order', async () => {
  const items = ['实时面积', '交付日期', '地铁距离', '未解析需求', '尚未量化的偏好'];
  const [first, ...remaining] = response.plan.recommendations;
  const sharedCaution = '标准层约 2,000㎡，仅供空间尺度参考，不代表当前有对应可租单元';
  const projectCaution = '现有楼书数据未验证客户要求的绿色认证';
  state.recommend.mockResolvedValueOnce({
    ...response,
    plan: {
      ...response.plan,
      verificationRequired: items,
      recommendations: [{ ...first, cautions: [sharedCaution, projectCaution] }, ...remaining],
    },
  });
  render(<IntelligenceRecommendationWorkspace />);
  await generate();
  const header = screen.getByRole('heading', { name: '待确认' });
  const list = within(header.parentElement!).getAllByRole('listitem');
  expect(list.map(item => item.textContent)).toEqual(items);
  const firstCard = within(screen.getAllByRole('article')[0]);
  fireEvent.click(firstCard.getByRole('button', { name: '展开分析' }));
  expect(firstCard.getByText(projectCaution)).toBeVisible();
  expect(firstCard.queryByText(sharedCaution)).not.toBeInTheDocument();
});

it('shows the client requirement without pilot or model badges', () => {
  render(<IntelligenceRecommendationWorkspace />);
  expect(input()).toBeVisible();
  expect(screen.queryByText(/Pilot Preview|DeepSeek/i)).not.toBeInTheDocument();
});

it.each([
  ['望京／酒仙桥 · 地铁便利', '望京或酒仙桥，800–1200㎡，预算7元以内，11月入住，优先甲级项目、地铁便利'],
  ['CBD 甲级 · 预算控制', 'CBD，预算9元以内，只考虑甲级写字楼，地铁方便，优先LEED认证'],
  ['中关村 · 成本与物业', '中关村，500–800㎡，控制成本，优先交通便利和成熟物业管理'],
])('fills the original example for %s without requesting a recommendation', (label, text) => {
  render(<IntelligenceRecommendationWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(input()).toHaveValue(text);
  expect(state.recommend).not.toHaveBeenCalled();
});
