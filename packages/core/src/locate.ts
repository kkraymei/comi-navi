import { bbox, dist, pointInPolygon, type GeoFrame } from './geo.ts';
import { tn, tr } from './i18n.ts';
import type { EventIndex, ResolvedBooth } from './pack.ts';
import type { NavGraph } from './graph.ts';
import type { Extent, LevelId, UserPosition, Vec2, VenuePackage } from './types.ts';

export type CalibrationResult =
  | { ok: true; position: UserPosition; used: ResolvedBooth[]; ignored: ResolvedBooth[]; note?: string }
  | { ok: false; reason: 'no-booth' | 'conflict'; found: ResolvedBooth[] };

/**
 * 由附近看到的 1–4 个摊位编号推算位置。
 * 单个编号：站在该摊位前的通道。多个编号：取各自摊前点的中位聚类（通常落在两列之间的通道）。
 */
export function calibrateByBooths(text: string, index: EventIndex, graph: NavGraph, source: 'booth' | 'ocr' = 'booth', now = Date.now()): CalibrationResult {
  const found: ResolvedBooth[] = [];
  for (const { result } of index.scan(text)) if (result.ok && !found.some((f) => f.booth === result.value.booth)) found.push(result.value);
  const alone = index.resolve(text);
  if (!found.length && alone.ok) found.push(alone.value);
  if (!found.length) return { ok: false, reason: 'no-booth', found };

  // 选出彼此最集中的一组：OCR 或误读常混入远处编号
  const SPAN = 26;
  let used: ResolvedBooth[] = [];
  for (const f of found) {
    const group = found.filter((g) => g.booth.level === f.booth.level && dist(g.booth.access, f.booth.access) <= SPAN);
    if (group.length > used.length) used = group;
  }
  const ignored = found.filter((f) => !used.includes(f));
  if (found.length > 1 && used.length === 1) return { ok: false, reason: 'conflict', found };

  const level = used[0]!.booth.level;
  const mean: Vec2 = [avg(used.map((u) => u.booth.access[0])), avg(used.map((u) => u.booth.access[1]))];
  const snap = graph.snap(level, mean, 15);
  const spread = Math.max(...used.map((u) => dist(u.booth.access, mean)));
  return {
    ok: true, used, ignored,
    position: {
      level, at: snap?.point ?? mean, source, accuracy: used[0]!.booth.approx ? 60 : Math.max(2, Math.min(15, 2 + spread)), time: now,
      label: used.map((u) => u.booth.key).join(tr('、')),
    },
  };
}
const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

/** 可观察范围。没有写明的场馆包用外接 bounds 的圆 */
export function extentOf(venue: Pick<VenuePackage, 'bounds' | 'extent'>): Extent {
  if (venue.extent) return venue.extent;
  const [[x0, y0], [x1, y1]] = venue.bounds;
  return { center: [(x0 + x1) / 2, (y0 + y1) / 2], radius: Math.hypot(x1 - x0, y1 - y0) / 2, surround: 0 };
}
/** 点是否在可观察范围内 */
export function inExtent(venue: Pick<VenuePackage, 'bounds' | 'extent'>, p: Vec2): boolean {
  if (venue.extent) return dist(p, venue.extent.center) <= venue.extent.radius;
  const [[x0, y0], [x1, y1]] = venue.bounds;
  return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
}

export type GpsVerdict =
  | { usable: true; position: UserPosition }
  | { usable: false; reason: 'indoor' | 'inaccurate' | 'outside'; at: Vec2; accuracy: number; space?: string };

/** GPS 只在室外可信：落在建筑内、误差过大或离场馆太远时不更新位置，只返回原因。 */
export function judgeGps(lngLat: Vec2, accuracy: number, venue: VenuePackage, frame: GeoFrame, groundLevel: LevelId, now = Date.now()): GpsVerdict {
  const at = frame.toLocal(lngLat);
  if (!inExtent(venue, at)) return { usable: false, reason: 'outside', at, accuracy };
  const inside = venue.spaces.find((s) => (s.kind === 'hall' || s.kind === 'corridor' || s.kind === 'unavailable' || s.kind === 'room') && pointInPolygon(at, s.polygon));
  if (inside) return { usable: false, reason: 'indoor', at, accuracy, space: tn(inside.name) };
  if (accuracy > 35) return { usable: false, reason: 'inaccurate', at, accuracy };
  return { usable: true, position: { level: groundLevel, at, source: 'gps', accuracy, time: now } };
}

/** 点选地图时的位置描述：所在馆 + 最近摊位 */
export function describePlace(level: LevelId, at: Vec2, venue: VenuePackage, index: EventIndex | null): string {
  const near = index?.nearest(level, at, 1, 12)[0];
  if (near) return tr('{0} 附近', [near.booth.key]);
  const space = venue.spaces
    .filter((s) => s.level === level && pointInPolygon(at, s.polygon))
    .sort((a, b) => area(a.polygon) - area(b.polygon))[0];
  if (space) return tn(space.name);
  const poi = venue.pois.map((p) => ({ p, d: dist(p.at, at) })).sort((a, b) => a.d - b.d)[0];
  return poi && poi.d < 60 ? tr('{0} 附近', [tn(poi.p.name)]) : tr('场馆周边');
}
const area = (p: Vec2[]) => { const [a, b, c, d] = bbox(p); return (c - a) * (d - b); };
