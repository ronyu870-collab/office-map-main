import { mediaTermsMatch, searchMediaCatalog, type MediaAsset } from './catalog';

export function selectMarketReference(
  assets: readonly MediaAsset[],
  { submarket, grade, module = 'map' }: { submarket?: string | null; grade?: string | null; module?: 'map' | 'research' },
) {
  const local = submarket ? assets.filter(asset => asset.submarkets.some(name => mediaTermsMatch(submarket, name))) : [];
  const premium = /^(?:A|P|甲级|超甲级)$/.test(grade ?? '');
  const park = /^(?:BP|产业园)$/.test(grade ?? '');
  const query = {
    module, slideUse: 'card', aspect: '16:9' as const, submarket: submarket ?? undefined,
    keywords: premium ? '总部 headquarters' : park ? '园区 campus' : '商务 办公',
    limit: 1,
  };
  return searchMediaCatalog(local, { ...query, category: 'beijing-submarkets' })[0]
    ?? searchMediaCatalog(assets, { ...query, category: 'architecture-details' })[0];
}
