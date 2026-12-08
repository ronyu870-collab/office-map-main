import type { CriticIssue } from '@/src/lib/pitch-v2/executive-critic';
import styles from './pitch-v2.module.css';

export function ExecutiveCritic({ issues, onApply }: { issues: CriticIssue[]; onApply: (issue: CriticIssue) => void }) {
  return issues.length ? <ul className={styles.criticList} aria-label="发前检查结果">
    {issues.map(issue => <li key={issue.id}>
      <span>{issue.message}</span>
      <button className={styles.button} type="button" onClick={() => onApply(issue)}>一键修补</button>
    </li>)}
  </ul> : <p role="status" className={styles.criticClear}>未发现明显硬伤</p>;
}
