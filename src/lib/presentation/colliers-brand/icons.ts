/**
 * Curated Colliers official linear icon library extracted directly from the
 * 2025 China / APAC presentation masters and standardized to brand tones.
 * Provided as crisp 96x96 transparent PNGs so web canvas, PDF and native PPTX
 * render with identical sharpness.
 */

export const colliersIconIds = [
  'office-tower',
  'building-search',
  'building-star',
  'strategy-play',
  'market-trend',
  'cost-coins',
  'cost-savings',
  'handshake',
  'contract-sign',
  'blueprint-ruler',
  'project-gear',
  'workstream-nodes',
  'checklist',
  'trophy',
  'key-handover',
  'map-location',
  'esg-tree',
  'team-people',
  'global-network',
  'accelerate-up',
] as const;

export type ColliersIconId = typeof colliersIconIds[number];
export type ColliersIconTone = 'cobalt' | 'ink';

export const colliersIconLabels: Record<ColliersIconId, { zh: string; en: string }> = {
  'office-tower': { zh: '写字楼宇', en: 'Office Tower' },
  'building-search': { zh: '选址评估', en: 'Site Evaluation' },
  'building-star': { zh: '首选地标', en: 'Preferred Landmark' },
  'strategy-play': { zh: '情景战略', en: 'Scenario Strategy' },
  'market-trend': { zh: '市场洞察', en: 'Market Trend' },
  'cost-coins': { zh: '成本测算', en: 'Cost Model' },
  'cost-savings': { zh: '节费激励', en: 'Cost Savings' },
  handshake: { zh: '利益一致', en: 'Client Alignment' },
  'contract-sign': { zh: '租约谈判', en: 'Lease Negotiation' },
  'blueprint-ruler': { zh: '空间策略', en: 'Workplace Strategy' },
  'project-gear': { zh: '工程交付', en: 'Project Delivery' },
  'workstream-nodes': { zh: '跨条线协同', en: 'Integrated Workstreams' },
  checklist: { zh: '核验清单', en: 'Due Diligence' },
  trophy: { zh: '交付成果', en: 'Outcome' },
  'key-handover': { zh: '接房入驻', en: 'Handover' },
  'map-location': { zh: '区位交通', en: 'Location & Transit' },
  'esg-tree': { zh: 'ESG 可持续', en: 'ESG & Sustainability' },
  'team-people': { zh: '顾问团队', en: 'Advisory Team' },
  'global-network': { zh: '全球平台', en: 'Global Network' },
  'accelerate-up': { zh: '加速成功', en: 'Accelerating Success' },
};

export function colliersIconPath(id: ColliersIconId, tone: ColliersIconTone = 'cobalt'): string {
  return `/brand/colliers/icons/${id}-${tone}.png`;
}

export function colliersIconMedia(id: ColliersIconId, tone: ColliersIconTone = 'cobalt') {
  return {
    src: colliersIconPath(id, tone),
    alt: colliersIconLabels[id].zh,
    fit: 'contain' as const,
    focalX: 50,
    focalY: 50,
  };
}

export const colliersMarketIconIds: readonly ColliersIconId[] = ['market-trend', 'office-tower', 'building-search', 'accelerate-up'];
export const colliersHighlightIconIds: readonly ColliersIconId[] = ['map-location', 'office-tower', 'esg-tree', 'key-handover'];
export const colliersDiffIconIds: readonly ColliersIconId[] = ['global-network', 'handshake', 'trophy'];
