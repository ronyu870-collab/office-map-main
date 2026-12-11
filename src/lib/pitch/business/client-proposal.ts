import { z } from 'zod';
import { scopeSchema, slideContentSchema } from '../contracts/content';
import { studioRegistry } from '../data/renderWorkflow';
import { digest, mediaRowSchema, pitchRpc, type PitchContext } from '../../pitch-shared/data/store';
import { normalizationPlan } from '../library/normalize';
import { usableEvidence } from '../proposals/page-content';
import { caseDisplay } from './content';
import { businessProfileSchema, clientMaterialPinSchema, type clientGenerationSchema } from './protocol';
import { checkGenerationSize, prepareBusinessPages } from './workflow';

const exclusionSchema = z.enum(['not_approved', 'unverified', 'media', 'case_review', 'language']);
const materialsSchema = z.object({
  projectVersion: z.number().int().positive(),
  materials: z.array(clientMaterialPinSchema.extend({ title: z.string().nullable(), reason: exclusionSchema.nullable() })),
});
const assetSchema = z.object({
  scope: scopeSchema, projectVersion: z.number().int().positive(), themeId: z.string(), themeVersion: z.number().int().positive(),
  content: slideContentSchema, caseProfile: businessProfileSchema.nullable(), media: z.array(mediaRowSchema),
});
const replySchema = z.object({ projectId: z.uuid() });

export type ClientMaterial = z.infer<typeof clientMaterialPinSchema> & { title: string };
export type ClientPlan = {
  projectVersion: number;
  materials: ClientMaterial[];
  excluded: Partial<Record<z.infer<typeof exclusionSchema>, number>>;
  next: string | null;
};

export async function readClientProposalPlan(ctx: PitchContext, input: { projectId: string; before?: string }): Promise<ClientPlan> {
  const result = materialsSchema.parse(await pitchRpc(ctx, { ...input, action: 'client_proposal_materials' }));
  const materials: ClientMaterial[] = [];
  const excluded: ClientPlan['excluded'] = {};
  for (const { reason, title, ...pin } of result.materials.slice(0, 20)) {
    if (reason) excluded[reason] = (excluded[reason] ?? 0) + 1;
    else if (title) materials.push({ ...pin, title });
  }
  return { projectVersion: result.projectVersion, materials, excluded, next: result.materials.length > 20 ? result.materials[19].id : null };
}

export async function generateClientProposal(ctx: PitchContext, input: z.infer<typeof clientGenerationSchema>) {
  const { expectedVersion, materials, childId, projectId } = input;
  const requestKey = digest(new TextEncoder().encode(JSON.stringify(['client-proposal/1', projectId, expectedVersion, materials])));
  const saved = replySchema.nullable().parse(await pitchRpc(ctx, {
    action: 'client_proposal_lookup', projectId, childId, requestKey,
  }));
  if (saved) return saved;
  const assets = [];
  for (const pin of materials) {
    assets.push(assetSchema.parse(await pitchRpc(ctx, {
      action: 'client_proposal_asset', projectId, assetId: pin.id, version: pin.version, sha256: pin.sha256,
    })));
  }
  const { scope, themeId, themeVersion } = assets[0];
  if (assets.some(asset => asset.projectVersion !== expectedVersion)) throw new Error('PITCH_CONFLICT');

  const { theme } = await studioRegistry(ctx, themeId, themeVersion);
  const groups = [];
  for (const [index, asset] of assets.entries()) {
    const { id, version } = materials[index];
    const content = asset.caseProfile
      ? caseDisplay({ id, version, scope, content: asset.content, profile: asset.caseProfile })
      : asset.content;
    if (!usableEvidence({ ...content, value: content }, 'client') || content.sources.some(source => source.visual)
      || content.blocks.some(block => block.kind === 'map')) throw new Error('PITCH_DENIED');
    groups.push(...await normalizationPlan(content, theme.definition));
  }
  const { slides, generated, changes } = await prepareBusinessPages(ctx, groups, theme.definition, assets.flatMap(asset => asset.media));
  const command = {
    action: 'business_generate_commit', clientProposal: 'client-proposal/1', projectId: childId, parentProjectId: projectId,
    expectedParentVersion: expectedVersion, title: '对客提案', scope, language: 'zh', themeId, themeVersion, requestKey,
    bindings: materials, snapshots: [], recipes: [], slides, generated, changes,
  };
  checkGenerationSize(command);
  return replySchema.parse(await pitchRpc(ctx, command));
}
