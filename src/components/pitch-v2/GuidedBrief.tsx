import { ArrowRight, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { documentIntakeSummary, documentLanguage, documentTheme, markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import { pitchLanguageLabels, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import type { PitchDocumentMode } from '@/src/lib/pitch-v2/outline-types';
import { isNonOfficePitchScenario } from '@/src/lib/pitch-v2/scenarios';
import type { PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import { BriefAttachments } from './BriefAttachments';
import { themeNames } from './labels';
import { ScenarioChooser } from './ScenarioChooser';
import { defaultStudioTheme, TemplatePicker } from './TemplatePicker';
import { InterviewNotices, type StudioRequestStage } from './GuidedInterview';
import styles from './workbench.module.css';

export function DocumentModeChoice({ value = 'enrich', disabled, onChange }: {
  value?: PitchDocumentMode; disabled: boolean; onChange: (mode: PitchDocumentMode) => void;
}) {
  return <div className={styles.documentMode}>
    <div className={styles.modeSwitcher} role="group" aria-label="文档处理方式">
      <button type="button" aria-pressed={value === 'enrich'} disabled={disabled} onClick={() => onChange('enrich')}>AI 充实润色</button>
      <button type="button" aria-pressed={value === 'faithful'} disabled={disabled} onClick={() => onChange('faithful')}>忠实原稿</button>
    </div>
  </div>;
}

export function GuidedBrief({ draft, sourceLabel, stage, locked, reading, error, onChange, onReading, onSubmit, onCancel, onReview, onPreset }: {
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
  const source = markdownSource(cleanPitchText(draft.prompt).text, materials);
  const intake = documentIntakeSummary(source);
  const hasSource = Boolean(sourceLabel || draft.pinnedBuildingIds?.length || draft.aiEvidence || draft.handoff || draft.projectId);
  const explicitScenario = draft.selectedScenario;
  const direct = Boolean(source && (explicitScenario === 'general-document' || !explicitScenario && !hasSource));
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
  const countLabel = effectivePages === 18 ? '18 页详案' : effectivePages ? `${effectivePages} 页` : undefined;
  const documentControls = direct || explicitScenario === 'general-document';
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
            placeholder="写下演示目标，或粘贴需要转成 PPT 的原稿"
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
      {(hasInput || reading || hasLongText) && <div className={styles.materialReview}>
        <div className={styles.materialStatus}>
          <p role="status">{reading ? '正在读取附件…' : intake
            ? `已识别 ${intake.sections.length} 份资料${intake.chapterCount ? `，共 ${intake.chapterCount} 章` : ''}。${direct
              ? intake.chapterCount ? '将沿用这些章节和表格。' : '将用可读全文整理。' : '当前使用所选场景。'}`
            : hasTextFiles ? '附件已读取。可查看导入的正文。' : '已录入简短需求，可以开始引导。'}</p>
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
        <div className={styles.processSetting} data-options={documentControls || undefined}>
          <span>处理方式</span>
          {documentControls ? <DocumentModeChoice value={draft.documentMode}
            disabled={disabled || reading} onChange={documentMode => onChange({ documentMode })} /> : <strong>引导生成</strong>}
        </div>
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
            {stage ?? (reading ? '正在读取资料…' : direct ? countLabel ? `生成 ${countLabel}` : '一键生成 PPT' : (!draft.briefChanged && draft.plan) || draft.interview?.prepared ? '生成整套 PPT' : draft.interview?.questions.length ? '继续引导' : '开始引导')}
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
              placeholder="例如：带教人和直属主管" onChange={event => onChange({ audience: event.target.value })} />
          </label>
          {documentControls && <label><span>想重点讲什么</span>
            <input type="text" disabled={disabled} maxLength={240} value={draft.emphasis ?? ''}
              placeholder="例如：入职第一周的安排和责任人"
              onChange={event => onChange({ emphasis: event.target.value })} />
          </label>}
        </div>
      </details>
      <TemplatePicker theme={selectedTheme} disabled={disabled || reading} onChange={themeId => onChange({ themeId })} />
      <ScenarioChooser scenario={explicitScenario} disabled={disabled || reading}
        hasSource={hasSource} hasInput={hasInput} onChange={onChange} onPreset={onPreset} />
      {commercial && !hasSource && <label className={styles.commercialChoice}>
        <input type="checkbox" checked={draft.commercialSources ?? false} disabled={disabled}
          onChange={event => onChange({ commercialSources: event.target.checked })} />
        加入高力楼宇库与正式季度数据
      </label>}
    </form>
  </div>;
}
