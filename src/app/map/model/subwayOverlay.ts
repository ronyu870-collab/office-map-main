import type { SubwayLine } from '@/src/utils/exportMapData';
import { MAP_SUBWAYS } from './mapDomain';

export type AmbientSubwayStation = {
  id: string;
  name: string;
  center: [number, number];
  lines: string[];
  primaryLine: string;
};

export const AMBIENT_SUBWAY_LINE_COLOR_MIN_ZOOM = 13.5;
export const AMBIENT_SUBWAY_STATION_MIN_ZOOM = 15.6;
export const AMBIENT_SUBWAY_OVERVIEW_COLOR = '#5e7fa3';
export const SUBWAY_FOCUS_COLOR = '#003e7e';

const MUTED_LINE_COLORS: ReadonlyArray<readonly [string, string]> = [
  ['1号线', '#b84a4a'],
  ['八通线', '#b84a4a'],
  ['2号线', '#3b6ea5'],
  ['4号线', '#2f8a8a'],
  ['大兴线', '#2f8a8a'],
  ['5号线', '#8a4f8a'],
  ['6号线', '#b0863a'],
  ['7号线', '#c48f5a'],
  ['8号线', '#2f855a'],
  ['9号线', '#6b8e23'],
  ['10号线', '#2b7bb9'],
  ['13号线', '#b8942e'],
  ['14号线', '#b86b8a'],
  ['15号线', '#6b4c8a'],
  ['16号线', '#4c8559'],
  ['17号线', '#2f8a7a'],
  ['昌平线', '#b86a8a'],
  ['亦庄线', '#b5567b'],
  ['房山线', '#c47144'],
];

export function pickMutedSubwayLineColor(lineName: string): string {
  for (const [token, color] of MUTED_LINE_COLORS) {
    if (lineName.includes(token)) return color;
  }
  return AMBIENT_SUBWAY_OVERVIEW_COLOR;
}

export function matchSidebarSubwayLine(
  rawLineName: string,
  candidates: readonly string[] = MAP_SUBWAYS,
): string {
  const exact = candidates.find(line => line === rawLineName);
  if (exact) return exact;
  const contained = candidates.find(line => rawLineName.includes(line) || line.includes(rawLineName));
  return contained ?? rawLineName;
}

export function buildAmbientSubwayStations(subways: readonly SubwayLine[]): AmbientSubwayStation[] {
  const byName = new Map<string, AmbientSubwayStation>();
  for (const line of subways) {
    const sidebarLine = matchSidebarSubwayLine(line.name);
    for (const station of line.stations ?? []) {
      const name = String(station?.name ?? '').trim();
      const center = station?.center;
      if (!name || !Array.isArray(center) || center.length < 2) continue;
      const lng = Number(center[0]);
      const lat = Number(center[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const existing = byName.get(name);
      if (existing) {
        if (!existing.lines.includes(sidebarLine)) existing.lines.push(sidebarLine);
      } else {
        byName.set(name, {
          id: String(station.id ?? name),
          name,
          center: [lng, lat],
          lines: [sidebarLine],
          primaryLine: sidebarLine,
        });
      }
    }
  }
  return Array.from(byName.values());
}

export type MapBoundsBox = {
  south: number;
  west: number;
  north: number;
  east: number;
};

export function filterVisibleAmbientStations(
  stations: readonly AmbientSubwayStation[],
  bounds: MapBoundsBox | null,
  excludeStationName?: string | null,
  maxCount = 48,
): AmbientSubwayStation[] {
  if (!bounds) return [];
  const latPad = Math.max(0.002, (bounds.north - bounds.south) * 0.12);
  const lngPad = Math.max(0.002, (bounds.east - bounds.west) * 0.12);
  const visible: AmbientSubwayStation[] = [];
  for (const station of stations) {
    if (excludeStationName && station.name === excludeStationName) continue;
    const [lng, lat] = station.center;
    if (
      lng >= bounds.west - lngPad &&
      lng <= bounds.east + lngPad &&
      lat >= bounds.south - latPad &&
      lat <= bounds.north + latPad
    ) {
      visible.push(station);
      if (visible.length >= maxCount) break;
    }
  }
  return visible;
}
