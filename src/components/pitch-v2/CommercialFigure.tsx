import { useEffect, useRef, useState } from 'react';
import type { PitchBox, PitchMark } from '@/src/lib/pitch-v2/themes';
import styles from './pitch-v2.module.css';

type VectorMark = Extract<PitchMark, { kind: 'line' | 'text' | 'surface' | 'polygon' }>;

function linesFor(text: string, width: number, fontSize: number) {
  const chars = Array.from(text);
  const lines: string[] = [];
  let line = '';
  let length = 0;
  for (const char of chars) {
    const advance = fontSize * (/^[\x00-\xff]$/.test(char) ? .56 : .98);
    if (line && length + advance > width) {
      lines.push(line.trim());
      line = '';
      length = 0;
    }
    line += char;
    length += advance;
  }
  if (line) lines.push(line.trim());
  return lines;
}

export function CommercialFigure({ label, layout, tall = false }: {
  label: string;
  layout: (box: PitchBox) => VectorMark[];
  tall?: boolean;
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
    <svg viewBox={`0 0 ${box.w} ${box.h}`} role="img" aria-label={label}>
      {layout(box).map((mark, index) => {
        switch (mark.kind) {
          case 'line':
            return <line key={index} x1={mark.x1} x2={mark.x2} y1={mark.y1} y2={mark.y2} stroke={mark.color}
              strokeWidth={mark.thickness ?? .75} strokeDasharray={mark.dashed ? '4 3' : undefined} />;
          case 'surface':
            return mark.shape === 'circle'
              ? <ellipse key={index} cx={mark.box.x + mark.box.w / 2} cy={mark.box.y + mark.box.h / 2}
                rx={mark.box.w / 2} ry={mark.box.h / 2} fill={mark.color} />
              : <rect key={index} x={mark.box.x} y={mark.box.y} width={mark.box.w} height={mark.box.h} fill={mark.color} opacity={mark.opacity} />;
          case 'polygon':
            return <polygon key={index} points={mark.points.map(point => `${point.x},${point.y}`).join(' ')} fill={mark.color} />;
          case 'text': {
            const x = mark.box.x + (mark.align === 'right' ? mark.box.w : mark.align === 'center' ? mark.box.w / 2 : 0);
            const textAnchor = mark.align === 'right' ? 'end' : mark.align === 'center' ? 'middle' : 'start';
            return <text key={index} x={x} y={mark.box.y + mark.size} textAnchor={textAnchor} fill={mark.color}
              fontSize={mark.size} fontWeight={mark.bold ? 600 : 400}>{linesFor(mark.text, mark.box.w, mark.size).map((line, i) =>
                <tspan key={i} x={x} dy={i ? '1.12em' : undefined}>{line}</tspan>)}</text>;
          }
        }
      })}
    </svg>
  </div>;
}
