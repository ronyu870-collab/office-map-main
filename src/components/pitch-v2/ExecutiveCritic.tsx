import { Sparkles } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { deliveryAction, deliveryDimension, deliveryDimensions, deliveryScore, type PitchCriticResult } from '@/src/lib/pitch-v2/executive-critic';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import type { PitchGap } from '@/src/lib/pitch-v2/refine-gaps';
import styles from './pitch-v2.module.css';

type Issue = PitchCriticResult['issues'][number];

const severityNames: Record<Issue['severity'], string> = { blocker: '须核对', warning: '需留意', suggestion: '可优化' };
export function ExecutiveCritic({ review, onPreview, gaps = [], onFillGap, busy, slides, onJump, onReview, reviewing, visualActions, visualResult, onOptimize, faithful }: {
  review: PitchCriticResult;
  onPreview: (issue: Issue) => void;
  gaps?: PitchGap[];
  onFillGap?: (gap: PitchGap) => void;
  busy?: boolean;
  slides: readonly PitchSlide[];
  onJump: (issue: Issue) => void;
  onReview?: () => void;
  reviewing?: boolean;
  faithful?: boolean;
  onOptimize?: (slideId?: string) => void;
  visualActions?: ReactNode;
  visualResult?: ReactNode;
}) {
  const { issues, aiStatus } = review;
  const [filter, setFilter] = useState<keyof typeof deliveryDimensions>();
  const { score, groups } = deliveryScore(issues);
  const visible = issues.filter(issue => !filter || deliveryDimension(issue) === filter);
  const blockers = issues.filter(issue => issue.severity === 'blocker').length;
  const reviewStatus = reviewing ? '正在复核提案…' : aiStatus === 'unavailable' ? 'AI 暂不可用' : undefined;
  return <div className={styles.criticPanel}>
    <header className={styles.deliveryScore}>
      <div><strong>综合交付分</strong><p>{blockers ? `${blockers} 项须核对` : '发前检查'}</p></div>
      <strong>{score}<span> / 100</span></strong>
    </header>
    <div className={styles.deliveryGroups} aria-label="五维交付检查">
      {groups.map(group => <button key={group.key} type="button" aria-pressed={filter === group.key}
        onClick={() => setFilter(filter === group.key ? undefined : group.key)}>
        <span>{group.label}</span><strong data-risk={!!group.count}>{group.count ? `${group.count} 项` : '未发现问题'}</strong>
      </button>)}
    </div>
    {review.sourceChecked === false && <p className={styles.criticClear}>未提供可比对的原稿数值，已检查稿内口径。</p>}
    {(onReview && aiStatus !== 'withheld' || reviewStatus || visualActions) && <div className={styles.criticHeader}>
      {reviewStatus && <span role="status">{reviewStatus}</span>}
      {onReview && aiStatus !== 'withheld' && aiStatus !== 'complete' && <button type="button" className={styles.button}
        disabled={busy || reviewing} onClick={onReview}><Sparkles size={15} aria-hidden="true" />
        {aiStatus === 'unavailable' ? '重试 AI 复核' : 'AI 复核'}</button>}
      {visualActions}
      {!faithful && onOptimize && issues.some(issue => issue.repair) && <button type="button" className={styles.button}
        disabled={busy} onClick={() => onOptimize()}>优化全部排版</button>}
    </div>}
    {visualResult}
    {visible.length || (!filter && gaps.length) ? <ul className={styles.criticList} aria-label="发前检查结果">
      {!filter && gaps.map(gap => <li key={gap.id}>
        <div><strong>第 {gap.slideNumber} 页 · {gap.label}</strong></div>
        {gap.blocked && <span>{slides.some(page => page.id === gap.slideId && page.locked) ? '本页已锁定'
          : gap.blocked === 'source' ? '请核对原件' : '请核对对外联系方式'}</span>}
        {!gap.blocked && onFillGap && <button className={styles.button} type="button" onClick={() => onFillGap(gap)}
          disabled={busy || slides.some(page => page.id === gap.slideId && page.locked)} aria-label={`补充${gap.label}`}>去补充</button>}
      </li>)}
      {visible.map(issue => {
        const index = slides.findIndex(slide => slide.id === issue.slideId);
        const page = slides[index];
        const [action, suggestion] = deliveryAction(issue);
        const protectedSlide = faithful || page?.locked || page?.sourcePageIds?.length;
        return <li key={issue.id}>
          <div>
            <p className={styles.criticIssueMeta} data-severity={issue.severity}>
              {severityNames[issue.severity]} · {deliveryDimensions[deliveryDimension(issue)]}{issue.origin === 'ai' && ' · AI'}
            </p>
            {page && <button type="button" className={styles.issueJump} onClick={() => onJump(issue)} disabled={busy}>
              第 {index + 1} 页 · {plainPitchText(page.title)}
            </button>}
            <p>{issue.message}</p>
            {protectedSlide ? <p>已保护，保留原页。</p>
              : !issue.patch && !issue.repair && <p>{suggestion}</p>}
          </div>
          {!protectedSlide && issue.repair && onOptimize && page ? <button type="button" className={styles.button}
            disabled={busy} onClick={() => onOptimize(page.id)}>一键修复</button>
            : !protectedSlide && issue.patch ? <button className={styles.button} type="button" disabled={busy || page?.locked}
            onClick={() => onPreview(issue)}>一键修复</button>
            : page && <button className={styles.button} type="button" disabled={busy} onClick={() => onJump(issue)}>
              {protectedSlide ? '查看原页' : action}
            </button>}
        </li>;
      })}
    </ul> : <p role="status" className={styles.criticClear}>{filter ? '此维度未发现问题' : '未发现明显硬伤'}</p>}
  </div>;
}
