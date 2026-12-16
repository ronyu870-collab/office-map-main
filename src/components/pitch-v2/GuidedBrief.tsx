import { ArrowRight, ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { documentIntakeSummary, documentLanguage, documentTheme, markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import { pitchLanguageLabels, pitchTones, type PitchLanguage, type PitchTone } from '@/src/lib/pitch-v2/locale';
import { isNonOfficePitchScenario } from '@/src/lib/pitch-v2/scenarios';
import type { PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import { BriefSourceReview } from './BriefSourceReview';
import { BriefAttachments } from './BriefAttachments';
import { themeNames } from './labels';
import { ScenarioChooser } from './ScenarioChooser';
import { defaultStudioTheme, TemplatePicker } from './TemplatePicker';
import { InterviewNotices, type StudioRequestStage } from './GuidedInterview';
import styles from './workbench.module.css';

export function GuidedBrief({ personal, draft, sourceLabel, stage, locked, reading, error, onChange, onReading, onSubmit, onCancel, onReview, onPreset }: {
  personal?: boolean;
  draft: PitchDraftContent;
  sourceLabel?: string;
  stage: StudioRequestStage | null;
  locked: boolean;
  reading: boolean;
  error: string;
  onChange: (patch: Partial<PitchDraftContent>) => void;
  onReading: (value: boolean) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onReview: () => void;
  onPreset: (id: PitchPresetId) => void;
}) {
  const disabled = locked || Boolean(stage);
  const [expandedText, setExpandedText] = useState(false);
  const language = draft.language ?? draft.interview?.language;
  const materials = draft.attachments?.flatMap(file => file.text ? [{ name: file.name, text: file.text }] : []);
  const prepared = useMemo(() => cleanPitchText(draft.prompt), [draft.prompt]);
  const source = markdownSource(prepared.text, materials);
  const redactions = [{ source: '演示需求', summary: prepared.redaction },
    ...draft.attachments?.map((file, index) => ({ source: `附件 ${index + 1}`, summary: file.redaction })) ?? []];
  const redactionCount = redactions.reduce((total, entry) => total + (entry.summary?.count ?? 0), 0);
  const intake = documentIntakeSummary(source);
  const hasSource = Boolean(sourceLabel || draft.pinnedBuildingIds?.length || draft.aiEvidence || draft.handoff || draft.projectId);
  const explicitScenario = draft.selectedScenario;
  const direct = Boolean(source && ((explicitScenario === 'general-document' || explicitScenario === 'general-business') || !explicitScenario && !hasSource));
  const commercial = explicitScenario ? !isNonOfficePitchScenario(explicitScenario)
    : !direct && !isNonOfficePitchScenario(pitchIntent(draft.prompt, undefined, undefined, true).scenario);
  const hasInput = Boolean(draft.prompt.trim() || materials?.length);
  const selectedTheme = draft.themeId ?? (direct ? documentTheme(source?.instructions ?? '') : undefined) ?? defaultStudioTheme;
  const inferredLanguage = direct ? documentLanguage(draft.prompt, source) : undefined;
  const inheritedPages = draft.useSourcePageCount ? undefined
    : draft.interview?.prepared?.pageCount ?? draft.generatedFrom?.pageCount;
  const effectivePages = draft.pageCount ?? inheritedPages ?? pitchIntent(source?.instructions ?? draft.prompt).pageCount;
  const pageChoices = [...new Set([4, 8, 12, 18, ...(effectivePages ? [effectivePages] : [])])].sort((a, b) => a - b);
  const audience = draft.audience ?? draft.interview?.prepared?.intake?.answers.find(answer => /^(?:general-)?audience$/.test(answer.id))?.value
    ?? draft.generatedFrom?.intake?.answers.find(answer => /^(?:general-)?audience$/.test(answer.id))?.value ?? '';
  const canUseOriginal = Boolean(direct && source);
  const hasLongText = draft.prompt.length > 220 || draft.prompt.split('\n').length > 5;
  const hasTextFiles = Boolean(materials?.length);
  const displayLanguage = direct && !draft.languageLocked ? inferredLanguage ?? 'zh' : language;
  const inheritsProjectLanguage = Boolean((draft.projectId || draft.handoff?.caseProject) && !language);

  return <div className={styles.guidedBrief}>
    <h1>这次要做什么演示？</h1>
    <form className={styles.guidedForm} onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <label htmlFor="pitch-guided-brief">演示需求</label>
      {sourceLabel && <p className={styles.sourceLabel}>{sourceLabel}</p>}
      <div className={styles.guidedInput}>
        <BriefAttachments key={draft.id} guided attachments={draft.attachments} disabled={disabled || reading}
          onReading={onReading} onChange={attachments => onChange({ attachments })}
          issues={draft.attachmentIssues ?? []} onIssues={attachmentIssues => onChange({ attachmentIssues })}>
          <textarea id="pitch-guided-brief" rows={expandedText ? 14 : 4} maxLength={MAX_PITCH_BRIEF_LENGTH} value={draft.prompt} disabled={disabled}
            placeholder="写下想法，或粘贴原稿、拖入资料"
            onPaste={event => {
              const field = event.currentTarget;
              const size = field.value.length - (field.selectionEnd - field.selectionStart) + event.clipboardData.getData('text').length;
              if (size <= MAX_PITCH_BRIEF_LENGTH) return;
              event.preventDefault();
              onChange({ attachmentIssues: ['粘贴的正文超过 16,000 字，当前内容已保留。请拆成多份附件。'] });
            }}
            onChange={event => onChange({ prompt: event.target.value })} />
        </BriefAttachments>
      </div>
      {redactionCount > 0 && <details className={styles.privacyStrip}>
        <summary><span>已遮蔽 {redactionCount} 处敏感信息</span></summary>
        <ul>{redactions.flatMap(({ source, summary }) => summary?.locations.map(({ kind, line, chapter, sheet }, index) =>
          <li key={source + index}>{source} · {sheet ? `工作表 ${sheet} · ` : ''}{chapter ? `第 ${chapter} 章 · ` : ''}第 {line} 行 ·
            {kind === 'credential' ? ' 凭据' : kind === 'contact' ? ' 个人信息' : ' 保密条款'}</li>) ?? [])}</ul>
      </details>}
      <fieldset className={styles.modeCards}><legend>制作模式</legend>
        {(['enrich','faithful'] as const).map(mode => <label key={mode} data-selected={(canUseOriginal && draft.documentMode === 'faithful' ? 'faithful' : 'enrich') === mode}>
          <input type="radio" name="document-mode" value={mode} disabled={disabled || reading || mode === 'faithful' && !canUseOriginal}
            checked={(canUseOriginal && draft.documentMode === 'faithful' ? 'faithful' : 'enrich') === mode}
            onChange={() => onChange({ documentMode: mode })} />
          <strong>{mode === 'enrich' ? personal ? '自动整理与排版' : 'AI 深度策划与润色' : '保留原文排版'}</strong>
          <span>{mode === 'enrich' ? personal ? '按自备资料安排页序和版式' : '推荐 · 提炼结论、规划页序与图表' : canUseOriginal ? '按原有章节和措辞排版' : '导入原稿后可选'}</span>
        </label>)}
      </fieldset>
      <BriefSourceReview prompt={prepared.text} attachments={draft.attachments} />
      {(intake || reading || hasTextFiles || hasLongText) && <div className={styles.materialReview}>
        <div className={styles.materialStatus}>
          <p role="status">{reading ? '正在读取附件…' : intake
            ? `已识别 ${intake.sections.length} 份资料${intake.chapterCount ? `，共 ${intake.chapterCount} 章` : ''}。${direct
              ? intake.chapterCount ? '将沿用这些章节和表格。' : '将用可读全文整理。' : '当前使用所选场景。'}`
            : hasTextFiles ? '附件已读取。' : null}</p>
          {hasLongText && <button className={styles.textAction} type="button" aria-expanded={expandedText} aria-controls="pitch-guided-brief"
            onClick={() => setExpandedText(value => !value)}>{expandedText ? '收起原稿' : '展开原稿'}</button>}
        </div>
        {intake && <details>
          <summary>查看将使用的资料{intake.chapterCount > 0 ? '和章节' : ''}</summary>
          <ul>
            {intake.sections.map(({ title, chapters }, index) => <li key={index}>
              {title || '粘贴的正文'}{chapters.length ? <ol>{chapters.map((chapter, i) => <li key={i}>{chapter}</li>)}</ol> : ' · 按全文整理'}
            </li>)}
          </ul>
        </details>}
        {hasTextFiles && <details className={styles.fileProof}>
          <summary>查看已导入正文</summary>
          <div>{draft.attachments?.filter(file => file.text).map(file => <details key={file.id}>
            <summary>{file.name}</summary>
            <pre>{file.text}</pre>
          </details>)}</div>
        </details>}
      </div>}
      <fieldset className={styles.generationSettings}>
        <legend>生成设置</legend>
        <div className={styles.selectedTheme}>
          <span>模板</span>
          <strong>{themeNames[selectedTheme]}{selectedTheme === defaultStudioTheme && <small>默认</small>}</strong>
        </div>
        <label><span>语言</span>
          <select aria-label="提案语言" value={displayLanguage ?? (inheritsProjectLanguage ? '' : 'zh')} disabled={disabled}
            onChange={event => onChange({ language: event.target.value as PitchLanguage })}>
            {inheritsProjectLanguage && <option value="" disabled>沿用项目语言</option>}
            {Object.entries(pitchLanguageLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label><span>篇幅</span>
          <select aria-label="篇幅" value={effectivePages ?? ''} disabled={disabled} onChange={event => onChange({
            pageCount: Number(event.target.value) || undefined,
            useSourcePageCount: event.target.value ? undefined : true,
          })}>
            <option value="">按资料自动分页</option>
            {pageChoices.map(count => <option key={count} value={count}>{count === 18 ? '18 页详案' : `${count} 页`}</option>)}
          </select>
        </label>
      </fieldset>
      <InterviewNotices notices={draft.interview?.notices.filter(({ code }) => code !== 'document-structure')} />
      {error && <p className={styles.statusNotice} role="alert">{error}</p>}
      <div className={styles.guidedSubmit}>
        <div className={styles.guidedActions}>
          {stage && <button type="button" className={styles.textAction} onClick={onCancel}>取消</button>}
          {draft.interview?.prepared && draft.interview.questions.length > 0 && !stage
            && <button type="button" className={styles.textAction} disabled={locked} onClick={onReview}>查看已答问题</button>}
          {stage && <span className={styles.loadingText} role="status">{stage}</span>}
          <button className={styles.primary} disabled={disabled || reading || (!hasInput && !draft.attachments?.length)}>
            {stage ?? (reading ? '正在读取资料…' : error ? '重试' : '查看大纲')}
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      <details className={styles.choicePanel}>
        <summary><span>听众与重点</span><span className={styles.choiceSummary}>
          {audience && <span className={styles.choiceAudience}>{audience}</span>}<ChevronDown size={17} aria-hidden="true" />
        </span></summary>
        <div className={`${styles.choiceBody} ${styles.audienceOptions}`}>
          <label><span>听众</span>
            <input type="text" aria-label="听众" value={audience} disabled={disabled} maxLength={160}
              placeholder="例如：企业行政负责人和财务总监" onChange={event => onChange({ audience: event.target.value })} />
          </label>
          <label><span>想重点讲什么</span>
            <input type="text" disabled={disabled} maxLength={240} value={draft.emphasis ?? ''}
              placeholder="例如：三年租赁成本、通勤与交付日期"
              onChange={event => onChange({ emphasis: event.target.value })} />
          </label>
          <label><span>行业语气</span>
            <select value={draft.tone ?? ''} disabled={disabled}
              onChange={event => onChange({ tone: (event.target.value || undefined) as PitchTone | undefined })}>
              <option value="">按需求匹配</option>
              {Object.entries(pitchTones).map(([id, tone]) => <option key={id} value={id}>{tone.label}</option>)}
            </select>
          </label>
        </div>
      </details>
      <TemplatePicker theme={selectedTheme} disabled={disabled || reading} onChange={themeId => onChange({ themeId })} />
      <ScenarioChooser scenario={explicitScenario} disabled={disabled || reading}
        hasSource={hasSource} hasInput={hasInput} onChange={onChange} onPreset={onPreset} />
      {!personal && commercial && !hasSource && <label className={styles.commercialChoice}>
        <input type="checkbox" checked={draft.commercialSources ?? false} disabled={disabled}
          onChange={event => onChange({ commercialSources: event.target.checked })} />
        加入高力楼宇库与正式季度数据
      </label>}
    </form>
  </div>;
}
