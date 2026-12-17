import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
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
