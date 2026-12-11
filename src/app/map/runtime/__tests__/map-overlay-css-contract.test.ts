import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('map overlay hierarchy css', () => {
  it('keeps submarket bubbles hard-hidden in dot/building tiers even while zooming', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/map/map-native-overlays.css'), 'utf8');

    expect(css).toContain('body:has(#map-container[data-marker-tier="dot"]) .map-submarket-bubble');
    expect(css).toContain('body:has(#map-container[data-marker-tier="building"]) .map-submarket-bubble');
    expect(css).toContain('display: none !important;');
    expect(css).not.toContain('#map-container:not(.map-is-zooming)[data-marker-tier="dot"]');
    expect(css).not.toContain('#map-container:not(.map-is-zooming)[data-marker-tier="building"]');
  });
  it('uses a legible opaque secondary palette on pointer and touch screens', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/map/map-native-overlays.css'), 'utf8');
    const secondary = css.split('#map-container[data-submarket-filtered] .map-submarket-bubble[aria-pressed="false"] {')[1]?.split('}')[0];
    expect(secondary).not.toContain('opacity');
    const fill = secondary.match(/background: (#\w+);/)?.[1];
    const text = secondary.match(/color: (#\w+);/)?.[1];
    expect(fill).toBe('#e2e8ee');
    expect(text).toBe('#243647');
    const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
      const channel = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
      return sum + weight * (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
    }, 0);
    expect((luminance(fill!) + .05) / (luminance(text!) + .05)).toBeGreaterThanOrEqual(7);
    expect(css).toContain('[aria-pressed="false"]:focus-visible { border-color: #76899c; }');
    expect(css).toContain('[aria-pressed="false"]:hover { border-color: #76899c; }');
  });
  it('keeps expanded legacy submarket bubbles circular', () => {
    const workbench = readFileSync(resolve(process.cwd(), 'src/app/map/map-workbench.css'), 'utf8');
    const legacy = readFileSync(resolve(process.cwd(), 'src/services/MapController.ts'), 'utf8');
    expect(workbench).not.toContain('.amap-marker > div[style*="width: 82px; height: 82px"]');
    expect(legacy).toContain('createSubmarketBubble({ name, summary, mode: renderMode');
    expect(legacy).not.toContain('width: 102px; height: 102px; border-radius: 50%');
    expect(workbench).toContain('.map-future-supply-marker');
  });

});
