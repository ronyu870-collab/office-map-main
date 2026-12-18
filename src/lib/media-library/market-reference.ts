import { mediaTermsMatch, searchMediaCatalog, type MediaAsset } from './catalog';

export function selectMarketReference(
  assets: readonly MediaAsset[],
  { submarket, grade, module = 'map', variant = 0 }: { submarket?: string | null; grade?: string | null; module?: 'map' | 'research'; variant?: number },
) {
  const local = submarket ? assets.filter(asset => asset.submarkets.some(name => mediaTermsMatch(submarket, name))) : [];
  const premium = /^(?:A|P|甲级|超甲级)$/.test(grade ?? '');
  const park = /^(?:BP|产业园)$/.test(grade ?? '');
  const index = Number.isInteger(variant) && variant > 0 ? variant : 0;
  const query = {
    module, slideUse: 'card', aspect: '16:9' as const, submarket: submarket ?? undefined,
    keywords: premium ? '总部 headquarters' : park ? '园区 campus' : '商务 办公',
    limit: 12,
  };
  const localMatches = searchMediaCatalog(local, { ...query, category: 'beijing-submarkets' });
  if (localMatches.length) return localMatches[index % localMatches.length];
  const fallbackMatches = searchMediaCatalog(assets, { ...query, category: 'architecture-details' });
  return fallbackMatches.length ? fallbackMatches[index % fallbackMatches.length] : undefined;
}
