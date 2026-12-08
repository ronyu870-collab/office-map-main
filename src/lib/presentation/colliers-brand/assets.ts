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
  | 'case-harbour';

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
};

export const colliersBrandAssetList: readonly ColliersBrandAsset[] = Object.values(colliersBrandAssets);

export function colliersDefaultMedia(role: ColliersAssetRole) {
  const { src, alt, focalX, focalY } = colliersBrandAssets[role];
  return { src, alt, fit: 'cover' as const, focalX, focalY };
}
