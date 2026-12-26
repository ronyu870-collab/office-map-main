'use client';

import * as React from 'react';
import type { ControlConfig } from '@/src/lib/intelligence/control/config';
import {
  applyBudget, budgetFields, configurationDiff, type ManagementRead,
} from '@/src/lib/intelligence/control/managementView';
import type { ControlAction } from './common';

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

export function useControlDraft({ read, initial, budgetOnly, busy, onDirty, act }: Props) {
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

  if (!editor) return null;
  const { config, reason, thresholds, savedId, sourceId, revision: expectedRevision } = editor;
  const outdated = expectedRevision !== revision
    || (!!source && sourceId !== source.id) || (!source && !!sourceId && !savedId);
  const preview = outdated ? null : editor.preview;
  const locked = busy || pending;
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
    if (!editor || busy || inFlight.current || invalidThresholds) return;
    if (action === 'draft' && !preview) return;
    if (action === 'publish' && (outdated || !savedId || !reason.trim())) return;
    inFlight.current = true;
    setPending(true);
    const payload = budgetOnly ? { scope: 'budget' as const, config: budgetFields(config) } : { config };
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
        const { state } = await act({ action, ...(budgetOnly && { scope: 'budget' as const }),
          draftId: savedId!, expectedRevision, reason }) as { state: { revision: string } };
        setPublished({ replaces: read.state.revision, revision: state.revision, config });
        setWorking(null);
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
    config, edit, changeThresholds, thresholds, invalidThresholds, locked, preview, outdated, reload,
    diff: preview ?? configurationDiff(live, candidate), reason, savedId, run,
    changeReason: (value: string) => {
      if (!busy && !inFlight.current) setWorking({ ...editor, reason: value });
    },
  };
}
