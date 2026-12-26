import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  props: null as Record<string, unknown> | null,
}));

vi.mock('ag-grid-react', () => ({
  AgGridReact: React.forwardRef<unknown, Record<string, unknown>>(function MockAgGridReact(props, _ref) {
    void _ref;
    captured.props = props;
    return <div data-testid="ag-grid-mock" />;
  }),
}));

import { SubmissionGrid } from './SubmissionGrid';

afterEach(() => {
  captured.props = null;
  cleanup();
});

describe('SubmissionGrid', () => {
  it('keeps project anchored, starts with eight columns and exposes hidden values in the detail view', async () => {
    const columns = [
      { field: 'building_id', headerName: '项目名称' }, { headerName: '操作' },
      ...['owner_user_name', 'actual_operator_name', 'created_at', 'submission_source', 'net_effective_rent', 'vacancy_rate']
        .map(field => ({ field, headerName: field })),
      { field: 'notes', headerName: '备注' },
    ]
    const row = { id: 'row-id', building_id: 'tower', notes: '隐藏字段仍可查阅' }
    render(<SubmissionGrid columns={columns} data={[row]} />)
    const defs = () => captured.props?.columnDefs as Array<{
      field?: string; hide?: boolean; cellRenderer: (params: unknown) => React.ReactNode
    }>
    expect(defs().filter(c => !c.hide)).toHaveLength(8)
    expect(defs()[0]).toMatchObject({ pinned: 'left', lockPinned: true })
    fireEvent.click(screen.getByRole('button', { name: /显示列/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: '备注' }))
    expect(defs().filter(c => !c.hide)).toHaveLength(9)
    fireEvent.click(screen.getByRole('button', { name: '恢复核心列' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(defs().find(c => c.field === 'notes')?.hide).toBe(true)
    const ProjectCell = defs()[0].cellRenderer
    render(<>{ProjectCell({
      valueFormatted: '国贸中心', data: row,
      api: { getCellValue: ({ colKey }: { colKey: string }) => colKey === 'notes' ? row.notes : null },
    })}</>)
    fireEvent.click(screen.getByRole('button', { name: /查看填报详情/ }))
    expect(within(await screen.findByRole('dialog', { name: /国贸中心/ })).getByText(row.notes)).toBeVisible()
  })

  it('suppresses content-visibility:auto, forwards loading, and guarantees string row IDs', () => {
    render(
      <SubmissionGrid
        columns={[{ headerName: '项目名称', field: 'name' }]}
        data={[{ id: 12345, name: '新华保险大厦（NCI）' }]}
        loading={true}
        emptyMessage="暂无数据"
      />,
    );

    expect(captured.props).not.toBeNull();
    expect(captured.props?.suppressContentVisibilityAuto).toBe(true);
    expect(captured.props?.loading).toBe(true);
    expect(captured.props?.containerStyle).toMatchObject({
      width: '100%',
      height: '100%',
      minHeight: '420px',
    });
    const getRowId = captured.props?.getRowId as (params: { data?: { id?: unknown } }) => string;
    expect(getRowId({ data: { id: 12345 } })).toBe('12345');
  });
});
