import { useState } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { gridInputCell, gridTask, useGridRecordDraft } from '../useGridRecovery';
import type { TableConfig } from '../../types';
import type { GridRecord } from '../recordModel';

const config: TableConfig = { table: 'records', label: '资料', cols: [
  { key: 'name', label: '名称', type: 'text' },
  { key: 'amount', label: '面积', type: 'number' },
  { key: 'vacancy_rate', label: '空置率', type: 'number', suffix: '%' },
  { key: 'building_id', label: '楼宇', type: 'uuid', foreignKey: 'buildings' },
  { key: 'show', label: '展示', type: 'text', sourceKey: 'name' },
  { key: 'comment', label: '备注', type: 'text', readOnly: true },
] };
let workspace: ReturnType<typeof formHarness>;
beforeEach(() => { workspace = formHarness(); });
afterEach(() => { cleanup(); workspace.restore(); });

function open(kind: 'add' | 'edit', id: string, original: GridRecord) {
  return renderHook(() => {
    const [values, setValues] = useState(original);
    const draft = useGridRecordDraft({
      config, editingId: kind === 'edit' ? id : null, adding: kind === 'add', enabled: true,
      newId: gridTask(config, 'gridNew', id).draftId,
      read: () => ({ kind, dirty: original.name !== values.name, original, values }), apply: setValues,
    });
    return { ...draft, values, setValues };
  });
}

describe('通用表格与移动端共用的编辑恢复', () => {
  it('空白新增行只输入外键检索词也可恢复，不带入其他新增行', async () => {
    const first = open('add', 'a', {});
    act(() => first.result.current.query('building_id', '金融街'));
    await waitFor(() => expect(workspace.first()?.data.form).toMatchObject({
      cells: { building_id: { key: 'building_id', text: '金融街', foreign: true } },
    }), { timeout: 4000 });
    first.unmount();
    const second = open('add', 'b', {});
    await waitFor(() => expect(second.result.current.draft.cloud.ready).toBe(true));
    expect(second.result.current.draft.offered).toBe(false);
    second.unmount();
    const restored = open('add', 'a', {});
    await waitFor(() => expect(restored.result.current.draft.offered).toBe(true));
    act(() => restored.result.current.draft.recover());
    expect(restored.result.current.cells.building_id?.text).toBe('金融街');
    expect(restored.result.current.values).toEqual({});
    expect(workspace.first().draft_id).toBe('grid-new:records:a');
  });

  it('保护未结束的单元格，正式行变化只复用本次编辑，核对后才能提交归档', async () => {
    const first = open('edit', 'row-1', { name: '原名', building_id: 'a', revision: 1, show: '关联内容', comment: '不应暂存' });
    act(() => first.result.current.setCell({ key: 'name', text: '尚未回车', foreign: false }));
    await waitFor(() => expect(workspace.first()?.data.form).toMatchObject({
      cells: { name: { key: 'name', text: '尚未回车' } }, original: { revision: 1 },
    }), { timeout: 4000 });
    expect(JSON.stringify(workspace.first())).not.toMatch(/不应暂存|关联内容/);
    first.unmount();
    const second = open('edit', 'row-1', { name: '另一个值', building_id: 'b', revision: 2 });
    await waitFor(() => expect(second.result.current.draft.offered).toBe(true));
    act(() => second.result.current.draft.recover());
    expect(second.result.current.values).toMatchObject({ name: '尚未回车', building_id: 'b' });
    await expect(second.result.current.prepare()).rejects.toThrow('核对最新记录');
    act(() => second.result.current.accept());
    await act(async () => {
      const done = await second.result.current.prepare();
      await done();
    });
    expect(workspace.first()).toMatchObject({ draft_id: 'grid-edit:records:row-1', status: 'archived' });
  });
});

it('桌面整行同时编辑两个字段和一个外键，刷新时按实际单元格分别恢复', async () => {
  const original = { name: '甲楼', amount: 10, building_id: 'a' };
  const first = open('edit', 'r1', original);
  const row = document.createElement('div');
  row.className = 'ag-row';
  row.setAttribute('row-id', 'r1');
  row.innerHTML = '<div class="ag-cell" col-id="name"><input value="尚未保存"></div>' +
    '<div class="ag-cell" col-id="amount"><input value="123.40"></div>';
  const inputs = [...row.querySelectorAll('input')];
  expect(gridInputCell(inputs[0], config, 'r2')).toBeNull();
  expect(gridInputCell(document.createElement('input'), config, 'r1')).toBeNull();
  act(() => {
    for (const input of inputs) first.result.current.setCell(gridInputCell(input, config, 'r1')!);
    first.result.current.query('building_id', '待选关联');
  });
  await waitFor(() => expect(workspace.first()?.data.form).toMatchObject({ cells: {
    name: { text: '尚未保存' }, amount: { text: '123.40' }, building_id: { text: '待选关联', foreign: true },
  } }), { timeout: 4000 });
  first.unmount();
  const second = open('edit', 'r1', original);
  await waitFor(() => expect(second.result.current.draft.offered).toBe(true));
  act(() => second.result.current.draft.recover());
  expect(second.result.current.values).toEqual({ name: '尚未保存', amount: '123.40', building_id: 'a' });
  expect(second.result.current.cells.building_id?.text).toBe('待选关联');
});

it('接续未回车的空置率时只换算一次，兼容旧版已按小数存储的草稿', async () => {
  const initial = { vacancy_rate: 0.16 };
  const first = open('edit', 'r2', initial);
  const row = document.createElement('div');
  row.className = 'ag-row';
  row.setAttribute('row-id', 'r2');
  row.innerHTML = '<div class="ag-cell" col-id="vacancy_rate"><input value="0.5"></div>';
  const cell = gridInputCell(row.querySelector('input')!, config, 'r2')!;
  act(() => first.result.current.setCell(cell));
  await waitFor(() => expect(workspace.first()?.data.form).toMatchObject({
    cells: { vacancy_rate: { text: '0.5', percent: true } },
  }), { timeout: 4000 });
  first.unmount();
  const second = open('edit', 'r2', initial);
  await waitFor(() => expect(second.result.current.draft.offered).toBe(true));
  act(() => second.result.current.draft.recover());
  expect(second.result.current.values.vacancy_rate).toBe(0.005);
  second.unmount();
  const previous = open('edit', 'r3', initial);
  act(() => previous.result.current.setCell({ key: 'vacancy_rate', foreign: false, text: '0.16' }));
  await waitFor(() => expect(workspace.saved().length).toBe(2), { timeout: 4000 });
  previous.unmount();
  const restored = open('edit', 'r3', initial);
  await waitFor(() => expect(restored.result.current.draft.offered).toBe(true));
  act(() => restored.result.current.draft.recover());
  expect(Number(restored.result.current.values.vacancy_rate)).toBe(0.16);
});
