import { z } from 'zod';
import { groundPitchChart, pitchGroundingTables, pitchTableFacts } from './chart-grounding';
import { verifiedAdvisoryCopy } from './copy-guard';
import { buildVerifiedFactLedger, compactFactLedger } from './fact-ledger';
import { isScenarioLayout } from './layout-catalog';
import { collectPitchGaps, isRefineSourcePage } from './refine-gaps';
import { applyDataPresentation, pitchDataPresentationSchema, preservesRefineData, refinePresentationOptions } from './refine-data';
import { publicPitchModelText } from './model-input';
import { isNonOfficePitchScenario, type PitchScenario } from './scenarios';
import { buildStructuredPage, structuredPageFields } from './structured-page';
import { pitchDeckSchema, pitchSlideSchema, slideKindSchema, type PitchDeck, type PitchSlide } from './types';
import { hasPitchVisualRegression, splitPitchDeckPage } from './visual-audit';
import { canRestructureRefineSlide, mergeRefineSlides, preservesRefineFunnel } from './refine-operations';

const id = z.string().trim().min(1).max(120);
const ids = z.array(id).min(1).max(120).refine(values => new Set(values).size === values.length);
const variant = z.string().trim().min(1).max(64);
const comparisonCopy = z.strictObject({
  columns: z.array(z.string().min(1).max(64)).min(1).max(6),
  rows: z.array(z.strictObject({ name: z.string().min(1).max(64),
    values: z.array(z.union([z.string().min(1).max(80), z.number()])).min(1).max(6) })).min(2).max(4),
});
const pageCopySchema = z.strictObject(structuredPageFields).omit({ kind: true, variant: true, speakerNotes: true })
  .extend({ comparison: comparisonCopy.optional() });
const position = { anchorSlideId: id, position: z.enum(['before', 'after']) };
export const pitchRefinePatchSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('update_slide_fields'), slideId: id,
    fields: z.record(z.string().max(128), z.string().max(3000)).refine(fields => Object.keys(fields).length <= 40) }),
  z.strictObject({ op: z.literal('set_data_presentation'), slideId: id, presentation: pitchDataPresentationSchema }),
  z.strictObject({ op: z.literal('transform_slide_kind'), slideId: id, kind: slideKindSchema, variant, content: pageCopySchema.optional() }),
  z.strictObject({ op: z.literal('add_slide'), slideId: id.regex(/^[a-zA-Z0-9_-]+$/), ...position, kind: slideKindSchema, variant, content: pageCopySchema }),
  z.strictObject({ op: z.literal('delete_slides'), slideIds: ids }),
  z.strictObject({ op: z.literal('reorder_slides'), slideId: id, ...position }),
  z.strictObject({ op: z.literal('split_slide'), slideId: id }),
  z.strictObject({ op: z.literal('merge_slides'), slideIds: z.tuple([id, id]) }),
]);
export const pitchRefinePatchPlanSchema = z.strictObject({ patches: z.array(pitchRefinePatchSchema).min(1).max(20) });
export type DeckPatch = z.infer<typeof pitchRefinePatchSchema>;
type PageCopy = z.infer<typeof pageCopySchema>;

type GroundedCopy = ReturnType<typeof refinePatchEvidence>;
export type PitchRefinePatchContext = {
  activeSlideId: string;
  pages: { id: string; index: number; kind: PitchSlide['kind']; variant: string; protected?: boolean;
    presentation?: ReturnType<typeof refinePresentationOptions> }[];
  layouts: { kind: PitchSlide['kind']; variants: readonly string[]; slots: string; charsPerSlot: number }[];
  evidence: string[];
  factLedger: ReturnType<typeof compactFactLedger>;
};

const tableLine = (cells: readonly (number | string)[]) => cells.map(cell => String(cell).replace(/[|\r\n]/g, ' ')).join(' | ');
function existingData(slide: PitchSlide) {
  if (slide.kind === 'chart-insight') {
    const { chart } = slide;
    const columns = chart.series.map(({ name }, index) => {
      const unit = chart.type === 'combo' && index === chart.series.length - 1 ? chart.secondaryUnit : chart.unit;
      return unit ? `${name} (${unit})` : name;
    });
    return [tableLine(['项目', ...columns]), ...chart.categories.map((category, index) =>
      tableLine([category, ...chart.series.map(series => series.values[index])]))].join('\n');
  }
  if (slide.kind === 'comparison') {
    const columns = slide.columns.filter(column => !column.commentary);
    return [tableLine(['项目', ...columns.map(({ label }) => label)]), ...slide.options.map(({ name, values }) =>
      tableLine([name, ...columns.map(({ key }) => values[key] ?? '')]))].join('\n');
  }
  return '';
}

export function refinePatchEvidence(deck: PitchDeck, scenario: PitchScenario, evidence: readonly string[]) {
  const office = !isNonOfficePitchScenario(scenario);
  const safe = (source: string) => publicPitchModelText(source, office);
  const sources = [...evidence, ...deck.slides.filter(page => canRestructureRefineSlide(page, deck)).map(existingData)].filter(Boolean).map(safe).filter(Boolean);
  const tables = pitchGroundingTables(sources, office);
  const ledger = { ...buildVerifiedFactLedger({ sourceText: sources.join('\n') }), office };
  return { sources, tables, ledger };
}

function makeComparison(content: PageCopy, base: { id: string; kind: PitchSlide['kind']; variant: string; title: string },
  deck: PitchDeck, { sources, ledger, tables }: GroundedCopy) {
  const { comparison, subtitle, title, ...other } = content;
  if (!comparison || Object.keys(other).length) return;
  const { columns, rows } = comparison;
  if (new Set(columns).size !== columns.length || new Set(rows.map(row => row.name)).size !== rows.length
    || rows.some(row => row.values.length !== columns.length)) return;
  const evidence = sources.join('\n');
  const safe = (copy: string) => Boolean(verifiedAdvisoryCopy(copy, 280, {
    language: deck.language, propertyEvidence: evidence, factLedger: ledger, requireCalculatedCost: true,
  }));
  if (title && !safe(title) || subtitle && !safe(subtitle)
    || [...columns, ...rows.flatMap(row => [row.name, ...row.values.map(String)])].some(text =>
      publicPitchModelText(text, true) !== text || deck.language === 'en' && /\p{Script=Han}/u.test(text))) return;
  const exactTable = tables.some(table => {
    if (!columns.every(column => table.headers.slice(1).includes(column))) return false;
    const matched = rows.map(row => table.rows.filter(record => record[0] === row.name
      && columns.every((column, index) => record[table.headers.indexOf(column)] === String(row.values[index]))));
    if (matched.some(matches => matches.length !== 1)) return false;
    const periodColumns = table.headers.flatMap((column, index) => index > 0
      && /(?:期间|季度|数据期|统计期|\bperiod|\bquarter|\bas of)$/i.test(column.trim()) ? [index] : []);
    const periods = new Set(matched.flatMap(([record]) => periodColumns.map(index => record[index])));
    return periods.size <= 1 || periodColumns.every(index => columns.includes(table.headers[index]));
  });
  const byPeriod = Map.groupBy(ledger.facts, fact => fact.period?.toUpperCase());
  const groundedColumns = columns.map((column, index) => {
    const qualified = /^(.*?)\s*·\s*(\d{4}-Q[1-4])$/i.exec(column);
    const metric = qualified?.[1] ?? column;
    const period = qualified?.[2].toUpperCase();
    const header = /^(.+?)\s*[（(]([^()（）]+)[)）]$/u.exec(metric);
    const values = rows.map(row => row.values[index]);
    if (!values.every((value): value is number => typeof value === 'number')) return;
    const chart = { type: 'bar' as const, categories: rows.map(row => row.name), unit: header?.[2] ?? '',
      series: [{ name: header?.[1] ?? metric, values }] };
    const matches = [...byPeriod].flatMap(([candidate, facts]) => (!period || period === candidate)
      && groundPitchChart(chart, { ...ledger, facts }) ? [candidate] : []);
    return matches.length ? { period, matches } : undefined;
  });
  const datedColumns = groundedColumns.filter(column => column?.matches.some(Boolean));
  const commonPeriods = datedColumns[0]?.matches.filter(period => period && datedColumns.every(column => column?.matches.includes(period)));
  if (datedColumns.length > 1 && !commonPeriods?.length && !groundedColumns.every(column => column?.period)) return;
  if (!exactTable && !groundedColumns.every(Boolean)) return;
  const fields = columns.map((label, index) => ({ label, key: `metric-${index + 1}`,
    numeric: rows.every(row => typeof row.values[index] === 'number') }));
  return pitchSlideSchema.safeParse({ ...base, subtitle, columns: fields,
    options: rows.map(row => ({ name: row.name, values: Object.fromEntries(fields.map(({ key }, index) => [key, row.values[index]])) })),
  }).data;
}

function newPatchSlide(patch: Extract<DeckPatch, { op: 'add_slide' | 'transform_slide_kind' }>,
  deck: PitchDeck, scenario: PitchScenario, evidence: GroundedCopy, original?: PitchSlide) {
  if (!isScenarioLayout(scenario, patch.kind, patch.variant)) return;
  if (original?.kind === patch.kind) {
    if (patch.content || original.variant === patch.variant) return;
    return pitchSlideSchema.safeParse({ ...original, variant: patch.variant }).data;
  }
  const { content } = patch;
  if (!content || ['cover', 'closing-contact'].includes(patch.kind)) return;
  const title = content.title ?? original?.title;
  if (!title) return;
  // Keep generated fields separate from provenance, which can only be inherited from the original.
  const base = { id: patch.slideId, kind: patch.kind, variant: patch.variant, title };
  const made = patch.kind === 'comparison' ? makeComparison(content, base, deck, evidence)
    : !content.comparison && buildStructuredPage(content, base,
      { ledger: evidence.ledger, sources: evidence.sources, language: deck.language, internal: isNonOfficePitchScenario(scenario) })?.page;
  if (!made || !original && collectPitchGaps({ ...deck, slides: [made] }).length) return;
  return original ? { ...made, speakerNotes: original.speakerNotes, sourcePageIds: original.sourcePageIds,
    sourceRecordId: original.sourceRecordId, sourceNote: original.sourceNote ?? made.sourceNote } : made;
}

export function refinePatchFactLedger(evidence: GroundedCopy) {
  return compactFactLedger({ ...evidence.ledger, facts: [...pitchTableFacts(evidence.tables), ...evidence.ledger.facts] });
}

export async function applyPitchDeckPatches(before: PitchDeck, patches: readonly DeckPatch[], options: {
  scenario: PitchScenario;
  scope: 'slide' | 'deck';
  activeSlideId: string;
  evidence: GroundedCopy;
  signal?: AbortSignal;
  validateAnalysis?: (text: string) => boolean;
  updateFields: (slide: PitchSlide, fields: Record<string, string>) => Promise<{ slide: PitchSlide; fields: Record<string, string>; skipped: number } | undefined>;
}) {
  const transaction = pitchRefinePatchPlanSchema.safeParse({ patches });
  if (!transaction.success) return;
  let draft = structuredClone(before);
  const applied: DeckPatch[] = [];
  let skipped = 0;
  let focusSlideId = options.activeSlideId;
  const reserved = new Set(draft.slides.map(({ id }) => id));
  for (const patch of transaction.data.patches) {
    options.signal?.throwIfAborted();
    if (options.scope === 'slide' && (!('slideId' in patch) || patch.slideId !== options.activeSlideId
      || !['update_slide_fields', 'set_data_presentation', 'transform_slide_kind', 'split_slide'].includes(patch.op))) return;
    const slides = draft.slides;
    const target = 'slideId' in patch ? slides.find(page => page.id === patch.slideId) : undefined;
    const movable = (page: PitchSlide) => canRestructureRefineSlide(page, draft);
    const index = target ? slides.indexOf(target) : -1;
    const insertionIndex = (anchor: PitchSlide, position: 'before' | 'after') =>
      (anchor.kind === 'cover' && position === 'before' || anchor.kind === 'closing-contact' && position === 'after')
        ? -1 : slides.indexOf(anchor) + Number(position === 'after');
    switch (patch.op) {
      case 'update_slide_fields': {
        if (!target || isRefineSourcePage(target)) return;
        const result = await options.updateFields(target, patch.fields);
        if (!result || !preservesRefineData(target, result.slide) || !preservesRefineFunnel(target, result.slide)) return;
        skipped += result.skipped;
        if (result.slide === target) continue;
        slides[index] = result.slide;
        focusSlideId = target.id;
        applied.push({ ...patch, fields: result.fields });
        continue;
      }
      case 'set_data_presentation': {
        if (!target || isRefineSourcePage(target) || !options.validateAnalysis) return;
        const page = applyDataPresentation(target, patch.presentation, options.validateAnalysis);
        if (!page || !preservesRefineData(target, page)) return;
        if (JSON.stringify(target) === JSON.stringify(page)) continue;
        slides[index] = page;
        break;
      }
      case 'transform_slide_kind': {
        if (!target || !movable(target) && patch.kind !== target.kind || !canRestructureRefineSlide(target, draft, true)) return;
        const page = newPatchSlide(patch, draft, options.scenario, options.evidence, target);
        if (!page || !preservesRefineData(target, page) || !preservesRefineFunnel(target, page)) return;
        slides[index] = page;
        break;
      }
      case 'add_slide': {
        if (reserved.has(patch.slideId) || slides.length >= Math.max(30, before.slides.length)) return;
        const anchor = slides.find(page => page.id === patch.anchorSlideId);
        const position = anchor ? insertionIndex(anchor, patch.position) : -1;
        const page = newPatchSlide(patch, draft, options.scenario, options.evidence);
        if (position < 0 || !page) return;
        slides.splice(position, 0, page);
        reserved.add(page.id);
        break;
      }
      case 'delete_slides': {
        const ids = new Set(patch.slideIds);
        if (ids.size >= slides.length || patch.slideIds.some(id => !slides.some(page => page.id === id && movable(page)))) return;
        draft.slides = slides.filter(page => !ids.has(page.id));
        const previousIndex = slides.findIndex(page => page.id === focusSlideId);
        if (ids.has(focusSlideId)) focusSlideId = draft.slides[Math.min(previousIndex, draft.slides.length - 1)].id;
        break;
      }
      case 'reorder_slides': {
        const anchor = slides.find(page => page.id === patch.anchorSlideId);
        const position = anchor ? insertionIndex(anchor, patch.position) : -1;
        if (!target || !movable(target) || position < 0 || target === anchor) return;
        slides.splice(index, 1);
        slides.splice(position - Number(index < position), 0, target);
        break;
      }
      case 'split_slide': {
        if (!target || !movable(target) || slides.length >= Math.max(30, before.slides.length)) return;
        const split = splitPitchDeckPage(draft, target.id, true);
        if (split === draft) return;
        const added = split.slides.filter(page => !slides.some(original => original.id === page.id));
        if (added.some(page => reserved.has(page.id))) return;
        added.forEach(page => reserved.add(page.id));
        draft = split;
        break;
      }
      case 'merge_slides': {
        const [first, second] = patch.slideIds.map(id => slides.findIndex(page => page.id === id)).sort((a, b) => a - b);
        const page = first >= 0 && second === first + 1 && mergeRefineSlides(draft, first, second);
        if (!page) return;
        if (focusSlideId === slides[second].id) focusSlideId = page.id;
        slides.splice(first, 2, page);
        break;
      }
    }
    if ('slideId' in patch) focusSlideId = patch.slideId;
    applied.push(patch);
  }
  const validated = pitchDeckSchema.safeParse(draft);
  if (!validated.success || hasPitchVisualRegression(before, validated.data)) return;
  return { deck: validated.data, applied, skipped, focusSlideId };
}
