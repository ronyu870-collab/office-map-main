// Stable IDs keep saved decks and their media references readable.
export const themeIds = [
  'colliers-official', 'warm-atelier', 'pine-editorial', 'obsidian-bronze', 'swiss-slate',
  'executive-navy', 'modern-slate', 'architectural-stone', 'colliers-ink', 'warm-editorial',
] as const;
export const designSpec = {
  minFontPx: 12, title: 25, body: 14, reserve: 0.12,
  fonts: ['Microsoft YaHei', 'PingFang SC', 'Calibri', 'Arial'],
  images: { property: 'verified-same-building', missing: 'data-only', generic: 'unique-library-asset' },
  themes: {
    'colliers-official': { name: '高力官方深蓝', canvas: '#F5F7FA', surface: '#FCFDFE', soft: '#E6EEF6', accent: '#003E7E', ink: '#132238' },
    'warm-atelier': { name: '暖砂古铜画册', canvas: '#F7F5F0', surface: '#FCFBF8', soft: '#EAE3D6', accent: '#9B6B36', ink: '#191816' },
    'pine-editorial': { name: '雅致墨翠咨询', canvas: '#F6F7F4', surface: '#FCFDFB', soft: '#E3ECE8', accent: '#1D5B47', ink: '#141D1A' },
    'obsidian-bronze': { name: '投行黑曜陶土', canvas: '#F6F3EE', surface: '#FCFBF8', soft: '#EAE4DC', accent: '#8F4F32', ink: '#14171D' },
    'swiss-slate': { name: '瑞士石板画册', canvas: '#F4F4F2', surface: '#FAFAF8', soft: '#E5E4E0', accent: '#9C4A2F', ink: '#141619' },
    'executive-navy': { name: '城市暮色深蓝', canvas: '#F6F5F1', surface: '#FCFCFA', soft: '#E8EBF0', accent: '#1B4B7A', ink: '#172033' },
    'modern-slate': { name: '科技浅银蓝', canvas: '#F2F5F9', surface: '#FAFBFD', soft: '#E4ECF5', accent: '#0B5598', ink: '#162033' },
    'architectural-stone': { name: '律所大理石', canvas: '#F4F1EC', surface: '#FCFBF9', soft: '#E9E2D8', accent: '#8C6A3D', ink: '#231F1C' },
    'colliers-ink': { name: '洁净生命绿', canvas: '#F1F6F2', surface: '#FAFDFB', soft: '#E1EDE5', accent: '#276B52', ink: '#1C352B' },
    'warm-editorial': { name: '现代人才暖杏', canvas: '#F8F2EA', surface: '#FCFBF8', soft: '#EDE1D4', accent: '#A35834', ink: '#2E2620' },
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

export const studioLayoutKinds = [
  'cover', 'agenda', 'chapter-divider', 'executive-summary',
  'chart-insight', 'kpi-showcase', 'positioning-matrix', 'location-schematic', 'market-overview',
  'dual-showcase', 'comparison', 'spotlight', 'monograph-spread', 'property-gallery', 'project-highlights',
  'cost-model', 'cost-waterfall',
  'decision-matrix', 'scenario-options', 'key-points',
  'process-flow', 'funnel-stages', 'matrix-2x2', 'layered-architecture', 'pros-cons-split',
  'timeline', 'workstream-roadmap', 'value-proposition', 'case-study', 'team-roster',
  'freeform', 'closing-contact',
] as const;
export type StudioLayout = typeof studioLayoutKinds[number];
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
