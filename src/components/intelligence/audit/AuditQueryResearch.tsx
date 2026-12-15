'use client';

import * as React from 'react';
import { z } from 'zod';
import { researchTaskSchema, researchFormats } from '@/src/lib/intelligence/research/protocol';
import { resultViewSchema, type QueryResultView } from '@/src/lib/intelligence/query/presentation';
import { chartRequestSchema } from '@/src/lib/intelligence/query/chartSpec';
import { buildResultChart, renderChartSvg } from '@/src/lib/intelligence/query/charts';
import styles from './AuditQuery.module.css';

const sectionsSchema = z.array(z.object({ result: resultViewSchema, chart: chartRequestSchema.nullable() })).max(8);
const labels = { pdf: 'PDF', xlsx: 'Excel', docx: 'Word', pptx: 'PowerPoint' };
export function AuditQueryResearch({ result, renderResult }: {
  result: QueryResultView;
  renderResult: (result: QueryResultView) => React.ReactNode;
}) {
  const task = researchTaskSchema.safeParse(result.parameters.researchTask).data;
  const sections = sectionsSchema.safeParse(result.parameters.researchSections).data ?? [];
  const formats = z.array(z.enum(researchFormats)).safeParse(result.parameters.researchDeliverables).data ?? [];
  const [opened, setOpened] = React.useState<string[]>([]);
  if (!task) return null;
  return <section aria-label="研究工作集">
    <p>{task.spec.submarkets.join('、')} · {task.start.year}Q{task.start.quarter} 至 {task.end.year}Q{task.end.quarter}。</p>
    <p>{task.state === 'reviewed' ? '研究步骤已审查，来源和限制随各部分保留。' : '研究尚未完成。'}</p>
    {!!formats.length && <div aria-label="本条回答生成的研究文件">
      {formats.map(format => <p key={format}>{labels[format]} 研究文件已准备</p>)}
    </div>}
    {sections.map(section => {
      const step = task.steps.find(s => s.resultId === section.result.resultId);
      const expanded = opened.includes(section.result.resultId);
      let svg: string | null = null;
      if (expanded && section.chart) { try { svg = renderChartSvg(buildResultChart(section.result, section.chart)); } catch { /* Complete table remains available. */ } }
      return <details key={section.result.resultId} onToggle={event => {
        const open = event.currentTarget.open;
        setOpened(previous => open ? [...new Set([...previous, section.result.resultId])] : previous.filter(id => id !== section.result.resultId));
      }}>
        <summary>{step?.title ?? '正式研究结果'}</summary>
        {expanded && <>
          {svg && <div role="img" aria-label={`${step?.title ?? '研究结果'}图表`} className={styles.tableScroll} dangerouslySetInnerHTML={{ __html: svg }} />}
          {renderResult(section.result)}
        </>}
      </details>;
    })}
  </section>;
}
