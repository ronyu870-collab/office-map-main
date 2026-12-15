import { mayReadBusinessEvidence, type BusinessQueryContext, type DataAuthority, type VerifiedQueryIdentity } from '@/src/lib/business-core';
import { readQuerySnapshots } from '@/src/lib/business-core/queries/snapshotReader';
import type { BuildingSelection } from '@/src/lib/business-core/entities/buildingNavigation';
import { ColliersError } from './errors';

export async function readMapSelection(context: BusinessQueryContext & { actor: VerifiedQueryIdentity }, authority: DataAuthority, selection: BuildingSelection) {
  const [snapshot] = await readQuerySnapshots(context.client, context.actor, authority, {
    operation: 'list', fields: [], period: null, scope: { inventory: 'tracked', buildingIds: selection.ids },
  }, context.request.signal);
  const rows = new Map(snapshot.rows.map(row => [row.id, row.name]));
  if (rows.size !== selection.ids.length || selection.ids.some(id => !rows.has(id))) throw new ColliersError('FORBIDDEN');
  await mayReadBusinessEvidence(context, authority.permissionRevision);
  return selection.ids.map(id => ({ id, name: rows.get(id)! }));
}
