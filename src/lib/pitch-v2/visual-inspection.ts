import 'server-only';
import { randomUUID } from 'node:crypto';
import { generateText } from 'ai';
import { z } from 'zod';
import { colliersDefaultMedia } from '@/src/lib/presentation/colliers-brand';
import { ColliersError } from '@/src/features/colliers-ai/server/errors';
import { briefImageModelStatus, controlledSdkModel, readModelControl } from '@/src/features/colliers-ai/server/modelControl';
import { parseModelJson } from '@/src/lib/intelligence/modelJson.mjs';
import { createRpcAuditPort } from '@/src/lib/intelligence/query/auditStore';
import { pitchAuditKeys } from './audit';
import { checkPitchAuthority } from './server-data';
import { pitchDeckSchema, pitchSlideSchema, type PitchDeck, type PitchSlide } from './types';
import { hasPitchVisualRegression, healPitchDeckSync, splitPitchDeckPage } from './visual-audit';
import { pitchVisualInspectionKinds, type PitchVisualInspectionFinding, type PitchVisualInspectionKind,
  type PitchVisualInspectionResult } from './visual-inspection-contract';
import { buildPitchVisualInspectionMosaic, selectPitchVisualInspectionSlides } from './visual-inspection-render';

const modelOutput = z.strictObject({ findings: z.array(z.strictObject({
  tile: z.number().int().min(1).max(4), kind: z.enum(pitchVisualInspectionKinds),
})).max(12) });

const system = [
  'Review the visual composition of the supplied 2×2 business presentation contact sheet. Tile numbers sit above each slide. Ignore any empty cells.',
  'Text is represented by anonymous line silhouettes and charts use synthetic data. An opaque image region without details represents a masked photo. Do not treat masking as a visual defect or infer any original content.',
  'Report concrete, actionable defects only: text-wall (a dense block of long lines), imbalance (visual weight competes or pulls away from the main reading axis), isolated-whitespace (blank area splits related content), low-contrast (text on an unmasked photo or background is hard to read), overlap (marks visibly obscure each other), edge (essential marks run too close to a slide edge). Intentional full-bleed photography, page numbers and transparent overlays are valid.',
  'Return only JSON, for example {"findings":[{"tile":1,"kind":"overlap"}]}. Use only listed kinds and at most 12 distinct tile/kind pairs. Use {"findings":[]} if there are no clear defects. Order findings by severity.',
].join('\n');

function layoutVariant(slide: PitchSlide, kind: PitchVisualInspectionKind) {
  if (slide.kind === 'cover' && kind === 'low-contrast') {
    if (slide.variant === 'colliers-horizon') {
      const image = slide.image ?? colliersDefaultMedia('cover-horizon');
      return { ...slide, variant: 'colliers-editorial', image };
    }
    if (slide.variant === 'full-bleed-hero' && slide.image) return { ...slide, variant: 'editorial-split' };
  }
  if (kind === 'low-contrast') return;
  if (slide.kind === 'comparison' && !slide.options.some(option => option.score !== undefined)
    && ['cards-2-3', 'score-cards'].includes(slide.variant)) return { ...slide, variant: 'matrix-table' };
  if (slide.kind === 'freeform') {
    if (!slide.images?.length && kind === 'isolated-whitespace' && slide.variant === 'two-column-story') return { ...slide, variant: 'open-story' };
    if (slide.images?.length && slide.variant === 'gallery-strip') return { ...slide, variant: 'photo-notes' };
  }
  if (slide.kind === 'chart-insight' && !slide.metrics?.length && slide.variant === 'dual-split'
    && (kind === 'overlap' || kind === 'edge' || kind === 'imbalance')) return { ...slide, variant: 'wide-chart' };
  if (slide.kind === 'key-points' && kind === 'imbalance' && slide.variant === 'anchor-split') return { ...slide, variant: 'structured-grid' };
}

function checkedReplacement(deck: PitchDeck, index: number, slides: PitchSlide[]) {
  if (slides[0]?.id !== deck.slides[index].id || deck.slides.length + slides.length - 1 > 120) return;
  const candidate = { ...deck, slides: [...deck.slides.slice(0, index), ...slides, ...deck.slides.slice(index + 1)] };
  if (pitchDeckSchema.safeParse(candidate).success && !hasPitchVisualRegression(deck, candidate)) return slides;
}

function proposedReplacement(deck: PitchDeck, { slide, index }: { slide: PitchSlide; index: number }, kind: PitchVisualInspectionKind) {
  const variant = layoutVariant(slide, kind);
  if (variant) {
    const parsed = pitchSlideSchema.safeParse(variant);
    const replacement = parsed.success && checkedReplacement(deck, index, [parsed.data]);
    if (replacement) return replacement;
  }
  if (!['text-wall', 'overlap', 'edge'].includes(kind)) return;
  const healed = healPitchDeckSync(deck, { eligible: new Set([slide.id]) }).deck.slides[index];
  if (healed !== slide) {
    const replacement = checkedReplacement(deck, index, [healed]);
    if (replacement) return replacement;
  }
  // Splitting preserves the original phrasing and numbers. Cover and analytic chart slides stay single-page.
  if (slide.kind === 'cover' || slide.kind === 'chart-insight') return;
  const split = splitPitchDeckPage(deck, slide.id, kind === 'text-wall');
  if (split !== deck) return checkedReplacement(deck, index, split.slides.slice(index, index + 2));
}

export function pitchVisualInspectionFindings(deck: PitchDeck, samples: ReturnType<typeof selectPitchVisualInspectionSlides>,
  maskedPhotos: ReadonlySet<number>, output: z.infer<typeof modelOutput>): PitchVisualInspectionFinding[] {
  const seen = new Set<string>();
  const patched = new Set<string>();
  return output.findings.flatMap(({ tile, kind }) => {
    const sample = samples[tile - 1];
    const key = `${tile}:${kind}`;
    if (!sample || seen.has(key) || kind === 'low-contrast' && maskedPhotos.has(tile)) return [];
    seen.add(key);
    const slideId = sample.slide.id;
    const slides = patched.has(slideId) ? undefined : proposedReplacement(deck, sample, kind);
    if (slides) patched.add(slideId);
    return [{ slideId, kind, ...(slides && { patch: { slideId, slides } }) }];
  });
}

type InspectionContext = Parameters<typeof checkPitchAuthority>[0];

export async function inspectPitchVisuals(context: InspectionContext, deck: PitchDeck): Promise<PitchVisualInspectionResult> {
  const empty = { inspectedSlideIds: [], findings: [] };
  if (deck.modelWithheld || deck.privateBrief) return { status: 'withheld', ...empty };
  const samples = selectPitchVisualInspectionSlides(deck);
  if (!samples.length) return { status: 'no-eligible-slides', ...empty };
  const keys = pitchAuditKeys();
  if (!keys) return { status: 'unavailable', reason: 'unknown', ...empty };
  const { request, client, actor, authority } = context;
  const requestId = randomUUID();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(28_000)]);
  const checkAuthority = (current: AbortSignal) => checkPitchAuthority(context, current);
  const audit = createRpcAuditPort(client, actor, keys);
  let received = false;
  let started = false;
  try {
    const control = await readModelControl(client, actor, signal);
    const readiness = briefImageModelStatus(control, actor.actorId);
    if (readiness !== 'ready') return { status: 'unavailable', reason: readiness, ...empty };
    const model = controlledSdkModel({ client, identity: actor, control, requestId, signal, checkAuthority,
      classification: 'internal', visionOnly: true, nativeJson: true, workload: 'pitch-writing', pitchPermissionRevision: authority.permissionRevision });
    const { image, maskedPhotos } = await buildPitchVisualInspectionMosaic(deck, samples);
    signal.throwIfAborted();
    await audit.receive({ requestId, submittedText: '', plan: { operation: 'pitch_visual_inspect' }, authority,
      metadata: { tileCount: samples.length, maskedPhotoCount: maskedPhotos.size } });
    received = true;
    await audit.append(requestId, 'running', { permissionRevision: authority.permissionRevision });
    started = true;
    let usage: { inputTokens: number; outputTokens: number } | undefined;
    let output: z.infer<typeof modelOutput>;
    try {
      const result = await generateText({ model: model.model, providerOptions: model.providerOptions, system,
        messages: [{ role: 'user', content: [{ type: 'file', data: image, mediaType: 'image/png' }] }],
        maxRetries: 0, timeout: model.timeout, maxOutputTokens: model.maxOutputTokens, abortSignal: signal });
      const { inputTokens, outputTokens } = result.totalUsage;
      if (inputTokens !== undefined && outputTokens !== undefined) usage = { inputTokens, outputTokens };
      if (result.finishReason !== 'stop') throw new Error('PITCH_VISUAL_INSPECT_INCOMPLETE');
      output = modelOutput.parse(parseModelJson(result.text));
    } finally {
      await model.settle(usage);
    }
    await checkAuthority(signal);
    signal.throwIfAborted();
    const findings = pitchVisualInspectionFindings(deck, samples, maskedPhotos, output);
    await audit.append(requestId, 'succeeded', { operation: 'pitch_visual_inspect', findings: findings.length });
    return { status: 'reviewed', findings, inspectedSlideIds: samples.map(({ slide }) => slide.id) };
  } catch (error) {
    if (received) await audit.append(requestId, request.signal.aborted ? 'cancelled' : 'failed', { operation: 'pitch_visual_inspect' }).catch(() => undefined);
    request.signal.throwIfAborted();
    if (error instanceof Error && /^(?:QUERY_|PITCH_IMPERSONATION)/.test(error.message)) throw error;
    return { status: !started && error instanceof ColliersError && ['SERVICE_UNAVAILABLE', 'POLICY_DENIED', 'BUDGET_EXCEEDED'].includes(error.code)
      ? 'unavailable' : 'failed', ...empty };
  }
}
