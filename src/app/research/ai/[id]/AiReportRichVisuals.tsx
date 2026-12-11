import { useId, useState } from 'react';
import { ColliersAiChart } from '@/src/features/colliers-ai/client/ColliersAiChart';
import { downloadEvidenceChartPng } from '@/src/features/colliers-ai/client/api';
import { EvidenceDownload, evidenceExportError } from '@/src/features/colliers-ai/client/EvidenceDownload';
import { BrochureMatrixTable, RESULT_TABLE_PAGE_SIZE, ResultTable } from '@/src/features/colliers-ai/client/MessageContent';
import { formatToolCell, formatUnitLabel } from '@/src/features/colliers-ai/client/types';
import { ResearchDataTable } from './ResearchFigure';
import workspace from '@/src/features/colliers-ai/client/workspace.module.css';
import type { AiReportRichVisual } from '@/src/lib/research-studio/aiReportTypes';
import styles from './aiReport.module.css';

export function AiReportRichVisuals({ conversationId, visuals }: { conversationId: string; visuals: AiReportRichVisual[] }) {
  const [selected, setSelected] = useState<string>();
  const groupId = useId();
  const preferred = visuals.findLast(item => item.matrix || item.toolName === 'compare_buildings')
    ?? visuals.findLast(item => item.chart || item.charts?.length) ?? visuals.at(-1);
  const active = visuals.find(item => item.id === selected) ?? preferred;
  return <div className={styles.richVisuals}>
    <div className={styles.visualHeader}><h2>图表与数据明细</h2></div>
    {visuals.length > 1 && <div className={styles.tabs} role="tablist" aria-label="研报数据视图">
      {visuals.map((item, index) => {
        const id = `${groupId}-${index}`;
        const repeated = visuals.some(other => other.id !== item.id && other.label === item.label);
        return <button key={item.id} id={`${id}-tab`} type="button" role="tab" aria-selected={item === active}
          aria-controls={`${id}-panel`} onClick={() => setSelected(item.id)}>
          {item.label}{repeated && `（第 ${item.turnIndex + 1} 轮 · ${index + 1}）`}
        </button>;
      })}
    </div>}
    {active && visuals.map((item, index) => {
      const id = `${groupId}-${index}`;
      const visible = item === active;
      const { chart, charts, table, matrix, label, exportReference } = item;
      const primaryChart = chart ?? charts?.[0];
      const printAllRows = !!exportReference && !!table && table.rows.length > RESULT_TABLE_PAGE_SIZE;
      return <div key={item.id} id={`${id}-panel`} hidden={!visible} className={styles.richPanel}
        role={visuals.length > 1 ? 'tabpanel' : undefined} aria-labelledby={visuals.length > 1 ? `${id}-tab` : undefined}>
        <div className={exportReference ? styles.richContent : `${styles.richContent} ${styles.screenOnly}`}>
          {matrix && <div className={workspace.printableResult}><BrochureMatrixTable matrix={matrix} title={label} /></div>}
          {primaryChart && <ColliersAiChart chart={primaryChart} charts={charts} visible={visible}
            onDownloadPng={exportReference && (async (chartIndex, signal) => {
              try {
                await downloadEvidenceChartPng(conversationId, exportReference, chartIndex, signal, true);
              } catch (error) {
                if (!signal.aborted) throw new Error(evidenceExportError(error));
              }
            })} />}
          {!!table?.rows.length && <div className={printAllRows ? styles.screenOnly : workspace.printableResult}>
            <ResultTable table={table} title={label} />
          </div>}
          {printAllRows && <div hidden className={styles.printOnly}>
            <ResearchDataTable table={{
              title: label,
              columns: table.columns.map(({ key, label, unit }) => ({ key, label: unit ? `${label}（${formatUnitLabel(unit)}）` : label })),
              rows: table.rows.map(({ entityId, cells }) => ({
                id: entityId,
                cells: Object.fromEntries(table.columns.map(({ key, unit }) => [key, formatToolCell(cells[key], unit)])),
              })),
            }} />
          </div>}
          {exportReference && <div className={styles.screenOnly}>
            <EvidenceDownload conversationId={conversationId} reference={exportReference} clientExportable={item.clientExportable} disabled={false} fromResearchReport />
          </div>}
          {!!item.limitations?.length && <details className={styles.richMethod}>
            <summary>查看口径</summary>
            {item.limitations.map(line => <p key={line}>{line}</p>)}
          </details>}
        </div>
        {!exportReference && <p hidden className={styles.printOnly}>依据当前导出权限仅限屏幕查阅，不随打印或 PDF 输出</p>}
      </div>;
    })}
  </div>;
}
