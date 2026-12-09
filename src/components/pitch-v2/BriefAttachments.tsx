'use client';

import { Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { briefFileAccept, readPitchBriefDocument, readPitchBriefFile } from '@/src/lib/pitch-v2/brief-files';
import { hasBriefMaterial } from '@/src/lib/pitch-v2/brief-material';
import { hasStructuredMarkdown } from '@/src/lib/pitch-v2/markdown-structure';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import styles from './workbench.module.css';

type Attachment = NonNullable<PitchDraftContent['attachments']>[number];

export function BriefAttachments({ children, attachments = [], disabled, guided, onChange, onReading }: {
  children: ReactNode;
  attachments?: Attachment[];
  disabled?: boolean;
  guided?: boolean;
  onChange: (value: Attachment[]) => void;
  onReading: (value: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef<AbortController | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [failed, setFailed] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => reading.current?.abort(), []);

  async function add(files: File[]) {
    if (reading.current || disabled || !files.length) return;
    const task = new AbortController();
    reading.current = task;
    const { signal } = task;
    onReading(true);
    setMessages([]);
    setFailed([]);
    const available = Math.max(0, 6 - attachments.length);
    const rejected: string[] = [];
    const retry: File[] = [];
    const parsed: Attachment[] = [];
    for (const file of files) {
      if (parsed.length >= available) {
        rejected.push('最多添加 6 份资料');
        break;
      }
      const label = cleanPitchText(file.name);
      const name = label.text.slice(0, 160) || '资料';
      try {
        if (!guided && !/\.md$/i.test(file.name)) {
          const material = await readPitchBriefFile(file, signal);
          signal.throwIfAborted();
          if (attachments.concat(parsed).some(item => item.name === name && JSON.stringify(item.material) === JSON.stringify(material))) {
            rejected.push('已合并重复资料');
            continue;
          }
          parsed.push({ id: crypto.randomUUID(), name, material });
          continue;
        }
        const document = label.privateMaterial
          ? { text: '', material: { markets: [], quotes: [], review: ['private-boundary' as const] }, redactedContact: false }
          : await readPitchBriefDocument(file, signal);
        signal.throwIfAborted();
        const { text, material, redactedContact } = document;
        if (!guided && !hasStructuredMarkdown(text) && !hasBriefMaterial(material)) throw new Error('未识别到选址条件');
        if (!/[\p{L}\p{N}]/u.test(text) && !hasBriefMaterial(material)) throw new Error('未识别到正文，请粘贴关键段落');
        const half = Math.floor(MAX_PITCH_BRIEF_LENGTH / 2) - 1;
        const excerpt = text.length > MAX_PITCH_BRIEF_LENGTH ? text.slice(0, half) + '\n' + text.slice(-half) : text;
        if (attachments.concat(parsed).some(item => (item.text === excerpt || item.text === undefined && item.name === name)
          && JSON.stringify(item.material) === JSON.stringify(material))) {
          rejected.push('已合并重复资料');
          continue;
        }
        if (label.redactedContact || redactedContact) rejected.push('已移除资料中的个人联系方式');
        if (text !== excerpt) rejected.push(name + ' · 已保留开头与结尾的正文');
        parsed.push({ id: crypto.randomUUID(), name, text: excerpt, material });
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof Error ? error.message : '';
        const hint = /^(?:不支持|文件|单文件|截图|未识别|Excel|PDF|Word|扫描件|文本)/.test(message) ? message : '资料无法读取';
        rejected.push(`${name.slice(0, 80)} · ${hint}`);
        if (hint === '资料无法读取') retry.push(file);
      }
    }
    if (parsed.length) onChange([...attachments, ...parsed]);
    setMessages([...new Set(rejected)]);
    setFailed(retry);
    reading.current = null;
    onReading(false);
  }

  return <div className={styles.briefInput} data-dragging={dragging || undefined}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      if (!disabled) setDragging(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      setDragging(false);
      void add(Array.from(event.dataTransfer.files));
    }}>
    {children}
    <div className={styles.briefAttachments}>
      <input ref={input} type="file" accept={guided ? `.docx,${briefFileAccept}` : briefFileAccept} hidden multiple aria-label="选择资料" onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        void add(files);
      }} />
      <button type="button" className={guided ? styles.guidedAttachAction : styles.attachAction} aria-label={guided ? undefined : '添加资料'} title={guided ? undefined : '添加资料'} disabled={disabled}
        onClick={() => input.current?.click()}><Paperclip size={18} aria-hidden="true" />{guided && '添加或拖入资料'}</button>
      {attachments.map(file => <span key={file.id} className={styles.attachmentChip}>
        <span title={file.name}>{file.name}</span>
        <button type="button" disabled={disabled} aria-label={`移除资料 ${file.name}`}
          onClick={() => onChange(attachments.filter(item => item.id !== file.id))}><X size={15} aria-hidden="true" /></button>
      </span>)}
    </div>
    {!!messages.length && <p role="alert" className={styles.attachmentError}>{messages.join(' · ')}</p>}
    {failed.length > 0 && <button type="button" className={styles.textAction} disabled={disabled}
      onClick={() => void add(failed)}>重试读取失败的资料</button>}
  </div>;
}
