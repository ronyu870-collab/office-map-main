import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { ProtectedReasonDialog } from './ProtectedReasonDialog';

let workspace: ReturnType<typeof formHarness>;
beforeEach(() => { workspace = formHarness(); });
afterEach(() => { cleanup(); workspace.restore(); });

it.each([
  formDraft('leaseVoid', 'transaction-id'),
  formDraft('gridVoid', 'lease_transactions', 'row-id'),
])('恢复 $title 不执行作废，确认失败后重试原请求', async form => {
  const onClose = vi.fn();
  const onConfirm = vi.fn().mockRejectedValueOnce(new Error('尚未收到作废结果')).mockResolvedValueOnce(undefined);
  const open = () => render(<ProtectedReasonDialog form={form} onClose={onClose} onConfirm={onConfirm}>
    已核实为重复填报。
  </ProtectedReasonDialog>);
  const dialog = open();
  const reason = '与上季度同一条成交重复';
  fireEvent.change(screen.getByRole('textbox'), { target: { value: reason } });
  await screen.findByText(/已保存到云端/, {}, { timeout: 4000 });
  const operationId = (workspace.first().data.form as { operationId: string }).operationId;
  expect(workspace.first()).toMatchObject({ draft_id: form.draftId, module: 'admin', status: 'active' });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  dialog.unmount();
  open();
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(await screen.findByDisplayValue(reason)).toBeVisible();
  expect(onConfirm).not.toHaveBeenCalled();
  const confirm = () => fireEvent.click(screen.getByRole('button', { name: '确认作废' }));
  confirm();
  expect(await screen.findByText('尚未收到作废结果')).toBeVisible();
  expect(workspace.first().status).toBe('active');
  confirm();
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  expect(onConfirm.mock.calls).toEqual([[reason, operationId], [reason, operationId]]);
  expect(workspace.first().status).toBe('archived');
});
