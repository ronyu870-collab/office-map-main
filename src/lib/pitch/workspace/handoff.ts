import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { aiPitchSnapshot } from '../business/adapter';
import { documentDataVersion } from '../../pitch-shared/business/document-version';
import { digest, pitchRpc, type PitchContext } from '../../pitch-shared/data/store';
import { projectContextSchema, type WorkspaceCommand } from './protocol';
import { getWorkspace } from './workflow';
import { reviewDataHandoff } from '../../pitch-shared/data/handoff';
import { requireStackingHandoff, stackingReviewBinding, stackingReviewFingerprint, type StackingHandoffPort } from './stacking-handoff';


type HandoffCommand = Extract<WorkspaceCommand, { action: 'review_handoff' | 'add_to_pitch' }>;
type Handoff = HandoffCommand['handoff'];
const reviewSchema = z.object({ state: z.string() }).passthrough();
async function prepareHandoff(ctx: PitchContext, input: Handoff, stackingPort?: StackingHandoffPort) {
  const current = input.projectId ? await getWorkspace(ctx, input.projectId) : undefined;
  const source = input.source;
  if (source.kind === 'ai-evidence') {
    const language = input.language ?? current?.workspace.context.language ?? 'zh';
    if (!current) await pitchRpc(ctx, { action: 'catalog' });
    const { snapshot, periodKey } = await aiPitchSnapshot(ctx, source, language);
    const version = documentDataVersion(snapshot.results);
    const binding = { ...snapshot.binding, dataVersion: snapshot.dataVersion, dataAsOf: snapshot.dataAsOf,
      disclosure: snapshot.content[0].disclosure };
    const fingerprint = digest(Buffer.from(JSON.stringify({ source, projectId: input.projectId, language, version, binding })));
    return { status: 'ready' as const, buildingIds: [], submarkets: [], period: periodKey, language,
      parameters: snapshot.parameters, version, binding, fingerprint, pages: snapshot.content.map(({ title, blocks, sources }) => ({ title, blocks, sources })) };
  }
  if (source.kind === 'stacking-plan') {
    const language = input.language ?? current?.workspace.context.language ?? 'zh';
    if (language !== 'zh') throw new Error('PITCH_LANGUAGE_UNAVAILABLE');
    const evidence = await requireStackingHandoff(stackingPort).read(ctx, source);
    if (current && current.project.city !== evidence.city) throw new Error('QUERY_DENIED');
    const { title, blocks, sources } = evidence.content;
    return {
      status: 'ready' as const, buildingIds: [source.buildingId], submarkets: [], period: '', language,
      binding: stackingReviewBinding(evidence), version: evidence.dataVersion,
      sourceCity: evidence.city, stackingSource: source, fingerprint: stackingReviewFingerprint(evidence, source, input.projectId),
      pages: [{ title, blocks, sources }],
    };
  }
  return reviewDataHandoff(ctx, { ...input, source }, current);
}
export async function reviewHandoff(ctx: PitchContext, command: Extract<HandoffCommand, { action: 'review_handoff' }>, stackingPort?: StackingHandoffPort) {
  return prepareHandoff(ctx, command.handoff, stackingPort);
}
export async function startHandoff(ctx: PitchContext, command: Extract<HandoffCommand, { action: 'add_to_pitch' }>, stackingPort?: StackingHandoffPort) {
  const { handoff, target, taskId } = command;
  const projectId = target.mode === 'create' ? target.projectId : handoff.projectId!;
  if (target.mode === 'create' && handoff.projectId || target.mode === 'append' && !handoff.projectId) throw new Error('PITCH_INVALID');
  const expectedVersion = target.mode === 'append' ? target.expectedVersion : 1;
  const request = { handoff, target, fingerprint: command.fingerprint };
  const replay = await pitchRpc(ctx, { action: 'workspace_handoff_replay', projectId, taskId, request });
  if (replay !== null && handoff.source.kind !== 'ai-evidence') return reviewSchema.parse(replay);
  const review = await prepareHandoff(ctx, handoff, stackingPort);
  if (review.status !== 'ready' || review.fingerprint !== command.fingerprint) throw new Error('PITCH_HANDOFF_CHANGED');
  if (replay !== null) return reviewSchema.parse(replay);
  if (review.sourceCity && target.mode === 'create' && target.scope.city !== review.sourceCity) throw new Error('QUERY_DENIED');
  const create = target.mode === 'create' ? {
    title: target.title, scope: target.scope, themeId: target.themeId, themeVersion: target.themeVersion,
    context: projectContextSchema.parse({ buildingIds: review.buildingIds, language: review.language, period: review.period }),
  } : undefined;
  return reviewSchema.parse(await pitchRpc(ctx, {
    action: 'workspace_handoff_start', projectId, expectedVersion, taskId, sourceProjectId: randomUUID(), create,
    command: {
      part: { mode: 'handoff', ...(handoff.syncCaseCandidates ? { syncCaseCandidates: true } : {}), ...('stackingSource' in review
        ? { stackingSource: review.stackingSource, dataAsOf: review.binding.dataAsOf, observedOn: review.binding.observedOn }
        : { parameters: review.parameters }),
        language: review.language, dataVersion: review.version,
        policyVersion: review.binding.policyVersion, permissionRevision: review.binding.permissionRevision },
      replaceIds: [], creation: create, request,
    },
  }));
}
