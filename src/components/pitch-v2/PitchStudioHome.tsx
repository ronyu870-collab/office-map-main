'use client';

import { ArrowRight, Plus } from 'lucide-react';
import Image from 'next/image';
import type { RefObject } from 'react';
import { classicPitchHref } from '@/src/lib/pitch-v2/handoff';
import type { PitchDraft } from '@/src/lib/pitch-v2/draft-store';
import { pitchPresets, type PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import { scenarioNames } from './labels';
import styles from './workbench.module.css';

const formatDraftTime = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const draftSteps = { brief: '需求', interview: '补充信息', outline: '大纲', deck: '成稿' };

export function PitchStudioHome({ heading, drafts, busy, error, saveNotice, onNew, onDraft, onPreset }: {
  heading: RefObject<HTMLHeadingElement | null>;
  drafts: PitchDraft[];
  busy: boolean;
  error: string;
  saveNotice?: string;
  onNew: () => void;
  onDraft: (action: 'continue' | 'copy' | 'delete', id: string) => void;
  onPreset: (id: PitchPresetId) => void;
}) {
  return <main className={styles.shell}>
    <header className={styles.bar}>
      <span>PPT Studio</span>
      <a href={classicPitchHref()}>项目与旧版工作台</a>
    </header>
    <div className={styles.homeContent}>
      <div className={styles.homeHeading}>
        <h1 ref={heading} tabIndex={-1}>我的演示</h1>
        <button className={styles.primary} disabled={busy} type="button" onClick={onNew}>
          <Plus size={18} aria-hidden="true" />新建演示
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {saveNotice && <p role="status">{saveNotice}</p>}
      <section className={styles.recent} aria-labelledby="pitch-recents-heading">
        <h2 id="pitch-recents-heading">继续草稿</h2>
        {drafts.length ? <ul>{drafts.map(item => <li key={item.id}>
          <div className={styles.draftSummary}>
            <button className={styles.draftTitle} type="button" disabled={busy} onClick={() => onDraft('continue', item.id)}>
              {item.title}
            </button>
            <div className={styles.draftDetails}>
              <span>{draftSteps[item.step]}</span><span>{scenarioNames[item.scenario]}</span>
              {item.slideCount > 0 && <span>{item.slideCount} 页</span>}
              <time dateTime={new Date(item.updatedAt).toISOString()}>{formatDraftTime.format(item.updatedAt)}</time>
            </div>
          </div>
          <div className={styles.draftActions}>
            <button className={styles.textAction} type="button" aria-label={`复制一份 · ${item.title}`} disabled={busy} onClick={() => onDraft('copy', item.id)}>复制</button>
            <button className={styles.textAction} type="button" aria-label={`删除 · ${item.title}`} disabled={busy} onClick={() => onDraft('delete', item.id)}>删除</button>
          </div>
        </li>)}</ul> : <p className={styles.homeEmpty}>还没有草稿。新建后可在这里继续编辑。</p>}
      </section>
      <details className={styles.presets}>
        <summary>从场景提案开始</summary>
        <div className={styles.presetGrid}>{pitchPresets.map(item =>
          <button key={item.id} className={styles.preset} type="button" disabled={busy} onClick={() => onPreset(item.id)}>
            <span className={styles.presetPhoto}><Image src={item.photo.src} alt="" width={560} height={315}
              sizes="(max-width: 560px) 90vw, (max-width: 1000px) 45vw, 25vw" /></span>
            <strong>{item.title}</strong>
            <span className={styles.presetDetails}>{item.description}<ArrowRight size={18} aria-hidden="true" /></span>
          </button>)}</div>
      </details>
    </div>
  </main>;
}
