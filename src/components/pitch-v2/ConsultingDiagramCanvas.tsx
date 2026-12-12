import type { CSSProperties } from 'react';
import { diagramMeasureValue, type DiagramField, type layoutConsultingDiagram } from '@/src/lib/pitch-v2/consulting-diagram';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import type { ConsultingDiagramSlide } from '@/src/lib/pitch-v2/types';
import { InlineText } from './CanvasText';
import styles from './pitch-v2.module.css';

export function ConsultingDiagramCanvas({ slide, layout, onChange, language }: {
  slide: ConsultingDiagramSlide;
  layout: ReturnType<typeof layoutConsultingDiagram>;
  onChange: (slide: ConsultingDiagramSlide) => void;
  language?: PitchLanguage;
}) {
  const { nodes, focusIndex } = slide.diagram;
  const measure = slide.kind === 'funnel-stages' ? slide.diagram.measure : undefined;
  const { box, marks } = layout;
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);

  function fieldLabel(field: DiagramField) {
    if ('axis' in field) return field.axis === 'x' ? tr('横轴', 'Horizontal axis') : tr('纵轴', 'Vertical axis');
    const part = { heading: tr('标题', 'heading'), body: tr('说明', 'description'), period: tr('周期', 'period'), output: tr('交付与机制', 'output') }[field.field];
    return tr(`第 ${field.index + 1} 项${part}`, `Item ${field.index + 1} ${part}`);
  }

  function edit(field: DiagramField, value: string) {
    if (!value.trim()) return;
    if ('axis' in field) {
      if (slide.kind !== 'matrix-2x2' || value.length > 62) return;
      onChange({ ...slide, diagram: { ...slide.diagram, axes: { ...slide.diagram.axes, [field.axis]: value.replaceAll('\n', '') } } });
    } else {
      if (value.length > (field.field === 'heading' || field.field === 'period' ? 62 : field.field === 'output' ? 90 : slide.kind === 'pros-cons-split' ? 240 : 132)) return;
      const next = nodes.map((node, index) => index === field.index ? { ...node, [field.field]: value } : node);
      onChange({ ...slide, diagram: { ...slide.diagram, nodes: next } } as ConsultingDiagramSlide);
    }
  }

  function copy(value: string, field?: DiagramField) {
    if (!field || measure && 'field' in field && field.field === 'heading') return plainPitchText(value);
    return <InlineText label={fieldLabel(field)} value={value} onChange={text => edit(field, text)} />;
  }

  return <div className={styles.consultingDiagram} data-diagram={slide.kind}>
    <div className={styles.diagramArt} style={{ aspectRatio: `${box.w} / ${box.h}` }}>
      <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true" focusable="false">
        {marks.map((mark, index) => {
          if (mark.kind === 'line') return <line key={index} x1={mark.x1} y1={mark.y1} x2={mark.x2} y2={mark.y2} stroke={mark.color} strokeWidth={mark.thickness} />;
          if (mark.kind === 'polygon') return <polygon key={index} points={mark.points.map(({ x, y }) => `${x},${y}`).join(' ')} fill={mark.color} />;
          if (mark.kind !== 'surface') return null;
          const { x, y, w, h } = mark.box;
          return mark.shape === 'circle' ? <ellipse key={index} cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill={mark.color} />
            : <rect key={index} x={x} y={y} width={w} height={h} fill={mark.color} />;
        })}
      </svg>
      {marks.map((mark, index) => mark.kind === 'text' && <div key={index} className={styles.diagramMark}
        style={{
          left: `${(mark.box.x - box.x) / box.w * 100}%`, top: `${(mark.box.y - box.y) / box.h * 100}%`,
          width: `${mark.box.w / box.w * 100}%`, fontSize: `${mark.size / box.w * 100}cqw`,
          whiteSpace: 'pre-line', WebkitTextStroke: mark.outline ? `0.025em ${mark.outline}` : undefined, textAlign: mark.align, color: mark.color, fontWeight: mark.bold ? 600 : 400,
        }}>
        {copy(mark.text, mark.field)}
      </div>)}
    </div>
    <div className={styles.diagramCompact}>
      {slide.kind === 'matrix-2x2' && <p className={styles.diagramAxes}>
        {copy(slide.diagram.axes.y, { axis: 'y' })}<span aria-hidden="true"> / </span>{copy(slide.diagram.axes.x, { axis: 'x' })}
      </p>}
      {measure && <p className={styles.diagramMeasure}>{measure.label}</p>}
      <ol className={styles.diagramNodes}>
        {nodes.map((node, index) => <li key={index} data-focus={focusIndex === index || undefined}>
          <div className={styles.diagramNodeHeading}>
            {copy(node.heading, { index, field: 'heading' })}
            {measure && <span>{diagramMeasureValue(measure.values[index], measure.unit)}</span>}
          </div>
          {slide.kind === 'funnel-stages' && <div className={styles.diagramTaper} aria-hidden="true" style={{
            '--diagram-stage-width': measure ? `${measure.values[index] / measure.values[0] * 100}%` : `${100 - index * 17}%`,
          } as CSSProperties} />}
          {node.period && <div>{copy(node.period, { index, field: 'period' })}</div>}
          <div>{copy(node.body, { index, field: 'body' })}</div>
          {node.output && <strong>{copy(node.output, { index, field: 'output' })}</strong>}
          {measure && index > 0 && measure.values[index - 1] > 0 && <span>{tr('较上阶段', 'Stage conversion')} {Number((measure.values[index] / measure.values[index - 1] * 100).toFixed(1))}%</span>}
        </li>)}
      </ol>
    </div>
  </div>;
}
