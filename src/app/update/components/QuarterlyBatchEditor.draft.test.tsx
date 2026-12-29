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
