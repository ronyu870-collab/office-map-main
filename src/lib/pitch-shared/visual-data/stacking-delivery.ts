import { AuditBudget, cancelDelivery, retainBudget } from '../../audit/protectedDelivery';
import { withCriticalAudit } from '@/src/lib/serverAudit';
import type { PitchContext } from '../data/store';
import type { ProposalAudience } from '../../pitch/integration-contracts';
import type { ExportFormat } from '../../pitch/render/format';
import { pinnedVisualInput } from '../../pitch/visual-data/reference';
import { resolveReferencedVisualMedia } from '../../pitch/visual-data/resolve';

type Delivery = { audience: ProposalAudience; format: ExportFormat | 'pdf'; stage: 'export' | 'download' };

/** Use immutable pins from the selected persisted pages or export manifest.
 * Only release the prepared result after source reauthorization and durable source audit. */
export async function withAuditedStackingDelivery(ctx: PitchContext, selectedPins: readonly unknown[],
  delivery: Delivery, prepare: () => Promise<Response>): Promise<Response> {
  if (selectedPins.length > 200) throw new Error('PITCH_VISUAL_SCOPE_TOO_LARGE');
  const pins = selectedPins.map(pin => pinnedVisualInput.parse(pin))
    .filter(pin => pin.origin.type === 'stacking-snapshot' || pin.kind === 'stacking-plan');
  if (!pins.length) return prepare();
  const reauthorize = () => resolveReferencedVisualMedia(ctx, pins, [], delivery.audience);
  await reauthorize();

  const byBuilding = new Map<string, Map<string, string>>();
  for (const pin of pins) {
    if (pin.origin.type !== 'stacking-snapshot') throw new Error('PITCH_INVALID');
    const buildingId = pin.origin.buildingId;
    const references = byBuilding.get(buildingId) ?? new Map<string, string>();
    references.set(pin.id, pin.versionHash);
    byBuilding.set(buildingId, references);
  }
  const budget = new AuditBudget();
  const auditedPreparation = [...byBuilding].reduceRight<() => Promise<Response>>((run, [buildingId, references]) => () =>
    withCriticalAudit(ctx.client, {
      user_id: ctx.identity.actorId, action_type: 'STACKING_PLAN_EXPORT', module: 'stacking-plan',
      target_table: 'buildings', target_id: buildingId,
      details: { entry: 'pitch', building_id: buildingId, format: delivery.format, stage: delivery.stage,
        phase: 'export_requested', source_versions: [...references].map(([visualId, version]) => ({ visual_id: visualId, version })) },
    }, 'pitch/stacking-delivery', async record => {
      const response = await run();
      if (response.ok) record({ phase: 'export_authorized', stage: delivery.stage, format: delivery.format });
      return response;
    }, true, budget), async () => {
    const response = await prepare();
    if (response.ok) {
      try { await reauthorize(); }
      catch (error) { await cancelDelivery(response, error); throw error; }
      retainBudget(response, budget);
    }
    return response;
  });
  return auditedPreparation();
}
