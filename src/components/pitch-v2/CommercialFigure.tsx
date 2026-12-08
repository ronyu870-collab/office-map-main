import { useEffect, useRef, useState } from 'react';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import { estimatePitchTextWidth, wrapPitchTextRuns } from '@/src/lib/pitch-v2/text-layout';
import type { PitchBox, PitchMark } from '@/src/lib/pitch-v2/themes';
import styles from './pitch-v2.module.css';

type VectorMark = Extract<PitchMark, { kind: 'line' | 'text' | 'surface' | 'polygon' }>;

export function CommercialFigure({ label, layout, accent, tall = false }: {
  label: string;
  layout: (box: PitchBox) => VectorMark[];
  tall?: boolean;
  accent: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ x: 0, y: 0, w: 540, h: 315 });
  useEffect(() => {
    const node = frame.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setBox({ x: 0, y: 0, w: width, h: height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return <div className={styles.commercialFigure} ref={frame} data-tall={tall}>
    <svg viewBox={`0 0 ${box.w} ${box.h}`} role="img" aria-label={plainPitchText(label)}>
      {layout(box).map((mark, index) => {
        switch (mark.kind) {
          case 'line':
            return <line key={index} x1={mark.x1} x2={mark.x2} y1={mark.y1} y2={mark.y2} stroke={mark.color}
              strokeWidth={mark.thickness ?? .75} strokeDasharray={mark.dashed ? '4 3' : undefined} />;
          case 'surface':
            return mark.shape === 'circle'
              ? <ellipse key={index} cx={mark.box.x + mark.box.w / 2} cy={mark.box.y + mark.box.h / 2}
                rx={mark.box.w / 2} ry={mark.box.h / 2} fill={mark.color} fillOpacity={mark.opacity} stroke={mark.stroke} strokeWidth={.75} />
              : <rect key={index} x={mark.box.x} y={mark.box.y} width={mark.box.w} height={mark.box.h} fill={mark.color} opacity={mark.opacity} />;
          case 'polygon':
            return <polygon key={index} points={mark.points.map(point => `${point.x},${point.y}`).join(' ')} fill={mark.color} />;
          case 'text': {
            const x = mark.box.x + (mark.align === 'right' ? mark.box.w : mark.align === 'center' ? mark.box.w / 2 : 0);
            const textAnchor = mark.align === 'right' ? 'end' : mark.align === 'center' ? 'middle' : 'start';
            return <text key={index} x={x} y={mark.box.y + mark.size} textAnchor={textAnchor} fill={mark.color}
              fontSize={mark.size} fontWeight={mark.bold ? 600 : 400}>
              {wrapPitchTextRuns(mark.text, mark.box.w, text => estimatePitchTextWidth(text, mark.size)).map((line, i) =>
                <tspan key={i} x={x} y={mark.box.y + mark.size * (1 + 1.12 * i)}>{line.map((run, j) =>
                  run.emphasis ? <tspan key={j} fill={mark.emphasisColor ?? accent} fontWeight={700}>{run.text}</tspan> : run.text)}</tspan>)}
            </text>;
          }
        }
      })}
    </svg>
  </div>;
}
