'use client';

import { useFormDraft } from '@/src/hooks/useFormDraft';
import { formDraft } from '@/src/lib/drafts/registry';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { confirmWorkbookExit, isWorkbookSource, useDraftWorkbook, useWorkbookAccount, workbookSource, type WorkbookSource } from '@/src/hooks/useDraftWorkbook';
import { isDraftObject } from '@/src/lib/drafts/form';
import type { DraftFile } from '@/src/lib/drafts/types';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Download, FileUp, X } from 'lucide-react';
import {
  checkImportRows, IMPORT_STATUS, readFloorLevel, readRequestedFloors, requestSchema,
  type Initialization, type PreviewRow,
} from '@/src/lib/stacking-plan/initialization';
import styles from './StackingPlanWorkspace.module.css';

type Receipt = { towers: number; floors: number; spaces: number; towerCode?: string };
type Props = {
  buildingId: string;
  mode: 'tower' | 'import';
  existing: Parameters<typeof checkImportRows>[1];
  onClose: () => void;
  onSave: (body: Initialization) => Promise<Receipt>;
  onSaved: (receipt: Receipt) => void;
};

export function StackingPlanInitialization(props: Props) {
  const account = useWorkbookAccount();
  return <ScopedInitialization key={JSON.stringify([account, props.buildingId, props.mode])} {...props} pageActor={account[0]} />;
}

const emptyFields = { tower: '', start: '', end: '', area: '', skip: '' };

function ScopedInitialization({ buildingId, mode, existing, onClose, onSave, onSaved, pageActor }: Props & { pageActor?: string }) {
  const label = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const filePick = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isTower = mode === 'tower';
  const [fields, setFields] = useState(emptyFields);
  const [source, setSource] = useState<WorkbookSource | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const draft = useFormDraft({
    form: formDraft('stackingInit', buildingId, mode),
    dirty: !!filename || Object.values(fields).some(Boolean),
    value: { fields, rows, filename, source },
    onRecover: saved => {
      const restored = saved.rows ?? [];
      if ((saved.fields != null && (!isDraftObject(saved.fields) || Object.values(saved.fields).some(v => typeof v !== 'string'))) ||
        (saved.source != null && !isWorkbookSource(saved.source)) ||
        !Array.isArray(restored) || !restored.every(row => row && Number.isSafeInteger(row.row) && typeof row.label === 'string' &&
          (row.error == null || typeof row.error === 'string') &&
          (row.data == null || requestSchema.safeParse({ action: 'import_units', rows: [row.data] }).success))) {
        throw new Error('预览内容异常，请重新核对原件。');
      }
      const checked = checkImportRows(restored, existing);
      setFields({ ...emptyFields, ...saved.fields });
      setRows(checked);
      setFilename(typeof saved.filename === 'string' ? saved.filename : saved.source?.name ?? '');
      setFile(null);
      setSource(saved.source ?? null);
    },
  });
  const attached = useCallback((attachment: DraftFile) =>
    setSource(current => current ? { ...current, attachment } : null), []);
  const original = useDraftWorkbook(draft.cloud, source, file, attached, pageActor);
  const close = async () => {
    if (busy) return;
    try { await original.waitLocal(draft.waitLocal); if (original.current()) onClose(); }
    catch {
      if (!original.current()) return;
      if (confirmWorkbookExit()) onClose();
      else setError('本机保存失败，请先导出草稿。');
    }
  };
  const field = (name: keyof typeof fields) => ({
    name, value: fields[name], onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setFields(old => ({ ...old, [name]: event.target.value })),
  });

  useEffect(() => {
    const element = dialog.current;
    element?.showModal?.();
    return () => { if (element?.open) element.close(); };
  }, []);

  async function downloadTemplate() {
    setError('');
    try {
      const [{ buildStackingImportTemplate }, { downloadWorkbook }] = await Promise.all([
        import('@/src/lib/stacking-plan/initializationExcel'), import('@/src/lib/excel'),
      ]);
      await downloadWorkbook(buildStackingImportTemplate(), '叠楼图楼层与单元导入模板.xlsx');
    } catch { setError('模板下载未完成，请重试。'); }
  }

  async function preview(replacement?: File) {
    if (busy) return;
    setError('');
    if (replacement && (!/\.xlsx$/i.test(replacement.name) || replacement.size > 2 * 1024 * 1024)) {
      setError('请选择 2 MB 内的 .xlsx 文件。');
      return;
    }
    setBusy(true);
    try {
      const input = replacement ?? await original.load();
      const nextSource = replacement ? workbookSource(input) : source;
      const keepFile = () => { setSource(nextSource); setFile(input); setFilename(input.name); };
      // Start local persistence for the first upload immediately. When replacing
      // an existing workbook, retain the usable preview until parsing succeeds.
      if (replacement && !source) keepFile();
      const { readStackingImport } = await import('@/src/lib/stacking-plan/initializationExcel');
      const parsed = checkImportRows(await readStackingImport(await input.arrayBuffer()), existing);
      if (!parsed.length) throw new Error('模板没有可读取的数据。');
      if (replacement && source) keepFile();
      setRows(parsed);
    } catch (cause) {
      setError(cause instanceof Error && /模板|500 行|文件名/.test(cause.message) ? cause.message : '无法读取此工作簿，请使用下载的模板。');
    } finally { setBusy(false); }
  }

  const good = rows.flatMap(row => row.data && !row.error ? [row.data] : []);
  const rejected = rows.length - good.length;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || draft.busy || draft.offered || original.blocked) return;
    setError('');
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    const skip = value('skip').split(/[/、，,\s]+/).filter(Boolean).map(readFloorLevel);
    const tower = value('tower');
    const parsed = requestSchema.safeParse(isTower ? {
      action: 'create_tower', tower, start: readFloorLevel(value('start')),
      end: readFloorLevel(value('end')), skip, floorArea: Number(value('area')),
    } : { action: 'import_units', rows: good });
    if (!parsed.success) {
      setError('请核对楼座名称、楼层编号和标准层面积。');
      return;
    }
    if (parsed.data.action === 'create_tower') {
      if (!readRequestedFloors(parsed.data.start, parsed.data.end, parsed.data.skip).length) {
        setError('请核对起止楼层和跳过楼层，至少保留一层。');
        return;
      }
      if (existing.towers.some(t => [t.code, t.display_name].some(v => v.toLowerCase() === tower.toLowerCase()))) {
        setError('已存在同名楼座。若要新增单元，请使用批量导入。');
        return;
      }
    }
    setBusy(true);
    try {
      const revision = await draft.prepare();
      original.assertAllowed();
      const receipt = await onSave(parsed.data);
      if (!original.current()) return;
      const expected = parsed.data.action === 'create_tower'
        ? readRequestedFloors(parsed.data.start, parsed.data.end, parsed.data.skip).length : parsed.data.rows.length;
      if ((isTower ? receipt?.floors : receipt?.spaces) !== expected) throw new Error('保存数量未确认，请刷新后核对。');
      await draft.complete(revision).catch(() => false);
      if (original.current()) onSaved(receipt);
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : '未保存，请重试。'); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className={styles.setupDialog} aria-labelledby={label}
    onCancel={event => { event.preventDefault(); void close(); }}>
    <form onSubmit={event => void submit(event)}>
      <header className={styles.setupHeader}>
        <h2 id={label}>{isTower ? '新建楼座' : '批量导入楼层与单元'}</h2>
        <button type="button" className={styles.setupClose} onClick={() => void close()} disabled={busy} aria-label="关闭"><X size={19}/></button>
      </header>
      <div className={styles.setupBody}>
        <FormDraftPanel draft={draft} />
        {original.notice && <p role="status">{original.notice}</p>}
        {original.failed && <button type="button" onClick={original.retry}>重试上传原件</button>}
        {isTower ? <fieldset className={styles.setupFields} disabled={busy}>
          <label className={styles.setupWide}>楼座名称<input {...field('tower')} maxLength={20} required placeholder="如 A 座"/></label>
          <label>起始楼层<input {...field('start')} required placeholder="如 1 或 B2" maxLength={5}/></label>
          <label>结束楼层<input {...field('end')} required placeholder="如 20" maxLength={5}/></label>
          <label className={styles.setupWide}>标准层面积（㎡）<input {...field('area')} type="number" required min="0.01" max="1000000" step="0.01" inputMode="decimal" placeholder="如 1200"/></label>
          <label className={styles.setupWide}>跳过楼层（选填）<input {...field('skip')} placeholder="如 4 / 14" maxLength={1000}/></label>
        </fieldset> : <>
          <div className={styles.setupActions}>
            <button type="button" className={styles.lightButton} onClick={() => void downloadTemplate()} disabled={busy}><Download size={16}/> 下载模板</button>
            <button type="button" className={styles.lightButton} onClick={() => filePick.current?.click()} disabled={busy}><FileUp size={16}/> {filename ? '更换文件' : '选择文件'}</button>
            {source && !rows.length && <button type="button" className={styles.lightButton}
              onClick={() => void preview()} disabled={busy}>重新解析原件</button>}
            <input className={styles.hiddenFile} ref={filePick} type="file" accept=".xlsx" aria-label="选择楼层导入文件"
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) void preview(file);
                event.target.value = '';
              }}/>
          </div>
          <p className={styles.setupNote}>{filename || '按模板填写新单元，每次最多 500 行。'}</p>
          {rows.length > 0 && <>
            <p className={styles.setupSummary} role="status">{good.length} 行可导入{rejected ? ' · ' + rejected + ' 行需修改' : ''}</p>
            <ul className={styles.setupRows} aria-label="导入预览">
              {rows.map(row => <li key={row.row} data-error={Boolean(row.error)}>
                <div><strong>{row.label}</strong><span>第 {row.row} 行</span></div>
                <p>{row.error || (row.data ? [
                  IMPORT_STATUS[row.data.status],
                  row.data.area !== null ? row.data.area.toLocaleString('zh-CN') + '㎡' : '面积未填',
                  row.data.tenant,
                ].filter(Boolean).join(' · ') : '')}</p>
              </li>)}
            </ul>
          </>}
        </>}
        {error && <p role="alert" className={styles.setupError}>{error}</p>}
      </div>
      <footer className={styles.setupFooter}>
        <button type="button" className={styles.lightButton} disabled={busy} onClick={() => void close()}>取消</button>
        <button type="submit" className={styles.setupSubmit} disabled={busy || draft.busy || draft.offered || original.blocked || !isTower && !good.length}>
          {busy ? '正在处理…' : isTower ? '创建并生成楼层' : '导入 ' + good.length + ' 行'}
        </button>
      </footer>
    </form>
  </dialog>;
}
