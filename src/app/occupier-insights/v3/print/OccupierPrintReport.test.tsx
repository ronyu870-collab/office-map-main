import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { surveyModel } from '../surveyModel';
import { costItems, futureCriteria, industryDrivers, strategyPaths, visits } from '../../reportContent';
import { OccupierPrintReport } from './OccupierPrintReport';
import { OccupierReading } from '../OccupierReading';

vi.mock('@/src/components/SessionProvider', () => ({ useAppSession: () => ({ status: 'unauthenticated', session: null }) }));
vi.mock('@/src/components/WorkspaceTrail', () => ({ useWorkspaceOrigin: () => ({ href: '/' }) }));
vi.mock('@/src/utils/businessReadingAudit', () => ({ observeBusinessReading: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('完整保留 11 题 62 项调查原值、11 类行业、三类选址、三种策略和四类成本', () => {
  const { container } = render(<OccupierPrintReport />);
  expect(container.querySelectorAll('figure[data-topic]')).toHaveLength(11);
  expect(container.querySelectorAll('figure dd')).toHaveLength(62);
  expect(container.querySelectorAll('[data-topic="sectors"] dd')).toHaveLength(11);
  for (const question of surveyModel.questions) {
    const figure = container.querySelector('[data-topic="' + question.id + '"]')!;
    expect(figure).toHaveTextContent(question.title + (question.multiple ? '（多选）' : ''));
    expect([...figure.querySelectorAll('dd')].map(cell => cell.textContent)).toEqual(question.data.map(row => row.display));
    expect([...figure.querySelectorAll('i')].map(bar => bar.style.width)).toEqual(question.data.map(row => row.percentage + '%'));
  }
  for (const row of industryDrivers) expect(container).toHaveTextContent(row.name);
  for (const row of strategyPaths) expect(container).toHaveTextContent(row.check);
  for (const [name, detail] of [...costItems, ...visits, ...futureCriteria]) {
    expect(container).toHaveTextContent(name);
    expect(container).toHaveTextContent(detail);
  }
  expect(container).toHaveTextContent('调研实施日期未确认');
  expect(container).toHaveTextContent('中国内地企业租户独立调查现场演示资料');
  expect(container.querySelector('[id], a, button, input, img')).toBeNull();
});

it('保留屏幕行业、策略与勾选，打印通用空白清单，不展开阅读页附录', () => {
  history.replaceState(null, '', '/occupier-insights/v3?industry=1&strategy=2&check=visit-0#checklist');
  vi.spyOn(window, 'print').mockImplementation(() => window.dispatchEvent(new Event('beforeprint')));
  render(<OccupierReading />);
  const first = screen.getAllByRole('checkbox')[0];
  const href = location.href;
  fireEvent.click(screen.getByRole('button', { name: '打印完整报告' }));
  const paper = document.querySelector('body > article')!;
  expect(paper.querySelectorAll('ol li')).toHaveLength(9);
  expect(paper.textContent).not.toMatch(/已核验|☑|复制|打印|加入提案/);
  act(() => { window.dispatchEvent(new Event('afterprint')); });
  expect(document.querySelector('body > article')).toBeNull();
  expect(location.href).toBe(href);
  expect(first).toBeChecked();
  expect(screen.getByRole('tab', { name: '总部加分点' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: '金融与专业服务' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: /62 项数据附录/ })).toHaveAttribute('aria-expanded', 'false');
});
