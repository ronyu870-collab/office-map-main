import type { LeaseExpiryCount, LeaseExpirySummary } from './types';
import styles from './workspace.module.css';

const areaFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const topGroups = (groups: LeaseExpiryCount[]) => groups.slice(0, 3).map(({ label, count }) => `${label} ${count} 条`).join(' · ');

export function LeaseExpirySummaryCard({ summary, onAskFollowUp }: {
  summary: LeaseExpirySummary;
  onAskFollowUp?: (question: string) => void;
}) {
  const { total, truncated, disclosedAreaSqm, peakMonth, submarkets, industries, priorityCount, followUps } = summary;
  if (total < 3) return <section className={styles.expirySummary} aria-label="租约到期聚合">
    <h3>到期线索{truncated ? '样本' : ''} {total} 条</h3>
    <p>样本较少，仅显示数量。</p>
  </section>;
  return <section className={styles.expirySummary} aria-label="租约到期聚合">
    <h3>租约到期聚合{truncated && `（前 ${total} 条样本）`}</h3>
    <dl className={styles.expiryMetrics}>
      <div><dt>{truncated ? '样本线索' : '获权线索'}</dt><dd>{total} 条</dd></div>
      {disclosedAreaSqm !== null && <div><dt>{truncated ? '样本已披露面积' : '已披露面积'}</dt><dd>{areaFormat.format(disclosedAreaSqm)} ㎡</dd></div>}
      {priorityCount !== null && <div><dt>面积 ≥1,000 ㎡</dt><dd>{priorityCount} 条</dd></div>}
    </dl>
    {truncated && <p className={styles.muted}>下方分布与高峰按预计到期先后选取的前 {total} 条样本计算。</p>}
    <dl className={styles.expiryHighlights}>
      {peakMonth && <div><dt>预计到期高峰</dt><dd>{peakMonth.label} · {peakMonth.count} 条</dd></div>}
      {submarkets.length > 0 && <div><dt>重点片区</dt><dd>{topGroups(submarkets)}</dd></div>}
      {industries.length > 0 && <div><dt>重点行业</dt><dd>{topGroups(industries)}</dd></div>}
    </dl>
    <div className={styles.followUps} role="group" aria-label="脱敏跟进建议">
      {followUps.map(({ label, question }) => <button key={label} type="button" disabled={!onAskFollowUp}
        onClick={() => onAskFollowUp?.(question)}>{label}</button>)}
    </div>
  </section>;
}
