import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapController } from '@/src/services/MapController';
import { MAP_BUILDING_TIER_MIN_ZOOM } from '@/src/app/map/runtime/mapMarkerZoom';
import { mercatorPoint } from '@/src/app/map/runtime/mapExtent';

const examples = [
  { id: 'western', name: '西部项目', location_lng: 116.16, location_lat: 39.82 },
  { id: 'eastern', name: '东部项目', location_lng: 116.51, location_lat: 39.99 },
];
afterEach(() => { document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup(width = 800, height = 600) {
  const host = document.createElement('div'); document.body.append(host);
  host.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  const map = { getContainer: () => host, setZoomAndCenter: vi.fn() };
  const controller = new MapController(); Object.assign(controller, { map, AMap: {} });
  return { controller, map };
}
describe('MapController geographic extent', () => {
  it.each([[800,600], [320,160], [1200,220], [844,84]])('contains the actual extreme coordinates with marker room on %sx%s', (width, height) => {
    vi.useFakeTimers();
    const { controller, map } = setup(width, height);
    controller.fitToBuildings(examples as never);
    const [zoom, center] = map.setZoomAndCenter.mock.calls[0];
    const c = mercatorPoint(...center as [number,number]);
    for (const b of examples) {
      const p = mercatorPoint(b.location_lng, b.location_lat);
      const x = (p[0]-c[0])*256*2**zoom + width/2, y = (p[1]-c[1])*256*2**zoom + height/2;
      expect(x).toBeGreaterThan(30); expect(x).toBeLessThan(width-30);
      expect(y).toBeGreaterThan(25); expect(y).toBeLessThan(height-25);
    }
    vi.advanceTimersByTime(1000);
    expect(map.setZoomAndCenter).toHaveBeenCalledOnce();
  });
  it('caps single or identical coordinates and never relocates an empty region', () => {
    const { controller, map } = setup();
    controller.fitToBuildings([examples[0], examples[0]] as never);
    expect(map.setZoomAndCenter.mock.lastCall?.[0]).toBe(16);
    expect(map.setZoomAndCenter.mock.lastCall?.[1][0]).toBeCloseTo(116.16, 8);
    controller.fitToBuildings([]); expect(map.setZoomAndCenter).toHaveBeenCalledOnce();
  });
  it('keeps both ends of a wide submarket in the mobile viewport while fitting close desktop projects at label zoom', () => {
    const mobile = setup(390, 640);
    mobile.controller.fitToBuildings(examples as never, true);
    const [zoom, center, immediately] = mobile.map.setZoomAndCenter.mock.lastCall!;
    expect(zoom).toBeLessThan(MAP_BUILDING_TIER_MIN_ZOOM);
    expect(immediately).toBe(false);
    const [cx, cy] = mercatorPoint(...center as [number, number]);
    for (const project of examples) {
      const [x, y] = mercatorPoint(project.location_lng, project.location_lat);
      expect(Math.abs(x - cx) * 256 * 2 ** zoom).toBeLessThan(195);
      expect(Math.abs(y - cy) * 256 * 2 ** zoom).toBeLessThan(320);
    }

    const desktop = setup(1440, 900);
    desktop.controller.fitToBuildings([examples[0], { ...examples[1], location_lng: 116.18, location_lat: 39.83 }] as never, true);
    expect(desktop.map.setZoomAndCenter.mock.lastCall?.[0]).toBeGreaterThanOrEqual(MAP_BUILDING_TIER_MIN_ZOOM);
  });
  it('honors reduced motion without a later pan or zoom', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { controller, map } = setup(); controller.fitToBuildings(examples as never);
    expect(map.setZoomAndCenter.mock.lastCall?.slice(2)).toEqual([true, 0]);
    controller.resetToDefaultView(); expect(map.setZoomAndCenter.mock.lastCall?.slice(2)).toEqual([true, 0]);
  });
});
it('keeps radius filtering meaningful when SDK geometry is unavailable', () => {
  const value = new MapController();
  expect(value.calculateDistance([116, 40], [116, 40])).toBe(0);
  expect(value.calculateDistance([116, 40], [116, 40.01])).toBeCloseTo(1113.195, 1);
});

it('zooms by one step around the current center, clamps to SDK bounds and respects reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { controller, map } = setup();
  const center = { lng: 116.45, lat: 39.91 };
  let zoom = 13.2;
  Object.assign(map, { getCenter: () => center, getZoom: () => zoom, getZooms: () => [10, 14] });
  controller.zoomBy(1);
  expect(map.setZoomAndCenter).toHaveBeenLastCalledWith(14, center, true, 0);
  zoom = 14;
  controller.zoomBy(1);
  expect(map.setZoomAndCenter).toHaveBeenCalledOnce();
  controller.zoomBy(-1);
  expect(map.setZoomAndCenter).toHaveBeenLastCalledWith(13, center, true, 0);
  controller.resetToDefaultView();
  expect(map.setZoomAndCenter).toHaveBeenLastCalledWith(11.2, [116.460787, 39.905477], true, 0);
});

it('draws transit and district overlays in the quieter palette using their actual geometry', async () => {
  const { controller, map } = setup();
  const overlays = vi.fn();
  Object.assign(map, { add: overlays, remove: vi.fn(), setFitView: vi.fn() });
  class Overlay { constructor(readonly options: Record<string, unknown>) {} }
  const center = [116.46, 39.91];
  const path = [center, [116.47, 39.91], [116.47, 39.92]];
  const station = { id: 'station', name: '建国门站', center };
  Object.assign(controller, { AMap: { Polygon: Overlay, Polyline: Overlay, Marker: Overlay, Circle: Overlay },
    _localMapDataCache: { districts: [{ name: '朝阳区', boundaries: [path] }], subways: [{ name: '地铁1号线', path, stations: [station] }] } });
  await controller.drawDistrictBoundaries(['朝阳区']);
  expect(overlays).toHaveBeenLastCalledWith(expect.objectContaining({ options:
    expect.objectContaining({ path, strokeWeight: 1.5, strokeOpacity: .45, fillOpacity: .03, strokeStyle: 'dashed' }) }));
  expect(await controller.fetchAndDrawSubwayLine('地铁1号线')).toEqual([station]);
  expect(overlays).toHaveBeenLastCalledWith(expect.objectContaining({ options:
    expect.objectContaining({ path, strokeColor: '#003e7e', strokeWeight: 3.5, strokeOpacity: .88 }) }));
  controller.drawSubwayRadius(station, 3000);
  expect(overlays).toHaveBeenLastCalledWith([
    expect.objectContaining({ options: expect.objectContaining({ position: center, content: expect.stringContaining('map-focus-subway-station') }) }),
    expect.objectContaining({ options: expect.objectContaining({ center, radius: 3000, strokeColor: '#003e7e', strokeWeight: 1.8, strokeOpacity: .48, fillOpacity: .06 }) }),
  ]);
});
