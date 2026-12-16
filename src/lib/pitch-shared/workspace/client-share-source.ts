import 'server-only';
import { sanitizeForClientEdition } from '@/src/lib/shared-intelligence/delivery';
import type { SlideScene } from '../../pitch/contracts/scene';
import sharp from 'sharp';
import { z } from 'zod';
import { slideContentSchema } from '../../pitch/contracts/content';
import { slideSceneSchema } from '../../pitch/contracts/scene';
import { designThemeSchema } from '../../pitch/design/theme';
import { loadMedia } from '../data/slide-media';
import { mediaRowSchema, pitchRpc, type PitchContext } from '../data/store';
import { hasRestrictedPublishedPitchCopy, unsafeClientCopy } from '@/src/lib/pitch-v2/published-copy';
import { hasOfficialPitchWording } from '@/src/lib/pitch-v2/provenance';
import { pitchCanvas } from '@/src/lib/pitch-v2/themes';
import { approvedClientInteractions } from './client-share-interactions';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';

import type { ApprovedShareSource } from '../contracts/approved-share-source';

const eligibility = z.object({
  projectVersion: z.number().int(),
  audienceAllowed: z.boolean(),
  pages: z.array(z.object({ id: z.uuid(), reasons: z.array(z.string()) })).max(50),
});
const preview = z.object({
  slides: z.array(z.object({ id: z.uuid(), content: slideContentSchema, scene: slideSceneSchema })).max(50),
  themes: z.array(z.object({ definition: designThemeSchema })),
  media: z.array(mediaRowSchema),
});

export function validateApprovedSharePages(report: z.infer<typeof eligibility>, revision: number) {
  if (report.projectVersion !== revision) throw new Error('PITCH_CONFLICT');
  if (!report.audienceAllowed || !report.pages.length || report.pages.some(page => page.reasons.length)) throw new Error('PITCH_DENIED');
  return report.pages.map(page => page.id);
}

export function assertBoundSharePages(pages: z.infer<typeof preview>['slides'], approved: string[]) {
  if (JSON.stringify(pages.map(page => page.id)) !== JSON.stringify(approved)) throw new Error('PITCH_CONFLICT');
  const clean = (value: unknown) => {
    const original = JSON.stringify(value);
    // Approved legacy scenes cannot attest to a locked building metrics release.
    return !hasOfficialPitchWording(original) && !unsafeClientCopy(value) && !hasRestrictedPublishedPitchCopy(value)
      && JSON.stringify(sanitizeForClientEdition(value)) === original;
  };
  if (pages.some(({ content, scene }) => content.disclosure !== 'client_approved' || content.isTestData || !content.sources.length
    || content.sources.some(source => source.kind === 'synthetic' || source.visual)
    || content.blocks.some(block => block.kind === 'map') || !clean(content) || !clean(scene))) throw new Error('PITCH_DENIED');
}

// Only visible, approved scene fields may be reflowed. Never serialize the underlying source blocks.
export function approvedReading(scene: SlideScene, title: string, english: boolean) {
  const reading: NonNullable<PresentationDeck['slides'][number]['reading']> = [];
  for (const element of [...scene.elements].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (element.kind === 'text' && (!element.purpose || element.purpose === 'content') && element.text !== title)
      reading.push({ text: element.text });
    if (element.kind === 'table') reading.push({ columns: element.columns,
      rows: element.rows.map(row => row.map(cell => String(cell ?? '—'))) });
    if (element.kind === 'chart') reading.push({
      columns: [english ? 'Category' : '项目', ...element.series.map(s => [s.name, s.unit].filter(Boolean).join(' · '))],
      rows: element.categories.map((label, i) => [label, ...element.series.map(s => String(s.values[i] ?? '—'))]),
    });
  }
  return reading;
}

/** Draw only a saved, unchanged approved client copy. Browser-authored scenes never enter this path. */
export async function renderApprovedShare(ctx: PitchContext, source: ApprovedShareSource): Promise<PresentationDeck> {
  const { projectId, revision } = source;
  const report = eligibility.parse(await pitchRpc(ctx, { action: 'export_eligibility', projectId, audience: 'client' }));
  const approved = validateApprovedSharePages(report, revision);
  const stored = preview.parse(await pitchRpc(ctx, { action: 'preview_context', projectId }));
  assertBoundSharePages(stored.slides, approved);

  const { renderScenePng } = await import('../../pitch/render/svg');
  const slides: PresentationDeck['slides'] = [];
  const { interactions, tourBuildings } = approvedClientInteractions(stored.slides);
  let bytes = 0;
  for (const [index, { id, content, scene }] of stored.slides.entries()) {
    const theme = stored.themes.find(({ definition }) => definition.id === scene.themeId && definition.version === scene.themeVersion)?.definition;
    if (!theme) throw new Error('PITCH_THEME_UNAVAILABLE');
    // The image contains every scene layer, including copy omitted from the reading view.
    const layers = scene.elements;
    if (/(?:SHA-?256|证据编号|数据版本|仅供内部|内部口径|仅管理员可见|[a-f0-9]{64})/i.test(JSON.stringify([content.title, layers])))
      throw Error('PITCH_DENIED');
    const reading = approvedReading(scene, content.title, content.locale.startsWith('en'));
    const media = await loadMedia(ctx, stored.media, [scene]);
    const image = await sharp(await renderScenePng(scene, theme, media)).resize({ width: 1600, withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
    bytes += image.length + Buffer.byteLength(JSON.stringify(reading));
    if (bytes > 2_100_000) throw new Error('PITCH_SHARE_TOO_LARGE');
    slides.push({ id, title: content.title, ...(reading.length && { reading, hasVisual: scene.elements.some(el => el.kind === 'image' || el.kind === 'chart') }), interaction: interactions[index], palette: {
      canvas: '#' + theme.colors.background, ink: '#' + theme.colors.text, accent: '#' + theme.colors.primary,
      line: '#' + theme.table.border, soft: '#' + theme.table.headerFill,
    }, marks: [{ kind: 'image', box: { x: 0, y: 0, w: pitchCanvas.width, h: pitchCanvas.height },
      media: { src: `data:image/webp;base64,${image.toString('base64')}`, alt: content.title, fit: 'contain' } }] });
  }
  const current = eligibility.parse(await pitchRpc(ctx, { action: 'export_eligibility', projectId, audience: 'client' }));
  assertBoundSharePages(stored.slides, validateApprovedSharePages(current, revision));
  return { format: 'pitch-v2-presentation/1', title: stored.slides[0].content.title,
    language: stored.slides[0].content.locale.startsWith('en') ? 'en' : 'zh',
    ...(tourBuildings.length > 0 && { tourBuildings }), slides };
}
