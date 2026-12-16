import { sanitizeForClientEdition } from '../shared-intelligence/delivery';
import { unsafeClientCopy, hasRestrictedPublishedPitchCopy, publicPitchComparison, publicPitchDeckText, pitchSlideHasRestrictedData, publicClientPitchSlide, publicClientPitchText } from './published-copy';
import { normalizePitchChart } from './chart-safety';
import { distinctDocumentTimelines } from './business-slides';
import { pitchDeckSchema, type PitchChart, type PitchDeck, type PitchSlide } from './types';
import { pitchCopy } from './locale';
import { clientSlidePhotos, isPlausiblePitchImage, pitchSlideImages, type PitchClientImages } from './image-source';
import { mediaSnapshot } from '@/src/lib/media-library/catalog';
import { requiresPitchSourceReplay } from './source-replay';
import { layoutPitchPage } from './themes';
import { COLLIERS_LOGO_PATH, colliersIconIds, colliersIconPath } from '@/src/lib/presentation/colliers-brand';
import { fitPitchExport, paginatePitchTimelines } from './visual-audit';
import { normalizePitchSlideSource, normalizePitchSourceCopy } from './provenance';

export function cleanPitchXmlText(text: string) {
  // Strip invalid XML 1.0 code points, including lone surrogates, without changing astral characters.
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff\p{Surrogate}]/gu, '');
}

function cleanTextFields(value: unknown): unknown {
  if (typeof value === 'string') return cleanPitchXmlText(value) || (value ? '—' : '');
  if (Array.isArray(value)) return value.map(cleanTextFields);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cleanTextFields(item)]));
  return value;
}

function chartFallback(slide: PitchSlide, language: PitchDeck['language']): PitchSlide {
  return { id: slide.id, title: slide.title, subtitle: slide.subtitle, sourceNote: slide.sourceNote, speakerNotes: slide.speakerNotes,
    kind: 'freeform', variant: 'two-column-story', sections: [{
      heading: pitchCopy(language, '图表数据待核对', 'Chart data unavailable'),
      body: pitchCopy(language, '核实原始数值后更新图表。', 'Verify the source values before updating the chart.'),
    }] };
}

function prepareChart(chart: PitchChart) {
  if (chart.series.some(series => series.values.some(value => !Number.isFinite(value)))
    || chart.budget !== undefined && !Number.isFinite(chart.budget)) return;
  if (chart.type === 'donut' && (!chart.series[0].values.some(value => value > 0)
    || chart.series[0].values.some(value => value < 0))) {
    return { ...chart, type: 'bar' as const };
  }
  return chart.type === 'waterfall' ? normalizePitchChart(chart) : chart;
}

export type PitchExportOptions = { edition?: 'internal' | 'client'; clientImages?: PitchClientImages };

const officialMarks = new Set([COLLIERS_LOGO_PATH,
  ...colliersIconIds.flatMap(id => [colliersIconPath(id, 'cobalt'), colliersIconPath(id, 'ink')])]);
const defaultClientImages: PitchClientImages = {
  library: new Map(mediaSnapshot.map(asset => [asset.publicUrl, asset])),
  buildingPhotos: [],
};

export function clientExportDeck(deck: PitchDeck, images = defaultClientImages) {
  if (requiresPitchSourceReplay(deck) || deck.privateBrief || deck.modelWithheld) return;
  const slides = deck.slides.flatMap(page => {
    const stripped = publicClientPitchSlide(clientSlidePhotos(page, deck.language, images));
    if (!stripped) return [];
    // Client file input has no verified server receipt for a locked release.
    const provenance = stripped.provenance === 'official_locked' ? 'unverified' : stripped.provenance;
    return [normalizePitchSlideSource({ ...stripped, provenance }, deck.language)];
  });
  if (!slides.length) return;
  const title = publicClientPitchText(normalizePitchSourceCopy(deck.title, undefined, deck.language)) ?? slides[0].title;
  const result = pitchDeckSchema.safeParse({
    title, themeId: deck.themeId, language: deck.language, scenario: deck.scenario, tone: deck.tone, slides,
  });
  return result.success ? result.data : undefined;
}

// Recheck actual layout marks, including assets inserted by variants. Only the
// fixed Colliers brand or images already present on the projected slide can render.
export function layoutPitchExportPage(deck: PitchDeck, slide: PitchSlide, index: number, options: PitchExportOptions = {}) {
  const page = layoutPitchPage(deck, slide, index);
  if (options.edition !== 'client') return page;
  const sources = new Set(pitchSlideImages(slide).flatMap(media => media ? [media.src] : []));
  return { ...page, marks: page.marks.filter(mark => mark.kind !== 'image'
    || officialMarks.has(mark.media.src)
    || sources.has(mark.media.src)) };
}

export function preparePitchExportDeck(input: PitchDeck, options: PitchExportOptions = {}) {
  const deck = options.edition === 'client' ? clientExportDeck(input, options.clientImages) : input;
  if (!deck) throw Error('PITCH_CLIENT_RESTRICTED');
  // Source replay is complete. A UUID may contain phone-shaped digits, so keep
  // server-only bindings out of both text redaction and the rendered file.
  const renderable = { ...deck, sourceRecordId: undefined, sourceReceipt: undefined,
    slides: deck.slides.map(slide => ({ ...slide, sourceRecordId: undefined })) };
  const safe = cleanTextFields(options.edition === 'client' ? renderable : publicPitchDeckText(renderable)) as PitchDeck;
  const defaultTitle = pitchCopy(safe.language, '演示页面', 'Slide');
  const title = (value: string) => {
    const cleaned = cleanPitchXmlText(value).trim();
    return /[^\s\p{Cf}]/u.test(cleaned) ? cleaned : defaultTitle;
  };
  const slides = safe.slides.map((page, index) => {
    const slide = { ...page, title: title(page.title) };
    const original = deck.slides[index];
    if (options.edition === 'client' && slide.kind === 'comparison') return slide;
    if (slide.kind === 'comparison' && original.kind === 'comparison' && !pitchSlideHasRestrictedData(original)) {
      const publicTable = publicPitchComparison(original);
      if (publicTable) {
        const { columns, options } = publicPitchDeckText(publicTable) as typeof publicTable;
        return { ...slide, columns, options };
      }
    }
    if (pitchSlideHasRestrictedData(original) || slide.kind === 'comparison') return {
      id: slide.id, kind: 'freeform' as const, variant: 'two-column-story' as const, title: slide.title,
      sections: [{ heading: pitchCopy(safe.language, '敏感数据已遮蔽', 'Sensitive data removed'), body: '—' }],
    };
    if (slide.kind === 'spotlight' && slide.image && /^data:/i.test(slide.image.src) && !isPlausiblePitchImage(slide.image.src)) {
      return { ...slide, variant: 'data-only' as const, image: undefined };
    }
    if (slide.kind === 'chart-insight') {
      const chart = prepareChart(slide.chart);
      return chart ? { ...slide, chart } : chartFallback(slide, safe.language);
    }
    if (slide.kind === 'cost-waterfall') {
      const values = [slide.start.value, ...slide.adjustments.map(item => item.value)];
      if (values.some(value => !Number.isFinite(value)) || slide.budget !== undefined && !Number.isFinite(slide.budget)) {
        return chartFallback(slide, safe.language);
      }
      const normalized = normalizePitchChart({ type: 'waterfall', unit: slide.unit, budget: slide.budget,
        categories: [], series: [{ name: slide.unit, values }] });
      const [start, ...adjustments] = normalized.series[0].values;
      return { ...slide, unit: normalized.unit, budget: normalized.budget, start: { ...slide.start, value: start },
        adjustments: slide.adjustments.map((item, i) => ({ ...item, value: adjustments[i] })) };
    }
    return slide;
  });
  const pages = (safe.scenario === 'general-business' || safe.scenario === 'general-document') ? distinctDocumentTimelines(slides) : slides;
  const output = fitPitchExport(pitchDeckSchema.parse(paginatePitchTimelines({ ...safe, title: title(safe.title), slides: pages })));
  if (options.edition === 'client' && (unsafeClientCopy(output) || hasRestrictedPublishedPitchCopy(output)
    || JSON.stringify(sanitizeForClientEdition(output)) !== JSON.stringify(output)
    || /Sensitive data removed|图表数据待核对|Chart data unavailable/.test(JSON.stringify(output)))) throw Error('PITCH_CLIENT_RESTRICTED');
  return output;
}
