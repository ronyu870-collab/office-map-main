/* eslint-disable @next/next/no-img-element -- staged photos already have slide-specific crop geometry. */

import { boxStyle, displaySize, slideTextLayout } from '@/src/lib/pitch-v2/slide-style';
import { pitchMediaFallback } from '@/src/lib/pitch-v2/image-source';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { pitchPhotoPosition } from '@/src/lib/pitch-v2/photo-framing';
import { pitchTextRuns } from '@/src/lib/pitch-v2/emphasis';
import type { CSSProperties, ReactNode } from 'react';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { pitchAtelierShade, pitchCanvas, pitchHeroBrand, pitchHeroShade, pitchTypography } from '@/src/lib/pitch-v2/themes';
import styles from './presentation.module.css';

type Page = PresentationDeck['slides'][number];
const viewBox = `0 0 ${pitchCanvas.width} ${pitchCanvas.height}`;
const displayImage = /^(?:\/(?!\/)[a-z0-9/_-]+\.(?:webp|png|jpe?g|avif)|data:image\/(?:webp|png|jpeg);base64,[a-z0-9+/]+=*)$/i;
export { boxStyle };

function DisplayText({ value, accent }: { value: string; accent: string }) {
  return pitchTextRuns(value).map((run, index) => run.emphasis
    ? <strong key={index} style={{ color: accent, fontWeight: 700 }}>{run.text}</strong> : run.text);
}

export function SlideFrame({ page, thumbnail = false, fullWidth = false, children }: {
  page: Page; thumbnail?: boolean; fullWidth?: boolean; children?: ReactNode;
}) {
  const vars = { '--page-rule': page.palette.line, '--page-highlight': page.palette.soft, '--page-accent': page.palette.accent } as CSSProperties;
  return <article aria-label={page.title} className={styles.slide} aria-hidden={thumbnail || undefined} data-thumbnail={thumbnail || undefined}
    style={{ ...vars, ...(fullWidth && { width: '100%' }), background: page.palette.canvas, color: page.palette.ink, fontFamily: pitchTypography.fonts.web }}>
    {page.marks.map((mark, i) => {
      const box = 'box' in mark ? boxStyle(mark.box) : undefined;
      switch (mark.kind) {
        case 'text': {
          const { text, leading } = slideTextLayout(mark);
          return <div key={i} className={styles.slideText} style={{ ...box, color: mark.color, textAlign: mark.align,
            fontSize: displaySize(mark.size), lineHeight: leading, fontWeight: mark.bold ? 600 : 400, fontFamily: mark.serif ? pitchTypography.fonts.serifWeb : undefined,
          }}><DisplayText value={text} accent={mark.emphasisColor ?? page.palette.accent} /></div>;
        }
        case 'surface':
          return <div key={i} aria-hidden="true" className={styles.slideMark} style={{ ...box, background: mark.color,
            opacity: mark.opacity, outline: mark.stroke ? `1px solid ${mark.stroke}` : undefined, outlineOffset: -1, borderRadius: mark.shape === 'circle' ? '50%' : undefined }} />;
        case 'line':
          return <svg key={i} aria-hidden="true" className={styles.slideVector} viewBox={viewBox}>
            <line x1={mark.x1} y1={mark.y1} x2={mark.x2} y2={mark.y2} stroke={mark.color}
              strokeWidth={mark.thickness ?? .75} strokeDasharray={mark.dashed ? '4 3' : undefined} />
          </svg>;
        case 'polygon':
          return <svg key={i} aria-hidden="true" className={styles.slideVector} viewBox={viewBox}>
            <polygon points={mark.points.map(point => `${point.x},${point.y}`).join(' ')} fill={mark.color} />
          </svg>;
        case 'image': {
          const gradient = mark.shade && `linear-gradient(${mark.shadeDirection === 'horizontal' ? 'to right, ' : ''}
            ${(mark.shadeStops ?? (mark.shadeDirection === 'horizontal' ? pitchAtelierShade : pitchHeroShade)).map(([stop, alpha]) =>
              `${mark.shade}${Math.round(alpha * 255).toString(16).padStart(2, '0')} ${stop}%`).join(', ')})`;
          return <div key={i} className={styles.slideMark} style={{ ...box, background: mark.background }}>
            {(displayImage.test(mark.media.src) || isMediaImageUrl(mark.media.src)) && <img src={mark.media.src} alt={mark.media.alt} draggable={false} referrerPolicy="no-referrer"
              onError={event => {
                const fallback = pitchMediaFallback(mark.media);
                if (fallback && event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback;
              }}
              style={{ objectFit: mark.media.fit ?? 'cover', objectPosition: pitchPhotoPosition(mark.media),
                filter: mark.logo === 'outlined' ? `drop-shadow(0 0 ${displaySize(1)} ${pitchHeroBrand.ink})` : undefined }} />}
            {gradient && <div className={styles.slideShade} style={{ background: gradient }} />}
          </div>;
        }
        case 'table':
          return <div key={i} className={styles.slideMark} style={{ ...box, fontSize: displaySize(pitchTypography.table) }}>
            <table className={styles.slideTable}>
              <colgroup>{mark.columns.map((column, j) =>
                <col key={j} style={{ width: `${column.width / mark.box.w * 100}%` }} />)}</colgroup>
              {mark.showHeader !== false && <thead><tr style={{ height: displaySize(mark.rowHeight) }}>
                {mark.columns.map((column, j) => <th key={j} scope="col" data-numeric={column.numeric}><DisplayText value={column.label} accent={page.palette.accent} /></th>)}
              </tr></thead>}
              <tbody>{mark.rows.map((row, j) =>
                <tr key={j} style={{ height: displaySize(mark.rowHeight) }} data-highlight={mark.highlightRows?.includes(j)}>
                  {row.map((cell, k) => <td key={k} data-numeric={mark.columns[k]?.numeric}><DisplayText value={cell} accent={page.palette.accent} /></td>)}
                </tr>)}</tbody>
            </table>
          </div>;
      }
    })}
    {children}
  </article>;
}
