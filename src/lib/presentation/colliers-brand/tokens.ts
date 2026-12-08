/**
 * Platform-wide Colliers official modern brand tokens.
 * Shared by Pitch Studio and any future business presentation modules.
 */

export const COLLIERS_TAGLINE = 'Accelerating success.';
export const COLLIERS_BRAND_ZH = '高力国际';
export const COLLIERS_BRAND_EN = 'Colliers';
export const COLLIERS_WEBSITE = 'colliers.com';
export const COLLIERS_LOGO_PATH = '/brand/colliers/colliers-logo.png';
export const COLLIERS_LOGO_ASPECT = 296 / 169;

/** Refined modern Colliers palette derived from 2025 China / APAC official masters. */
export const colliersBrandColors = {
  cobalt: '#1C54F4',
  brightBlue: '#4D93FF',
  iceBlue: '#C3E6FF',
  royalBlue: '#25408F',
  midnight: '#0B1C42',
  midnightDeep: '#071330',
  ink: '#0E1A33',
  secondary: '#4B5975',
  canvas: '#F6F8FB',
  surface: '#FFFFFF',
  soft: '#EAEFF6',
  line: '#D4DCE9',
  highlightSoft: '#E5EEFE',
  darkInk: '#F6F9FF',
  darkMuted: '#D6E4FA',
  darkLine: '#2B4270',
} as const;

/** Horizontal air-gradient stops used on full-bleed horizon covers and signature closings. */
export const colliersHorizonShade = [
  [0, 0.90],
  [36, 0.78],
  [62, 0.22],
  [100, 0.03],
] as const;

export const colliersSignatureShade = [
  [0, 0.94],
  [42, 0.84],
  [74, 0.34],
  [100, 0.12],
] as const;

export const colliersThemeTokens = {
  canvas: colliersBrandColors.canvas,
  surface: colliersBrandColors.surface,
  soft: colliersBrandColors.soft,
  ink: colliersBrandColors.ink,
  secondary: colliersBrandColors.secondary,
  accent: colliersBrandColors.cobalt,
  line: colliersBrandColors.line,
  darkSurface: colliersBrandColors.midnight,
  darkInk: colliersBrandColors.darkInk,
  darkMuted: colliersBrandColors.darkMuted,
  darkAccent: colliersBrandColors.brightBlue,
  highlightSoft: colliersBrandColors.highlightSoft,
  chart: [
    colliersBrandColors.midnight,
    colliersBrandColors.cobalt,
    '#5A7096',
    colliersBrandColors.brightBlue,
  ] as readonly [string, string, string, string],
} as const;

export const colliersShellVariantIds = {
  covers: ['colliers-editorial', 'colliers-midnight', 'colliers-horizon'] as const,
  agendas: ['colliers-agenda', 'clean-index'] as const,
  dividers: ['colliers-midnight', 'colliers-light'] as const,
  closings: ['colliers-signature', 'colliers-advisory'] as const,
} as const;

export function isColliersShellVariant(variant: string): boolean {
  return variant.startsWith('colliers-');
}
