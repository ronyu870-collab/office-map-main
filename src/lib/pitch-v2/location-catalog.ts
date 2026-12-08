import { hasLocationCoordinates } from './location-projection';
import { pitchCopy, type PitchLanguage } from './locale';
import { localizedTerm } from './localized-copy';
import type { PitchSlide } from './types';

export type Location = Extract<PitchSlide, { kind: 'location-schematic' }>;
type Candidate = { name: string; lat?: number; lng?: number };
const catalogNote = (language?: PitchLanguage) =>
  pitchCopy(language, '楼宇与站点坐标来自北京地图目录', 'Building and station coordinates: Beijing map directory');
export const isEmptyPitchLocation = (slide: Location) =>
  !slide.properties.length && !slide.routes.length && !slide.commutes.length && !slide.commuteRings?.length && !slide.sourceNote;

export function refreshPitchLocation(slide: Location, catalog: Awaited<ReturnType<typeof pitchLocationFromCandidates>>, language?: PitchLanguage): Location {
  const sites = slide.properties.filter(item => !item.catalogGenerated);
  const routes = slide.routes.filter(item => !item.catalogGenerated);
  const key = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  const matches = <T extends { name: string }>(manual: T[], generated: T[], max: number) =>
    [...manual, ...generated.filter(item => !manual.some(other => key(other.name) === key(item.name)))].slice(0, max);
  return { ...slide, followCandidates: true,
    properties: matches(sites, catalog.properties, 6), routes: matches(routes, catalog.routes, 4),
    sourceNote: !slide.sourceNote || slide.sourceNote === catalogNote(language) ? catalog.sourceNote : slide.sourceNote,
  };
}

export async function pitchLocationFromCandidates(candidates: readonly Candidate[], language?: PitchLanguage): Promise<Pick<Location, 'properties' | 'routes' | 'sourceNote'>> {
  const located = candidates.filter(hasLocationCoordinates);
  if (!located.length) return { properties: [], routes: [] };
  const { default: data } = await import('@/public/data/beijing_map_data.json');
  const properties = [...located, ...candidates.filter(row => !hasLocationCoordinates(row))].slice(0, 6)
    .map(({ name, lat, lng }) => ({ name: localizedTerm(name, language, 'name'), lat, lng, x: 50, y: 50, catalogGenerated: true as const }));
  const samples = properties.filter(hasLocationCoordinates);
  const distance = ([lng, lat]: readonly number[]) => Math.min(...samples.map(site =>
    Math.hypot((lng - site.lng) * Math.cos(site.lat * Math.PI / 180), lat - site.lat) * 111_195));
  const routes = data.subways.flatMap(line => {
    const stations = line.stations.map(station => ({ station, distance: distance(station.center) }));
    const closest = stations.reduce((best, station, i) => station.distance < stations[best].distance ? i : best, 0);
    if (stations.length < 2 || stations[closest].distance > 1250) return [];
    const selected = stations.slice(Math.max(0, closest - 1), Math.min(stations.length, closest + 2));
    const enName = line.name === '地铁1号线八通线' ? 'Line 1–Batong'
      : line.name.replace(/^地铁(\d+)号线.*$/, 'Line $1');
    return [{ distance: stations[closest].distance, route: {
      name: pitchCopy(language, line.name, enName), catalogGenerated: true as const,
      points: selected.map(({ station }, index) => ({
        x: 50, y: 50, lng: station.center[0], lat: station.center[1],
        station: index === Number(closest > 0) ? localizedTerm(station.name, language, 'station') : undefined,
      })),
    } }];
  }).sort((a, b) => a.distance - b.distance).slice(0, 3).map(item => item.route);
  return { properties, routes, sourceNote: catalogNote(language) };
}
