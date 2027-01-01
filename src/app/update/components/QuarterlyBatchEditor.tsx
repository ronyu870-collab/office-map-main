'use client';

import * as React from 'react';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { formDraft, type FormDraft } from '@/src/lib/drafts/registry';
import { Button, Dialog, Input } from '@/src/components/ui';
import { BATCH_COLUMNS, planQuarterlyBatch, serializeQuarterlyTsv } from '../quarterlyBatch';

type Change = ReturnType<typeof planQuarterlyBatch>[number];

export function QuarterlyBatchEditor({ rows, initial, form, onClose, onApply }: {
  form?: FormDraft;
  rows: { name: string; values: string[] }[];
  initial: { projectKeys?: string[]; row: number; column: number; text: string };
  onClose: () => void;
  onApply: (changes: Change[]) => string | void;
}) {
  const [text, setText] = React.useState(initial.text);
  const [row, setRow] = React.useState(initial.row);
  const [column, setColumn] = React.useState(initial.column);
  const [repeat, setRepeat] = React.useState('1');
  const [preview, setPreview] = React.useState<Change[]>();
  const [skipBlanks, setSkipBlanks] = React.useState(false);
  const [error, setError] = React.useState('');
  const [showCopy, setShowCopy] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const projectKeys = initial.projectKeys ?? [];
  const draft = useFormDraft({
    form: form ?? formDraft('quarterPaste'), enabled: !!form,
    value: { text, row, column, repeat, projectKeys, skipBlanks, previewed: !!preview },
    dirty: !!text || !!preview || repeat !== '1' || row !== initial.row || column !== initial.column,
    onRecover: saved => {
      const changed = saved.projectKeys.length !== projectKeys.length ||
        projectKeys.some((key, index) => key !== saved.projectKeys[index]);
      const anchor = projectKeys.indexOf(saved.projectKeys[saved.row]);
      setText(saved.text);
      setRepeat(saved.repeat);
      setSkipBlanks(saved.skipBlanks === true);
      setRow(changed ? Math.max(0, anchor) : saved.row);
      setColumn(saved.column);
      setError(changed ? '项目分配或顺序发生变化，请核对起点并重新预览。' : '');
      setPreview(!changed && saved.previewed
        ? planQuarterlyBatch(saved.text, saved.row, saved.column, rows.length, Number(saved.repeat)) : undefined);
    },
  });
  const close = async () => {
    if (applying) return;
    if (draft.cloud.identity) {
      try { await draft.waitLocal(); } catch { setError('请先保存或导出未同步的粘贴内容。'); return; }
    }
    onClose();
  };
  // Skip only after matching columns so an empty middle cell cannot shift later fields.
  const writes = skipBlanks ? preview?.filter(item => item.value !== '') : preview;
  const before = (item: Change) => rows[item.row]?.values[BATCH_COLUMNS.findIndex(col => col.field === item.field)] ?? '';
  const clears = (item: Change) => item.value === '' && before(item).trim() !== '';
  const apply = async () => {
    if (!writes?.length || applying) return;
    const problem = onApply(writes);
    if (problem) { setError(problem); return; }
    if (draft.cloud.identity) {
      setApplying(true);
      try {
        // The parent has persisted the entire range synchronously. Keep the
        // preview recoverable if its cloud revision is still unconfirmed.
        await draft.waitLocal();
        const state = draft.cloud.snapshot?.();
        if (state?.phase === 'saved' && state.cloud && !draft.offered) void draft.complete(state.cloud);
      } catch { setError('已写入季度草稿，预览尚未暂存。'); setApplying(false); return; }
    }
    onClose();
  };
  const clear = () => { setPreview(undefined); setError(''); };
  const run = () => {
    try {
      const changes = planQuarterlyBatch(text, row, column, rows.length, Number(repeat));
      setError('');
      setPreview(changes);
    } catch (cause) {
      setPreview(undefined);
      setError(cause instanceof Error ? cause.message : '无法读取粘贴数据。');
    }
  };
  return <Dialog open onOpenChange={open => { if (!open) void close(); }} title="批量填写" size="lg"
    description={`当前分类共 ${rows.length} 个项目，按表格顺序填写。默认清空空白格对应的字段。`}
    footer={<><Button disabled={applying} variant="secondary" onClick={close}>取消</Button>
      <Button disabled={applying || draft.cloud.phase === 'conflict' || writes?.length === 0} onClick={preview ? apply : run}>{preview ? '写入草稿' : '预览填写'}</Button></>}>
    <FormDraftPanel draft={draft} />
    <div className="grid gap-3 text-sm sm:grid-cols-2">
      <label>从项目开始<select className="mt-1 block min-h-11 w-full rounded-md border px-2" value={row} onChange={event => { setRow(Number(event.target.value)); clear(); }}>
        {rows.map((item, index) => <option key={index} value={index}>{index + 1}. {item.name}</option>)}
      </select></label>
      <label>起始字段<select className="mt-1 block min-h-11 w-full rounded-md border px-2" value={column} onChange={event => { setColumn(Number(event.target.value)); clear(); }}>
        {BATCH_COLUMNS.map(({ field, label }, index) => <option key={field} value={index}>{label}</option>)}
      </select></label>
      <label>单行重复填入几项<Input type="number" min={1} max={rows.length - row} value={repeat} onChange={event => { setRepeat(event.target.value); clear(); }} /></label>
      <label className="sm:col-span-2">粘贴表格内容<textarea rows={4} className="mt-1 block w-full rounded-md border p-2" value={text} onChange={event => { setText(event.target.value); clear(); }} /></label>
      <p className="sm:col-span-2">列顺序：{BATCH_COLUMNS.map(({ label }) => label).join('、')}。</p>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-[var(--cd-color-danger)]">{error}</p>}
    {preview && writes && <div className="mt-3 text-sm">
      {preview.some(item => item.value === '') && <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <input type="checkbox" className="size-4" disabled={applying} checked={skipBlanks}
          onChange={event => { setSkipBlanks(event.target.checked); setError(''); }} />
        跳过空白格，保留原内容（0 仍写入）
      </label>}
      <p role="status" className="font-medium">
        {new Set(writes.map(item => item.row)).size} 个项目、{writes.length} 个单元格，
        {writes.length < preview.length ? `已跳过 ${preview.length - writes.length} 个空白格` : `清空 ${writes.filter(clears).length} 格`}
      </p>
      <ul className="mt-2 max-h-48 overflow-auto divide-y divide-[var(--cd-color-border)]">
        {writes.map(item => <li key={`${item.row}:${item.field}`} className="break-words py-1.5">
          {rows[item.row]?.name ?? '项目已移出'} · {item.label}：{before(item) || '空'} → {item.value || '空'}
          {clears(item) && <span className="ml-2 font-medium text-amber-800">将清空</span>}
        </li>)}
      </ul>
    </div>}
    <div className="mt-2 text-sm">
      <Button type="button" variant="ghost" onClick={() => setShowCopy(value => !value)}>{showCopy ? '收起复制区' : '复制当前分类'}</Button>
      {showCopy && <textarea aria-label="可复制的当前分类数据" className="block w-full rounded-md border p-2" rows={4} readOnly
        onFocus={event => event.currentTarget.select()} value={serializeQuarterlyTsv(rows.map(item => item.values))} />}
    </div>
  </Dialog>;
}
