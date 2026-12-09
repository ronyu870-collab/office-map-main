import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { PitchInterviewAnswer, PitchInterviewProgress } from '@/src/lib/pitch-v2/interview-contract';
import { interviewQuestion, isInterviewQuestionId } from '@/src/lib/pitch-v2/interview-questions';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import styles from './workbench.module.css';

export type StudioRequestStage = '正在查资料、拟大纲…' | '正在阅读资料…' | '正在整理大纲…'
  | '正在核对资料、生成方案…' | '正在生成整套 PPT…' | 'AI 正在充实内容并排版…' | '正在按原稿排版…';
export type InterviewAction = 'continue' | 'direct' | 'outline';

const singleChoice = new Set(['audience', 'general-audience', 'page-count', 'reporting-period', 'space-size', 'lease-term', 'move-date', 'property',
  'market-scope', 'source-conflict', 'no-match', 'market-no-match']);
const exclusiveOption: Record<string, string | undefined> = {
  decision: 'update', blockers: 'none', budget: 'open', 'available-space': 'pending', 'no-match-scope': 'fixed', 'market-no-match-scope': 'fixed',
};

export function InterviewNotices({ notices }: { notices?: PitchInterviewProgress['notices'] }) {
  const messages = [...new Set(notices?.map(notice => notice.message))];
  if (!messages.length) return null;
  return <aside className={styles.interviewNotices} aria-label="资料提示">
    {messages.length === 1 ? <p>{messages[0]}</p> : <ul>{messages.map(message => <li key={message}>{message}</li>)}</ul>}
  </aside>;
}

export function GuidedInterview({ progress, language = 'zh', stage, locked, error, onBack, onReviewFirstRound, onAnswer, onSubmit }: {
  progress: PitchInterviewProgress;
  language?: PitchLanguage;
  stage: StudioRequestStage | null;
  locked: boolean;
  error: string;
  onBack: () => void;
  onReviewFirstRound: (reviewing: boolean) => void;
  onAnswer: (answer: PitchInterviewAnswer) => void;
  onSubmit: (action: InterviewAction) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { answers, notices, prepared } = progress;
  const firstRound = progress.round === 2 ? progress.firstRoundQuestions ?? progress.askedQuestionIds
    .filter(id => !progress.questions.some(question => question.id === id))
    .filter(isInterviewQuestionId).slice(0, 4).map(id => interviewQuestion(id, language)) : [];
  const reviewing = Boolean(progress.reviewingFirstRound && firstRound.length);
  const round = reviewing ? 1 : progress.round;
  const questions = reviewing ? firstRound : progress.questions;
  useEffect(() => { heading.current?.focus(); }, [round]);
  const disabled = locked || Boolean(stage);
  const general = progress.scenario === 'general-document';
  const isFinal = general || round === 2 || Boolean(prepared);
  return <div className={styles.interview}>
    <div className={styles.interviewNav}>
      <button type="button" className={styles.interviewBack} disabled={locked} onClick={onBack}>
        <ArrowLeft size={17} aria-hidden="true" /> 返回需求
      </button>
      {!reviewing && firstRound.length > 0 && <button type="button" className={styles.textAction} disabled={disabled}
        onClick={() => onReviewFirstRound(true)}>回到第 1 轮</button>}
    </div>
    <div className={styles.interviewHeading}>
      <h1 ref={heading} tabIndex={-1}>再确认几个细节</h1>
      {!general && <p>第 {round} 轮 · 最多 2 轮</p>}
    </div>
    <InterviewNotices notices={notices} />
    <form onSubmit={event => {
      event.preventDefault();
      if (reviewing) onReviewFirstRound(false);
      else onSubmit(isFinal ? 'direct' : 'continue');
    }}>
      <div className={styles.questions}>
        {questions.map(question => {
          const answer = answers.find(item => item.questionId === question.id) ?? { questionId: question.id };
          const chosen = answer.optionIds ?? [];
          return <fieldset key={question.id} className={styles.question} disabled={disabled}>
            <legend>{question.prompt}</legend>
            <div className={styles.optionList}>
              {question.options.map(option => <button key={option.id} className={styles.option} type="button" aria-pressed={chosen.includes(option.id)}
                onClick={() => {
                  const exclusive = exclusiveOption[question.id];
                  const optionIds = chosen.includes(option.id) ? chosen.filter(id => id !== option.id)
                    : singleChoice.has(question.id) || option.id === exclusive ? [option.id]
                    : [...chosen.filter(id => id !== exclusive), option.id];
                  onAnswer({ ...answer, optionIds });
                }}>{option.label}</button>)}
            </div>
            <input type="text" aria-label={question.prompt + ' 补充'} value={answer.text ?? ''} maxLength={1000}
              placeholder="补充一句（选填）" onChange={event => onAnswer({ ...answer, text: event.target.value })} />
          </fieldset>;
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={styles.interviewActions}>
        {!reviewing && <button type="button" className={styles.textAction} disabled={disabled} onClick={() => onSubmit('outline')}>先看大纲</button>}
        {!reviewing && !isFinal && <button type="button" className={styles.textAction} disabled={disabled} onClick={() => onSubmit('direct')}>跳过直接生成</button>}
        <button className={styles.primary} disabled={disabled}>
          {stage ?? (reviewing ? '返回第 2 轮' : isFinal ? '生成整套 PPT' : '继续')} <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
    </form>
  </div>;
}
