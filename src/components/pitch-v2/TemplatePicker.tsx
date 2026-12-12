import { Check, ChevronDown, PanelsTopLeft } from 'lucide-react';
import Image from 'next/image';
import { pitchThemes } from '@/src/lib/pitch-v2/themes';
import type { PitchThemeId } from '@/src/lib/pitch-v2/types';
import { themeNames } from './labels';
import styles from './workbench.module.css';

export const defaultStudioTheme: PitchThemeId = 'colliers-official';
const featuredThemes = [defaultStudioTheme, 'warm-atelier', 'pine-editorial', 'obsidian-bronze', 'swiss-slate'] as const;
const otherThemes = (Object.keys(themeNames) as PitchThemeId[]).filter(theme => !featuredThemes.some(id => id === theme));

export function TemplatePageImage({ theme, page, alt = '', sizes = '320px', eager = false }: {
  theme: PitchThemeId;
  page: 'cover' | 'body';
  alt?: string;
  sizes?: string;
  eager?: boolean;
}) {
  return <Image src={`/pitch-studio/template-previews/${theme}-${page}.webp`}
    width={1440} height={810} alt={alt} sizes={sizes} loading={eager ? 'eager' : 'lazy'} unoptimized />;
}

export function TemplatePicker({ theme, disabled, onChange }: {
  theme: PitchThemeId;
  disabled: boolean;
  onChange: (theme: PitchThemeId) => void;
}) {
  function option(id: PitchThemeId) {
    const selected = id === theme;
    const palette = pitchThemes[id];
    return <button key={id} type="button" aria-pressed={selected} disabled={disabled} className={styles.templateOption}
      onClick={() => onChange(id)}>
      <span className={styles.templateMiniature} aria-hidden="true">
        <TemplatePageImage theme={id} page="cover" />

      </span>
      <span aria-hidden="true" className={styles.templateSwatches}>
        {[palette.soft, palette.darkSurface, palette.accent].map(color => <i key={color} style={{ background: color }} />)}
      </span>
      <span className={styles.templateOptionTitle}>{themeNames[id]}
        {selected && <Check size={15} aria-hidden="true" />}
      </span>
    </button>;
  }

  return <details className={styles.choicePanel}>
    <summary>
      <span><PanelsTopLeft size={17} aria-hidden="true" />预览与更换模板</span>
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    <div className={styles.choiceBody}>
      <div className={styles.templateChoiceGrid} role="group" aria-label="模板">
        {featuredThemes.map(option)}
      </div>
      <details className={styles.moreTemplates} open={otherThemes.includes(theme) || undefined}>
        <summary>更多模板</summary>
        <div className={styles.templateChoiceGrid} role="group" aria-label="更多模板">
          {otherThemes.map(option)}
        </div>
      </details>
      <div className={styles.templateDetail} aria-label={`${themeNames[theme]}模板预览`}>
        <figure><TemplatePageImage theme={theme} page="cover" alt={`${themeNames[theme]}摄影封面`} sizes="(max-width: 680px) 90vw, 45vw" />
          <figcaption>封面</figcaption>
        </figure>
        <figure><TemplatePageImage theme={theme} page="body" alt={`${themeNames[theme]}正文对比表`} sizes="(max-width: 680px) 90vw, 45vw" />
          <figcaption>正文 · 对比表</figcaption>
        </figure>
      </div>
    </div>
  </details>;
}
