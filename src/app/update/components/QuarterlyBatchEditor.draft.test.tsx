import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { QuarterlyBatchEditor } from './QuarterlyBatchEditor';

it('恢复批量预览时核对排序并定位原楼宇，不能把旧预览直接写到新位置', async () => {
  const workspace = formHarness();
  const onApply = vi.fn();
  const open = (keys: string[]) => render(<QuarterlyBatchEditor form={formDraft('quarterPaste', 2026, 'Q4', 'GradeA')}
    rows={keys.map(name => ({ name, values: [] }))}
    initial={{ text: '', row: 0, column: 0, projectKeys: keys }} onClose={vi.fn()} onApply={onApply} />);
  try {
    const first = open(['甲楼', '乙楼']);
    fireEvent.change(screen.getByLabelText('粘贴表格内容'), { target: { value: '350\t40' } });
    fireEvent.click(screen.getByText('预览填写'));
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    expect(workspace.first().data.form).toMatchObject({ previewed: true, text: '350\t40' });
    first.unmount();
    open(['乙楼', '甲楼']);
    fireEvent.click(await screen.findByText('继续编辑'));
    expect(screen.getByLabelText('粘贴表格内容')).toHaveValue('350\t40');
    expect(screen.getByText(/项目分配或顺序发生变化/)).toBeVisible();
    expect(screen.queryByText('写入草稿')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('预览填写'));
    fireEvent.click(screen.getByText('写入草稿'));
    expect(onApply).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ row: 1, value: '350' }), expect.objectContaining({ row: 1, value: '40' }),
    ]);
  } finally { cleanup(); workspace.restore(); }
});

it('只统计真正会清空的格子，跳过空白保留原内容，零值和后续字段仍落在原位置', () => {
  const onApply = vi.fn();
  render(<QuarterlyBatchEditor
    rows={[{ name: '甲楼', values: ['320', '0', '', '1', '530', '旧备注'] }]}
    initial={{ text: '350\t\t\t3\t0\t', row: 0, column: 0 }} onClose={vi.fn()} onApply={onApply} />);
  fireEvent.click(screen.getByText('预览填写'));
  expect(screen.getByText(/清空 2 格/)).toBeVisible();
  expect(screen.getByText(/物业费：0 → 空/)).toBeVisible();
  expect(screen.getByText(/备注：旧备注 → 空/)).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /跳过空白格/ }));
  expect(screen.getByText(/已跳过 3 个空白格/)).toBeVisible();
  expect(screen.queryByText(/备注：旧备注 → 空/)).toBeNull();
  expect(screen.getByText(/空置面积：530 → 0/)).toBeVisible();
  fireEvent.click(screen.getByText('写入草稿'));
  expect(onApply).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ field: 'qQuote', value: '350' }),
    expect.objectContaining({ field: 'qFree', value: '3' }),
    expect.objectContaining({ field: 'qVacArea', value: '0' }),
  ]);
});

it('默认仍可清空，跳过后没有可写内容时不写草稿', () => {
  const onApply = vi.fn();
  render(<QuarterlyBatchEditor rows={[{ name: '甲楼', values: ['80'] }]}
    initial={{ text: '""', row: 0, column: 0 }} onClose={vi.fn()} onApply={onApply} />);
  fireEvent.click(screen.getByText('预览填写'));
  const skip = screen.getByRole('checkbox', { name: /跳过空白格/ });
  expect(skip).not.toBeChecked();
  fireEvent.click(skip);
  expect(screen.getByText('写入草稿')).toBeDisabled();
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(skip);
  fireEvent.click(screen.getByText('写入草稿'));
  expect(onApply).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ field: 'qQuote', value: '' })]);
});

it('恢复批量预览时沿用跳过空白的选择，避免重新打开后清掉旧值', async () => {
  const workspace = formHarness();
  const onApply = vi.fn();
  const open = () => render(<QuarterlyBatchEditor form={formDraft('quarterPaste', 2026, 'Q4', 'GradeA')}
    rows={[{ name: '甲楼', values: ['100', '20'] }]}
    initial={{ text: '', row: 0, column: 0, projectKeys: ['甲楼'] }} onClose={vi.fn()} onApply={onApply} />);
  try {
    const first = open();
    fireEvent.change(screen.getByLabelText('粘贴表格内容'), { target: { value: '300\t' } });
    fireEvent.click(screen.getByText('预览填写'));
    fireEvent.click(screen.getByRole('checkbox', { name: /跳过空白格/ }));
    await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
    expect(workspace.first().data.form).toMatchObject({ previewed: true, skipBlanks: true });
    first.unmount();
    open();
    fireEvent.click(await screen.findByText('继续编辑'));
    expect(screen.getByRole('checkbox', { name: /跳过空白格/ })).toBeChecked();
    fireEvent.click(screen.getByText('写入草稿'));
    expect(onApply).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ field: 'qQuote', value: '300' })]);
  } finally { cleanup(); workspace.restore(); }
});

it('纯空白备注按预览清空，有正文的备注保留格式', () => {
  const onApply = vi.fn();
  render(<QuarterlyBatchEditor
    rows={['甲楼', '乙楼'].map(name => ({ name, values: ['', '', '', '', '1', '已有备注'] }))}
    initial={{ text: '0\t   \n1\t 留下空格 ', row: 0, column: 4 }} onClose={vi.fn()} onApply={onApply} />);
  fireEvent.click(screen.getByText('预览填写'));
  expect(screen.getByText(/清空 1 格/)).toBeVisible();
  expect(screen.getByText(/甲楼 · 备注：已有备注 → 空/)).toBeVisible();
  fireEvent.click(screen.getByText('写入草稿'));
  expect(onApply.mock.calls[0][0]).toMatchObject([
    { row: 0, field: 'qVacArea', value: '0' }, { row: 0, field: 'qRemark', value: '' },
    { row: 1, field: 'qVacArea', value: '1' }, { row: 1, field: 'qRemark', value: ' 留下空格 ' },
  ]);
});
