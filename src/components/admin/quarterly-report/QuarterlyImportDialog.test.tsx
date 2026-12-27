import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuarterlyImportControl } from './QuarterlyImportDialog';
import type { ImportCandidateRow, QuarterlyImportAnalysis } from './importQuarterlyWorkbook';

const { analyze, send } = vi.hoisted(() => ({ analyze: vi.fn(), send: vi.fn() }));
vi.mock('@/src/services/adminSubmission', () => ({ adminSubmission: send }));
vi.mock('@/src/lib/system-config/client', () => ({ useSystemConfig: () => ({}) }));
vi.mock('./importQuarterlyWorkbook', async importOriginal => ({
  ...await importOriginal<typeof import('./importQuarterlyWorkbook')>(),
  analyzeQuarterlyWorkbookImport: analyze,
}));

const period = { year: 2026, quarter: 4 };
function analysis(area: number): QuarterlyImportAnalysis {
  const row = (tab: 'GradeA' | 'GradeB'): ImportCandidateRow => ({
    tab, id: tab, key: 'stock:' + tab, name: tab === 'GradeA' ? '甲楼' : '乙楼',
    kind: 'stock', submarket: 'CBD', excelRowNumber: 8, isNewSubmission: true,
    conflict: false, defaultSelected: true, liveExpectedId: null, exportedExpectedId: null,
    errors: [], warnings: [], totalArea: area, computedRent: null, computedVacancyRate: 1000 / area,
    master: { fields: {}, notice: '' },
    draft: { qQuote: '300', qVacArea: '10', qOwner: '旧默认值' },
    diffs: [{ field: 'asking_rent', label: '报价', before: '', after: '300' }],
  });
  const b = row('GradeB');
  if (area === 200) {
    b.diffs.push({ field: 'owner', label: '业主', before: '期间新业主', after: '旧默认值' });
    b.master = { fields: { owner: '旧默认值', master_expected: { owner: '期间新业主' } }, notice: '同步更新主档业主' };
  }
  return { period, scope: 'all', workbookId: 'same-file', capturedAt: null, scannedStock: 2, scannedFuture: 0,
    skippedMissingCount: 0, candidates: [row('GradeA'), b] };
}

afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); });

describe('Excel 跨分类导入', () => {
  it('甲级只勾选一项、乙级失败，重新分析保留同分类未勾选项并可补选', async () => {
    const result = analysis(100);
    const first = result.candidates[0];
    result.candidates.push({ ...first, id: 'other', key: 'stock:other', name: '甲级另一栋' },
      { ...first, kind: 'future', key: 'future:' + first.id, name: '同编号未来供应' });
    analyze.mockResolvedValue(result);
    send.mockResolvedValueOnce({ regular_count: 1, future_count: 0 })
      .mockRejectedValueOnce(new Error('面积变化'))
      .mockResolvedValueOnce({ regular_count: 1, future_count: 1 })
      .mockResolvedValueOnce({ regular_count: 1, future_count: 0 });
    render(<QuarterlyImportControl openPeriod={period} actorId="admin" />);
    fireEvent.change(screen.getByLabelText('选择要导入的季度总表 Excel 文件'), {
      target: { files: [new File(['data'], '测试.xlsx')] },
    });
    const other = () => screen.getByRole('checkbox', { name: /甲级另一栋/ });
    const supply = () => screen.getByRole('checkbox', { name: /同编号未来供应/ });
    await screen.findByText('甲级另一栋');
    fireEvent.click(other());
    fireEvent.click(supply());
    fireEvent.click(screen.getByRole('button', { name: '确认导入（2 项）' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: '刷新并重新分析' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByText('甲楼')).toBeNull();
    expect(other()).not.toBeChecked();
    expect(supply()).not.toBeChecked();
    fireEvent.click(other());
    fireEvent.click(supply());
    fireEvent.click(screen.getByRole('button', { name: '重试导入（3 项）' }));
    await screen.findByText('已导入更新 4 个项目的数据。');
    expect(send.mock.calls[2][1].p_regular_rows).toMatchObject([{ building_id: 'other' }]);
    expect(send.mock.calls[2][1].p_future_rows).toMatchObject([{ future_supply_id: first.id }]);
  });

  it.each(['直接重试', '刷新并重新分析', '重新打开同一文件'])('%s 只提交乙级，甲级成功即通知刷新', async action => {
    const refreshed = vi.fn();
    const original = analysis(100);
    if (action === '重新打开同一文件') {
      original.candidates.push({ ...original.candidates[1], id: 'other', key: 'stock:other', name: '未选乙楼' });
    }
    const receipt = { regular_count: 1, future_count: 0 };
    const fresh = analysis(200);
    if (action === '重新打开同一文件') fresh.candidates.push(original.candidates[2]);
    analyze.mockResolvedValueOnce(original).mockResolvedValue(action === '直接重试' ? original : fresh);
    send.mockResolvedValueOnce(receipt).mockRejectedValueOnce(new Error('主档面积已变化')).mockResolvedValue(receipt);
    const open = () => {
      render(<QuarterlyImportControl openPeriod={period} actorId="admin" onCommitted={refreshed} />);
      fireEvent.change(screen.getByLabelText('选择要导入的季度总表 Excel 文件'), {
        target: { files: [new File(['data'], '测试.xlsx')] },
      });
    };
    open();
    if (action === '重新打开同一文件') {
      fireEvent.click(await screen.findByRole('checkbox', { name: /未选乙楼/ }));
    }
    fireEvent.click(await screen.findByRole('button', { name: '确认导入（2 项）' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('乙级导入未完成，待重试');
    expect(refreshed).toHaveBeenCalledExactlyOnceWith(1);
    expect(refreshed.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[1]);
    expect(screen.getByText(/已导入 甲级/)).toBeVisible();
    if (action === '刷新并重新分析') {
      fireEvent.click(screen.getByRole('button', { name: action }));
      await screen.findByText('5.0%');
    } else if (action === '重新打开同一文件') {
      cleanup();
      open();
      expect(await screen.findByRole('checkbox', { name: /未选乙楼/ })).not.toBeChecked();
    }
    const retry = await screen.findByRole('button', { name: '重试导入（1 项）' });
    expect(screen.queryByText('甲楼')).toBeNull();
    expect(screen.getByText('乙楼')).toBeVisible();
    fireEvent.click(retry);
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(2));
    expect(refreshed).toHaveBeenLastCalledWith(2);
    const requests = send.mock.calls.map(call => call[1]);
    expect(requests.map(r => r.p_tab)).toEqual(['GradeA', 'GradeB', 'GradeB']);
    expect(requests[2].p_regular_rows).toMatchObject([{ building_id: 'GradeB' }]);
    expect(requests[2].p_regular_rows[0]).not.toHaveProperty('owner');
    expect(requests[2].p_regular_rows[0]).not.toHaveProperty('master_expected');
    expect(requests[2].p_regular_rows[0].vacancy_rate).toBe(action === '直接重试' ? 10 : 5);
    expect(await screen.findByText('已导入更新 2 个项目的数据。')).toBeVisible();
  });
});
