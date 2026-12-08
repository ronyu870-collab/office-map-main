'use client';

import { Paperclip, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { briefFileAccept, readPitchBriefFile } from '@/src/lib/pitch-v2/brief-files';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import styles from './workbench.module.css';

type Attachment = NonNullable<PitchDraftContent['attachments']>[number];

export function BriefAttachments({ children, attachments = [], disabled, onChange, onReading }: {
  children: ReactNode;
  attachments?: Attachment[];
  disabled?: boolean;
  onChange: (value: Attachment[]) => void;
  onReading: (value: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef(false);
  const [messages, setMessages] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  async function add(files: File[]) {
    if (reading.current || disabled || !files.length) return;
    reading.current = true;
    onReading(true);
    setMessages([]);
    const available = Math.max(0, 6 - attachments.length);
    const rejected = files.length > available ? ['最多添加 6 份资料'] : [];
    const parsed: Attachment[] = [];
    for (const file of files.slice(0, available)) {
      try {
        const material = await readPitchBriefFile(file);
        parsed.push({ id: crypto.randomUUID(), name: file.name.slice(0, 160), material });
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const hint = /^(?:不支持|文件|单文件|截图|未识别|Excel|PDF|扫描件|文本)/.test(message) ? message : '资料无法读取';
        rejected.push(`${file.name.slice(0, 80)} · ${hint}`);
      }
    }
    if (parsed.length) onChange([...attachments, ...parsed]);
    setMessages(rejected);
    reading.current = false;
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
      <input ref={input} type="file" accept={briefFileAccept} hidden multiple aria-label="选择资料" onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        void add(files);
      }} />
      <button type="button" className={styles.attachAction} aria-label="添加资料" title="添加资料" disabled={disabled}
        onClick={() => input.current?.click()}><Paperclip size={18} aria-hidden="true" /></button>
      {attachments.map(file => <span key={file.id} className={styles.attachmentChip}>
        <span title={file.name}>{file.name}</span>
        <button type="button" disabled={disabled} aria-label={`移除资料 ${file.name}`}
          onClick={() => onChange(attachments.filter(item => item.id !== file.id))}><X size={15} aria-hidden="true" /></button>
      </span>)}
    </div>
    {!!messages.length && <p role="alert" className={styles.attachmentError}>{messages.join(' · ')}</p>}
  </div>;
}
