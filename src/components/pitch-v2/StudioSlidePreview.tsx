import { ZoomIn, ZoomOut } from 'lucide-react';
import { useState } from 'react';
import { plainPitchText } from '@/src/lib/pitch-v2/emphasis';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { pitchCopy, type PitchLanguage } from '@/src/lib/pitch-v2/locale';
import { normalizePitchSlideSource } from '@/src/lib/pitch-v2/provenance';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import { SlideFrame } from './SlideFrame';
import ui from './studio.module.css';

type Page = PresentationDeck['slides'][number];
type Entry = { label: string; value: string };

function ReadingCard({ title, entries }: { title?: string; entries: Entry[] }) {
  const visible = entries.filter(entry => entry.value.trim());
  if (!title && !visible.length) return null;
  return <section className={ui.readingCard}>
    {title && <h3>{title}</h3>}
    {visible.length > 0 && <dl>{visible.map(({ label, value }, index) => (
      <div key={index}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>
    ))}</dl>}
  </section>;
}

function CardReading({ page, slide: original, language, enlarged }: {
  page: Page; slide: PitchSlide; language?: PitchLanguage; enlarged: boolean;
}) {
  const slide = normalizePitchSlideSource(original, language);
  const title = plainPitchText(slide.title);
  const seen = new Set([title.replace(/\s+/g, ' ').trim()]);
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  return <article className={ui.cardReading} aria-label={title} data-pitch-card-reading data-enlarged={enlarged}>
    <h2>{title}</h2>
    {slide.kind === 'comparison' ? <>
      {slide.subtitle && <p>{plainPitchText(slide.subtitle)}</p>}
      {slide.options.map((option, index) => <ReadingCard key={index} title={plainPitchText(option.name)} entries={[
        ...(option.recommended ? [{ label: tr('建议', 'Recommendation'), value: tr('首选', 'Preferred') }] : []),
        ...(slide.variant === 'score-cards' && option.score !== undefined ? [{ label: tr('评分', 'Score'), value: String(option.score) }] : []),
        ...slide.columns.map(({ key, label }) => ({ label: plainPitchText(label), value: plainPitchText(String(option.values[key] ?? '—')) })),
      ]} />)}
      {slide.sourceNote && <p>{plainPitchText(slide.sourceNote)}</p>}
    </> : page.marks.map((mark, index) => {
      if (mark.kind === 'table') {
        return <div key={index} className={ui.readingRows}>{mark.rows.map((row, rowIndex) => (
          <ReadingCard key={rowIndex} title={plainPitchText(row[0] ?? '')} entries={row.slice(1).map((value, colIndex) => ({
            label: plainPitchText(mark.columns[colIndex + 1]?.label ?? ''), value: plainPitchText(value),
          }))} />
        ))}</div>;
      }
      if (mark.kind !== 'text') return null;
      const text = plainPitchText(mark.text).trim();
      const key = text.replace(/\s+/g, ' ');
      if (!key || seen.has(key)) return null;
      seen.add(key);
      return <p key={index}>{text}</p>;
    })}
  </article>;
}

export function StudioSlidePreview({ page, slide, language, editing = false, onEditChange }: {
  page: Page; slide: PitchSlide; language?: PitchLanguage; editing?: boolean; onEditChange?: (editing: boolean) => void;
}) {
  const [view, setView] = useState<'slide' | 'reading'>('slide');
  const [enlarged, setEnlarged] = useState(false);
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);

  function showView(next: 'slide' | 'reading') {
    setView(next);
    onEditChange?.(false);
  }

  return <div className={ui.mobilePreview}>
    <div className={ui.previewBar}>
      <div className={ui.previewModes} role="group" aria-label={tr('预览方式', 'Preview mode')}>
        <button type="button" aria-pressed={!editing && view === 'slide'} onClick={() => showView('slide')}>{tr('幻灯片', 'Slide')}</button>
        <button type="button" aria-pressed={!editing && view === 'reading'} onClick={() => showView('reading')}>{tr('卡片阅读', 'Reading view')}</button>
      </div>
      {onEditChange && <button type="button" className={ui.previewAction} aria-expanded={editing} onClick={() => onEditChange(!editing)}>
        {editing ? tr('收起编辑', 'Close editor') : tr('编辑本页', 'Edit slide')}
      </button>}
    </div>
    {!editing && (view === 'slide' ? <SlideFrame page={page} fullWidth /> : <>
      <button className={ui.readingZoom} type="button" aria-pressed={enlarged} onClick={() => setEnlarged(value => !value)}>
        {enlarged ? <ZoomOut size={16} aria-hidden="true" /> : <ZoomIn size={16} aria-hidden="true" />}
        {enlarged ? tr('还原字号', 'Reset text size') : tr('放大阅读', 'Enlarge text')}
      </button>
      <CardReading page={page} slide={slide} language={language} enlarged={enlarged} />
    </>)}
  </div>;
}
