import { z } from 'zod';
import { renderDownload } from '@/src/lib/pitch-v2/download';
import { draftIdSchema } from '@/src/lib/pitch-v2/draft-cloud';
import { unpackDraft } from '@/src/lib/pitch-v2/draft-packing';
import { pitchDraftSchema } from '@/src/lib/pitch-v2/draft-store';
import { pitchCriticRequestSchema, reviewPitchBeforeSend } from '@/src/lib/pitch-v2/executive-critic';
import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { pitchJson, withPersonalPitch } from '@/src/lib/pitch-v2/http';
import { runPitchInterview } from '@/src/lib/pitch-v2/interview';
import { readPitchInterviewRequest } from '@/src/lib/pitch-v2/interview-upload';
import { pitchOutlinePlanSchema, planRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { hasNonPersonalContent } from '@/src/lib/pitch-v2/personal-content';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';
import { refinePitchDeck, refineRequestSchema } from '@/src/lib/pitch-v2/refine';
import { applyRegeneratedPitchOutline } from '@/src/lib/pitch-v2/regenerate';
import type { PitchDataPort } from '@/src/lib/pitch-v2/server-data';
import { requiresPitchSourceReplay } from '@/src/lib/pitch-v2/source-replay';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';

export const runtime = 'nodejs';
export const maxDuration = 120;
const denied = () => pitchJson({ error: '个人工作台仅支持本人的自备内容。' }, 403);
const invalid = () => pitchJson({ error: '请检查个人提案内容。' }, 400);
const changed = () => pitchJson({ error: '请等当前版本同步完成后重新下载。' }, 409);
const emptySources: PitchDataPort = {
  searchBuildings: async () => [], searchBrochureHighlights: async () => [], getMarketTrends: async () => undefined,
  readTopic: async () => { throw new Error('QUERY_DENIED'); },
  readAiReference: async () => { throw new Error('QUERY_DENIED'); },
};
const generateSchema = z.strictObject({
  plan: pitchOutlinePlanSchema, deck: pitchDeckSchema.optional(),
  regenerateLocked: z.literal(true).optional(), applyEditedOutline: z.literal(true).optional(),
});
const exportSchema = z.strictObject({
  id: draftIdSchema, revision: z.number().int().positive(), format: z.enum(['pptx', 'pdf']),
});

function personalDeck(deck: PitchDeck) {
  return !hasNonPersonalContent(deck) && !requiresPitchSourceReplay(deck);
}

export const GET = withPersonalPitch(async ({ organization }) => pitchJson({ organization }));

export const POST = withPersonalPitch(async ({ request, organization, user, actorId, summarize }) => {
  const operation = new URL(request.url).searchParams.get('operation');
  const { signal } = request;
  if (operation === 'interview') {
    const input = await readPitchInterviewRequest(request);
    if (!input.input) return pitchJson({ error: '请检查需求与附件。' }, input.status);
    if (hasNonPersonalContent(input.input)) return denied();
    return pitchJson(await runPitchInterview({ ...input.input, commercialSources: false },
      { signal, notices: input.notices, materials: input.materials }));
  }
  const raw: unknown = await request.json().catch(() => null);
  if (hasNonPersonalContent(raw)) return denied();
  if (operation === 'plan') {
    const input = planRequestSchema.safeParse(raw);
    if (!input.success) return invalid();
    const plan = await planPitchOutline({ ...input.data, commercialSources: false }, emptySources, { signal });
    return hasNonPersonalContent(plan) || plan.candidates.length ? denied() : pitchJson(plan);
  }
  if (operation === 'generate') {
    const input = generateSchema.safeParse(raw);
    if (!input.success) return invalid();
    const { plan, deck } = input.data;
    if (plan.candidates.length || (deck && !personalDeck(deck))) return denied();
    const generated = await generateDeckFromOutline({ ...plan, commercialSources: false }, emptySources, { signal, personalOnly: true });
    const result = deck ? applyRegeneratedPitchOutline(deck, generated,
      new Set(deck.slides.filter(page => page.locked).map(page => page.id))) : generated;
    return personalDeck(result) ? pitchJson(result) : denied();
  }
  if (operation === 'refine') {
    const input = refineRequestSchema.safeParse(raw);
    if (!input.success) return invalid();
    if (!personalDeck(input.data.deck)) return denied();
    const result = await refinePitchDeck(input.data, { signal, localMediaOnly: true });
    return personalDeck(result.deck) ? pitchJson(result) : denied();
  }
  if (operation === 'critic') {
    const input = pitchCriticRequestSchema.safeParse(raw);
    if (!input.success) return invalid();
    if (!personalDeck(input.data.deck)) return denied();
    return pitchJson(await reviewPitchBeforeSend(input.data.deck, async () => undefined));
  }
  if (operation !== 'export') return denied();
  const input = exportSchema.safeParse(raw);
  if (!input.success) return invalid();
  const { id, revision, format } = input.data;
  const read = (fields: string) => user.rpc('pitch_v2_visible_drafts').select(fields)
    .eq('owner_id', actorId).eq('organization_id', organization).eq('draft_id', id)
    .eq('revision', revision).abortSignal(signal).maybeSingle();
  const row = await read('payload');
  if (row.error) throw new Error('PITCH_READ_UNAVAILABLE');
  if (!row.data) return changed();
  const stored = z.object({ payload: z.record(z.string(), z.unknown()) }).parse(row.data);
  const { personalWorkspace, draftAccessRevision, ...document } = stored.payload;
  if (personalWorkspace !== true || draftAccessRevision !== 'personal') return denied();
  const draft = pitchDraftSchema.safeParse(await unpackDraft(document));
  if (!draft.success || draft.data.id !== id || hasNonPersonalContent(draft.data)) return denied();
  const deck = pitchDeckSchema.safeParse(draft.data.deck);
  if (!deck.success || !personalDeck(deck.data)) return denied();
  summarize({ title: deck.data.title, pageCount: deck.data.slides.length, format });
  const response = await renderDownload(deck.data, format);
  const current = await read('revision');
  if (current.error || !current.data) {
    await response.body?.cancel();
    return changed();
  }
  return response;
});
