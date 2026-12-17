import { expect, it } from 'vitest';
import { pitchThemes, pitchTypography } from '../../pitch-v2/themes';
import { pitchLayoutCatalog } from '../../pitch-v2/layout-catalog';
import { colliersTheme } from '../../charts/colliersTheme';
import { designSpec, fitsLayout, layoutLimits, studioLayoutKinds, themeIds, type ClassicLayout } from './spec';

it('统一十套商业视觉主题、明暗层次和跨平台字体，保留排版余量', () => {
  expect(Object.keys(pitchThemes)).toEqual([...themeIds]);
  expect(themeIds).toHaveLength(10);
  for (const id of themeIds) {
    const t = pitchThemes[id];
    for (const color of [t.canvas, t.soft, t.surface]) {
      expect(color).not.toBe('#FFFFFF');
      expect(Math.min(...color.slice(1).match(/../g)!.map(hex => parseInt(hex, 16)))).toBeGreaterThan(205);
    }
    expect(Math.max(...t.darkSurface.slice(1).match(/../g)!.map(hex => parseInt(hex, 16)))).toBeLessThan(90);
  }
  for (const font of [pitchTypography.fonts.zh, pitchTypography.fonts.latin, pitchTypography.fonts.serifZh, pitchTypography.fonts.serifLatin])
    expect(designSpec.fonts).toContain(font);
  expect(colliersTheme.textStyle.fontSize).toBeGreaterThanOrEqual(12);
  expect(designSpec.reserve).toBeGreaterThanOrEqual(.1);
  expect(designSpec.reserve).toBeLessThanOrEqual(.15);
});

it('核心版式与扩展商办咨询版式均受目录与边界约束', () => {
  expect(Object.keys(pitchLayoutCatalog)).toEqual([...studioLayoutKinds]);
  expect(studioLayoutKinds).toHaveLength(32);
  expect(Object.keys(layoutLimits)).toHaveLength(12);
  for (const kind of Object.keys(layoutLimits) as ClassicLayout[]) {
    const l = layoutLimits[kind];
    const title = '题'.repeat(l.title), item = '字'.repeat(l.pointChars);
    expect(fitsLayout(kind,title,Array(l.points).fill(item),l.rows,l.columns)).toBe(true);
    expect(fitsLayout(kind,title+'题')).toBe(false);
    expect(fitsLayout(kind,title,[item+'字'])).toBe(false);
    expect(fitsLayout(kind,title,Array(l.points+1).fill(item))).toBe(false);
    expect(fitsLayout(kind,title,[],l.rows+1)).toBe(false);
    expect(fitsLayout(kind,title,[],0,l.columns+1)).toBe(false);
  }
});
