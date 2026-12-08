/**
 * Curated high-resolution brand photography extracted directly from Colliers
 * 2025 China & APAC official presentation masters for platform-wide reuse.
 */

export type ColliersAssetRole =
  | 'cover-editorial'
  | 'cover-midnight'
  | 'cover-horizon'
  | 'agenda'
  | 'divider-midnight'
  | 'divider-light'
  | 'closing-signature'
  | 'closing-advisory'
  | 'case-landmark'
  | 'case-harbour'
  | 'brand-3d-blue'
  | 'brand-rings'
  | 'arch-curved-sky'
  | 'arch-wood-metal'
  | 'arch-cbd-aerial'
  | 'arch-timber-canopy'
  | 'esg-canopy-towers'
  | 'esg-solar-grid'
  | 'workplace-pods'
  | 'workplace-boardroom'
  | 'sector-logistics'
  | 'sector-retail';

export interface ColliersBrandAsset {
  id: ColliersAssetRole;
  src: string;
  alt: string;
  altEn: string;
  focalX: number;
  focalY: number;
  sourceTemplate: 'china-2025' | 'apac-tr-2024' | 'apac-generic-2024';
}

export const colliersBrandAssets: Record<ColliersAssetRole, ColliersBrandAsset> = {
  'cover-editorial': {
    id: 'cover-editorial',
    src: '/brand/colliers/cover-atrium.jpg',
    alt: '高力官方 · 现代办公中庭',
    altEn: 'Colliers · Modern Office Atrium',
    focalX: 50,
    focalY: 45,
    sourceTemplate: 'apac-tr-2024',
  },
  'cover-midnight': {
    id: 'cover-midnight',
    src: '/brand/colliers/cover-towers.jpg',
    alt: '高力官方 · 暮光甲级楼群',
    altEn: 'Colliers · Twilight Towers',
    focalX: 50,
    focalY: 35,
    sourceTemplate: 'china-2025',
  },
  'cover-horizon': {
    id: 'cover-horizon',
    src: '/brand/colliers/cover-skyline.jpg',
    alt: '高力官方 · 城市商务天际线',
    altEn: 'Colliers · City Skyline',
    focalX: 52,
    focalY: 42,
    sourceTemplate: 'china-2025',
  },
  agenda: {
    id: 'agenda',
    src: '/brand/colliers/agenda-glass.jpg',
    alt: '高力官方 · 玻璃幕墙光影',
    altEn: 'Colliers · Architectural Glass Light',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'divider-midnight': {
    id: 'divider-midnight',
    src: '/brand/colliers/divider-perspective.jpg',
    alt: '高力官方 · 摩天楼群透视',
    altEn: 'Colliers · Skyscraper Perspective',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'divider-light': {
    id: 'divider-light',
    src: '/brand/colliers/divider-lobby.jpg',
    alt: '高力官方 · 甲级写字楼大堂',
    altEn: 'Colliers · Grade-A Office Lobby',
    focalX: 50,
    focalY: 45,
    sourceTemplate: 'china-2025',
  },
  'closing-signature': {
    id: 'closing-signature',
    src: '/brand/colliers/closing-waves.jpg',
    alt: '高力官方 · 品牌蓝流体折面',
    altEn: 'Colliers · Signature Blue Waves',
    focalX: 78,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'closing-advisory': {
    id: 'closing-advisory',
    src: '/brand/colliers/closing-advisors.jpg',
    alt: '高力官方 · 商务顾问连廊',
    altEn: 'Colliers · Advisory Team Walkway',
    focalX: 50,
    focalY: 40,
    sourceTemplate: 'china-2025',
  },
  'case-landmark': {
    id: 'case-landmark',
    src: '/brand/colliers/case-landmark.jpg',
    alt: '高力官方 · 现代地标综合体',
    altEn: 'Colliers · Modern Landmark Complex',
    focalX: 50,
    focalY: 45,
    sourceTemplate: 'china-2025',
  },
  'case-harbour': {
    id: 'case-harbour',
    src: '/brand/colliers/case-harbour.jpg',
    alt: '高力官方 · 国际海港商务区',
    altEn: 'Colliers · International Harbour CBD',
    focalX: 50,
    focalY: 48,
    sourceTemplate: 'apac-generic-2024',
  },
  'brand-3d-blue': {
    id: 'brand-3d-blue',
    src: '/brand/colliers/brand-3d-blue.jpg',
    alt: '高力官方 · 3D 钴蓝几何视觉',
    altEn: 'Colliers · 3D Cobalt Geometry',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'apac-generic-2024',
  },
  'brand-rings': {
    id: 'brand-rings',
    src: '/brand/colliers/brand-rings.jpg',
    alt: '高力官方 · 冰蓝雕塑光环',
    altEn: 'Colliers · Ice Blue Sculptural Rings',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'apac-generic-2024',
  },
  'arch-curved-sky': {
    id: 'arch-curved-sky',
    src: '/brand/colliers/arch-curved-sky.jpg',
    alt: '高力官方 · 晴空流线双塔',
    altEn: 'Colliers · Curved Sky Towers',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'arch-wood-metal': {
    id: 'arch-wood-metal',
    src: '/brand/colliers/arch-wood-metal.jpg',
    alt: '高力官方 · 木纹金属建筑肌理',
    altEn: 'Colliers · Architectural Wood & Metal',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'arch-cbd-aerial': {
    id: 'arch-cbd-aerial',
    src: '/brand/colliers/arch-cbd-aerial.jpg',
    alt: '高力官方 · 核心商圈楼群航拍',
    altEn: 'Colliers · CBD Aerial Towers',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'apac-generic-2024',
  },
  'arch-timber-canopy': {
    id: 'arch-timber-canopy',
    src: '/brand/colliers/arch-timber-canopy.jpg',
    alt: '高力官方 · 建筑穹顶与塔楼',
    altEn: 'Colliers · Timber Canopy & Towers',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'apac-generic-2024',
  },
  'esg-canopy-towers': {
    id: 'esg-canopy-towers',
    src: '/brand/colliers/esg-canopy-towers.jpg',
    alt: '高力官方 · 绿色生态写字楼',
    altEn: 'Colliers · ESG Green Canopy Towers',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'esg-solar-grid': {
    id: 'esg-solar-grid',
    src: '/brand/colliers/esg-solar-grid.jpg',
    alt: '高力官方 · 低碳光伏矩阵',
    altEn: 'Colliers · Solar ESG Matrix',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'workplace-pods': {
    id: 'workplace-pods',
    src: '/brand/colliers/workplace-pods.jpg',
    alt: '高力官方 · 现代静音协作空间',
    altEn: 'Colliers · Modern Collaboration Pods',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'apac-generic-2024',
  },
  'workplace-boardroom': {
    id: 'workplace-boardroom',
    src: '/brand/colliers/workplace-boardroom.jpg',
    alt: '高力官方 · 落地窗高管会议室',
    altEn: 'Colliers · Executive Boardroom',
    focalX: 50,
    focalY: 45,
    sourceTemplate: 'china-2025',
  },
  'sector-logistics': {
    id: 'sector-logistics',
    src: '/brand/colliers/sector-logistics.jpg',
    alt: '高力官方 · 高标现代物流仓储',
    altEn: 'Colliers · Grade-A Logistics Warehouse',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'china-2025',
  },
  'sector-retail': {
    id: 'sector-retail',
    src: '/brand/colliers/sector-retail.jpg',
    alt: '高力官方 · 高端零售商业空间',
    altEn: 'Colliers · Prime Retail Space',
    focalX: 50,
    focalY: 50,
    sourceTemplate: 'apac-generic-2024',
  },
};

export const colliersBrandAssetList: readonly ColliersBrandAsset[] = Object.values(colliersBrandAssets);

export function colliersDefaultMedia(role: ColliersAssetRole, language?: 'zh' | 'en' | 'bilingual') {
  const { src, alt, altEn, focalX, focalY } = colliersBrandAssets[role];
  return { src, alt: language === 'en' ? altEn : alt, fit: 'cover' as const, focalX, focalY };
}
