import { authorizePlan } from '../../intelligence/query/admission';
import type { QueryPlan } from '../../intelligence/query/plan';
import type { DataAuthority } from '../../intelligence/query/serverAuthority';

export function authorizeScopedPlan(plan: QueryPlan, authority: DataAuthority) {
  authorizePlan(plan, authority);
  if ((!authority.allSubmarkets && plan.scope.submarkets?.some(value => !authority.submarkets.includes(value)))
    || (!authority.allBuildings && plan.scope.buildingIds?.some(value => !authority.buildingIds.includes(value)))) throw new Error('QUERY_DENIED');
}
