import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OccupierReading } from './OccupierReading';
import { surveyModel } from './surveyModel';
import { editorialContent } from './editorialContent';

const account = vi.hoisted(() => ({ status: 'unauthenticated', session: null as null | { user: { id: string } } }));
const audit = vi.hoisted(() => vi.fn());
vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => account }));
vi.mock('@/src/components/WorkspaceTrail', () => ({
  useWorkspaceOrigin: () => ({ href: '/research?tab=publications', label: '返回研究报告中心' }),
}));
vi.mock('@/src/utils/businessReadingAudit', () => ({ observeBusinessReading: audit }));

const writeText = vi.fn();
beforeEach(() => {
  history.replaceState(null, '', '/occupier-insights/v3');
  account.status = 'unauthenticated';
  account.session = null;
  audit.mockClear();
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.create(window.navigator, { clipboard: { value: { writeText } } }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('企业办公需求洞察', () => {
  it('匿名可读六章，不显示内部入口，不记录登录阅读或互动', () => {
    const { container } = render(<OccupierReading />);
    const sections = [...container.querySelectorAll('section[data-reader-section]')];
    expect(sections.map(section => section.id)).toEqual([
      'oi-opening', 'oi-demand', 'oi-location', 'oi-risk', 'oi-playbook', 'scene-appendix',
    ]);
    expect(sections[0]).toHaveTextContent('71.6%');
    expect(sections[0]).toHaveTextContent('优化阶段 45.7%，整合阶段 25.9%');
    expect(sections[1]).toHaveTextContent('提升生产力与效率');
    expect(sections[2]).toHaveTextContent('成本与租金');
    expect(sections[3]).toHaveTextContent('一次性投入');
    expect(sections[3]).toHaveTextContent('合同与弹性');
    expect(container.textContent).not.toMatch(/\bV[23]\b|旗舰版|原生版|工程|接口|数据库/i);
    expect([...container.querySelectorAll('a')].map(item => item.getAttribute('href'))).toEqual(['/occupier-insights/compare']);
    fireEvent.click(screen.getByRole('button', { name: '目录' }));
    fireEvent.click(screen.getByRole('button', { name: '选址因素与办公网络' }));
    fireEvent.click(screen.getByRole('tab', { name: '整体搬迁' }));
    expect(audit).not.toHaveBeenCalled();
  });

  it('62 项原始占比按一百为满格，多选逐项呈现，两个 77.8% 归到各自的问题', () => {
    const { container } = render(<OccupierReading />);
    expect(container.querySelectorAll('figure[data-topic]')).toHaveLength(11);
    expect(container.querySelectorAll('[data-percentage]')).toHaveLength(62);
    for (const question of surveyModel.questions) {
      const figure = container.querySelector('[data-topic="' + question.id + '"]')!;
      const bars = Array.from(figure.querySelectorAll<HTMLElement>('[data-percentage]'));
      expect(bars.map(bar => bar.style.width)).toEqual(question.data.map(row => row.percentage + '%'));
      expect(figure).toHaveTextContent(question.title + (question.multiple ? '（多选）' : ''));
      expect(figure).not.toHaveTextContent('100%');
    }
    expect(screen.getByText(editorialContent.findings.workplace!).closest('figure')).toHaveAttribute('data-topic', 'workplace');
    expect(screen.getByText(editorialContent.findings.readiness!).closest('figure')).toHaveAttribute('data-topic', 'readiness');
    expect(screen.getAllByText(/77\.8%/)).toHaveLength(2);
  });

  it.each(['#sources', '#scene-appendix'])('%s 展开独立样本与 62 行原值，月份不冒充调查时间', hash => {
    history.replaceState(null, '', hash);
    render(<OccupierReading />);
    expect(screen.getByRole('button', { name: /62 项数据附录/ })).toHaveAttribute('aria-expanded', 'true');
    const table = screen.getByRole('table', { name: '11 道调查题的全部选项' });
    expect(within(table).getAllByRole('row')).toHaveLength(63);
    expect(within(table).getByText('21.0%')).toBeVisible();
    expect(screen.getByText(/调研实施日期未确认/)).toBeVisible();
    expect(screen.getByText(/独立调查现场演示资料/)).toBeVisible();
  });

  it('原始清单锚点只落到九项清单，行业与策略可换，勾选位置能恢复并复制', async () => {
    history.replaceState(null, '', '?industry=1&strategy=2&check=criteria-0#checklist');
    render(<OccupierReading />);
    const checklist = screen.getByRole('group', { name: '看楼核验清单' });
    expect(checklist.id).toBe('checklist');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('tab', { name: '金融与专业服务' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '总部加分点' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab')).toHaveLength(6);
    fireEvent.click(screen.getByRole('tab', { name: '生命科学与先进制造' }));
    fireEvent.click(screen.getByRole('tab', { name: '整体搬迁' }));
    const boxes = within(checklist).getAllByRole('checkbox');
    expect(boxes).toHaveLength(9);
    expect(boxes[3]).toBeChecked();
    fireEvent.click(boxes[1]);
    expect(location.hash).toBe('#checklist');
    expect(new URLSearchParams(location.search).get('check')).toBe('visit-1,criteria-0');
    expect(screen.getByText('已核验 2 / 9 项')).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制看楼清单' })); });
    const text = writeText.mock.calls[0][0];
    expect(text).toContain('生命科学与先进制造 · 整体搬迁');
    expect(text).toContain('☑ 区位与办公体验');
    expect(text).toContain('☐ 业务与财务条件');
    expect(text.match(/☑/g)).toHaveLength(2);
    expect(text.match(/☐/g)).toHaveLength(7);
    await act(async () => {
      history.replaceState(null, '', '/occupier-insights/v3?check=visit-0#checklist');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
    expect(boxes[3]).not.toBeChecked();
  });

  it('剪贴板不可用时完整选中九项内容供手动复制', async () => {
    writeText.mockRejectedValueOnce(new Error());
    render(<OccupierReading />);
    fireEvent.click(screen.getByRole('button', { name: '看楼核验清单' }));
    expect(screen.getByRole('heading', { name: '看楼核验清单' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '复制看楼清单' }));
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '请手动复制看楼清单' });
    expect(field).toHaveFocus();
    expect(field.selectionEnd).toBe(field.value.length);
    expect(field.value).toContain('更透明的可持续表现');
  });

  it('登录只记录一次实际展示，退出即撤下工作区入口，保留公开内容', () => {
    const view = render(<OccupierReading />);
    account.status = 'authenticated';
    account.session = { user: { id: 'test-reader' } };
    view.rerender(<OccupierReading />);
    view.rerender(<OccupierReading />);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: '返回研究报告中心' })).toHaveAttribute('href', '/research?tab=publications');
    account.status = 'unauthenticated';
    account.session = null;
    view.rerender(<OccupierReading />);
    expect(screen.queryByRole('link', { name: '返回研究报告中心' })).toBeNull();
    expect(screen.getByRole('heading', { name: editorialContent.title })).toBeVisible();
    expect(audit).toHaveBeenCalledTimes(1);
  });
});
