import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DiagnosticsPanel } from './DiagnosticsAndEvaluations';
import { EmergencyControls, RollbackConfirmation } from './ControlConfirmations';
import { ModelCatalog } from './ModelCatalog';
import type { RegisteredModel } from '@/src/lib/intelligence/control/config';
import type { Registry } from '@/src/lib/intelligence/control/administrationView';
import { managementInputSchema } from '@/src/lib/intelligence/control/managementView';

it('rejects account searches and individual knowledge document grants', () => {
  expect(managementInputSchema.safeParse({ action: 'grants', search: '同事' }).success).toBe(false);
  expect(managementInputSchema.safeParse({ action: 'grant', targetId: crypto.randomUUID(), domain: 'knowledge',
    expectedRevision: null, reason: '测试', policy: { enabled: true, valid_until: new Date().toISOString(),
      document_ids: [crypto.randomUUID()], allow_public_search: false } }).success).toBe(false);
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('isolates emergency pause, global switch and rollback confirmations and resets them on target changes', async () => {
  const revision = crypto.randomUUID(), globalRevision = crypto.randomUUID(), version = crypto.randomUUID();
  const act = vi.fn(async () => ({}));
  const controls = (target: string) => <>
    <EmergencyControls busy={false} act={act} read={{
      allowed: true, capabilities: ['emergency:write'], models: [], drafts: [], config: null, environment: { models: [] },
      state: { version, revision, paused: false, disabled_models: [], disabled_providers: [], changed_at: new Date().toISOString() },
      globalControl: { enabled: true, revision: globalRevision },
    }} />
    <RollbackConfirmation version={target} expectedRevision={revision} act={act} busy={false} />
  </>;
  const view = render(controls(version));
  fireEvent.change(screen.getByLabelText('付费调用变更原因'), { target: { value: '临时暂停' } });
  fireEvent.click(screen.getByLabelText('确认变更付费调用设置'));
  expect(screen.getByRole('button', { name: '暂停新增付费调用' })).toBeEnabled();
  expect(screen.getByLabelText('全局开关变更原因')).toHaveValue('');
  expect(screen.getByRole('button', { name: '全局停用 AI' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '确认回滚' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('回滚原因'), { target: { value: '还原历史' } });
  fireEvent.click(screen.getByLabelText(/已核对历史配置/));
  expect(screen.getByRole('button', { name: '确认回滚' })).toBeEnabled();
  view.rerender(controls(crypto.randomUUID()));
  expect(screen.getByLabelText('回滚原因')).toHaveValue('');
  expect(screen.getByRole('button', { name: '确认回滚' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('全局开关变更原因'), { target: { value: '全局停用' } });
  fireEvent.click(screen.getByLabelText('确认全局停用 AI'));
  fireEvent.click(screen.getByRole('button', { name: '全局停用 AI' }));
  await waitFor(() => expect(screen.getByLabelText('全局开关变更原因')).toHaveValue(''));
  expect(act).toHaveBeenCalledExactlyOnceWith({
    action: 'global', enabled: false, expectedRevision: globalRevision, reason: '全局停用',
  });
  expect(screen.getByLabelText('付费调用变更原因')).toHaveValue('临时暂停');
});

it('keeps model edits when reopening the same item and asks before switching or registering another', async () => {
  const definition: RegisteredModel = {
    id: 'first', provider: 'deepseek', model: 'deepseek-flash', name: '候选一', enabled: true,
    verification: 'unverified', verifiedAt: null, tools: true, structured: true, streaming: true,
    reasoning: null, continuation: false, contextLimit: null, outputLimit: null, inputRate: 1,
    cachedInputRate: null, outputRate: 1, currency: 'USD', priceSource: 'synthetic', priceDate: null,
  };
  const registry: Registry = { allowed: true, tests: [], models: [
    { id: 'first', definition, revision: crypto.randomUUID(), updated_at: new Date().toISOString() },
    { id: 'second', definition: { ...definition, id: 'second', name: '候选二' },
      revision: crypto.randomUUID(), updated_at: new Date().toISOString() },
  ] };
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const props = { registry, inherited: [], act: vi.fn(), onDirty: vi.fn(), canEdit: true };
  const view = render(<ModelCatalog {...props} busy={false} />);
  const [first, second] = screen.getAllByRole('button', { name: '编辑 / 批准' });
  fireEvent.click(first);
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '测试修改' } });
  fireEvent.click(first);
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(second);
  fireEvent.click(screen.getByRole('button', { name: '登记候选模型' }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('名称')).toHaveValue('测试修改');
  confirm.mockReturnValue(true);
  fireEvent.click(second);
  expect(screen.getByLabelText('名称')).toHaveValue('候选二');
  view.rerender(<ModelCatalog {...props} busy />);
  expect(screen.getByLabelText('名称')).toBeDisabled();
  expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
});

it('locks an alert during save and advances the expected revision from the actual RPC result', async () => {
  const revision = crypto.randomUUID(), updated = crypto.randomUUID();
  const rule = { id: 'synthetic', metric: 'failure_rate' as const, enabled: true, threshold: 10,
    minimumSamples: 8, windowMinutes: 20, cooldownMinutes: 5 };
  const act = vi.fn(async () => ({ allowed: true, result: { id: rule.id, revision: updated } }));
  render(<DiagnosticsPanel busy={false} canEdit act={act} data={{ allowed: true, asOf: new Date().toISOString(),
    rules: [{ id: rule.id, definition: rule, revision }], alerts: [], errors: [], toolsHealth: [] }} />);
  fireEvent.click(screen.getByText(/^告警规则（最多/));
  fireEvent.click(screen.getByRole('button', { name: /synthetic/ }));
  for (const [expectedRevision, threshold] of [[revision, 12], [updated, 18]] as const) {
    fireEvent.change(screen.getByLabelText('阈值'), { target: { value: String(threshold) } });
    fireEvent.change(screen.getByLabelText('告警操作原因'), { target: { value: '独立处理原因' } });
    expect(screen.getByRole('button', { name: '保存规则' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('规则变更原因'), { target: { value: '更新提醒' } });
    fireEvent.click(screen.getByRole('button', { name: '保存规则' }));
    expect(screen.getByLabelText('阈值')).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText('阈值')).toBeEnabled());
    expect(screen.getByLabelText('告警操作原因')).toHaveValue('独立处理原因');
    expect(act).toHaveBeenLastCalledWith({ action: 'alert_rule', rule: { ...rule, threshold },
      expectedRevision, reason: '更新提醒' });
  }
});
