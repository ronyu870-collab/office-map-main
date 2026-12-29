import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import * as attachments from '@/src/hooks/useDraftAttachments';
import { draftStore } from '@/src/lib/drafts/localStore';
import { DraftError } from '@/src/lib/drafts/api';
import { workbookSource } from '@/src/hooks/useDraftWorkbook';
import { formDraft } from '@/src/lib/drafts/registry';
import { importColumnMap } from './importQuarterlyWorkbook';
import { draftKey } from '@/src/lib/drafts/identity';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    send.mockResolvedValueOnce({ regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' })
      .mockRejectedValueOnce(new Error('面积变化'))
      .mockResolvedValueOnce({ regular_count: 1, future_count: 1, submitted_at: '2026-12-01T00:00:00Z' })
      .mockResolvedValueOnce({ regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' });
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
    const receipt = { regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' };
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

it('云端重开含失败分类的任务，保留附件、校对、说明、排除行及回执，复用原请求且不重复甲级', async () => {
  const workspace = formHarness();
  const upload = vi.fn(async (file: File) => {
    const fileId = crypto.randomUUID();
    return { name: file.name, size: file.size, media_type: file.type, file_id: fileId,
      object_path: [workspace.owner, workspace.first().id, fileId].join('/') };
  });
  vi.spyOn(attachments, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
  try {
    const original = analysis(100);
    original.candidates.push({ ...original.candidates[1], name: '未选乙楼', key: 'stock:other', id: 'other' });
    analyze.mockResolvedValue(original);
    const receipt = { regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' };
    send.mockResolvedValueOnce(receipt).mockRejectedValueOnce(Error('乙级尚未完成')).mockImplementationOnce(async () => {
      const doc = workspace.first();
      workspace.remote.set(draftKey(doc), { ...doc, version: doc.version + 1, status: 'submitted' });
      return receipt;
    });
    const open = () => render(<QuarterlyImportControl openPeriod={period} actorId={workspace.owner} />);
    const first = open();
    expect(workspace.request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('选择要导入的季度总表 Excel 文件'), {
      target: { files: [new File(['data'], '需校对.xlsx')] },
    });
    fireEvent.click(await screen.findByRole('checkbox', { name: /未选乙楼/ }));
    fireEvent.change(screen.getAllByLabelText('报价')[1], { target: { value: '365' } });
    fireEvent.change(screen.getByLabelText(/本次导入说明/), { target: { value: '复核后修订' } });
    const commit = screen.getByRole('button', { name: '确认导入（2 项）' });
    expect(commit).toBeDisabled();
    await screen.findByText('原件已保存', {}, { timeout: 4500 });
    fireEvent.click(commit);
    await screen.findByText(/乙级导入未完成/);
    await screen.findByText(/已保存到云端/, {}, { timeout: 4500 });
    await waitFor(() => expect(workspace.first().data.form).toMatchObject({
      period, source: { name: '需校对.xlsx', attachment: { size: 4 } }, reason: '复核后修订',
      corrections: { 'stock:GradeB': { asking_rent: '365' } }, failedKeys: ['stock:GradeB'],
      completed: [{ tab: 'GradeA', keys: ['stock:GradeA'], submittedAt: receipt.submitted_at }],
      columns: { template: expect.any(String) },
    }), { timeout: 4000 });
    expect(workspace.first().draft_id).toMatch(/^import:2026:Q4:/);
    expect(send.mock.calls[0][1].p_draft.final).toBe(false);
    first.unmount();
    sessionStorage.clear();
    open();
    fireEvent.click(screen.getByText('继续导入'));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    await screen.findByText('继续上次的编辑？');
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    expect(await screen.findByText(/已导入 甲级/)).toBeVisible();
    expect(screen.queryByText('甲楼')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /未选乙楼/ })).not.toBeChecked();
    expect(screen.getByLabelText(/本次导入说明/)).toHaveValue('复核后修订');
    expect(screen.getByDisplayValue('365')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试导入（1 项）' }));
    await screen.findByText('已导入更新 2 个项目的数据。');
    const requests = send.mock.calls.map(([, args]) => args);
    expect(requests.map(command => command.p_tab)).toEqual(['GradeA', 'GradeB', 'GradeB']);
    expect(requests[2].p_regular_rows).toMatchObject([{ building_id: 'GradeB', asking_rent: 365 }]);
    expect(requests[2].p_request_id).toBe(requests[1].p_request_id);
    expect(requests[2].p_draft.final).toBe(true);
    expect(workspace.first().status).toBe('submitted');
    expect(upload).toHaveBeenCalledOnce();
    expect(analyze).toHaveBeenCalledOnce();
  } finally { cleanup(); workspace.restore(); }
});

const accepted = { regular_count: 1, future_count: 0, submitted_at: '2026-12-01T00:00:00Z' };
function chooseFile() {
  fireEvent.change(screen.getByLabelText('选择要导入的季度总表 Excel 文件'), {
    target: { files: [new File(['data'], '修改总表.xlsx')] },
  });
}

it.each(['500', 'timeout', 'quota', 'attachment'] as const)(
  '总表草稿或原件 %s 不拦截正式批次，保留校对值和说明', async fault => {
    const workspace = formHarness();
    try {
      if (fault === '500' || fault === 'quota') workspace.request.mockRejectedValue(new DraftError('offline', 500));
      if (fault === 'timeout') workspace.request.mockImplementation(() => new Promise(() => {}));
      if (fault === 'quota') {
        vi.spyOn(draftStore, 'mutate').mockRejectedValue(new DOMException('quota', 'QuotaExceededError'));
        vi.spyOn(draftStore, 'original').mockRejectedValue(new DOMException('denied', 'SecurityError'));
      }
      const upload = vi.fn(() => new Promise<never>(() => {}));
      vi.spyOn(attachments, 'useDraftAttachments').mockReturnValue({ upload, state: 'idle' });
      analyze.mockResolvedValue(analysis(100));
      send.mockResolvedValue(accepted);
      render(<QuarterlyImportControl openPeriod={period} actorId={workspace.owner} />);
      chooseFile();
      const commit = await screen.findByRole('button', { name: '确认导入（2 项）' });
      fireEvent.change(screen.getAllByLabelText('报价')[1], { target: { value: '368' } });
      fireEvent.change(screen.getByLabelText(/本次导入说明/), { target: { value: '修订后导入' } });
      if (fault === 'attachment') await waitFor(() => expect(upload).toHaveBeenCalledOnce(), { timeout: 4500 });
      await waitFor(() => expect(commit).toBeEnabled(), { timeout: 1800 });
      fireEvent.click(commit);
      await waitFor(() => {
        const issue = screen.queryByText(/导入未完成/);
        expect(issue?.textContent).toBeUndefined();
        expect(screen.getByText('已导入更新 2 个项目的数据。')).toBeInTheDocument();
      }, { timeout: 3600 });
      expect(send.mock.calls.map(([, args]) => args.p_tab)).toEqual(['GradeA', 'GradeB']);
      expect(send.mock.calls[1][1]).toMatchObject({ p_reason: '修订后导入',
        p_regular_rows: [{ building_id: 'GradeB', asking_rent: 368 }] });
      if (fault !== 'attachment') expect(send.mock.calls[1][1]).not.toHaveProperty('p_draft');
    } finally { cleanup(); workspace.restore(); }
  });

it('旧缓存虚假计数不能跳过真实行，正式回执缺时间也不能提示导入成功', async () => {
  sessionStorage.setItem('quarterly-import:admin:2026:4:same-file',
    JSON.stringify({ completed: [{ tab: 'GradeA', keys: ['stock:GradeA'], count: 8 }], selected: ['stock:GradeB'] }));
  analyze.mockResolvedValue(analysis(100));
  const refreshed = vi.fn();
  send.mockResolvedValue({ regular_count: 1, future_count: 0 });
  render(<QuarterlyImportControl openPeriod={period} actorId="admin" onCommitted={refreshed} />);
  chooseFile();
  fireEvent.click(await screen.findByRole('button', { name: '确认导入（2 项）' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('提交回执未确认');
  expect(refreshed).not.toHaveBeenCalled();
  expect(screen.queryByText(/已导入更新/)).toBeNull();
  expect(send.mock.calls[0][1].p_tab).toBe('GradeA');
});

it('第一批回执晚于切换账号时，停止后续写入且不向另一用户报告成功', async () => {
  const reply = Promise.withResolvers<typeof accepted>();
  const refreshed = vi.fn();
  analyze.mockResolvedValue(analysis(100));
  send.mockReturnValue(reply.promise);
  const page = (id: string) => <QuarterlyImportControl openPeriod={period} actorId={id} onCommitted={refreshed} />;
  const view = render(page('first'));
  chooseFile();
  fireEvent.click(await screen.findByRole('button', { name: '确认导入（2 项）' }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  view.rerender(page('second'));
  await act(async () => { reply.resolve(accepted); });
  expect(screen.queryByText('甲楼')).toBeNull();
  expect(send).toHaveBeenCalledOnce();
  expect(refreshed).not.toHaveBeenCalled();
});

it.each(['invalid-number', 'bad-tab', 'bad-receipt'] as const)('损坏的旧云端任务 %s 不写入部分预览，不误报成功', async fault => {
  const workspace = formHarness();
  try {
    const preview = analysis(100);
    const first = preview.candidates[0];
    if (fault === 'invalid-number') Object.assign(first, { computedRent: '坏数据' });
    if (fault === 'bad-tab') Object.assign(first, { tab: 'unknown' });
    workspace.seed(formDraft('quarterlyImport', period.year, 'Q4', crypto.randomUUID()), {
      source: workbookSource(new File(['input'], '旧任务.xlsx')), columns: importColumnMap(), period,
      completed: fault === 'bad-receipt' ? [{ tab: 'GradeA', count: 1, keys: [] }] : [],
      selected: [first.key], analysis: preview, reason: '旧说明',
    });
    render(<QuarterlyImportControl openPeriod={period} actorId={workspace.owner} />);
    fireEvent.click(screen.getByText('继续导入'));
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    await screen.findByText('继续上次的编辑？');
    fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
    await screen.findByText('无法恢复这份草稿，请核对网络后重试。');
    expect(screen.queryByText('甲楼')).toBeNull();
    expect(screen.queryByText('重新解析原件')).toBeNull();
    expect(screen.queryByText(/已导入更新/)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally { cleanup(); workspace.restore(); }
});

it('未显式传操作者的总表入口也将请求绑定实际登录人', async () => {
  const workspace = formHarness();
  try {
    workspace.request.mockRejectedValue(new DraftError('offline', 500));
    analyze.mockResolvedValue(analysis(100));
    send.mockResolvedValue(accepted);
    render(<QuarterlyImportControl openPeriod={period} />);
    chooseFile();
    const button = await screen.findByRole('button', { name: '确认导入（2 项）' });
    await waitFor(() => expect(button).toBeEnabled(), { timeout: 1800 });
    fireEvent.click(button);
    await screen.findByText('已导入更新 2 个项目的数据。', {}, { timeout: 3600 });
    expect(send.mock.calls.map(([, , actor]) => actor)).toEqual([workspace.owner, workspace.owner]);
  } finally { cleanup(); workspace.restore(); }
});
