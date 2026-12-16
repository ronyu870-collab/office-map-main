// Stable IDs keep saved decks and their media references readable.
export const themeIds = ['colliers-official', 'warm-atelier', 'pine-editorial', 'swiss-slate'] as const;
export const designSpec = {
  minFontPx: 12, title: 25, body: 14, reserve: 0.12,
  fonts: ['Microsoft YaHei', 'PingFang SC', 'Calibri', 'Arial'],
  images: { property: 'verified-same-building', missing: 'data-only', generic: 'unique-library-asset' },
  themes: {
    'colliers-official': { name: '高力浅雾', canvas: '#F2F5F6', surface: '#F8FAF9', soft: '#E2ECEF', accent: '#276187', ink: '#22343E' },
    'warm-atelier': { name: '暖雅米白', canvas: '#F7F5EF', surface: '#FCFAF5', soft: '#EFEAE0', accent: '#896037', ink: '#302D28' },
    'pine-editorial': { name: '浅青石韵', canvas: '#F2F6F2', surface: '#F8FAF6', soft: '#E2EDE6', accent: '#246553', ink: '#1D352F' },
    'swiss-slate': { name: '柔沙画册', canvas: '#F6F1E9', surface: '#FBF8F4', soft: '#EDE3D6', accent: '#935338', ink: '#362F2A' },
  },
} as const;
export const fontStack = designSpec.fonts.map(name => '"' + name + '"').join(', ');

function limits(title: number, points: number, pointChars: number, rows = 0, columns = 0) {
  return { title, points, pointChars, rows, columns };
}
export const layoutLimits = {
  cover: limits(26, 2, 40),
  agenda: limits(24, 6, 24),
  'executive-summary': limits(32, 4, 44),
  'key-points': limits(32, 5, 42),
  'chart-insight': limits(32, 3, 38, 8, 5),
  spotlight: limits(28, 6, 36, 6, 2),
  comparison: limits(30, 4, 32, 6, 5),
  'cost-model': limits(32, 4, 30, 6, 6),
  'cost-waterfall': limits(30, 5, 32, 5, 3),
  timeline: limits(30, 5, 36),
  freeform: limits(32, 4, 52),
  'closing-contact': limits(28, 4, 40),
} as const;
export type ClassicLayout = keyof typeof layoutLimits;
export function fitsLayout(kind: ClassicLayout, title: string, points: readonly string[] = [], rows = 0, columns = 0) {
  const max = layoutLimits[kind];
  return !!title.trim() && [...title].length <= max.title && points.length <= max.points
    && points.every(point => [...point].length <= max.pointChars)
    && rows <= max.rows && columns <= max.columns;
}

export const safeTextWidth = (width: number) => width * (1 - designSpec.reserve);
export function safeOfficeFonts(xml: string) {
  return xml.replace(/typeface="([^"]*)"/g, (attr, name) =>
    designSpec.fonts.includes(name) ? attr : 'typeface="Microsoft YaHei"');
}
