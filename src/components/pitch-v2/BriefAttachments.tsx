'use client';

import { Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { briefFileAccept, readPitchBriefDocument, readPitchBriefFile } from '@/src/lib/pitch-v2/brief-files';
import { hasBriefMaterial } from '@/src/lib/pitch-v2/brief-material';
import { hasStructuredMarkdown, markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { cleanPitchText, MAX_PITCH_MATERIAL_LENGTH } from '@/src/lib/pitch-v2/intake';
import { pitchUploadPhotoExtensions, readPitchPhotoAttachment } from '@/src/lib/pitch-v2/uploaded-photos';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import styles from './workbench.module.css';

type Attachment = NonNullable<PitchDraftContent['attachments']>[number];

export type OriginalAttachment = { id: string; file: File };

export function BriefAttachments({ children, onOriginals, attachments = [], disabled, guided, issues, onIssues, onChange, onReading }: {
  children: ReactNode;
  attachments?: Attachment[];
  onOriginals?: (all: Attachment[], added: OriginalAttachment[]) => void;
  disabled?: boolean;
  guided?: boolean;
  issues?: string[];
  onIssues?: (value: string[]) => void;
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
    setFailed([]);
    const available = Math.max(0, 6 - attachments.length);
    const rejected: string[] = [];
    const retry: File[] = [];
    const parsed: Attachment[] = [];
    const originals: OriginalAttachment[] = [];
    const addOriginal = (item: Attachment, file: File, safe: boolean) => {
      parsed.push(item);
      if (!onOriginals) return;
      if (safe) originals.push({ id: item.id, file });
      else rejected.push('含敏感信息的资料仅保留脱敏内容，原件不会保存到草稿。');
    };
    const attempted = new Set<string>();
    for (const file of files) {
      const label = cleanPitchText(file.name);
      const name = label.text.slice(0, 160) || '资料';
      attempted.add(name.slice(0, 80));
      if (parsed.length >= available) {
        rejected.push(`${name.slice(0, 80)} · 未添加：最多加入 6 份资料`);
        continue;
      }
      try {
        if (guided && pitchUploadPhotoExtensions.test(file.name) && !label.privateMaterial) {
          const { photo, photoTone } = await readPitchPhotoAttachment(file, signal);
          signal.throwIfAborted();
          if (attachments.concat(parsed).some(item => item.photo === photo)) {
            rejected.push('已合并重复照片');
            continue;
          }
          addOriginal({ id: crypto.randomUUID(), name, photo, photoTone, material: { markets: [], quotes: [] } },
            file, !label.redaction.count && !label.redactedContact);
          continue;
        }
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
          ? { text: '', material: { markets: [], quotes: [], review: ['private-boundary' as const] }, redactedContact: false, redaction: label.redaction }
          : await readPitchBriefDocument(file, signal);
        signal.throwIfAborted();
        const { text, material, redactedContact, redaction } = document;
        if (!guided && !hasStructuredMarkdown(text) && !hasBriefMaterial(material)) throw new Error('未识别到选址条件');
        if (!/[\p{L}\p{N}]/u.test(text) && !hasBriefMaterial(material)
          || hasStructuredMarkdown(text) && !markdownSource('', [{ name, text }]))
          throw new Error('未识别到正文，请粘贴关键段落');
        if (text.length > MAX_PITCH_MATERIAL_LENGTH) throw new Error('文本超过 120,000 字，请拆分后重新上传。');
        if (attachments.concat(parsed).some(item => (item.text === text || item.text === undefined && item.name === name)
          && JSON.stringify(item.material) === JSON.stringify(material))) {
          rejected.push('已合并重复资料');
          continue;
        }
        if (label.redactedContact || redactedContact) rejected.push('已移除资料中的个人联系方式');
        addOriginal({ id: crypto.randomUUID(), name, text, material, ...(redaction.count > 0 && { redaction }),
          ...(/\.(?:xlsx?|csv)$/i.test(name) && { updatedAt: file.lastModified }) }, file,
          !label.redaction.count && !label.redactedContact && !redactedContact && !redaction.count && !material.review?.includes('private-boundary'));
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof Error ? error.message : '';
        const hint = /^(?:不支持|文件|单文件|截图|未识别|Excel|PDF|Word|扫描件|文本|图片)/.test(message) ? message : '资料无法读取';
        rejected.push(`${name.slice(0, 80)} · ${hint.replace(/。$/, '')}。其余可用资料已保留，可重新上传或粘贴正文。`.slice(0, 300));
        if (hint === '资料无法读取') retry.push(file);
      }
    }
    if (parsed.length) {
      const all = [...attachments, ...parsed];
      onOriginals?.(all, originals);
      onChange(all);
    }
    const earlier = (issues ?? messages).filter(issue => !attempted.has(issue.split(' · ', 1)[0]));
    const updated = [...new Set([...rejected, ...earlier])].slice(0, 12);
    if (onIssues) onIssues(updated);
    else setMessages(updated);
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
        <span title={file.name}>{file.name}{file.photo && ' · 客户实拍'}</span>
        <button type="button" disabled={disabled} aria-label={`移除资料 ${file.name}`}
          onClick={() => {
            const remaining = attachments.filter(item => item.id !== file.id);
            onOriginals?.(remaining, []);
            onChange(remaining);
          }}><X size={15} aria-hidden="true" /></button>
      </span>)}
    </div>
    {Boolean((issues ?? messages).length) && <ul role="alert" className={styles.attachmentError}>
      {(issues ?? messages).map(message => <li key={message}>{message}</li>)}
    </ul>}
    {failed.length > 0 && <button type="button" className={styles.textAction} disabled={disabled}
      onClick={() => void add(failed)}>重试读取失败的资料</button>}
  </div>;
}
