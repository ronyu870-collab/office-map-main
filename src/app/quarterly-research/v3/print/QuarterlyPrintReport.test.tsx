import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrintBoundary } from '@/src/components/research-studio/reader/PrintBoundary';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import { QuarterlyPrintReport } from './QuarterlyPrintReport';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('季报正式打印', () => {
  it.each(['2026Q2', '2026Q3'] as const)('%s 输出八区、真实观察期、名录与完整甲乙级底表', async edition => {
    const report = await buildOfficialReport(edition);
    const q3 = edition === '2026Q3';
    const { container } = render(<QuarterlyPrintReport report={report} />);
    const table = (name: string) => screen.getByRole('table', { name });
    expect(container.querySelector('button, a, img, [id], input, select')).toBeNull();
    expect(container.textContent).not.toMatch(/示意|29 季|版本号|授权地址|blob:|https?:|楼宇档案|V[23]/);
    expect(container.textContent).not.toMatch(/20\d{2}Q[1-4]\s*[:：]|\bP\d+\/S\d+\b/i);
    expect(container).toHaveTextContent('北京写字楼市场研究报告');
    expect(container).toHaveTextContent(q3 ? '2026 年第二季度、2026 年第三季度市场数据' : '2026 年第一季度、2026 年第二季度市场数据');
    expect(container).toHaveTextContent('分期间新增供应预测');
    expect(screen.getByRole('img', { name: /散点图/ }).querySelectorAll('circle')).toHaveLength(8);
    expect(table('本季空置率从高到低排列').querySelectorAll('tbody tr')).toHaveLength(8);
    expect(table('全市甲级写字楼两期对比')).toHaveTextContent('无新增项目');
    expect(table('北京宏观经济指标')).toHaveTextContent(q3 ? '2026Q1—Q3' : '2026Q1');
    expect(table('北京宏观经济指标')).toHaveTextContent('2025年末');
    expect(table(report.industry.title).querySelectorAll('tbody tr')).toHaveLength(9);
    expect(container).toHaveTextContent('不含续租');
    expect(container).toHaveTextContent('2026 年第二季度末');
    expect(container).toHaveTextContent('统计范围本季有所调整');
    for (const [title, rows, count] of [
      ['CBD 核心区', report.projects.cbd.items, q3 ? 14 : 6],
      ['丽泽金融商务区', report.projects.lize.items, 24],
      ['通州运河商务区', report.projects.canal.items, 4],
    ] as const) {
      const printed = [...table(title).querySelectorAll('tbody tr')];
      expect(printed).toHaveLength(count);
      rows.forEach((row, index) => expect(printed[index]).toHaveTextContent(row.name));
    }
    expect(table('甲级写字楼市场').querySelectorAll('tbody tr')).toHaveLength(report.metrics.length);
    for (const title of ['乙级写字楼市场　·　存量与租金', '乙级写字楼市场　·　空置率']) {
      expect(within(table(title)).getAllByRole('rowheader').map(cell => cell.textContent))
        .toEqual(report.gradeB.data.rows.map(row => row.area));
    }
    const forecast = table('新增供应预测');
    expect(forecast).toHaveTextContent('2027 年全年');
    expect(forecast).toHaveTextContent('2028 年全年');
    expect(forecast).not.toHaveTextContent('43 万㎡');
    if (q3) {
      expect(forecast).toHaveTextContent('2026 年内剩余38 万㎡');
      expect(table('甲级写字楼空置率待核事项').querySelectorAll('tbody tr')).toHaveLength(7);
      expect(container).toHaveTextContent('43 万㎡，覆盖期间待核');
      expect(screen.getAllByText(/待出让地块/)).toHaveLength(2);
    } else {
      expect(forecast).toHaveTextContent('2026F 预测95 万㎡101 万㎡');
      expect(container).not.toHaveTextContent('43 万㎡');
    }
  });

  it('两个范围都缺值的核定年份保留在预测表，待核数据只列于附录', async () => {
    const report = await buildOfficialReport('2026Q3');
    const chart = report.forecast.chart.map(row => row.year === '2027' ? { ...row, data: null } : row);
    render(<QuarterlyPrintReport report={{ ...report, forecast: { ...report.forecast, chart } }} />);
    const table = screen.getByRole('table', { name: '新增供应预测' });
    expect(table).toHaveTextContent('2027 年全年——');
    expect(table).not.toHaveTextContent('43 万㎡');
  });

  it('不依赖正文折叠状态，不触发请求，不打印楼宇资料或复用锚点，对照页不接管旧版', async () => {
    const report = await buildOfficialReport('2026Q3');
    Object.assign(report.projects.cbd.items[0], { linkedBuilding: {
      buildingName: '内部楼宇名', photos: [{ accessUrl: 'https://example.com/photo' }], materials: [{ title: '私有资料' }],
    } });
    const load = vi.fn();
    vi.stubGlobal('fetch', load);
    vi.spyOn(window, 'print').mockImplementation(() => window.dispatchEvent(new Event('beforeprint')));
    const { unmount } = render(<PrintBoundary embedded><QuarterlyPrintReport report={report} /></PrintBoundary>);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(document.querySelector('body > article')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '打印完整报告' }));
    const paper = document.querySelector('body > article')!;
    expect(paper).toHaveTextContent('43 万㎡');
    expect(paper.innerHTML).not.toMatch(/内部楼宇名|私有资料|example\.com/);
    expect(paper.querySelector('[id],button')).toBeNull();
    expect(load).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(paper).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button'));
    unmount();
    expect(document.querySelector('body > article')).toBeNull();
  });
});
