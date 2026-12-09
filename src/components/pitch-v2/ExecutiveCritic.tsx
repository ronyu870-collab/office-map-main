import type { CriticIssue } from '@/src/lib/pitch-v2/executive-critic';
import type { PitchGap } from '@/src/lib/pitch-v2/refine-gaps';
import styles from './pitch-v2.module.css';

export function ExecutiveCritic({ issues, onApply, gaps = [], onFillGap, busy }: {
  issues: CriticIssue[];
  onApply: (issue: CriticIssue) => void;
  gaps?: PitchGap[];
  onFillGap?: (gap: PitchGap) => void;
  busy?: boolean;
}) {
  return issues.length || gaps.length ? <ul className={styles.criticList} aria-label="发前检查结果">
    {gaps.map(gap => <li key={gap.id}>
      <span>第 {gap.slideNumber} 页 · {gap.label}</span>
      {gap.blocked ? <span>{gap.blocked === 'source' ? '请核对原件' : '请核对对外联系方式'}</span> : onFillGap &&
        <button className={styles.button} type="button" onClick={() => onFillGap(gap)}
        aria-label={`补充${gap.label}`}>去补充</button>}
    </li>)}
    {issues.map(issue => <li key={issue.id}>
      <span>{issue.message}</span>
      <button className={styles.button} type="button" disabled={busy} onClick={() => onApply(issue)}>一键修补</button>
    </li>)}
  </ul> : <p role="status" className={styles.criticClear}>未发现明显硬伤</p>;
}
