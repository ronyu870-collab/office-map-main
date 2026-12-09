import type { PitchScope } from './content';

type PitchScopeGrant = { organizationId: string; region: string | null; city: string | null; businessLine: string | null };

export function scopeCovers(grant: PitchScopeGrant, scope: PitchScope) {
  return grant.organizationId === scope.organizationId
    && (grant.region === null || grant.region === scope.region)
    && (grant.city === null || grant.city === scope.city)
    && (grant.businessLine === null || grant.businessLine === scope.businessLine);
}

export function pitchCreationScopes(grants: readonly PitchScopeGrant[], city = '北京'): PitchScope[] {
  const scopes = new Map<string, PitchScope>();
  for (const { organizationId, region, city, businessLine } of grants) {
    if (region && city && businessLine) {
      const scope = { organizationId, region, city, businessLine };
      scopes.set(JSON.stringify(scope), scope);
    }
  }
  for (const grant of grants) {
    if ([...scopes.values()].some(scope => scopeCovers(grant, scope))) continue;
    const scope = { organizationId: grant.organizationId, region: grant.region ?? '华北',
      city: grant.city ?? city, businessLine: grant.businessLine ?? '研究' };
    scopes.set(JSON.stringify(scope), scope);
  }
  return [...scopes.values()];
}
