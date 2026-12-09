import { ArrowRight, Check } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { documentIntakeSummary, documentLanguage, documentTheme, markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { cleanPitchText, MAX_PITCH_BRIEF_LENGTH } from '@/src/lib/pitch-v2/intake';
import { pitchCopy, pitchLanguageLabels, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import type { PitchDocumentMode } from '@/src/lib/pitch-v2/outline-types';
import { isNonOfficePitchScenario, type PitchScenario } from '@/src/lib/pitch-v2/scenarios';
import { pitchThemes } from '@/src/lib/pitch-v2/themes';
import type { PitchThemeId } from '@/src/lib/pitch-v2/types';
import { BriefAttachments } from './BriefAttachments';
import { scenarioNames, themeNames } from './labels';
import { InterviewNotices, type StudioRequestStage } from './GuidedInterview';
import styles from './workbench.module.css';

export const defaultStudioTheme: PitchThemeId = 'colliers-official';
const themes = [defaultStudioTheme, 'warm-atelier', 'pine-editorial', 'obsidian-bronze', 'swiss-slate'] as const;
const otherThemes = (Object.keys(themeNames) as PitchThemeId[]).filter(id => !themes.some(theme => theme === id));
const scenes = {
  'site-selection': '租户选址与续扩租',
  'leasing-agency': '业主招商代理',
  'single-building': '单楼与项目推介',
  'quarterly-brief': '季度市场简报',
  'executive-report': '内部商务汇报',
  'project-review': '项目复盘与商业方案',
  'general-document': scenarioNames['general-document'],
} satisfies Record<PitchScenario, string>;
const examples = [
  { label: '商办 · 律所选址', scenario: 'site-selection',
    prompt: '为北京外企律所制作选址方案，优先 CBD 和望京，约 1,500 ㎡。给管理层比较全租期成本、员工通勤与谈判空间。' },
  { label: '内部 · 部门季报', scenario: 'executive-report',
    prompt: '做一份部门季度汇报，给区域管理层看。讲清本季成果、交付风险和下季度需要拍板的资源申请。' },
  { label: '通用 · HR 校招方案', scenario: 'general-document',
    prompt: '# 校园招聘方案\n面向校招项目组\n\n## 招聘安排\n- 启动宣讲与岗位发布\n- 统一面试与录用流程\n\n## 面试分工\n- 招聘组：安排候选人沟通\n- 业务组：负责岗位面试' },
] as const;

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

export function GuidedBrief({ draft, sourceLabel, stage, locked, reading, error, onChange, onReading, onSubmit, onCancel, onReview }: {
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
}) {
  const disabled = locked || Boolean(stage);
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
  const inheritsProjectLanguage = Boolean((draft.projectId || draft.handoff?.caseProject) && !language);

  function themeCard(id: PitchThemeId) {
    const { canvas, ink, accent, soft } = pitchThemes[id];
    const palette = { '--sample-paper': canvas, '--sample-ink': ink, '--sample-accent': accent, '--sample-soft': soft } as CSSProperties;
    return <button key={id} type="button" className={styles.themeCard} disabled={disabled} aria-pressed={selectedTheme === id}
      onClick={() => onChange({ themeId: id })}>
      <span className={styles.themeSample} style={palette} aria-hidden="true">
        <i /><i /><i />
      </span>
      <span className={styles.themeLabel}>{themeNames[id]}</span>
    </button>;
  }

  return <div className={styles.guidedBrief}>
    <h1>这次要做什么演示？</h1>
    <form className={styles.guidedForm} onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <label htmlFor="pitch-guided-brief">演示需求</label>
      {sourceLabel && <p className={styles.sourceLabel}>{sourceLabel}</p>}
      <div className={styles.guidedInput}>
        <BriefAttachments key={draft.id} guided attachments={draft.attachments} disabled={disabled || reading}
          onReading={onReading} onChange={attachments => onChange({ attachments })}
          issues={draft.attachmentIssues ?? []} onIssues={attachmentIssues => onChange({ attachmentIssues })}>
          <textarea id="pitch-guided-brief" rows={3} maxLength={MAX_PITCH_BRIEF_LENGTH} value={draft.prompt} disabled={disabled}
            placeholder="粘贴原稿，或写下主题、听众和希望重点讲的内容"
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
      {hasInput && <div className={styles.materialReview}>
        <p role="status">{reading ? '正在读取附件…' : intake
          ? `已识别 ${intake.sections.length} 份资料${intake.chapterCount ? `，共 ${intake.chapterCount} 章` : ''}。${direct
            ? intake.chapterCount ? '将沿用这些章节和表格。' : '将用可读全文整理。' : '当前使用所选场景。'}`
          : '目前只有简短需求，或未识别到可用正文。可补充正文，或开始引导填写具体内容。'}</p>
        {intake && <details>
          <summary>查看将使用的资料{intake.chapterCount > 0 ? '和章节' : ''}</summary>
          <ul>
            {intake.sections.map(({ title, chapters }, index) => <li key={index}>
              {title || '粘贴的正文'}{chapters.length ? <ol>{chapters.map((chapter, i) => <li key={i}>{chapter}</li>)}</ol> : ' · 按全文整理'}
            </li>)}
          </ul>
        </details>}
      </div>}
      {direct && <label className={styles.emphasis}>
        <span>想重点讲什么 <small>选填</small></span>
        <input type="text" disabled={disabled} maxLength={240} value={draft.emphasis ?? ''}
          placeholder="例如：入职第一周的安排和责任人"
          onChange={event => onChange({ emphasis: event.target.value })} />
      </label>}
      {hasInput && <fieldset className={styles.generationSettings}>
        <legend>生成设置</legend>
        <label><span>篇幅</span>
          <select aria-label="篇幅" value={effectivePages ?? ''} disabled={disabled} onChange={event => onChange({
            pageCount: Number(event.target.value) || undefined,
            useSourcePageCount: event.target.value ? undefined : true,
          })}>
            <option value="">按资料自动分页</option>
            {pageChoices.map(count => <option key={count} value={count}>{count === 18 ? '18 页详案' : `${count} 页`}</option>)}
          </select>
        </label>
        <label><span>听众 <small>选填</small></span>
          <input type="text" aria-label="听众" value={audience} disabled={disabled} maxLength={160}
            placeholder="例如：带教人和直属主管" onChange={event => onChange({ audience: event.target.value })} />
        </label>
        <p>{themeNames[selectedTheme]} · {pitchLanguageLabels[(draft.languageLocked ? language : inferredLanguage ?? language) ?? 'zh']}</p>
      </fieldset>}
      {(direct || draft.selectedScenario === 'general-document') && <DocumentModeChoice value={draft.documentMode}
        disabled={disabled || reading} onChange={documentMode => onChange({ documentMode })} />}
    <div className={styles.guidedChoices}>
      <fieldset aria-labelledby="pitch-scene-label">
        <legend id="pitch-scene-label">场景 <span>可选</span></legend>
        <div className={styles.sceneGrid}>
          {(Object.entries(scenes) as [PitchScenario, string][]).map(([id, label]) =>
            <button key={id} type="button" disabled={disabled} aria-pressed={draft.selectedScenario === id} className={styles.sceneChoice}
              onClick={() => onChange({ selectedScenario: draft.selectedScenario === id ? undefined : id })}>
              <span>{id === 'general-document' ? pitchCopy(language, label, 'General topic / Document to PPT') : label}</span>{draft.selectedScenario === id && <Check size={16} aria-hidden="true" />}
            </button>)}
        </div>
      </fieldset>
      <fieldset>
        <legend>整套风格</legend>
        <div className={styles.themeGrid}>{themes.map(themeCard)}</div>
        <details className={styles.moreThemes} key={draft.id} open={otherThemes.includes(selectedTheme) || undefined}>
          <summary>更多风格{otherThemes.includes(selectedTheme) && ` · ${themeNames[selectedTheme]}`}</summary>
          <div className={styles.themeGrid}>{otherThemes.map(themeCard)}</div>
        </details>
      </fieldset>
    </div>
      {commercial && !hasSource && <label className={styles.commercialChoice}>
        <input type="checkbox" checked={draft.commercialSources ?? false} disabled={disabled}
          onChange={event => onChange({ commercialSources: event.target.checked })} />
        加入高力楼宇库与正式季度数据
      </label>}
      <div className={styles.guidedSubmit}>
        <div className={styles.guidedExamples} aria-label="快捷需求示例">
          {!sourceLabel && examples.map(example => <button key={example.scenario} type="button" disabled={disabled}
            onClick={() => onChange({ prompt: example.prompt, selectedScenario: example.scenario })}>{example.label}</button>)}
        </div>
        <div className={styles.guidedActions}>
          {stage && <button type="button" className={styles.textAction} onClick={onCancel}>取消</button>}
          {draft.interview?.prepared && draft.interview.questions.length > 0 && !stage
            && <button type="button" className={styles.textAction} disabled={locked} onClick={onReview}>查看已答问题</button>}
          <label className={styles.guidedLanguage}>
            <span className={styles.srOnly}>提案语言</span>
            <select value={direct && !draft.languageLocked ? inferredLanguage ?? '' : language ?? (inheritsProjectLanguage ? '' : 'zh')} disabled={disabled}
              onChange={event => onChange({ language: event.target.value as PitchLanguage })}>
              {(direct && !draft.languageLocked || inheritsProjectLanguage) && <option value="" disabled>{direct ? '沿用文档语言' : '沿用项目语言'}</option>}
              {Object.entries(pitchLanguageLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button className={styles.primary} disabled={disabled || reading || (!hasInput && !draft.attachments?.length)}>
            {stage ?? (reading ? '正在读取资料…' : direct ? countLabel ? `生成 ${countLabel}` : '一键生成 PPT' : (!draft.briefChanged && draft.plan) || draft.interview?.prepared ? '生成整套 PPT' : draft.interview?.questions.length ? '继续引导' : '开始引导')}
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </form>
    <InterviewNotices notices={draft.interview?.notices} />
    {error && <p role="alert">{error}</p>}
  </div>;
}
