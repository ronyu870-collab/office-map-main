import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LeaseTransaction } from '@/src/types/lease-transaction';
import { LeaseColumnMenu } from '../components/LeaseColumnMenu';
import { SubmissionDetailTable } from '../components/SubmissionDetailTable';

vi.mock('@/src/components/demo', () => ({ MaskedCell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('../components/AdminLeaseExportButton', () => ({ AdminLeaseExportButton: () => null }));
const auditRows = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: {
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query, in: () => query,
        order: () => query,
        limit: () => query,
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(table === 'audit_logs' ? auditRows.load() : { data: [], error: null }).then(resolve);
        },
      };
      return query;
    },
  },
}));

afterEach(cleanup);
const row = (id: number, extra: Partial<LeaseTransaction> = {}): LeaseTransaction => ({
  id: String(id), company: `企业${id}`, new_building: '测试楼宇', submitter_id: 'u1', submitter_name: '顾问',
  transaction_year: 2026, transaction_quarter: 'Q1', area_sqm: id, face_rent: 121.667, effective_rent: 100.375,
  industry: '金融', ...extra,
});

describe('成交汇总交互', () => {
  it('起租月份支持跨年区间，倒序区间不可应用，清除后保留未知和未填写记录', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable title="团队成交汇总" submissions={[
      row(1, { lease_start_month: '2026-02-01' }), row(2, { lease_start_month: '2026-10-01' }),
      row(3, { lease_start_month: '2027-01-01' }), row(4, { is_lease_start_unknown: true }), row(5),
    ]} />);
    const trigger = screen.getByRole('button', { name: '起租时间筛选和排序' });
    await user.click(trigger);
    const menu = within(screen.getByRole('dialog'));
    const start = menu.getByLabelText('起始月份');
    const end = menu.getByLabelText('结束月份');
    expect(within(start).getAllByRole('option').map(option => option.textContent)).toEqual(['不限', '2026年2月', '2026年10月', '2027年1月']);
    await user.selectOptions(start, '2026-10');
    await user.selectOptions(end, '2026-02');
    expect(menu.getByRole('button', { name: '应用筛选' })).toBeDisabled();
    await user.selectOptions(end, '2027-01');
    await user.click(menu.getByRole('button', { name: '应用筛选' }));
    const table = within(screen.getByRole('table'));
    expect(table.getByText('企业2')).toBeVisible();
    expect(table.getByText('企业3')).toBeVisible();
    expect(table.queryByText(/企业[145]/)).toBeNull();
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '清除本列条件' }));
    expect(table.getByText('企业4')).toBeVisible();
    expect(table.getByText('企业5')).toBeVisible();
  });

  it('列表刷新后仍能看见并清除已不在结果中的起租月份边界', async () => {
    const user = userEvent.setup();
    const early = row(1, { lease_start_month: '2026-02-01' });
    const late = row(2, { lease_start_month: '2026-10-01' });
    const view = render(<SubmissionDetailTable title="团队成交汇总" submissions={[early, late]} />);
    const trigger = screen.getByRole('button', { name: '起租时间筛选和排序' });
    await user.click(trigger);
    await user.selectOptions(screen.getByLabelText('起始月份'), '2026-10');
    await user.click(screen.getByRole('button', { name: '应用筛选' }));
    view.rerender(<SubmissionDetailTable title="团队成交汇总" submissions={[early]} />);
    await user.click(trigger);
    const start = screen.getByLabelText('起始月份');
    expect(start).toHaveValue('2026-10');
    await user.selectOptions(start, '');
    await user.click(screen.getByRole('button', { name: '应用筛选' }));
    expect(within(screen.getByRole('table')).getByText('企业1')).toBeVisible();
  });

  it('keeps team column option search focused during a correction and restores focus on close', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[row(1, { industry: '互联网' }), row(2, { industry: '金融' })]} title="团队成交汇总" />);
    const trigger = screen.getByRole('button', { name: '行业分类筛选和排序' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog');
    const search = within(dialog).getByRole('searchbox', { name: /搜索行业分类选项/ }) as HTMLInputElement;
    await user.type(search, '互网');
    expect(within(dialog).getByText('无匹配选项')).toBeInTheDocument();
    expect(search).toHaveFocus();
    search.setSelectionRange(1, 1);
    await user.keyboard('联');
    expect(search).toHaveValue('互联网');
    expect(search).toHaveFocus();
    expect(search.selectionStart).toBe(2);
    expect(within(dialog).getByRole('checkbox', { name: '互联网' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
  });

  it('closes a column dialog before leaving fullscreen and ignores the composing Escape key', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[row(1)]} title="团队成交汇总" />);
    await user.click(screen.getByRole('button', { name: '全屏显示团队成交汇总' }));
    await user.click(screen.getByRole('button', { name: '行业分类筛选和排序' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
    expect(screen.getByRole('button', { name: '退出全屏显示' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '全屏显示团队成交汇总' })).toBeInTheDocument();
  });

  it('团队成交表把成交年份放在成交季度左边', () => {
    render(<SubmissionDetailTable submissions={[row(1, { transaction_year: 2025, transaction_quarter: 'Q4', lease_start_month:'2027-01-01' })]} title="团队成交汇总" />);
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader');
    const year = headers.findIndex((header) => within(header).queryByRole('button', { name: '成交年份筛选和排序' }));
    const quarter = headers.findIndex((header) => within(header).queryByRole('button', { name: '成交季度筛选和排序' }));
    expect(year).toBeGreaterThanOrEqual(0);
    expect(quarter).toBe(year + 1);
    const cells = within(table).getAllByRole('cell');
    expect(cells[year]).toHaveTextContent('2025');
    expect(cells[quarter]).toHaveTextContent('Q4');
    expect(cells[quarter + 1]).toHaveTextContent('2027年1月');
  });

  it('offers the horizontal hint only for content still offscreen and restores it after scrolling back', () => {
    const { rerender } = render(<SubmissionDetailTable submissions={[row(1)]} title="团队成交汇总" />);
    const hint = () => screen.queryByText('横向滑动查看更多列');
    const scroller = screen.getByRole('table').parentElement!;
    Object.defineProperties(scroller, {
      clientWidth: { configurable: true, value: 320 },
      scrollWidth: { configurable: true, value: 320, writable: true },
    });
    fireEvent.scroll(scroller);
    expect(hint()).not.toBeInTheDocument();
    Object.defineProperty(scroller, 'scrollWidth', { value: 1000 });
    fireEvent.scroll(scroller);
    expect(hint()).not.toHaveAttribute('aria-hidden');

    scroller.scrollLeft = 679.5;
    fireEvent.scroll(scroller);
    expect(hint()).toHaveAttribute('aria-hidden', 'true');
    scroller.scrollLeft = 630;
    fireEvent.scroll(scroller);
    expect(hint()).not.toHaveAttribute('aria-hidden');
    rerender(<SubmissionDetailTable submissions={[]} title="团队成交汇总" />);
    expect(hint()).not.toBeInTheDocument();
  });

  it('opens and closes details from the keyboard and preserves row-click and management actions', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const record = row(1, { remarks: '详情内容保持可达', submitter_name: 'Alexandria Montgomery' });
    render(<SubmissionDetailTable submissions={[record]} title="团队成交汇总" canManageTeamRecords onEdit={onEdit} />);
    const toggle = screen.getByRole('button', { name: '展开第1条成交详情' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('详情内容保持可达')).toBeVisible();
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toContainElement(screen.getByText('详情内容保持可达'));
    expect(within(document.getElementById(toggle.getAttribute('aria-controls')!)!).getByText('Alexandria Montgomery')).toBeVisible();
    await user.keyboard(' ');
    expect(screen.queryByText('详情内容保持可达')).not.toBeInTheDocument();
    await user.click(screen.getByText('企业1'));
    expect(screen.getByText('详情内容保持可达')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '编辑模式' }));
    await user.click(screen.getByRole('button', { name: '编辑企业1的成交记录' }));
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(record);
    expect(screen.getByText('详情内容保持可达')).toBeVisible();
  });

  it('sorts all records before paginating, resets page, exposes all header menus and preserves rent values', async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 40 }, (_, i) => row(i));
    render(<SubmissionDetailTable submissions={rows} title="团队成交汇总" />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(17);
    for (const th of screen.getAllByRole('columnheader').slice(1)) expect(within(th).getByRole('button')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '2' }));
    expect(within(screen.getByRole('table')).getByText('企业20')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '成交面积筛选和排序' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '从大到小' }));
    const body = screen.getByRole('table').querySelector('tbody')!;
    expect(within(body.rows[0]).getByText('企业39')).toBeVisible();
    expect(within(body).queryByText('企业0')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '成交面积筛选和排序' }).closest('th')).toHaveAttribute('aria-sort', 'descending');
    expect(within(body.rows[0]).getByText('121.7')).toBeVisible();
    expect(within(body.rows[0]).getByText('100.4')).toBeVisible();
    expect(rows[39].face_rent).toBe(121.667);
  });

  it('retains header filter state and validates inverted numeric ranges', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[row(1), row(2), row(3)]} title="团队成交汇总" />);
    await user.click(screen.getByRole('button', { name: '成交面积筛选和排序' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('成交面积最小值'), '3');
    await user.type(within(dialog).getByLabelText('成交面积最大值'), '1');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('最小值不能大于最大值');
    expect(within(dialog).getByRole('button', { name: '应用筛选' })).toBeDisabled();
    await user.clear(within(dialog).getByLabelText('成交面积最大值'));
    await user.type(within(dialog).getByLabelText('成交面积最大值'), '3');
    await user.click(within(dialog).getByRole('button', { name: '应用筛选' }));
    expect(within(screen.getByRole('table')).queryByText('企业1')).not.toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('企业3')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '成交面积筛选和排序' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('成交面积最小值')).toHaveValue(3);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '清除本列条件' }));
    expect(within(screen.getByRole('table')).getByText('企业1')).toBeVisible();
  });

  it('combines category multi-select with a cross-year quarter range and supports clearing all', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[row(1, { transaction_year: 2025, transaction_quarter: 'Q4', industry: '金融' }), row(2, { industry: '互联网' }), row(3, { industry: '其他' })]} title="团队成交汇总" />);
    await user.click(screen.getByRole('button', { name: '行业分类筛选和排序' }));
    let dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '取消全选' }));
    await user.click(within(dialog).getByRole('checkbox', { name: '金融' }));
    await user.click(within(dialog).getByRole('checkbox', { name: '互联网' }));
    await user.click(within(dialog).getByRole('button', { name: '应用筛选' }));
    await user.click(screen.getByRole('button', { name: '成交季度筛选和排序' }));
    dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('起始季度'), '2026Q1');
    await user.click(within(dialog).getByRole('button', { name: '应用筛选' }));
    expect(within(screen.getByRole('table')).getByText('企业2')).toBeVisible();
    expect(within(screen.getByRole('table')).queryByText('企业1')).not.toBeInTheDocument();
    expect(within(screen.getByRole('table')).queryByText('企业3')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重置筛选和排序' }));
    expect(within(screen.getByRole('table')).getByText('企业1')).toBeVisible();
    expect(within(screen.getByRole('table')).getByText('企业3')).toBeVisible();
  });

  it('keeps the company filter input and caret through successive edits with a condition applied and after reset', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[
      row(1, { company: 'Alto Capital' }),
      row(2, { company: 'Arbor Tech', industry: '科技' }),
    ]} title="团队成交汇总" />);
    await user.click(screen.getByRole('button', { name: '行业分类筛选和排序' }));
    const industry = within(screen.getByRole('dialog'));
    await user.click(industry.getByRole('checkbox', { name: '科技' }));
    await user.click(industry.getByRole('button', { name: '应用筛选' }));
    expect(screen.getByText(/已筛选 1 项/)).toBeVisible();

    const companyFilter = screen.getByRole('button', { name: '公司名称筛选和排序' });
    async function enterCompany(text: string) {
      await user.click(companyFilter);
      const company = within(screen.getByRole('dialog'));
      const input = company.getByRole('textbox', { name: '公司名称包含关键词' }) as HTMLInputElement;
      expect(input).toHaveFocus();
      await user.keyboard(text[0]);
      expect(input).toHaveFocus();
      expect(input.selectionStart).toBe(1);
      await user.keyboard(`${text[1]}{ArrowLeft}${text[2]}`);
      expect(company.getByRole('textbox', { name: '公司名称包含关键词' })).toBe(input);
      expect(input).toHaveFocus();
      expect(input).toHaveValue(text[0] + text[2] + text[1]);
      expect(input.selectionStart).toBe(2);
      await user.click(company.getByRole('button', { name: '应用筛选' }));
      expect(companyFilter).toHaveFocus();
    }
    await enterCompany('Atl');
    expect(screen.getByText(/已筛选 2 项/)).toBeVisible();
    expect(within(screen.getByRole('table')).getByText('Alto Capital')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '重置筛选和排序' }));
    await enterCompany('Abr');
    expect(within(screen.getByRole('table')).getByText('Arbor Tech')).toBeVisible();
    expect(within(screen.getByRole('table')).queryByText('Alto Capital')).not.toBeInTheDocument();
  });

  it('continues searching change history from the toolbar as audit rows arrive and the result narrows', async () => {
    let resolveAudit!: (value: unknown) => void;
    auditRows.load.mockReturnValueOnce(new Promise((resolve) => { resolveAudit = resolve; }));
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[row(1)]} title="团队成交汇总" canManageTeamRecords />);
    await user.click(screen.getByRole('button', { name: '变更记录' }));
    const history = within(screen.getByRole('dialog', { name: '租赁成交变更记录' }));
    const input = history.getByPlaceholderText('搜索企业 / 楼宇') as HTMLInputElement;
    await user.click(input);
    await user.keyboard('A');
    expect(history.getByText('正在读取变更记录')).toBeVisible();
    await act(async () => resolveAudit({
      data: [
        { id: 1, user_id: 'system', target_name: 'Alto Capital' },
        { id: 2, user_id: 'system', target_name: 'Arbor Tech' },
      ],
      error: null,
    }));
    expect(await history.findByText('Arbor Tech')).toBeVisible();
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(1);
    await user.keyboard('t{ArrowLeft}l');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Alt');
    expect(input.selectionStart).toBe(2);
    expect(history.getByText('Alto Capital')).toBeVisible();
    expect(history.queryByText('Arbor Tech')).not.toBeInTheDocument();
    await user.click(history.getByRole('button', { name: '关闭变更记录' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes the portal with Escape and outside click, and keeps full-screen mode when dismissing a menu', async () => {
    const user = userEvent.setup();
    render(<SubmissionDetailTable submissions={[row(1)]} title="团队成交汇总" />);
    await user.click(screen.getByRole('button', { name: '全屏显示团队成交汇总' }));
    await user.click(screen.getByRole('button', { name: '公司名称筛选和排序' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退出全屏显示' })).toBeVisible();
    expect(screen.getByRole('button', { name: '公司名称筛选和排序' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '公司名称筛选和排序' }));
    await user.click(screen.getByText('团队成交汇总'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps departed submitters selectable even when all account activity flags are false', async () => {
    const user = userEvent.setup();
    const rows = [row(1, { submitter_active: false }), row(2, { submitter_id: 'u2', submitter_name: '离职顾问', submitter_active: false })];
    render(<SubmissionDetailTable submissions={rows} title="团队成交汇总" />);
    await user.click(screen.getByRole('button', { name: '提交人筛选和排序' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: '离职顾问' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: '取消全选' }));
    await user.click(within(dialog).getByRole('checkbox', { name: '离职顾问' }));
    await user.click(within(dialog).getByRole('button', { name: '应用筛选' }));
    expect(within(screen.getByRole('table')).getByText('企业2')).toBeVisible();
    expect(within(screen.getByRole('table')).queryByText('企业1')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '提交人筛选和排序' }));
    expect(within(screen.getByRole('dialog')).getByRole('checkbox', { name: '离职顾问' })).toBeChecked();
  });
});


it('keeps counts across option searches, traps tab and combines keyword with a long selection', async () => {
  const user = userEvent.setup();
  const company = '艾尔环球商务服务（北京）有限公司';
  const options = Array.from({length: 61}, (_, i) => {
    const label = i ? '甲公司' + i : company;
    return {label, value:label};
  });
  const onFilter = vi.fn();
  const onSort = vi.fn();
  function Harness() {
    const [open, setOpen] = React.useState(false);
    return <LeaseColumnMenu columnKey="company" open={open} onOpenChange={setOpen} options={options}
      sort={{key:'company',direction:'asc'}} onSort={onSort} onFilter={onFilter} />;
  }
  render(<Harness />);
  const trigger = screen.getByRole('button', {name:'公司名称筛选和排序'});
  await user.click(trigger);
  const menu = within(screen.getByRole('dialog'));
  expect(menu.getByText('已选 61 / 61')).toBeVisible();
  expect(menu.getByRole('button',{name:'升序'})).toHaveAttribute('aria-pressed','true');
  const apply = menu.getByRole('button',{name:'应用筛选'});
  apply.focus();
  await user.tab();
  expect(menu.getByRole('button',{name:'关闭筛选菜单'})).toHaveFocus();
  await user.tab({shift:true});
  expect(apply).toHaveFocus();
  await user.type(menu.getByRole('textbox'), '商务');
  await user.click(menu.getByRole('button',{name:'取消全选'}));
  await user.type(menu.getByRole('searchbox'), '环球');
  await user.click(menu.getByRole('checkbox',{name:company}));
  expect(menu.getByText('已选 1 / 61')).toBeVisible();
  expect(apply).toHaveTextContent('应用筛选 · 2');
  await user.click(apply);
  expect(onFilter).toHaveBeenCalledWith({search:'商务',values:[company]});
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByRole('button',{name:'降序'}));
  expect(onSort).toHaveBeenCalledWith({key:'company',direction:'desc'});
  expect(screen.getByRole('dialog')).toBeVisible();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([2560,1920,1440,390])('keeps the menu inside a %i px viewport and adapts when the keyboard opens', width => {
  vi.stubGlobal('innerWidth',width);
  vi.stubGlobal('innerHeight',844);
  try {
    render(<LeaseColumnMenu columnKey="company" open onOpenChange={vi.fn()} options={[]}
      sort={null} onSort={vi.fn()} onFilter={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(parseFloat(dialog.style.left) + parseFloat(dialog.style.width)).toBeLessThanOrEqual(width - 8);
    expect(dialog).not.toHaveAttribute('data-short');
    vi.stubGlobal('innerHeight',340);
    fireEvent(window,new Event('resize'));
    expect(dialog).toHaveAttribute('data-short','true');
    expect(parseFloat(dialog.style.top) + parseFloat(dialog.style.maxHeight)).toBeLessThanOrEqual(332);
  } finally { vi.unstubAllGlobals(); }
});

it('仅搬迁展开原址及面积变化，隐藏历史残值且不重复追加楼层单位', () => {
  const rows = ['新租', '续租', '扩租', '未知', null, '搬迁'].map((demand_type, i) =>
    row(i, { demand_type, old_address: '原大厦', floor: '8层', relocation_area_change: '面积不变' }));
  render(<SubmissionDetailTable submissions={rows} title="团队成交汇总" />);
  rows.forEach((record, index) => {
    fireEvent.click(screen.getByLabelText(`展开第${index + 1}条成交详情`));
    expect(screen.getByText('8层')).toBeVisible();
    for (const text of ['原址楼宇', '原大厦', '原址子市场', '原址区域', '原址等级', '搬迁面积变化', '面积不变']) {
      expect(Boolean(screen.queryByText(text))).toBe(record.demand_type === '搬迁');
    }
  });
});

it('整页视图按编辑状态切换横滚断点，全屏只有表格内部滚动', () => {
  render(<SubmissionDetailTable submissions={[row(1)]} title="团队成交汇总" canManageTeamRecords onEdit={vi.fn()} />);
  const table = screen.getByRole('table');
  const scroller = table.parentElement!;
  expect(scroller.parentElement).not.toHaveClass('overflow-y-auto');
  expect(scroller).toHaveClass('overflow-y-visible', 'min-[1150px]:overflow-x-clip');
  expect(table).toHaveClass('min-w-[1026px]');
  expect(table.querySelector('thead')).toHaveClass('sticky');
  fireEvent.click(screen.getByText('编辑模式'));
  expect(scroller).toHaveClass('min-[1200px]:overflow-x-clip');
  expect(table).toHaveClass('min-w-[1168px]', 'min-[1200px]:min-w-0');
  const action = table.querySelector('col:last-child') as HTMLElement;
  expect(parseFloat(action.style.getPropertyValue('--lease-compact')) * 1151 / 100).toBeGreaterThanOrEqual(96);
  expect(parseFloat(action.style.getPropertyValue('--lease-wide')) * 1375 / 100).toBeGreaterThanOrEqual(96);
  fireEvent.click(screen.getByLabelText('全屏显示团队成交汇总'));
  expect(table).toHaveClass('min-w-[1200px]', 'min-[1200px]:min-w-0');
  expect(scroller).toHaveClass('overflow-auto', 'min-h-36');
  expect(scroller.parentElement).toHaveClass('overflow-y-auto');
  expect(table.querySelector('thead')).toHaveClass('top-0');
  expect(document.body.style.overflow).toBe('hidden');
  fireEvent.click(screen.getByLabelText('退出全屏显示'));
  expect(document.body.style.overflow).toBe('');
});

it('级别同时筛选和排序时两枚图标共用一列', () => {
  render(<LeaseColumnMenu columnKey="grade" filter={{ values: ['甲级'] }} sort={{ key: 'grade', direction: 'asc' }}
    options={[]} open={false} onOpenChange={vi.fn()} onFilter={vi.fn()} onSort={vi.fn()} />);
  const icons = screen.getByRole('button').querySelectorAll('svg');
  expect(icons).toHaveLength(2);
  expect(icons[0].parentElement).toBe(icons[1].parentElement);
  expect(icons[0].parentElement).toHaveClass('flex-col', 'shrink-0');
});

it('后台刷新重置页码和隐藏面板中的分页都不改变页面滚动位置', () => {
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const rows = Array.from({ length: 40 }, (_, i) => row(i));
  const panel = (hidden: boolean, submissions: LeaseTransaction[]) => (
    <div hidden={hidden}><SubmissionDetailTable submissions={submissions} title="团队成交汇总" /></div>
  );
  const { rerender } = render(panel(false, rows));
  const table = screen.getByRole('table');
  const rects = vi.spyOn(table.parentElement!, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  const next = screen.getByLabelText('下一页');
  fireEvent.click(next);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  scrollTo.mockClear();
  const refreshed = [...rows];
  rerender(panel(false, refreshed));
  expect(screen.getByLabelText('上一页')).toBeDisabled();
  expect(scrollTo).not.toHaveBeenCalled();
  fireEvent.click(next);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  scrollTo.mockClear();
  rerender(panel(true, refreshed));
  rects.mockRestore();
  rerender(panel(true, [...rows]));
  expect(screen.getByLabelText('上一页')).toBeDisabled();
  fireEvent.click(next);
  expect(scrollTo).not.toHaveBeenCalled();
  scrollTo.mockRestore();
});

it('分页快跳、回车与失焦校验、切换容量后回到表头', () => {
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const rows = Array.from({ length: 221 }, (_, i) => row(i));
  render(<SubmissionDetailTable submissions={rows} title="团队成交汇总" />);
  const scroll = screen.getByRole('table').parentElement!;
  expect(scrollTo).not.toHaveBeenCalled();
  vi.spyOn(scroll, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  scroll.scrollTop = 120;
  expect(screen.getByLabelText('上一页')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('向后跳5页'));
  expect(screen.getByText('显示 101–120 条，共 221 条')).toBeVisible();
  expect(scroll.scrollTop).toBe(0);
  fireEvent.click(screen.getByLabelText('向前跳5页'));
  const jump = () => screen.getByLabelText('跳至页码');
  fireEvent.change(jump(), { target: { value: '999' } });
  fireEvent.keyDown(jump(), { key: 'Enter' });
  expect(screen.getByLabelText('下一页')).toBeDisabled();
  fireEvent.change(jump(), { target: { value: '0' } });
  fireEvent.blur(jump());
  expect(screen.getByLabelText('上一页')).toBeDisabled();
  scroll.scrollTop = 123;
  fireEvent.change(screen.getByLabelText('每页条数'), { target: { value: '50' } });
  expect(screen.getByText('显示 1–50 条，共 221 条')).toBeVisible();
  fireEvent.change(screen.getByLabelText('每页条数'), { target: { value: '100' } });
  fireEvent.click(screen.getByLabelText('下一页'));
  expect(screen.getByText('显示 101–200 条，共 221 条')).toBeVisible();
  fireEvent.click(screen.getByLabelText('上一页'));
  expect(screen.getByText('显示 1–100 条，共 221 条')).toBeVisible();
  expect(scroll.scrollTop).toBe(0);
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  scrollTo.mockRestore();
});

it('即时排序保留未应用的筛选草稿，应用后两者同时生效', async () => {
  const user = userEvent.setup();
  render(<SubmissionDetailTable submissions={[row(1), row(2), row(3)]} title="团队成交汇总" />);
  const body = screen.getByRole('table').querySelector('tbody')!;
  await user.click(screen.getByRole('button', { name: '成交面积筛选和排序' }));
  const dialog = screen.getByRole('dialog');
  const min = within(dialog).getByLabelText('成交面积最小值');
  await user.type(min, '2');
  const desc = within(dialog).getByRole('button', { name: '从大到小' });
  await user.click(desc);
  expect(dialog).toBeVisible();
  expect(min).toHaveValue(2);
  expect(body.rows).toHaveLength(3);
  expect(body.rows[0]).toHaveTextContent('企业3');
  await user.click(desc);
  expect(desc).toHaveAttribute('aria-pressed', 'false');
  await user.click(desc);
  await user.click(within(dialog).getByRole('button', { name: '应用筛选' }));
  expect(dialog).not.toBeInTheDocument();
  expect(body.rows).toHaveLength(2);
  expect(body.rows[0]).toHaveTextContent('企业3');
  expect(body.rows[1]).toHaveTextContent('企业2');
});

it('键盘展开后完整显示疑似全称，跳过空白值', async () => {
  const user = userEvent.setup();
  const fullName = '某某国际商务咨询与企业管理服务有限公司';
  const rows = [fullName, '   '].map((suspected_company_fullname, i) => row(i, { suspected_company_fullname }));
  render(<SubmissionDetailTable submissions={rows} title="团队成交汇总" />);
  for (const index of [0, 1]) {
    const trigger = screen.getByLabelText(`展开第${index + 1}条成交详情`);
    trigger.focus();
    await user.keyboard('{Enter}');
    const details = within(document.getElementById(trigger.getAttribute('aria-controls')!)!);
    if (index === 0) expect(details.getByText(fullName)).toBeVisible();
    else expect(details.queryByText('疑似全称')).toBeNull();
  }
});

it('仅带悬浮入口的非全屏表格避让右下角', async () => {
  const user = userEvent.setup();
  const props = { submissions: [row(1)], title: '团队成交汇总' };
  const { rerender } = render(<SubmissionDetailTable {...props} />);
  const footer = () => screen.getByLabelText('每页条数').parentElement!;
  expect(footer()).not.toHaveClass('pb-16');
  expect(footer()).not.toHaveClass('sm:pr-[126px]');
  rerender(<SubmissionDetailTable {...props} avoidFloatingAction />);
  expect(footer()).toHaveClass('pb-16', 'sm:pr-[126px]');
  await user.click(screen.getByLabelText('全屏显示团队成交汇总'));
  expect(footer()).not.toHaveClass('pb-16');
  expect(footer()).not.toHaveClass('sm:pr-[126px]');
});
