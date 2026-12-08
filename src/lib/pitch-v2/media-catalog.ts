import { colliersBrandAssets } from '@/src/lib/presentation/colliers-brand';
import type { PitchScenario } from './outline-types';
import type { PitchMedia } from './types';

export const pitchMediaCategories = {
  colliers: '高力官方图库', cover: '封面与章节', market: '北京商圈', interior: '大堂空间', industry: '行业配套',
} as const;
export type PitchMediaCategory = keyof typeof pitchMediaCategories;

const entries = {
  dawn: ['cover', 'cover-cbd-dawn', 'CBD 清晨天际线'],
  twilight: ['cover', 'cover-cbd-twilight', 'CBD 蓝调夜景'],
  headquarters: ['cover', 'cover-headquarters-facade', '核心区总部立面'],
  facade: ['cover', 'cover-architectural-facade', '现代建筑立面'],
  closing: ['cover', 'closing-city-dusk', '城市黄昏'],
  divider: ['cover', 'divider-minimal-stone', '极简石材光影'],
  cbd: ['market', 'submarket-cbd-towers', 'CBD 商务楼群'],
  wangjing: ['market', 'submarket-wangjing-tech', '望京科技园区'],
  lize: ['market', 'submarket-lize-atrium', '丽泽商务中庭'],
  yansha: ['market', 'submarket-yansha-embassy', '燕莎使馆区街景'],
  lobby: ['interior', 'interior-grand-lobby', '写字楼抵达大堂'],
  boardroom: ['interior', 'interior-boardroom-skyline', '高空董事会议室'],
  lounge: ['interior', 'interior-executive-lounge', '行政会客厅'],
  law: ['industry', 'industry-law-reception', '律所接待空间'],
  finance: ['industry', 'industry-finance-trading', '金融交易办公空间'],
  tech: ['industry', 'industry-tech-collaboration', '科技协作办公空间'],
  lifeScience: ['industry', 'industry-life-science', '生命科学办公空间'],
  terrace: ['industry', 'space-esg-terrace', '绿色屋顶露台'],
  elevators: ['industry', 'space-elevator-core', '电梯厅与垂直动线'],
} as const satisfies Record<string, readonly [PitchMediaCategory, string, string]>;

type PhotoKey = keyof typeof entries;
type CatalogPhoto = PitchMedia & { category: PitchMediaCategory };

export const pitchPhotos = {
  ...(Object.fromEntries(Object.entries(entries).map(([id, [category, file, alt]]) => [
    id, { category, src: `/pitch-studio/${file}.webp`, alt },
  ])) as Record<PhotoKey, CatalogPhoto>),
  colliersAtrium: { category: 'colliers' as const, src: colliersBrandAssets['cover-editorial'].src, alt: colliersBrandAssets['cover-editorial'].alt, focalX: colliersBrandAssets['cover-editorial'].focalX, focalY: colliersBrandAssets['cover-editorial'].focalY },
  colliersTowers: { category: 'colliers' as const, src: colliersBrandAssets['cover-midnight'].src, alt: colliersBrandAssets['cover-midnight'].alt, focalX: colliersBrandAssets['cover-midnight'].focalX, focalY: colliersBrandAssets['cover-midnight'].focalY },
  colliersSkyline: { category: 'colliers' as const, src: colliersBrandAssets['cover-horizon'].src, alt: colliersBrandAssets['cover-horizon'].alt, focalX: colliersBrandAssets['cover-horizon'].focalX, focalY: colliersBrandAssets['cover-horizon'].focalY },
  colliersGlass: { category: 'colliers' as const, src: colliersBrandAssets.agenda.src, alt: colliersBrandAssets.agenda.alt, focalX: colliersBrandAssets.agenda.focalX, focalY: colliersBrandAssets.agenda.focalY },
  colliersPerspective: { category: 'colliers' as const, src: colliersBrandAssets['divider-midnight'].src, alt: colliersBrandAssets['divider-midnight'].alt, focalX: colliersBrandAssets['divider-midnight'].focalX, focalY: colliersBrandAssets['divider-midnight'].focalY },
  colliersLobby: { category: 'colliers' as const, src: colliersBrandAssets['divider-light'].src, alt: colliersBrandAssets['divider-light'].alt, focalX: colliersBrandAssets['divider-light'].focalX, focalY: colliersBrandAssets['divider-light'].focalY },
  colliersWaves: { category: 'colliers' as const, src: colliersBrandAssets['closing-signature'].src, alt: colliersBrandAssets['closing-signature'].alt, focalX: colliersBrandAssets['closing-signature'].focalX, focalY: colliersBrandAssets['closing-signature'].focalY },
  colliersAdvisors: { category: 'colliers' as const, src: colliersBrandAssets['closing-advisory'].src, alt: colliersBrandAssets['closing-advisory'].alt, focalX: colliersBrandAssets['closing-advisory'].focalX, focalY: colliersBrandAssets['closing-advisory'].focalY },
  colliersLandmark: { category: 'colliers' as const, src: colliersBrandAssets['case-landmark'].src, alt: colliersBrandAssets['case-landmark'].alt, focalX: colliersBrandAssets['case-landmark'].focalX, focalY: colliersBrandAssets['case-landmark'].focalY },
  colliersHarbour: { category: 'colliers' as const, src: colliersBrandAssets['case-harbour'].src, alt: colliersBrandAssets['case-harbour'].alt, focalX: colliersBrandAssets['case-harbour'].focalX, focalY: colliersBrandAssets['case-harbour'].focalY },
};

export const pitchMediaCatalog: CatalogPhoto[] = Object.values(pitchPhotos);

export function matchPitchPhoto({ scenario, submarket = '', topic = '', use = 'space', authorized }: {
  scenario?: PitchScenario;
  submarket?: string;
  topic?: string;
  use?: 'cover' | 'market' | 'space' | 'closing' | 'divider';
  authorized?: PitchMedia;
}): PitchMedia {
  if (authorized) return authorized;
  if (use === 'closing') return pitchPhotos.closing;
  if (use === 'divider') return pitchPhotos.divider;
  const market = /望京|酒仙桥|Wangjing/i.test(submarket) ? pitchPhotos.wangjing
    : /丽泽|Lize/i.test(submarket) ? pitchPhotos.lize : /燕莎|使馆|Yansha/i.test(submarket) ? pitchPhotos.yansha
      : /CBD|国贸|建国门/i.test(submarket) ? pitchPhotos.cbd : undefined;
  if (use === 'market') return market ?? pitchPhotos.headquarters;
  if (use === 'cover') {
    if (scenario === 'quarterly-brief') return pitchPhotos.twilight;
    if (scenario === 'single-building' || scenario === 'leasing-agency') return market ?? pitchPhotos.headquarters;
    return market && market !== pitchPhotos.cbd ? market : pitchPhotos.dawn;
  }
  if (/ESG|露台|绿色/i.test(topic)) return pitchPhotos.terrace;
  if (/电梯|候梯|垂直动线/.test(topic)) return pitchPhotos.elevators;
  if (/律所|律师|法律|law firm/i.test(topic)) return pitchPhotos.law;
  if (/金融|投行|交易|finance/i.test(topic)) return pitchPhotos.finance;
  if (/医药|制药|生命科学|pharma/i.test(topic)) return pitchPhotos.lifeScience;
  if (/科技|互联网|研发|technology/i.test(topic)) return pitchPhotos.tech;
  return market ?? (scenario === 'leasing-agency' ? pitchPhotos.lobby : pitchPhotos.boardroom);
}
