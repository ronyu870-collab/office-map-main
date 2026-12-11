'use client';

import { ArrowRight, ArrowUpRight, CheckCircle2, FileText, MoreHorizontal, Plus } from 'lucide-react';
import { CatalogImage } from '@/src/components/ui/MediaLibraryImage';
import type { RefObject } from 'react';
import { classicPitchHref } from '@/src/lib/pitch-v2/handoff';
import type { PitchDraft } from '@/src/lib/pitch-v2/draft-store';
import { TemplatePageImage, defaultStudioTheme } from './TemplatePicker';
import styles from './workbench.module.css';

const formatDraftTime = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const draftSteps = { brief: '需求草稿', interview: '待确认资料', outline: '大纲', deck: '成稿' };

function closeDraftMenu(button: HTMLButtonElement) {
  const menu = button.closest('details');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }
}

export function PitchStudioHome({ heading, drafts, busy, error, saveNotice, retrySync, onNew, onDraft }: {
  heading: RefObject<HTMLHeadingElement | null>;
  drafts: PitchDraft[];
  busy: boolean;
  error: string;
  saveNotice?: string;
  retrySync?: { label: string; disabled: boolean; action: () => void };
  onNew: () => void;
  onDraft: (action: 'continue' | 'copy' | 'delete', id: string) => void;
}) {
  return <main className={`${styles.shell} ${styles.studioHome}`}>
    <header className={styles.homeBar}>
      <span>PPT Studio</span>
      <a href={classicPitchHref()}>项目与旧版工作台<ArrowUpRight size={15} aria-hidden="true" /></a>
    </header>
    <div className={styles.homeContent}>
      <section className={styles.homeHero} aria-labelledby="pitch-home-heading">
        <div className={styles.homeIntro}>
          <h1 id="pitch-home-heading" ref={heading} tabIndex={-1}>我的演示</h1>
          <p>写下演示需求或导入原稿，从高力官方模板开始。</p>
          <button className={styles.primary} disabled={busy} type="button" onClick={onNew}>
            <Plus size={19} aria-hidden="true" />新建演示
          </button>
        </div>
        <div className={styles.homePreview} aria-hidden="true">
          <CatalogImage query={{ module: 'ppt-studio', category: 'cover-hero', slideUse: 'cover', scenario: 'executive-report', tone: 'dark', safeZone: 'left', aspect: '16:9' }}
            fallbackSrc={`/pitch-studio/template-previews/${defaultStudioTheme}-cover.webp`} alt="" width={640} height={360} sizes="440px" loading="eager" />
          <TemplatePageImage theme={defaultStudioTheme} page="body" sizes="310px" />
        </div>
      </section>
      {error && <p className={styles.statusNotice} role="alert">{error}</p>}
      {saveNotice && <div className={styles.statusNotice}>
        <span role="status">{saveNotice}</span>
        {retrySync && <> <button className={styles.textAction} type="button" disabled={busy || retrySync.disabled}
          onClick={retrySync.action}>{retrySync.label}</button></>}
      </div>}
      <section className={styles.homeRecent} aria-labelledby="pitch-recents-heading">
        <h2 id="pitch-recents-heading">继续草稿</h2>
        {drafts.length ? <ul>{drafts.map(item => <li key={item.id} className={styles.homeDraft}>
          <button className={styles.homeDraftLink} type="button" disabled={busy} aria-label={item.title} onClick={() => onDraft('continue', item.id)}>
            <span className={styles.draftIcon}><FileText size={19} aria-hidden="true" /></span>
            <span className={styles.draftSummary}>
              <strong>{item.title}</strong>
              <span className={styles.homeDraftMeta}>
                <span className={styles.draftStep} data-ready={item.step === 'deck' || undefined}>
                  {item.step === 'deck' && <CheckCircle2 size={13} aria-hidden="true" />}{draftSteps[item.step]}
                </span>
                {item.slideCount > 0 && <span>{item.slideCount} 页</span>}
                <time dateTime={new Date(item.updatedAt).toISOString()}>{formatDraftTime.format(item.updatedAt)} 编辑</time>
              </span>
            </span>
            <ArrowRight className={styles.draftArrow} size={17} aria-hidden="true" />
          </button>
          <details className={styles.draftMenu} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
            <summary aria-label={`草稿操作 · ${item.title}`}><MoreHorizontal size={21} aria-hidden="true" /></summary>
            <div>
              <button type="button" aria-label={`复制一份 · ${item.title}`} disabled={busy} onClick={event => {
                closeDraftMenu(event.currentTarget);
                onDraft('copy', item.id);
              }}>复制</button>
              <button type="button" aria-label={`删除 · ${item.title}`} disabled={busy} onClick={event => {
                closeDraftMenu(event.currentTarget);
                onDraft('delete', item.id);
              }}>删除</button>
            </div>
          </details>
        </li>)}</ul> : <div className={styles.homeEmpty}>
          <FileText size={24} aria-hidden="true" />
          <div><strong>还没有草稿</strong><p>新建演示后，最近编辑的稿件会出现在这里。</p></div>
        </div>}
      </section>
    </div>
  </main>;
}
