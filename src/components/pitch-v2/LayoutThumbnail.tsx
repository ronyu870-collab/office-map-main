import { memo, useId } from 'react';
import { MediaLibraryImage } from '@/src/components/ui/MediaLibraryImage';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import type { PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { isAdvancedChart, layoutChartGraphic } from '@/src/lib/pitch-v2/commercial-graphics';
import { pitchMediaCatalog } from '@/src/lib/pitch-v2/media-catalog';
import { pitchPhotoPosition } from '@/src/lib/pitch-v2/photo-framing';
import { layoutPitchPage, pitchAtelierShade, pitchCanvas, pitchHeroShade } from '@/src/lib/pitch-v2/themes';
import type { PitchSlide, PitchThemeId } from '@/src/lib/pitch-v2/types';
import styles from './pitch-v2.module.css';

const localArt = new Set(pitchMediaCatalog.map(({ src }) => src));

export const LayoutThumbnail = memo(function LayoutThumbnail({ slide, themeId, language }: {
  slide: PitchSlide; themeId: PitchThemeId; language?: PitchLanguage;
}) {
  const thumbnailId = useId();
  const preview = slide.kind === 'renewal-relocation' && slide.plans.every(plan => plan.occupancy === null)
    ? { ...slide, plans: [
      { ...slide.plans[0], occupancy: 900, fitOut: 220, disruption: 0, incentives: 80 },
      { ...slide.plans[1], occupancy: 620, fitOut: 370, disruption: 45, incentives: 150 },
    ] } as typeof slide : slide;
  const page = layoutPitchPage({ title: preview.title, themeId, language, slides: [preview] }, preview, 0);
  const { palette } = page;
  const marks = page.marks.flatMap(mark => mark.kind === 'chart' && isAdvancedChart(mark.chart)
    ? layoutChartGraphic(mark.chart, mark.box, page, mark.showLegend) : [mark]);
  return <svg className={styles.layoutThumbnail} viewBox={`0 0 ${pitchCanvas.width} ${pitchCanvas.height}`} aria-hidden="true" focusable="false">
    <rect width={pitchCanvas.width} height={pitchCanvas.height} fill={palette.canvas} />
    {marks.map((mark, i) => {
      if (mark.kind === 'line') return <path key={i} d={`M ${mark.x1} ${mark.y1} L ${mark.x2} ${mark.y2}`} stroke={mark.color}
        strokeWidth={mark.thickness && mark.thickness > 1 ? 6 : 4} strokeDasharray={mark.dashed ? '8 6' : undefined} />;
      if (mark.kind === 'polygon') return <polygon key={i} points={mark.points.map(({ x, y }) => `${x},${y}`).join(' ')} fill={mark.color} />;
      const { x, y, w, h } = mark.box;
      if (mark.kind === 'surface') return mark.shape === 'circle'
        ? <circle key={i} cx={x + w / 2} cy={y + h / 2} r={Math.max(6, w / 2)} fill={mark.color} fillOpacity={mark.opacity} stroke={mark.stroke} strokeWidth={3} />
        : <rect key={i} x={x} y={y} width={w} height={h} fill={mark.color} opacity={mark.opacity} />;
      if (mark.kind === 'text') {
        const row = Math.max(4, mark.size * .34);
        const length = Math.min(w, Math.max(10, Array.from(mark.text).length * mark.size * .68));
        const left = mark.align === 'right' ? x + w - length : mark.align === 'center' ? x + (w - length) / 2 : x;
        return <rect key={i} x={left} y={y + Math.min(h / 2, 12)} width={length} height={row} fill={mark.color} opacity={mark.bold ? .85 : .47} />;
      }
      if (mark.kind === 'image' && !mark.logo && (isMediaImageUrl(mark.media.src) || localArt.has(mark.media.src))) {
        const { src, fallbackSrc, fit } = mark.media;
        const shadeId = `${thumbnailId}-${i}`;
        const horizontal = mark.shadeDirection === 'horizontal';
        const stops = mark.shadeStops ?? (horizontal ? pitchAtelierShade : pitchHeroShade);
        return <g key={i}>
          <rect x={x} y={y} width={w} height={h} fill={mark.background ?? page.highlightSoft} />
          <foreignObject x={x} y={y} width={w} height={h}>
            <MediaLibraryImage src={src} fallbackSrc={fallbackSrc && localArt.has(fallbackSrc) ? fallbackSrc : '/pitch-studio/cover-architectural-facade.webp'}
              alt="" width={Math.ceil(w)} height={Math.ceil(h)} loading="lazy" referrerPolicy="no-referrer"
              style={{ display: 'block', width: '100%', height: '100%', objectFit: fit ?? 'cover', objectPosition: pitchPhotoPosition(mark.media) }} />
          </foreignObject>
          {mark.shade && <>
            <defs><linearGradient id={shadeId} x2={horizontal ? '100%' : '0%'} y2={horizontal ? '0%' : '100%'}>
              {stops.map(([offset, opacity]) => <stop key={offset} offset={`${offset}%`} stopColor={mark.shade} stopOpacity={opacity} />)}
            </linearGradient></defs>
            <rect x={x} y={y} width={w} height={h} fill={`url(#${shadeId})`} />
          </>}
        </g>;
      }
      if (mark.kind === 'image') return <g key={i}>
        <rect x={x} y={y} width={w} height={h} fill={page.highlightSoft} />
        <path d={`M${x+w*.14},${y+h*.83} L${x+w*.38},${y+h*.44} L${x+w*.53},${y+h*.67}
          L${x+w*.71},${y+h*.34} L${x+w*.86},${y+h*.83} Z`} fill="none" stroke={palette.accent} strokeWidth={5} opacity={.58} />
      </g>;
      if (mark.kind === 'table') return <g key={i}>
        {mark.rows.slice(0, 6).map((_, row) => <path key={row} d={`M${x},${y + row * mark.rowHeight} h${w}`} stroke={palette.secondary} strokeWidth={5} opacity={.5} />)}
      </g>;
      const values = mark.chart.series[0].values;
      const low = Math.min(0, ...values);
      const high = Math.max(1, ...values);
      const step = w / values.length;
      const py = (value: number) => y + h * (.91 - (value - low) / (high - low) * .78);
      return mark.chart.type === 'line'
        ? <polyline key={i} points={values.map((value, index) => `${x + (index + .5) * step},${py(value)}`).join(' ')}
          fill="none" stroke={palette.accent} strokeWidth={9} />
        : <g key={i}>{values.map((value, index) => <rect key={index} x={x + (index + .23) * step} width={step * .54}
          y={Math.min(py(value), py(0))} height={Math.max(5, Math.abs(py(value) - py(0)))} fill={palette.accent} opacity={.7} />)}</g>;
    })}
  </svg>;
});
