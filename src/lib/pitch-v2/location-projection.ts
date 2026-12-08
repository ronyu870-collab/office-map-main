import { commercialAccentText } from './bid-pages';
import { pitchCopy } from './locale';
import { estimatePitchTextWidth, wrapPitchTextRuns } from './text-layout';
import type { PitchBox, PitchMark, PitchPage } from './themes';
import type { PitchSlide } from './types';

type Location = Extract<PitchSlide, { kind: 'location-schematic' }>;
type GeoPoint = { lat: number; lng: number };
type Point = { x: number; y: number };
type Mark = Extract<PitchMark, { kind: 'text' | 'line' | 'surface' | 'polygon' }>;
type Segment = readonly [Point, Point];
const rad = Math.PI / 180;
const earthRadius = 6_371_008.8;
const body = 14;

export function hasLocationCoordinates<T extends { lat?: number; lng?: number }>(point: T): point is T & GeoPoint {
  return Number.isFinite(point.lat) && Number.isFinite(point.lng);
}

export function projectPitchLocation(slide: Location, bounds: PitchBox) {
  const rings = slide.commuteRings ?? [];
  const sites = slide.properties.filter(hasLocationCoordinates);
  const stations = slide.routes.flatMap(route => route.points.filter(hasLocationCoordinates));
  const all = [...sites, ...stations, ...rings];
  if (!all.length) return;
  const origin = all[0];
  const middleLatitude = all.reduce((sum, point) => sum + point.lat / all.length, 0);
  // A single metre scale keeps local distances comparable on both axes.
  const metres = ({ lng, lat }: GeoPoint): Point => ({
    x: ((lng - origin.lng + 540) % 360 - 180) * rad * earthRadius * Math.max(1e-8, Math.cos(middleLatitude * rad)),
    y: (origin.lat - lat) * rad * earthRadius,
  });
  const extents = [
    ...all.map(metres),
    ...rings.flatMap(ring => {
      const { x, y } = metres(ring);
      const r = ring.radiusMeters;
      return [{ x: x - r, y: y - r }, { x: x + r, y: y + r }];
    }),
  ];
  const [left, right] = [Math.min(...extents.map(p => p.x)), Math.max(...extents.map(p => p.x))];
  const [top, bottom] = [Math.min(...extents.map(p => p.y)), Math.max(...extents.map(p => p.y))];
  const metresToPixels = Math.min(bounds.w / Math.max(1, right - left), bounds.h / Math.max(1, bottom - top));
  const point = (location: GeoPoint) => {
    const { x, y } = metres(location);
    return {
      x: bounds.x + bounds.w / 2 + (x - (left + right) / 2) * metresToPixels,
      y: bounds.y + bounds.h / 2 + (y - (top + bottom) / 2) * metresToPixels,
    };
  };
  return { sites, rings, point, metresToPixels };
}

const overlap = (a: PitchBox, b: PitchBox, gap = 2) =>
  a.x - gap < b.x + b.w && a.x + a.w + gap > b.x
  && a.y - gap < b.y + b.h && a.y + a.h + gap > b.y;

function intersects(box: PitchBox, [a, b]: Segment) {
  const top = box.y - 3;
  const bottom = box.y + box.h + 3;
  if (Math.max(a.y, b.y) < top || Math.min(a.y, b.y) > bottom) return false;
  const atY = (y: number) => a.x + (b.x - a.x) * Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y)));
  const xs = a.y === b.y ? [a.x, b.x] : [atY(top), atY(bottom)];
  return Math.max(...xs) >= box.x - 3 && Math.min(...xs) <= box.x + box.w + 3;
}

type Radius = Point & { radius: number };
function intersectsRing(box: PitchBox, ring: Radius) {
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  const nearestX = Math.max(box.x, Math.min(ring.x, right));
  const nearestY = Math.max(box.y, Math.min(ring.y, bottom));
  const nearest = Math.hypot(ring.x - nearestX, ring.y - nearestY);
  const farthest = Math.hypot(Math.max(Math.abs(ring.x - box.x), Math.abs(ring.x - right)),
    Math.max(Math.abs(ring.y - box.y), Math.abs(ring.y - bottom)));
  return nearest <= ring.radius + 2 && farthest >= ring.radius - 2;
}

function locateLabel(name: string, anchor: Point, bounds: PitchBox, obstacles: PitchBox[], lines: Segment[], rings: Radius[]) {
  const measure = (text: string) => estimatePitchTextWidth(text, body) * 1.08;
  const ideal = Math.min(bounds.w * .64, Math.ceil(measure(name)) + 6);
  const widths = [...new Set([ideal, Math.min(ideal, bounds.w * .46), Math.min(ideal, bounds.w * .34)])];
  let best: { box: PitchBox; distance: number; touchesRing: boolean } | undefined;
  for (const w of widths) {
    const rows = wrapPitchTextRuns(name, w - 4, measure).length;
    const h = Math.ceil(rows * body * 1.24) + 4;
    const right = bounds.x + bounds.w - w;
    const bottom = bounds.y + bounds.h - h;
    if (right < bounds.x || bottom < bounds.y) continue;
    const across = Math.ceil((right - bounds.x) / 9);
    const down = Math.ceil((bottom - bounds.y) / 7);
    for (let i = 0; i <= across; i++) {
      for (let j = 0; j <= down; j++) {
        const box = { x: Math.min(right, bounds.x + i * 9), y: Math.min(bottom, bounds.y + j * 7), w, h };
        if (obstacles.some(other => overlap(box, other)) || lines.some(line => intersects(box, line))) continue;
        const dx = Math.max(box.x - anchor.x, anchor.x - box.x - w, 0);
        const dy = Math.max(box.y - anchor.y, anchor.y - box.y - h, 0);
        const touchesRing = rings.some(ring => intersectsRing(box, ring));
        const distance = Math.hypot(dx, dy) + (rows - 1) * 13 + Number(touchesRing) * 28;
        if (!best || distance < best.distance) best = { box, distance, touchesRing };
      }
    }
  }
  return best;
}

export function layoutProjectedLocation(slide: Location, box: PitchBox, { language, palette, highlightSoft }: Pick<PitchPage, 'language' | 'palette' | 'highlightSoft'>) {
  const { x, y, w, h } = box;
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const rings = slide.commuteRings ?? [];
  const unlocated = slide.properties.filter(point => !hasLocationCoordinates(point)).length
    + slide.routes.flatMap(route => route.points).filter(point => !hasLocationCoordinates(point)).length;
  const legendCount = rings.length + slide.routes.length + Number(unlocated > 0);
  const legendColumns = w < 280 ? 1 : 2;
  const legendRow = language === 'bilingual' ? 39 : 24;
  const labelsBox = { x: x + 9, y: y + 8, w: w - 18, h: Math.max(65, h - 30 - Math.ceil(legendCount / legendColumns) * legendRow) };
  const inset = Math.min(30, labelsBox.h * .16);
  const projected = projectPitchLocation(slide, {
    x: labelsBox.x + inset, y: labelsBox.y + inset, w: labelsBox.w - inset * 2, h: labelsBox.h - inset * 2,
  });
  if (!projected) return;
  const { point, sites, metresToPixels } = projected;
  const marks: Mark[] = [{ kind: 'surface', box, color: palette.soft, shape: 'rectangle' }];
  const lines: Segment[] = [];
  const write = (text: string, box: PitchBox, color = palette.ink, bold = false) =>
    marks.push({ kind: 'text', box, text, align: 'left', bold, color, size: body });
  const drawLine = (a: Point, b: Point, color: string, thickness = 1) =>
    marks.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, color, thickness });
  const circle = ({ x, y }: Point, radius: number, color: string, opacity?: number, stroke?: string) =>
    marks.push({ kind: 'surface', shape: 'circle', box: { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 }, color, opacity, stroke });
  const circles = [...rings].sort((a, b) => b.radiusMeters - a.radiusMeters)
    .map(ring => ({ ...point(ring), radius: ring.radiusMeters * metresToPixels }));
  circles.forEach(ring => circle(ring, ring.radius, highlightSoft, .65, palette.accent));

  const legend: { label: string; color: string; ring?: boolean; note?: boolean }[] = [];
  const pins = sites.map((site, index) => ({ ...point(site), name: site.name, color: index === 0 ? commercialAccentText(palette) : palette.ink, site: true }));
  const stationPins: typeof pins = [];
  slide.routes.forEach((route, i) => {
    const color = i === 0 ? palette.accent : palette.secondary;
    let previous: Point | undefined;
    let drew = false;
    route.points.forEach(stop => {
      if (!hasLocationCoordinates(stop)) {
        previous = undefined;
        return;
      }
      const position = point(stop);
      if (previous) {
        drawLine(previous, position, color, i === 0 ? 2.1 : 1.5);
        lines.push([previous, position]);
        drew = true;
      }
      if (stop.station) stationPins.push({ ...position, name: stop.station, color, site: false });
      previous = position;
    });
    if (drew) legend.push({ label: route.name, color });
  });

  const allPins = [...pins, ...stationPins];
  allPins.forEach(pin => circle(pin, pin.site ? 4.5 : 3, pin.site ? pin.color : palette.surface, undefined, pin.site ? undefined : pin.color));
  const occupied = allPins.map(pin => ({ x: pin.x - 5, y: pin.y - 5, w: 10, h: 10 }));
  const uniqueStations = stationPins.filter((pin, i) => !stationPins.slice(0, i).some(other =>
    pin.name === other.name && Math.hypot(other.x - pin.x, other.y - pin.y) <= 220 * metresToPixels));
  let unresolved = 0;
  const placements = [...pins, ...uniqueStations].flatMap(pin => {
    const label = locateLabel(pin.name, pin, labelsBox, occupied, lines, circles);
    if (!label) {
      unresolved++;
      return [];
    }
    occupied.push(label.box);
    return [{ pin, ...label }];
  });
  placements.forEach(({ pin, box: label, touchesRing }) => {
    if (touchesRing) marks.push({ kind: 'surface', box: label, shape: 'rectangle', color: palette.soft });
    const end = { x: Math.min(label.x + label.w, Math.max(label.x, pin.x)), y: Math.min(label.y + label.h, Math.max(label.y, pin.y)) };
    const length = Math.hypot(end.x - pin.x, end.y - pin.y);
    if (length > 14) {
      const start = { x: pin.x + 5 * (end.x - pin.x) / length, y: pin.y + 5 * (end.y - pin.y) / length };
      if (!placements.some(other => other.box !== label && intersects(other.box, [start, end]))) drawLine(start, end, palette.secondary, .65);
    }
    write(pin.name, { ...label, x: label.x + 2, w: label.w - 4 }, pin.site ? pin.color : palette.ink, pin.site);
  });

  const modes = { walk: tr('步行', 'Walk'), drive: tr('车行', 'Drive'), metro: tr('地铁', 'Metro') };
  rings.forEach(ring => legend.push({ label: `${modes[ring.mode]} ${ring.minutes} ${tr('分钟', 'min')} · ${ring.radiusMeters.toLocaleString('en-US')} m`, color: palette.accent, ring: true }));
  if (unlocated) legend.push({ label: tr(`${unlocated} 个点位缺坐标`, `${unlocated} points awaiting coordinates`), color: palette.secondary, note: true });
  const legendTop = y + h - 6 - Math.ceil(legend.length / legendColumns) * legendRow;
  const colWidth = (w - 18) / legendColumns;
  legend.forEach(({ label, color, ring, note }, i) => {
    const left = x + 9 + i % legendColumns * colWidth;
    const top = legendTop + Math.floor(i / legendColumns) * legendRow;
    if (ring) circle({ x: left + 5, y: top + 9 }, 4.5, highlightSoft, undefined, color);
    else if (!note) drawLine({ x: left, y: top + 9 }, { x: left + 11, y: top + 9 }, color, 2);
    const marker = note ? 0 : 17;
    write(label, { x: left + marker, y: top, w: colWidth - marker - 3, h: legendRow }, palette.secondary);
  });
  return { marks, unresolved };
}
