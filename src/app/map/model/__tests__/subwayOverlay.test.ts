import { describe, expect, it } from 'vitest';
import {
  AMBIENT_SUBWAY_LINE_COLOR_MIN_ZOOM,
  AMBIENT_SUBWAY_OVERVIEW_COLOR,
  AMBIENT_SUBWAY_STATION_MIN_ZOOM,
  buildAmbientSubwayStations,
  filterVisibleAmbientStations,
  matchSidebarSubwayLine,
  pickMutedSubwayLineColor,
} from '../subwayOverlay';

describe('subwayOverlay', () => {
  it('maps combined JSON subway line names to sidebar filter line names', () => {
    expect(matchSidebarSubwayLine('地铁1号线八通线')).toBe('地铁1号线');
    expect(matchSidebarSubwayLine('地铁4号线大兴线')).toBe('地铁4号线');
    expect(matchSidebarSubwayLine('地铁10号线')).toBe('地铁10号线');
    expect(matchSidebarSubwayLine('未知新线')).toBe('未知新线');
  });

  it('deduplicates transfer stations while keeping all serving sidebar lines', () => {
    const stations = buildAmbientSubwayStations([
      {
        name: '地铁1号线八通线',
        path: [],
        stations: [
          { id: 's1', name: '国贸', center: [116.4618, 39.9091] },
          { id: 'bad', name: '无效站', center: [Number.NaN, 39.9] },
        ],
      },
      {
        name: '地铁10号线',
        path: [],
        stations: [
          { id: 's2', name: '国贸', center: [116.4619, 39.9092] },
          { id: 's3', name: '呼家楼', center: [116.4616, 39.9234] },
        ],
      },
    ]);

    expect(stations).toHaveLength(2);
    expect(stations[0]).toMatchObject({
      name: '国贸',
      primaryLine: '地铁1号线',
      lines: ['地铁1号线', '地铁10号线'],
    });
    expect(stations[1]).toMatchObject({
      name: '呼家楼',
      primaryLine: '地铁10号线',
      lines: ['地铁10号线'],
    });
  });

  it('filters stations to visible bounds and excludes an actively focused station', () => {
    const stations = buildAmbientSubwayStations([
      {
        name: '地铁10号线',
        path: [],
        stations: [
          { id: 's1', name: '国贸', center: [116.4618, 39.9091] },
          { id: 's2', name: '呼家楼', center: [116.4616, 39.9234] },
          { id: 's3', name: '巴沟', center: [116.2943, 39.9742] },
        ],
      },
    ]);

    const bounds = { south: 39.90, north: 39.93, west: 116.45, east: 116.48 };
    expect(filterVisibleAmbientStations(stations, bounds).map(s => s.name)).toEqual(['国贸', '呼家楼']);
    expect(filterVisibleAmbientStations(stations, bounds, '国贸').map(s => s.name)).toEqual(['呼家楼']);
    expect(filterVisibleAmbientStations(stations, null)).toEqual([]);
  });

  it('returns muted Beijing line colors with a calm overview fallback', () => {
    expect(pickMutedSubwayLineColor('地铁1号线八通线')).not.toBe(AMBIENT_SUBWAY_OVERVIEW_COLOR);
    expect(pickMutedSubwayLineColor('地铁10号线')).not.toBe(AMBIENT_SUBWAY_OVERVIEW_COLOR);
    expect(pickMutedSubwayLineColor('规划线路')).toBe(AMBIENT_SUBWAY_OVERVIEW_COLOR);
  });

  it('waits until street-block zoom before showing ambient station pills so mid-zoom buildings stay uncluttered', () => {
    expect(AMBIENT_SUBWAY_LINE_COLOR_MIN_ZOOM).toBe(13.5);
    expect(AMBIENT_SUBWAY_STATION_MIN_ZOOM).toBeGreaterThanOrEqual(15.5);
    expect(AMBIENT_SUBWAY_STATION_MIN_ZOOM).toBeGreaterThan(AMBIENT_SUBWAY_LINE_COLOR_MIN_ZOOM);
  });
});
