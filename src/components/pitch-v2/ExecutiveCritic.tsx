import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PitchCriticResult } from '@/src/lib/pitch-v2/executive-critic';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import type { PitchGap } from '@/src/lib/pitch-v2/refine-gaps';
import styles from './pitch-v2.module.css';

type Issue = PitchCriticResult['issues'][number];

const severityNames: Record<Issue['severity'], string> = { blocker: '须核对', warning: '需留意', suggestion: '可优化' };
const dimensionNames: Record<Issue['dimension'], string> = {
  'conclusion-first': '结论', consistency: '口径', repetition: '重复', layout: '排版',
};

export function ExecutiveCritic({ review, onPreview, gaps = [], onFillGap, busy, slides, onJump, onReview, reviewing, visualActions, visualResult }: {
  review: PitchCriticResult;
  onPreview: (issue: Issue) => void;
  gaps?: PitchGap[];
  onFillGap?: (gap: PitchGap) => void;
  busy?: boolean;
  slides: readonly PitchSlide[];
  onJump: (issue: Issue) => void;
  onReview?: () => void;
  reviewing?: boolean;
  visualActions?: ReactNode;
  visualResult?: ReactNode;
}) {
  const { issues, aiStatus } = review;
  const reviewStatus = reviewing ? '正在复核提案…' : aiStatus === 'unavailable' ? 'AI 暂不可用' : undefined;
  return <div className={styles.criticPanel}>
    {(onReview && aiStatus !== 'withheld' || reviewStatus || visualActions) && <div className={styles.criticHeader}>
      {reviewStatus && <span role="status">{reviewStatus}</span>}
      {onReview && aiStatus !== 'withheld' && aiStatus !== 'complete' && <button type="button" className={styles.button}
        disabled={busy || reviewing} onClick={onReview}><Sparkles size={15} aria-hidden="true" />
        {aiStatus === 'unavailable' ? '重试 AI 复核' : 'AI 复核'}</button>}
      {visualActions}
    </div>}
    {visualResult}
    {issues.length || gaps.length ? <ul className={styles.criticList} aria-label="发前检查结果">
      {gaps.map(gap => <li key={gap.id}>
        <div><strong>第 {gap.slideNumber} 页 · {gap.label}</strong></div>
        {gap.blocked && <span>{slides.some(page => page.id === gap.slideId && page.locked) ? '本页已锁定'
          : gap.blocked === 'source' ? '请核对原件' : '请核对对外联系方式'}</span>}
        {!gap.blocked && onFillGap && <button className={styles.button} type="button" onClick={() => onFillGap(gap)}
          disabled={busy || slides.some(page => page.id === gap.slideId && page.locked)} aria-label={`补充${gap.label}`}>去补充</button>}
      </li>)}
      {issues.map(issue => {
        const index = slides.findIndex(slide => slide.id === issue.slideId);
        const page = slides[index];
        return <li key={issue.id}>
          <div>
            <p className={styles.criticIssueMeta} data-severity={issue.severity}>
              {severityNames[issue.severity]} · {dimensionNames[issue.dimension]}{issue.origin === 'ai' && ' · AI'}
            </p>
            {page && <strong>第 {index + 1} 页 · {plainPitchText(page.title)}</strong>}
            <p>{issue.message}</p>
          </div>
          {issue.patch ? <button className={styles.button} type="button" disabled={busy || page?.locked}
            onClick={() => onPreview(issue)}>一键修复</button>
            : page && <button className={styles.button} type="button" disabled={busy} onClick={() => onJump(issue)}>
              {issue.field === 'notes' ? '去写讲稿' : '定位页面'}
            </button>}
        </li>;
      })}
    </ul> : <p role="status" className={styles.criticClear}>未发现明显硬伤</p>}
  </div>;
}
