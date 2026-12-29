'use client';

import * as React from 'react';
import { useControlDraft } from './useControlDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { formDraft } from '@/src/lib/drafts/registry';
import type { ManagementInput, ManagementRead } from '@/src/lib/intelligence/control/managementView';
import type { ControlAction } from './common';

type Change<K extends 'emergency' | 'global' | 'rollback'> = Omit<Extract<ManagementInput, { action: K }>, 'reason'>;
type Choice = {
  id: string;
  label: string;
  input: Change<'emergency'> | Change<'global'> | Change<'rollback'>;
  style?: string;
};
type ConfirmationProps = {
  title: string;
  reasonLabel: string;
  confirmation: string;
  details?: string;
  choices: Choice[];
  busy: boolean;
  act: ControlAction;
  onSuccess?: () => void;
};

// Each operation owns its reason and acknowledgement. A revision or target change remounts it.
function Confirmation({ title, details, reasonLabel, confirmation, choices, busy, act, onSuccess }: ConfirmationProps) {
  const [reason, setReason] = React.useState('');
  const [confirmed, setConfirmed] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const operation = choices[0].input;
  const form = operation.action === 'rollback' ? formDraft('aiRollback', operation.version)
    : operation.action === 'global' ? formDraft('aiEmergency', 'global') : formDraft('aiEmergency');
  const workspace = useControlDraft(form, true, { reason }, item => {
    if (typeof item.reason !== 'string' || item.reason.length > 500) throw Error('请核对操作原因。');
    setReason(item.reason);
    setConfirmed(false);
  }, act, !!reason);
  const disabled = busy || pending || !confirmed || !reason.trim() ||
    (operation.action === 'rollback' && (workspace.offered || workspace.busy));
  async function submit(input: Choice['input']) {
    if (disabled) return;
    setPending(true);
    setConfirmed(false);
    try {
      await workspace.execute({ ...input, reason });
      setReason('');
      onSuccess?.();
    } catch {
      // Preserve the reason for correction. Retrying always requires a fresh confirmation.
    } finally {
      setPending(false);
    }
  }
  return (
    <fieldset className="cc-emergency-panel" disabled={busy || pending}>
      <legend>{title}</legend>
      <FormDraftPanel draft={workspace} />
      {details && <p className="cc-muted">{details}</p>}
      <div className="cc-emergency-form">
        <label>
          {reasonLabel}
          <input maxLength={500} placeholder={operation.action === 'emergency' ? '请填写本次紧急操作的原因' : undefined} value={reason} onChange={event => {
            setReason(event.target.value);
            setConfirmed(false);
          }} />
        </label>
        <label>
          <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          {confirmation}
        </label>
      </div>
      <div className="cc-row">
        {choices.map(({ id, label, input, style }) => (
          <button key={id} type="button" className={style ?? 'cc-btn cc-btn-secondary'}
            disabled={disabled} onClick={() => void submit(input)}>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function toggle<T>(current: T[], target: T) {
  return current.includes(target) ? current.filter(value => value !== target) : [...current, target];
}

export function EmergencyControls({ read, busy, act }: Pick<ConfirmationProps, 'busy' | 'act'> & {
  read: ManagementRead & { environment: { models: ManagementRead['models'] } };
}) {
  const { state, globalControl } = read;
  const base: Change<'emergency'> = {
    action: 'emergency', expectedRevision: state.revision, paused: state.paused,
    disabledProviders: state.disabled_providers, disabledModels: state.disabled_models,
  };
  const models = new Map([...read.models, ...read.environment.models].map(model => [model.id, model]));
  const choices: Choice[] = [
    { id: 'paid', label: state.paused ? '恢复付费准入' : '暂停新增付费调用',
      input: { ...base, paused: !state.paused }, style: 'cc-btn cc-btn-danger-outline' },
    ...(['deepseek', 'openai'] as const).map(provider => ({
      id: 'provider-' + provider, label: (state.disabled_providers.includes(provider) ? '恢复 ' : '暂停 ') + provider,
      input: { ...base, disabledProviders: toggle(state.disabled_providers, provider) },
    })),
    ...Array.from(models.values(), model => ({
      id: 'model-' + model.id, label: (state.disabled_models.includes(model.id) ? '恢复模型 ' : '暂停模型 ') + model.name,
      input: { ...base, disabledModels: toggle(state.disabled_models, model.id) },
    })),
  ];
  return (
    <div className="cc-content">
      <Confirmation key={'paid-' + state.revision} title="紧急控制" reasonLabel="付费调用变更原因"
        confirmation="确认变更付费调用设置" choices={choices} busy={busy} act={act} />
      {globalControl && (
        <Confirmation key={'global-' + globalControl.revision} title="全局 AI 开关" reasonLabel="全局开关变更原因"
          confirmation={globalControl.enabled ? '确认全局停用 AI' : '确认恢复全局 AI'}
          choices={[{
            id: 'global', label: globalControl.enabled ? '全局停用 AI' : '恢复全局 AI（保留独立资格）',
            input: { action: 'global', expectedRevision: globalControl.revision, enabled: !globalControl.enabled },
            style: 'cc-btn cc-btn-danger-active',
          }]} busy={busy} act={act} />
      )}
    </div>
  );
}

export function RollbackConfirmation({ version, expectedRevision, ...props }: Pick<Change<'rollback'>, 'version' | 'expectedRevision'> &
  Pick<ConfirmationProps, 'busy' | 'act' | 'onSuccess'>) {
  return (
    <Confirmation key={version + expectedRevision} title={'回滚到 ' + version} reasonLabel="回滚原因"
      details="回滚生成新版本，仍受当前权限和紧急控制约束。" confirmation="已核对历史配置与现行资格。"
      choices={[{ id: 'rollback', label: '确认回滚', input: { action: 'rollback', version, expectedRevision },
        style: 'cc-btn cc-btn-primary' }]} {...props} />
  );
}
