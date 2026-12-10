import { plainPitchText } from './emphasis';
import { pitchCopy, type PitchLanguage } from './locale';
import type { PitchSlide } from './types';

const scaffolding = new Set<PitchSlide['kind']>(['cover', 'agenda', 'chapter-divider', 'closing-contact']);
const readable = (text: string | number | undefined) => plainPitchText(String(text ?? '')).trim();

export function isDocumentBodyPage(slide: PitchSlide) {
  return !scaffolding.has(slide.kind);
}

function readComparison(slide: Extract<PitchSlide, { kind: 'comparison' }>, language?: PitchLanguage) {
  const sep = language === 'en' ? ': ' : '：';
  const pause = language === 'en' ? '; ' : '，';
  const end = language === 'en' ? '.' : '。';
  return slide.options.map(option => {
    const facts = slide.columns.flatMap(({ label, key }) => {
      const value = readable(option.values[key]);
      return value && !/^[—–-]+$/.test(value) ? [readable(label) + sep + value] : [];
    });
    return facts.length ? readable(option.name) + sep + facts.join(pause) + end : '';
  }).filter(Boolean).join('\n');
}

export function documentSourceNotes(pages: readonly PitchSlide[]) {
  return pages.map(page => [readable(page.title), readable(page.speakerNotes ?? page.subtitle)].filter(Boolean).join('\n'))
    .join('\n\n');
}

function splitDocumentNotes(raw: string, basis: string, fullWording: string) {
  const heading = `\n\n${fullWording}\n\n`;
  // Locate the explicit authored block before the fitting appendix, even if the original mentions the heading.
  for (let at = raw.lastIndexOf(basis); at >= 0; at = at ? raw.lastIndexOf(basis, at - 1) : -1) {
    if (at && raw.slice(at - 2, at) !== '\n\n') continue;
    const after = raw.slice(at + basis.length);
    if (!after || after.startsWith(heading)) return { talk: raw.slice(0, at).trim(), supplement: after.trim() };
  }
  return { talk: raw, supplement: '' };
}

export function withDocumentSpeakerNotes(slides: PitchSlide[], authored: readonly PitchSlide[],
  sectionTitles: ReadonlyMap<string, string>, language?: PitchLanguage) {
  const originals = new Map(authored.map(slide => [slide.id, slide]));
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  return slides.map((slide, index) => {
    if (!isDocumentBodyPage(slide)) return slide;
    const group = slide.sourcePageIds?.flatMap(id => originals.get(id) ?? []);
    if (group?.length) {
      const basis = documentSourceNotes(group);
      const { talk, supplement } = splitDocumentNotes(readable(slide.speakerNotes), basis, tr('完整表述', 'Full wording'));
      return { ...slide, speakerNotes: [talk && tr('口播', 'Talk track') + '\n' + talk,
        tr('原稿依据', 'Source material') + '\n' + basis, supplement].filter(Boolean).join('\n\n') };
    }
    const original = originals.get(slide.id);
    const raw = readable(slide.speakerNotes);
    const originalNotes = readable(original?.speakerNotes);
    if (!original || !raw || /^(?:To translate from Chinese source|待翻译)[。.]?$/i.test(raw)) return slide;
    const chapter = readable(sectionTitles.get(slide.id) ?? original.title);
    const isTranslated = language === 'en' && !/\p{Script=Han}/u.test(raw) && /\p{Script=Han}/u.test(originalNotes);
    const title = isTranslated ? readable(slide.title) : chapter;
    const source = isTranslated ? raw : originalNotes || raw;
    const narration = raw.endsWith(source) ? raw.slice(0, -source.length).trim() : '';
    let oral = narration || raw;
    let rawBasis = narration ? source : undefined;
    if (slide.kind === 'comparison') {
      const observed = source.split('\n').filter(line => !line.includes(' | ')).join('\n').trim();
      oral = [narration, readable(slide.sourceNote), observed, readComparison(slide, language)].filter(Boolean).join('\n');
      // Full cell values remain available when a visible cell needed a shorter display.
      rawBasis = original.kind === 'comparison' && JSON.stringify(original.options) !== JSON.stringify(slide.options) ? source : undefined;
    } else if (slide.kind === 'timeline') {
      oral = oral.replace(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2})\s*[｜|]\s*/gm, language === 'en' ? '$1: ' : '$1，');
    }
    const following = slides.slice(index + 1).find(page => isDocumentBodyPage(page));
    const transition = following
      ? tr(`接着看「${readable(following.title)}」。`, `Next, turn to “${readable(following.title)}”.`)
      : tr('最后回到本次需要确认的事项，接下来留时间答疑。', 'Close by returning to the decisions that need confirmation and invite questions.');
    return { ...slide, speakerNotes: [
      tr('口播', 'Talk track') + '\n' + oral,
      tr(`依据：原稿「${title}」。`, `Basis: “${title}” in the source document.`) + (rawBasis ? '\n' + rawBasis : ''),
      tr('转场：', 'Transition: ') + transition,
    ].join('\n\n') };
  });
}
