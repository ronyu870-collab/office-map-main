import { useMemo } from 'react';
import { reconcilePitchAttachments } from '@/src/lib/pitch-v2/attachment-facts';
import { pitchGroundingTables } from '@/src/lib/pitch-v2/chart-grounding';
import { commercialTableCharts, kpiTable, waterfallTable, weightedMatrix } from '@/src/lib/pitch-v2/commercial-table';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import styles from './workbench.module.css';

const chartLabels = { bar: '分组柱图', line: '趋势折线', area: '面积图', donut: '占比环图', combo: '双轴趋势',
  'horizontal-bar': '水平排名', 'stacked-bar': '堆积柱图', radar: '能力雷达', bubble: '气泡定位', scatter: '散点定位', waterfall: '瀑布桥接' };
function tableLabel(table: ReturnType<typeof pitchGroundingTables>[number]) {
  if (weightedMatrix(table)) return '加权评分矩阵';
  if (waterfallTable(table, table.section ?? '')?.chart) return '财务瀑布图';
  if (kpiTable(table)) return '核心指标速览';
  const chart = commercialTableCharts(table, table.section ?? '')[0];
  return chart ? chartLabels[chart.type] : '数据对照表';
}

export function BriefSourceReview({ prompt, attachments }: { prompt: string; attachments: PitchDraftContent['attachments'] }) {
  const result = useMemo(() => {
    const materials = (attachments ?? []).flatMap(file => file.text ? [{ name: file.name, text: file.text, updatedAt: file.updatedAt }] : []);
    const merged = reconcilePitchAttachments(prompt, materials);
    const tables = pitchGroundingTables([merged.prompt, ...merged.materials.map(file => file.text)]);
    return { tables, merged };
  }, [prompt, attachments]);
  if (!attachments?.length && !result.tables.length) return null;
  return <aside className={styles.sourcePool} aria-label="资料解析结果">
    <h2>资料解析池</h2>
    {attachments?.map(file => <div className={styles.poolRow} key={file.id}><strong>{file.name}</strong>
      <span>{file.photo ? '客户实拍 · 优先配图' : '正文已读取'}</span></div>)}
    {result.tables.length > 0 && <><h3>数据与图表去向</h3>{result.tables.map((table, i) =>
      <div className={styles.poolRow} key={i}><strong>{table.section || table.headers.join(' · ')}</strong>
        <span>{table.rows.length} 行 · {tableLabel(table)}</span></div>)}</>}
    {result.merged.facts.length > 0 && <details><summary>查看数据账本 · {result.merged.facts.length} 项</summary>
      <ul>{result.merged.facts.map((fact, i) => <li key={i}>{[fact.subject, fact.label, fact.value].filter(Boolean).join(' · ')}</li>)}</ul>
    </details>}
    {result.merged.notes.map(note => <p key={note}>{note}</p>)}
  </aside>;
}
