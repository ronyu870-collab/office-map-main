import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_BUILDING_TIER_MIN_ZOOM, MAP_PROJECT_ZOOM } from '../runtime/mapMarkerZoom';

const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

describe('map marker visual continuity', () => {
  it('uses readable overview circles and circular markers at closer zooms', () => {
    const renderer = read('src/app/map/runtime/mapNativeMarkerRenderer.ts');
    const css = read('src/app/map/map-native-overlays.css');
    const activeRenderer = read('src/app/map/runtime/mapVisualHierarchyV3.ts');

    const bubble = css.match(/\.map-submarket-bubble \{([^}]+)\}/)?.[1];
    expect(bubble).toContain('--sm-size: 116px');
    expect(bubble).toContain('width: var(--sm-size)');
    expect(bubble).toContain('height: var(--sm-size)');
    expect(bubble).toContain('border-radius: 50%');
    expect(bubble).toContain('background: var(--sm-accent)');
    expect(css).toContain('.map-submarket-bubble[hidden]');

    expect(renderer).toContain('function dotImage');
    expect(renderer).toContain('size: new Size(12, 12)');
    expect(renderer).toContain('anchor: new Pixel(6, 6)');
    expect(renderer).toContain('function detailBubbleImage');
    expect(renderer).toContain("type: 'image'");
    expect(renderer).toContain('size: [34, 34]');
    expect(activeRenderer).toContain("size: [34, 34], anchor: 'center'");

    // High-zoom markers must not regress to tiny rectangular text backgrounds.
    expect(renderer).not.toContain('backgroundColor: visual.background');
  });

  it('uses a restrained but distinguishable default palette', () => {
    const renderer = read('src/app/map/runtime/mapNativeMarkerRenderer.ts');

    expect(renderer).toContain("gradeA: '#245b78'");
    expect(renderer).toContain("gradeB: '#4f7968'");
    expect(renderer).toContain("gradeBP: '#9b6948'");
    expect(renderer).toContain("neutral: '#8794a4'");
  });

  it('preserves zoom hysteresis and fully opaque submarket markers', () => {
    const renderer = read('src/app/map/runtime/mapNativeMarkerRenderer.ts');

    expect(renderer).toContain('submarketMax: 11.58');
    expect(renderer).toContain('dotMin: 11.05');
    expect(MAP_BUILDING_TIER_MIN_ZOOM).toBeLessThan(12.5);
    expect(MAP_PROJECT_ZOOM.detailMin).toBeLessThan(MAP_BUILDING_TIER_MIN_ZOOM);
    expect(MAP_PROJECT_ZOOM.dotMax).toBeGreaterThan(MAP_BUILDING_TIER_MIN_ZOOM);
    expect(MAP_PROJECT_ZOOM.nameFull).toBeLessThan(13.1);
    expect(renderer).toContain('function stableMode');
    expect(renderer).toContain("active === 'dot' && zoom >= 11.14 && zoom < MAP_BUILDING_TIER_MIN_ZOOM");
    expect(renderer).toContain("marker.setOpacity?.(activeTier === 'submarket' ? 1 : 0)");
    expect(renderer).toContain('smoothStep(11.08, 11.34, zoom)');
    expect(renderer).toContain("map.on?.('zoomchange', onZoomChange)");
  });

  it('opens building detail after zoom settles rather than relying on one brittle timeout', () => {
    const renderer = read('src/app/map/runtime/mapNativeMarkerRenderer.ts');

    expect(renderer).toContain('const openAfterZoom = (building: any) =>');
    expect(renderer).toContain("map.on?.('zoomend', finish)");
    expect(renderer).toContain("map.off?.('zoomend', finish)");
    expect(renderer).toContain('window.setTimeout(finish, 700)');
    expect(renderer).toContain('window.clearTimeout(fallbackTimer)');
  });
});
