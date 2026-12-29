import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectRoadmapPayload, RoadmapProject, StepStatus } from '@/src/types/projectRoadmap';

import { AdminSidebar } from '../AdminSidebar';
import { ProjectManagementWorkspace } from './ProjectManagementWorkspace';

const { push, useAppSession } = vi.hoisted(() => ({ push: vi.fn(), useAppSession: vi.fn() }));

vi.mock('@/src/components/SessionProvider', () => ({ useAppSession }));

function project(
  title: string, stepTitles: string[], fields: Partial<RoadmapProject> = {}, firstStatus: StepStatus = 'planned',
): RoadmapProject {
  return {
    title, tone: 'planned', status: '规划中', progress: 0, keywords: ['进度'],
    summary: `${title}定位`, detail: `${title}说明`, links: [], outputs: [],
    steps: stepTitles.map((title, index) => ({
      label: title, title, status: index === 0 ? firstStatus : firstStatus === 'done' ? 'done' : 'planned',
      detail: `整理${title}材料`, deliverable: `${title}清单`, acceptance: `核对${title}记录`,
    })),
    ...fields,
  };
}

const initialData: ProjectRoadmapPayload = {
  stations: [
    { title: '已稳固底座', period: '26 年已成型', projects: ['building-base', 'lease-base', 'ops-base'] },
    { title: '当下重心', period: '26 Q4 — 27 初', projects: ['q4-report', 'annual-report', 'research-center'] },
    { title: '同步攻坚', period: '并行重构 · 次于报告', projects: ['pitch-ppt', 'ai-hub'] },
    { title: '后续规划', period: '27 年主线推进', projects: ['lead-gen', 'client-archive', 'deal-execution', 'external-intel'] },
  ],
  projects: {
    'building-base': project('楼宇与市场底盘', ['主档', '对比', '填报', '归档'], {
      tone: 'stable', status: '已稳固', progress: 100, outputs: ['q4-report', 'client-archive'],
    }, 'done'),
    'lease-base': project('租赁成交底盘', ['成交', '历史', '租约'], { outputs: ['client-archive'] }, 'done'),
    'ops-base': project('资料与运维底座', ['归档', '权限', '备份'], { outputs: ['building-base'] }, 'done'),
    'q4-report': project('2026 Q4 季度报告', ['现状盘点', '观点', '外部输入', '图表', '成稿'], {
      tone: 'priority', status: '首要交付', progress: 15, blocker: '尚待盘点',
      links: [{ label: '北京写字楼季度研究', href: '/quarterly-research/v2' }], outputs: ['annual-report', 'pitch-ppt'],
    }, 'current'),
    'annual-report': project('2026 全年报告', ['框架', '年度数据', '展望', '发布'], { outputs: ['q4-report'] }),
    'research-center': project('研究报告中心', ['视觉', '模板', '阅读', '上线']),
    'pitch-ppt': project('核心方案 PPT', ['生成', '需求', '市场', '筛选', '比较', '测算'], { tone: 'rework' }, 'repair'),
    'ai-hub': project('AI 与知识库中枢', ['检索', '问答', '协同', '归档']),
    'lead-gen': project('智能获客引擎', ['内源', '外源', '分级', '关键人'], { blocker: '等待立项' }),
    'client-archive': project('客户与带看档案', ['回访', '计划', '照片', '标签'], { outputs: ['building-base'] }),
    'deal-execution': project('谈判与交易执行', ['谈判', '条款', '审批', '成交'], { outputs: ['lease-base'] }),
    'external-intel': project('外部情报与数据采集', ['同行', '宏观', '楼宇', '主题']),
  },
};

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin',
  useRouter: () => ({ push }),
}));

const dialogPrototype = HTMLDialogElement.prototype;
const originalShowModal = Object.getOwnPropertyDescriptor(dialogPrototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(dialogPrototype, 'close');

beforeEach(() => {
  // jsdom has no browser top layer. Keep React's open/close lifecycle observable.
  Object.defineProperty(dialogPrototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) { this.open = true; },
  });
  Object.defineProperty(dialogPrototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) { this.open = false; },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAppSession.mockReset();
  document.body.style.overflow = '';
  push.mockClear();
  if (originalShowModal) Object.defineProperty(dialogPrototype, 'showModal', originalShowModal);
  else Reflect.deleteProperty(dialogPrototype, 'showModal');
  if (originalClose) Object.defineProperty(dialogPrototype, 'close', originalClose);
  else Reflect.deleteProperty(dialogPrototype, 'close');
});

describe('项目管理', () => {
  it('在高级维护展开后提供项目管理入口，选中后标记当前栏目', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AdminSidebar active="operations" />);
    const toggle = screen.getByRole('button', { name: '高级维护（技术排查）' });
    const system = toggle.closest('section')!;
    expect(within(system).queryByRole('link', { name: '项目管理' })).toBeNull();
    await user.click(toggle);
    const entry = within(system).getByRole('link', { name: '项目管理' });
    await user.click(entry);
    expect(push).toHaveBeenCalledWith('/admin?section=pm', { scroll: false });
    rerender(<AdminSidebar active="pm" />);
    expect(entry).toHaveAttribute('aria-current', 'page');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('用真实会话令牌加载路线图，失败后可以重试', async () => {
    const user = userEvent.setup();
    const uid = 'synthetic-admin';
    useAppSession.mockReturnValue({
      status: 'authenticated',
      session: { user: { id: uid }, role: 'admin', session: { user: { id: uid }, access_token: 'synthetic-token' } },
    });
    const fetchRoadmap = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: '暂时无法读取' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json(initialData));
    vi.stubGlobal('fetch', fetchRoadmap);

    render(<ProjectManagementWorkspace />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载项目路线图');
    expect(screen.queryByRole('list', { name: '项目时间线' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '重试' }));

    expect(await screen.findByRole('list', { name: '项目时间线' })).toBeInTheDocument();
    expect(fetchRoadmap).toHaveBeenCalledTimes(2);
    for (const [url, options] of fetchRoadmap.mock.calls) {
      expect(url).toBe('/api/admin/project-roadmap');
      expect(options.cache).toBe('no-store');
      expect(options.headers.get('authorization')).toBe('Bearer synthetic-token');
    }
  });

  it('按时间线提供四站十二个板块，远期四项独立展示', () => {
    render(<ProjectManagementWorkspace initialData={initialData} />);
    const timeline = screen.getByRole('list', { name: '项目时间线' });
    const stations = within(timeline).getAllByRole('listitem');

    expect(stations).toHaveLength(4);
    expect(screen.getByRole('heading', { name: '项目总览', level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(within(timeline).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['已稳固底座', '当下重心', '同步攻坚', '后续规划']);
    expect(stations.map(station => within(station).getAllByRole('button').length)).toEqual([3, 3, 2, 4]);
    expect(within(stations[0]).getByRole('button', { name: '资料与运维底座' })).toBeInTheDocument();

    const planning = within(stations[3]);
    expect(planning.getByText('27 年主线推进')).toBeInTheDocument();
    for (const name of ['智能获客引擎', '客户与带看档案', '谈判与交易执行', '外部情报与数据采集']) {
      expect(planning.getByRole('button', { name })).toHaveAccessibleDescription('规划中 估计进度 0%');
    }

    const q4 = screen.getByRole('button', { name: '2026 Q4 季度报告' });
    expect(q4).toHaveAccessibleDescription('首要交付 估计进度 15%');
    expect(q4.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('contentinfo')).toHaveTextContent('智能获客 → 核心方案 PPT 前后衔接');
  });

  it('悬停保留直接上游、下游与双向板块，并在离开时清除角标', async () => {
    const user = userEvent.setup();
    render(<ProjectManagementWorkspace initialData={initialData} />);

    const q4 = screen.getByRole('button', { name: '2026 Q4 季度报告' });
    const building = screen.getByRole('button', { name: '楼宇与市场底盘' });
    const pitch = screen.getByRole('button', { name: '核心方案 PPT' });
    const annual = screen.getByRole('button', { name: '2026 全年报告' });
    const deal = screen.getByRole('button', { name: '谈判与交易执行' });

    expect(screen.queryByText('← 上游')).not.toBeInTheDocument();
    await user.hover(q4);
    expect(q4).toHaveAttribute('data-active', 'true');
    expect(building).toHaveAttribute('data-related', 'true');
    expect(building).toHaveAttribute('data-background-muted', 'false');
    expect(within(building).getByText('← 上游')).toBeInTheDocument();
    expect(pitch).toHaveAttribute('data-related', 'true');
    expect(pitch).toHaveAttribute('data-background-muted', 'false');
    expect(within(pitch).getByText('下游 →')).toBeInTheDocument();
    expect(annual).toHaveAttribute('data-related', 'true');
    expect(annual).toHaveAttribute('data-background-muted', 'false');
    expect(within(annual).getByText('双向闭环')).toBeInTheDocument();
    expect(deal).toHaveAttribute('data-background-muted', 'true');
    expect(deal).toHaveAttribute('data-related', 'false');
    expect(deal).not.toHaveAttribute('data-muted');
    expect(deal).toHaveAccessibleDescription('规划中 估计进度 0%');

    await user.unhover(q4);
    expect(deal).toHaveAttribute('data-background-muted', 'false');
    expect(building).toHaveAttribute('data-related', 'false');
    expect(screen.queryByText('双向闭环')).not.toBeInTheDocument();
  });

  it('键盘聚焦显示直接关系，并可用 Enter 打开当前板块', async () => {
    const user = userEvent.setup();
    render(<ProjectManagementWorkspace initialData={initialData} />);
    const building = screen.getByRole('button', { name: '楼宇与市场底盘' });
    const archive = screen.getByRole('button', { name: '客户与带看档案' });
    const lease = screen.getByRole('button', { name: '租赁成交底盘' });

    await user.tab();
    expect(building).toHaveFocus();
    expect(building).toHaveAttribute('data-active', 'true');
    expect(within(archive).getByText('双向闭环')).toBeInTheDocument();
    expect(lease).toHaveAttribute('data-background-muted', 'true');

    // jsdom loses :focus-visible when Tab moves between buttons.
    const matches = lease.matches.bind(lease);
    vi.spyOn(lease, 'matches').mockImplementation(selector =>
      selector === ':focus-visible' ? document.activeElement === lease : matches(selector)
    );
    await user.tab();
    expect(lease).toHaveFocus();
    expect(building).toHaveAttribute('data-background-muted', 'true');
    expect(within(archive).getByText('下游 →')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: '租赁成交底盘' })).toBeInTheDocument();
  });

  it('按上游、核心、下游展示流向，并在同一浮窗沿关系互跳', async () => {
    const user = userEvent.setup();
    render(<ProjectManagementWorkspace initialData={initialData} />);
    const opener = screen.getByRole('button', { name: '2026 Q4 季度报告' });

    await user.click(opener);
    const modal = screen.getByRole('dialog', { name: '2026 Q4 季度报告' });
    const detail = within(modal);
    expect(detail.getByText('当下重心 · 26 Q4 — 27 初')).toBeInTheDocument();
    expect(detail.getByText('尚待盘点')).toBeInTheDocument();
    expect(detail.getByRole('link', { name: '北京写字楼季度研究' })).toHaveAttribute('href', '/quarterly-research/v2');
    const flow = within(detail.getByRole('region', { name: '板块流向' }));
    expect(flow.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['上游输入', '核心定位与破局', '下游赋能']);

    const process = within(detail.getByRole('region', { name: /推进流程图/ }));
    const steps = process.getAllByRole('listitem');
    expect(steps).toHaveLength(5);
    const current = within(process.getByRole('listitem', { current: 'step' }));
    expect(current.getByRole('heading', { name: '现状盘点' })).toBeInTheDocument();
    expect(current.getByText('01')).toBeInTheDocument();
    expect(current.getByText('当前节点')).toBeInTheDocument();
    expect(current.getByText('整理现状盘点材料')).toBeInTheDocument();
    expect(current.getByText('现状盘点清单')).toBeInTheDocument();
    expect(current.getByText('验收')).toBeInTheDocument();
    expect(current.getByText('核对现状盘点记录')).toBeInTheDocument();
    expect(within(steps[4]).getByText('05')).toBeInTheDocument();
    expect(within(steps[4]).getByText('成稿清单')).toBeInTheDocument();

    const upstream = within(flow.getByRole('list', { name: '上游输入' }));
    await user.click(upstream.getByRole('button', { name: '楼宇与市场底盘' }));
    expect(screen.getByRole('dialog', { name: '楼宇与市场底盘' })).toBe(modal);
    expect(detail.getByRole('heading', { name: '楼宇与市场底盘' })).toHaveFocus();
    expect(detail.getByText('楼宇与市场底盘定位')).toBeInTheDocument();
    expect(detail.queryByText('卡点：')).not.toBeInTheDocument();
    expect(detail.getAllByText('已完成')).toHaveLength(4);

    const downstream = within(detail.getByRole('list', { name: '下游赋能' }));
    await user.click(downstream.getByRole('button', { name: '2026 Q4 季度报告' }));
    expect(screen.getByRole('dialog', { name: '2026 Q4 季度报告' })).toBe(modal);
  });

  it('无上游时从核心定位开始，并保留下游入口与三步完整流程', async () => {
    const user = userEvent.setup();
    render(<ProjectManagementWorkspace initialData={initialData} />);
    await user.click(screen.getByRole('button', { name: '资料与运维底座' }));
    const detail = within(screen.getByRole('dialog', { name: '资料与运维底座' }));
    const flow = within(detail.getByRole('region', { name: '板块流向' }));
    const process = within(detail.getByRole('region', { name: /推进流程图/ }));

    expect(flow.queryByRole('list', { name: '上游输入' })).not.toBeInTheDocument();
    expect(flow.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['核心定位与破局', '下游赋能']);
    expect(flow.getByRole('button', { name: '楼宇与市场底盘' })).toBeInTheDocument();
    expect(process.getAllByRole('listitem')).toHaveLength(3);
    expect(process.getByText('备份清单')).toBeInTheDocument();
  });

  it('十二个板块的每一步均配有对应产出与验收', () => {
    render(<ProjectManagementWorkspace initialData={initialData} />);
    const cases = [
      ['楼宇与市场底盘', 4], ['租赁成交底盘', 3], ['资料与运维底座', 3],
      ['2026 Q4 季度报告', 5], ['2026 全年报告', 4], ['研究报告中心', 4],
      ['核心方案 PPT', 6], ['AI 与知识库中枢', 4],
      ['智能获客引擎', 4], ['客户与带看档案', 4], ['谈判与交易执行', 4], ['外部情报与数据采集', 4],
    ] as const;

    for (const [name, count] of cases) {
      fireEvent.click(screen.getByRole('button', { name }));
      const detail = within(screen.getByRole('dialog', { name }));
      const process = within(detail.getByRole('region', { name: /推进流程图/ }));
      const steps = process.getAllByRole('listitem');
      expect(steps).toHaveLength(count);
      for (const step of steps) {
        expect(within(step).getByText('产出：').parentElement).toHaveTextContent(/^产出：\S/);
        expect(within(step).getByText('验收').parentElement).toHaveTextContent(/^验收 \S/);
      }
      if (name === '核心方案 PPT') {
        expect(within(steps[0]).getByText('生成清单')).toBeInTheDocument();
        expect(within(steps[0]).getByText('整改中')).toBeInTheDocument();
        expect(within(steps[5]).getByText('测算清单')).toBeInTheDocument();
      }
      fireEvent.click(detail.getByRole('button', { name: '关闭详情' }));
    }
  });

  it('切换详情时复位浮窗滚动，关闭时恢复看板滚动与原入口焦点', async () => {
    const user = userEvent.setup();
    const { container } = render(<ProjectManagementWorkspace initialData={initialData} />);
    const workspace = container.querySelector<HTMLElement>('[data-modal-open]')!;
    const opener = screen.getByRole('button', { name: '谈判与交易执行' });
    document.body.style.overflow = 'auto';
    workspace.scrollTop = 320;

    await user.click(opener);
    const modal = screen.getByRole('dialog', { name: '谈判与交易执行' });
    expect(document.body.style.overflow).toBe('hidden');
    expect(workspace).toHaveAttribute('data-modal-open', 'true');
    const detail = within(modal);
    const scroll = detail.getByRole('region', { name: /推进流程图/ }).parentElement!;
    scroll.scrollTop = 180;

    const downstream = within(detail.getByRole('list', { name: '下游赋能' }));
    await user.click(downstream.getByRole('button', { name: '租赁成交底盘' }));
    expect(modal).toHaveAccessibleName('租赁成交底盘');
    expect(scroll.scrollTop).toBe(0);

    // The browser sends cancel when Escape dismisses a native dialog.
    fireEvent(modal, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe('auto');
    expect(workspace).toHaveAttribute('data-modal-open', 'false');
    expect(workspace.scrollTop).toBe(320);
  });

  it('关闭按钮和遮罩均可关闭，面板内点击不会误关', async () => {
    const user = userEvent.setup();
    render(<ProjectManagementWorkspace initialData={initialData} />);
    const opener = screen.getByRole('button', { name: '智能获客引擎' });

    await user.click(opener);
    const modal = screen.getByRole('dialog');
    await user.click(within(modal).getByText('卡点：'));
    expect(modal).toBeInTheDocument();
    await user.click(within(modal).getByRole('button', { name: '关闭详情' }));
    expect(modal).not.toBeInTheDocument();

    await user.click(opener);
    await user.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

it('uses the saved revision, updates the card and keeps the same project on both developer plan links', async () => {
  const user = userEvent.setup();
  useAppSession.mockReturnValue({
    status: 'authenticated',
    session: { user: { id: 'test-admin' }, role: 'admin', session: { user: { id: 'test-admin' }, access_token: 'test-token' } },
  });
  const previous = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const revision = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const fetchRoadmap = vi.fn()
    .mockResolvedValueOnce(Response.json({
      ...initialData,
      projects: { ...initialData.projects, 'pitch-ppt': { ...initialData.projects['pitch-ppt'], status: '已成稿', progress: 72, overrideRevision: previous } },
      planCounts: { 'pitch-ppt': { readyCount: 2, inProgressCount: 1, doneCount: 0 } },
    }))
    .mockResolvedValueOnce(Response.json({ project_id: 'pitch-ppt', status: '交付检查', progress: 85, focus: '核对最终文件', revision }));
  vi.stubGlobal('fetch', fetchRoadmap);
  render(<ProjectManagementWorkspace />);
  const card = await screen.findByRole('button', { name: '核心方案 PPT' });
  const planLink = '/admin?section=pm&tab=plans&project=pitch-ppt';
  expect(card).toHaveAccessibleDescription('已成稿 估计进度 72%');
  expect(screen.getByRole('link', { name: /核心方案 PPT 的开发计划|核心方案 PPT的开发计划/ })).toHaveAttribute('href', planLink);
  await user.click(card);
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByRole('link', { name: '查看关联开发计划' })).toHaveAttribute('href', planLink);
  await user.click(dialog.getByRole('button', { name: '编辑状态' }));
  fireEvent.change(dialog.getByLabelText('状态', { exact: true }), { target: { value: '交付检查' } });
  fireEvent.change(dialog.getByRole('spinbutton'), { target: { value: '85' } });
  fireEvent.change(dialog.getByLabelText('阶段重点'), { target: { value: '核对最终文件' } });
  await user.click(dialog.getByRole('button', { name: '保存状态' }));
  expect(await dialog.findByText('项目状态已保存')).toBeInTheDocument();
  expect(card).toHaveAccessibleDescription('交付检查 估计进度 85%');
  expect(fetchRoadmap.mock.calls[1][1].method).toBe('PATCH');
  expect(JSON.parse(fetchRoadmap.mock.calls[1][1].body)).toMatchObject({ expected_revision: previous, project_id: 'pitch-ppt', progress: 85 });
});

it('查看路线图不查草稿，编辑时同时恢复阶段状态、进度、工作重点和基准版本', async () => {
  const ws = formHarness();
  try {
    const { ProjectManagementModal } = await import('./ProjectManagementModal');
    const id = 'pitch-ppt';
    const revision = crypto.randomUUID();
    const save = vi.fn();
    const data = { ...initialData.projects, [id]: { ...initialData.projects[id], overrideRevision: revision } };
    ws.seed(formDraft('roadmap', id), { status: '核对交付', progress: '85', focus: '检查关键交付文件', base: revision });
    const view = render(<ProjectManagementModal id={id} station={initialData.stations.find(station => station.projects.includes(id))!}
      projects={data} inputs={[]} opener={document.createElement('button')} onSelect={vi.fn()} onClose={vi.fn()} onSave={save} />);
    const edit = await screen.findByRole('button', { name: '编辑状态' });
    expect(ws.actions).toEqual([]);
    fireEvent.click(edit);
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(screen.getByLabelText('状态', { exact: true })).toHaveValue('核对交付');
    expect(screen.getByRole('spinbutton')).toHaveValue(85);
    expect(screen.getByLabelText('阶段重点')).toHaveValue('检查关键交付文件');
    expect(screen.getByRole('button', { name: '保存状态' })).toBeEnabled();
    expect(save).not.toHaveBeenCalled();
    view.unmount();
  } finally { ws.restore(); }
});
