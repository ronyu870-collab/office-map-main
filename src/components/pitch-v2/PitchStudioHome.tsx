'use client';

import { ArrowRight, CheckCircle2, FileText, MoreHorizontal, Building2, Landmark, ChartNoAxesCombined, Wallet, Users, BookOpen } from 'lucide-react';
import { useState } from 'react';
import { BriefAttachments } from './BriefAttachments';
import { themeNames } from './labels';
import { SlideFrame } from './SlideFrame';
import { presentationPageFromSlide } from '@/src/lib/pitch-v2/presentation';
import { MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import type { RefObject } from 'react';
import type { PitchDraft, PitchDraftContent, PitchDraftCloudStatus } from '@/src/lib/pitch-v2/draft-store';
import { TemplatePageImage, defaultStudioTheme } from './TemplatePicker';
import styles from './workbench.module.css';

const formatDraftTime = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const draftSteps = { brief: '需求草稿', interview: '待确认资料', outline: '大纲', deck: '成稿' };

export type StudioStart = Pick<Partial<PitchDraftContent>, 'prompt' | 'selectedScenario' | 'themeId' | 'emphasis' | 'attachments' | 'attachmentIssues'>;
const scenarios = [
  { label: '商办选址', icon: Building2, scenario: 'site-selection', theme: 'colliers-official', focus: '按约束筛选、比较成本并给出选址建议' },
  { label: '业主招商', icon: Landmark, scenario: 'leasing-agency', theme: 'warm-atelier', focus: '围绕目标客群、项目定位与招商路径展开' },
  { label: '季度研报', icon: ChartNoAxesCombined, scenario: 'quarterly-brief', theme: 'pine-editorial', focus: '先讲市场变化，再用季度指标解释趋势' },
  { label: '经营预算', icon: Wallet, scenario: 'executive-report', theme: 'obsidian-bronze', focus: '先给经营结论，再分析预算差异和资源安排' },
  { label: 'HR 组织校招', icon: Users, scenario: 'general-document', theme: 'warm-editorial', focus: '从岗位需求、招聘转化讲到培养路径' },
  { label: '通用长文转 PPT', icon: BookOpen, scenario: 'general-document', theme: 'swiss-slate', focus: '从原稿提炼核心主张，组织证据与行动' },
] as const;

function closeDraftMenu(button: HTMLButtonElement) {
  const menu = button.closest('details');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }
}

export function PitchStudioHome({ heading, drafts, cloudStatus, busy, error, saveNotice, retrySync, onNew, onDraft, onOpenApprovedProjects }: {
  heading: RefObject<HTMLHeadingElement | null>;
  drafts: PitchDraft[];
  busy: boolean;
  error: string;
  saveNotice?: string;
  retrySync?: { label: string; disabled: boolean; action: () => void };
  cloudStatus?: PitchDraftCloudStatus;
  onNew: (seed?: StudioStart) => void;
  onOpenApprovedProjects?: () => void;
  onDraft: (action: 'continue' | 'copy' | 'delete', id: string) => void;
}) {
  const [seed, setSeed] = useState<StudioStart>({});
  const [reading, setReading] = useState(false);
  const patch = (value: StudioStart) => setSeed(current => ({ ...current, ...value }));
  const start = (value = seed) => { if (!busy && !reading) onNew(value); };
  return <main className={`${styles.shell} ${styles.studioHome}`}>
    <header className={styles.homeBar}>
      <span>PPT Studio</span>
      {onOpenApprovedProjects ? <button type="button" className={styles.textAction} onClick={onOpenApprovedProjects}>对客项目</button> : <span>个人工作台</span>}
    </header>
    <div className={styles.homeContent}>
      <section className={styles.homeHero} aria-labelledby="pitch-home-heading">
        <div className={styles.homeIntro}>
          <h1 id="pitch-home-heading" ref={heading} tabIndex={-1}>我的演示</h1>
          <p>从一份原稿、一组资料，或一个想法开始。</p>
        </div>
        <div className={styles.quickStart}>
          <BriefAttachments guided attachments={seed.attachments} disabled={busy} issues={seed.attachmentIssues}
            onIssues={attachmentIssues => patch({ attachmentIssues })} onReading={setReading} onChange={attachments => patch({ attachments })}>
            <textarea aria-label="快速开始" value={seed.prompt ?? ''} rows={2} maxLength={MAX_PITCH_BRIEF_LENGTH}
              onPaste={event => {
                const field = event.currentTarget;
                if (field.value.length - (field.selectionEnd - field.selectionStart) + event.clipboardData.getData('text').length > MAX_PITCH_BRIEF_LENGTH) {
                  event.preventDefault(); patch({ attachmentIssues: ['正文超过 16,000 字，请分成附件导入。'] });
                }
              }}
              placeholder="这次演示要帮助听众决定什么？" onChange={event => patch({ prompt: event.target.value })}
              onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) start(); }} />
          </BriefAttachments>
          <button className={styles.primary} disabled={busy || reading} type="button" onClick={() => start()}>
            {reading ? '正在读取资料' : '新建演示'}<ArrowRight size={17} aria-hidden="true" />
          </button>
        </div>
      </section>
      <section className={styles.scenarioShelf} aria-label="按业务场景开始">
        <h2>从业务场景开始</h2>
        <div>{scenarios.map(({ icon: Icon, label, focus, theme, scenario }) =>
          <button key={label} type="button" disabled={busy || reading} onClick={() => start({ ...seed,
            prompt: seed.prompt?.trim() || label, selectedScenario: scenario, themeId: theme, emphasis: focus })}>
            <Icon size={21} aria-hidden="true"/><strong>{label}</strong><span>{themeNames[theme]}</span>
          </button>)}</div>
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
            <span className={styles.draftArt} aria-hidden="true">{item.deck?.slides.length
              ? <SlideFrame thumbnail page={presentationPageFromSlide(item.deck, 0)} />
              : <TemplatePageImage theme={item.plan?.themeId ?? item.themeId ?? defaultStudioTheme} page="cover" />}</span>
            <span className={styles.draftSummary}>
              <strong>{item.title}</strong>
              <span className={styles.homeDraftMeta}>
                <span className={styles.draftStep} data-ready={item.step === 'deck' || undefined}>
                  {item.step === 'deck' && <CheckCircle2 size={13} aria-hidden="true" />}{draftSteps[item.step]}
                </span>
                {item.slideCount > 0 && <span>{item.slideCount} 页</span>}
                <span>{themeNames[item.deck?.themeId ?? item.plan?.themeId ?? item.themeId ?? defaultStudioTheme]}</span>
                <span>{!cloudStatus?.confirmed?.includes(item.id) || cloudStatus.pending.includes(item.id) ? '本机草稿' : '已同步云端'}</span>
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
              {onOpenApprovedProjects && <button type="button" aria-label={`删除 · ${item.title}`} disabled={busy} onClick={event => {
                closeDraftMenu(event.currentTarget);
                onDraft('delete', item.id);
              }}>删除</button>}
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
