'use client';

import * as React from 'react';
import { controlConfigSchema, type ControlConfig } from '@/src/lib/intelligence/control/config';
import {
  applyBudget, budgetConfigSchema, budgetFields, configurationDiff, type ManagementRead,
} from '@/src/lib/intelligence/control/managementView';
import type { ControlAction } from './common';

import { activeEntries } from '@/src/lib/drafts/form';
import { useDraftTarget } from '@/src/hooks/useDraftTarget';
import { formDraft, type FormDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';

// Recovery only updates fields. A control-plane command needs a new user action.
export function useControlDraft<T extends object>(form: FormDraft, enabled: boolean, value: T,
  recover: (value: T) => void, act: ControlAction, dirty: boolean) {
  const [saving, setSaving] = React.useState(false);
  const [issue, setIssue] = React.useState('');
  const flight = React.useRef(false);
  const draft = useFormDraft({ form, enabled, value, dirty, onRecover: recover });
  const execute: ControlAction = async input => {
    if (flight.current || !enabled) throw Error('操作暂不可用。');
    flight.current = true;
    setSaving(true);
    setIssue('');
    try {
      // Never depend on a working draft service to stop paid calls.
      const urgent = input.action === 'emergency' || input.action === 'global';
      const preparing = draft.cloud.identity ? draft.prepare(value).catch(error => {
        if (urgent) return null;
        setIssue('请先核对草稿并重试。');
        throw error;
      }) : Promise.resolve(null);
      const revision = urgent ? null : await preparing;
      const result = await act(input);
      // An emergency never waits for cloud I/O. Prepare before dispatch so
      // that the field reset after success cannot select a newer revision.
      if (urgent) {
        void preparing.then(saved => saved && draft.completeIfCurrent(saved))
          .catch(() => setIssue('操作已执行，草稿尚未归档。'));
      } else if (revision && !await draft.completeIfCurrent(revision)) {
        setIssue('操作已完成，较新的输入仍保留在草稿中。');
      }
      return result;
    } finally {
      setSaving(false);
      flight.current = false;
    }
  };
  return { ...draft, issue: draft.issue || issue, saving, execute };
}

export function restoredControlConfiguration(config: ControlConfig | ReturnType<typeof budgetFields> | null): ControlConfig {
 if (!config?.budget) throw Error('配置格式已变化。');
 const result = controlConfigSchema.safeParse({
   ...config,
   budget: { ...config.budget, modelLimits: activeEntries(config.budget.modelLimits) },
 });
 if (!result.success) throw Error('配置格式已变化，请核对后重新填写。');
 return result.data;
}

type Preview = ReturnType<typeof configurationDiff>;
type Command = 'validate' | 'draft' | 'publish';

function parseThresholds(text: string) {
  const values = text.split(/[,，]/).map(value => value.trim()).filter(Boolean);
  if (values.length === 0 || values.length > 5
    || values.some(value => !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100)) return null;
  return values.map(Number);
}

function start(config: ControlConfig, revision: string, sourceId: string | null) {
  return {
    config, revision, sourceId, baseline: config, reason: '', thresholds: config.budget.warningPercent.join(','),
    preview: null as Preview | null, savedId: null as string | null,
  };
}

type Editor = ReturnType<typeof start>;
type Props = {
  read: ManagementRead;
  initial: ControlConfig | null;
  budgetOnly: boolean;
  busy: boolean;
  onDirty: (dirty: boolean) => void;
  act: ControlAction;
};

export function useConfigurationEditor({ read, initial, budgetOnly, busy, onDirty, act }: Props) {
  const [working, setWorking] = React.useState<Editor | null>(null);
  const [published, setPublished] = React.useState<{
    replaces: string; revision: string; config: ControlConfig;
  } | null>(null);
  const [pending, setPending] = React.useState(false);
  const inFlight = React.useRef(false);

  // A successful publish is authoritative even if the subsequent refresh failed.
  const receipt = published?.replaces === read.state.revision ? published : null;
  const live = receipt?.config ?? read.config;
  const revision = receipt?.revision ?? read.state.revision;
  const source = receipt ? null : budgetOnly ? read.budgetDraft : read.drafts[0];
  const base = budgetOnly
    ? live && applyBudget(live, budgetFields(source?.config ?? live))
    : receipt?.config ?? initial;
  // A refresh may replace pristine data. Once editing starts the original version stays pinned.
  const editor = working ?? (base ? start(base, source?.base_revision ?? revision, source?.id ?? null) : null);
  const dirty = !!editor && (editor.reason !== '' || editor.thresholds !== editor.baseline.budget.warningPercent.join(',')
    || configurationDiff(editor.baseline, editor.config).length > 0);
  React.useEffect(() => onDirty(dirty), [dirty, onDirty]);
  React.useEffect(() => () => onDirty(false), [onDirty]);

  const target = useDraftTarget();
  const [focused, setFocused] = React.useState(false);
  const scope = budgetOnly ? 'budget' : 'config';
  const writable = read.capabilities.includes(budgetOnly ? 'budgets:write' : 'models:write');
  const resume = target?.form === 'aiControl' && target.parts[0] === scope;
  const workspace = useControlDraft(formDraft('aiControl', scope), writable && !!editor && (focused || dirty || resume),
    {
      config: budgetOnly && editor ? budgetFields(editor.config) : editor?.config,
      reason: editor?.reason, revision: editor?.revision,
      sourceId: editor?.sourceId, thresholds: editor?.thresholds,
    }, item => {
      if (!base || !item.config || typeof item.reason !== 'string' || typeof item.revision !== 'string'
        || (item.sourceId != null && typeof item.sourceId !== 'string')
        || (item.thresholds != null && typeof item.thresholds !== 'string')) throw Error('配置版本有误。');
      // Older budget drafts recorded a full configuration. Only take its budget
      // fields and request ceilings. Routes and tools always follow live policy.
      const candidate = item.config;
      const restored = budgetOnly && live ? applyBudget(live, 'protocol' in candidate
        ? budgetFields(restoredControlConfiguration(candidate))
        : budgetConfigSchema.parse({ ...candidate, budget: { ...candidate.budget,
          modelLimits: activeEntries(candidate.budget?.modelLimits) } }))
        : restoredControlConfiguration(candidate);
      setWorking({ ...start(base, item.revision, item.sourceId ?? null), config: restored, reason: item.reason,
        thresholds: item.thresholds ?? restored.budget.warningPercent.join(',') });
      setFocused(true);
    }, act, dirty);

  if (!editor) return null;
  const { config, reason, thresholds, savedId, sourceId, revision: expectedRevision } = editor;
  const outdated = expectedRevision !== revision
    || (!!source && sourceId !== source.id) || (!source && !!sourceId && !savedId);
  const preview = outdated ? null : editor.preview;
  const locked = busy || pending || workspace.busy || workspace.saving;
  const invalidThresholds = !parseThresholds(thresholds);

  function edit(next: ControlConfig, text = thresholds) {
    if (!editor || busy || inFlight.current) return;
    setWorking({ ...editor, config: next, thresholds: text, preview: null, savedId: null });
  }

  function changeThresholds(text: string) {
    const warningPercent = parseThresholds(text);
    edit(warningPercent ? { ...config, budget: { ...config.budget, warningPercent } } : config, text);
  }

  function reload() {
    if (!live || busy || inFlight.current) return;
    if (!window.confirm('使用当前线上配置重新编辑？本页未保存的修改将被放弃。')) return;
    setWorking(start(live, revision, source?.id ?? null));
  }

  async function run(action: Command) {
    if (!editor || locked || inFlight.current || invalidThresholds || !writable) return;
    if (action === 'draft' && !preview) return;
    if (action === 'publish' && (outdated || !savedId || !reason.trim())) return;
    inFlight.current = true;
    setPending(true);
    const payload = budgetOnly ? { scope: 'budget' as const, config: budgetFields(config) } : { scope: 'full' as const, config };
    try {
      if (action === 'validate') {
        const result = await act({ action, ...payload, expectedRevision }) as { diff: Preview; expectedRevision?: string };
        if (Array.isArray(result.diff) && (!result.expectedRevision || result.expectedRevision === expectedRevision)) {
          setWorking({ ...editor, preview: result.diff, savedId: null });
        }
      } else if (action === 'draft') {
        const { draft } = await act({ action, ...payload, expectedRevision, expectedDraftId: sourceId }) as { draft: { id: string } };
        setWorking({ ...editor, baseline: config, thresholds: config.budget.warningPercent.join(','),
          sourceId: draft.id, savedId: draft.id });
      } else {
        const { state } = await workspace.execute({ action, scope: payload.scope,
          draftId: savedId!, expectedRevision, reason }) as { state: { revision: string } };
        setPublished({ replaces: read.state.revision, revision: state.revision, config });
        setWorking(null);
        setFocused(false);
      }
    } catch {
      // The console reports the request error. A failed validation never authorizes a save.
      if (action === 'validate') setWorking({ ...editor, preview: null, savedId: null });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const candidate = budgetOnly && live ? applyBudget(live, budgetFields(config)) : config;
  return {
    workspace, focus: () => setFocused(true),
    config, edit, changeThresholds, thresholds, invalidThresholds, locked, preview, outdated, reload,
    diff: preview ?? configurationDiff(live, candidate), reason, savedId, run,
    changeReason: (value: string) => {
      if (!busy && !inFlight.current) setWorking({ ...editor, reason: value });
    },
  };
}
