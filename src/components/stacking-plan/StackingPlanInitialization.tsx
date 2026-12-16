'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Download, FileUp, X } from 'lucide-react';
import {
  checkImportRows, IMPORT_STATUS, readFloorLevel, readRequestedFloors, requestSchema,
  type Initialization, type PreviewRow,
} from '@/src/lib/stacking-plan/initialization';
import styles from './StackingPlanWorkspace.module.css';

type Receipt = { towers: number; floors: number; spaces: number; towerCode?: string };
type Props = {
  mode: 'tower' | 'import';
  existing: Parameters<typeof checkImportRows>[1];
  onClose: () => void;
  onSave: (body: Initialization) => Promise<Receipt>;
  onSaved: (receipt: Receipt) => void;
};

export function StackingPlanInitialization({ mode, existing, onClose, onSave, onSaved }: Props) {
  const label = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const filePick = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isTower = mode === 'tower';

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

  async function preview(file: File) {
    setRows([]);
    setFilename(file.name);
    setError('');
    if (!/\.xlsx$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
      setError('请选择 2 MB 内的 .xlsx 文件。');
      return;
    }
    setBusy(true);
    try {
      const { readStackingImport } = await import('@/src/lib/stacking-plan/initializationExcel');
      setRows(checkImportRows(await readStackingImport(await file.arrayBuffer()), existing));
    } catch (cause) {
      setError(cause instanceof Error && /模板|500 行/.test(cause.message) ? cause.message : '无法读取此工作簿，请使用下载的模板。');
    } finally { setBusy(false); }
  }

  const good = rows.flatMap(row => row.data && !row.error ? [row.data] : []);
  const rejected = rows.length - good.length;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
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
    try { onSaved(await onSave(parsed.data)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '未保存，请重试。'); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className={styles.setupDialog} aria-labelledby={label}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <header className={styles.setupHeader}>
        <h2 id={label}>{isTower ? '新建楼座' : '批量导入楼层与单元'}</h2>
        <button type="button" className={styles.setupClose} onClick={onClose} disabled={busy} aria-label="关闭"><X size={19}/></button>
      </header>
      <div className={styles.setupBody}>
        {isTower ? <fieldset className={styles.setupFields} disabled={busy}>
          <label className={styles.setupWide}>楼座名称<input name="tower" maxLength={20} required placeholder="如 A 座"/></label>
          <label>起始楼层<input name="start" required placeholder="如 1 或 B2" maxLength={5}/></label>
          <label>结束楼层<input name="end" required placeholder="如 20" maxLength={5}/></label>
          <label className={styles.setupWide}>标准层面积（㎡）<input name="area" type="number" required min="0.01" max="1000000" step="0.01" inputMode="decimal" placeholder="如 1200"/></label>
          <label className={styles.setupWide}>跳过楼层（选填）<input name="skip" placeholder="如 4 / 14" maxLength={1000}/></label>
        </fieldset> : <>
          <div className={styles.setupActions}>
            <button type="button" className={styles.lightButton} onClick={() => void downloadTemplate()} disabled={busy}><Download size={16}/> 下载模板</button>
            <button type="button" className={styles.lightButton} onClick={() => filePick.current?.click()} disabled={busy}><FileUp size={16}/> {filename ? '更换文件' : '选择文件'}</button>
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
        <button type="button" className={styles.lightButton} disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className={styles.setupSubmit} disabled={busy || !isTower && !good.length}>
          {busy ? '正在处理…' : isTower ? '创建并生成楼层' : '导入 ' + good.length + ' 行'}
        </button>
      </footer>
    </form>
  </dialog>;
}
