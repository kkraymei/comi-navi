import { tr, bbox, extentOf, pathPolylines, polygonArea, tn, type Path, type Vec2 } from '@cmmap/core';
import type { FeatureCollection, Feature, Geometry } from 'geojson';
import { gates, origins } from '../plan.ts';
import { fmtMin } from '../time.ts';
import { infoSpots } from '../info.ts';
import { allPois, placeOf, type State } from '../store.ts';
import { DONE_COLOR, PRIORITY_COLOR } from './theme.ts';
import { POI_STYLE } from './icons.ts';

type Props = Record<string, string | number | boolean>;
export const fc = (features: Feature<Geometry, Props>[]): FeatureCollection<Geometry, Props> => ({ type: 'FeatureCollection', features });
export type Data = ReturnType<typeof fc>;

export function makeGeo(s: State) {
  const T = (p: Vec2): Vec2 => s.geo!.toLngLat(p);
  const poly = (ring: readonly Vec2[], properties: Props, id?: number): Feature<Geometry, Props> => ({ type: 'Feature', ...(id !== undefined ? { id } : {}), properties, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]!].map(T)] } });
  const line = (pts: readonly Vec2[], properties: Props): Feature<Geometry, Props> => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: pts.map(T) } });
  const point = (p: Vec2, properties: Props): Feature<Geometry, Props> => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: T(p) } });
  return { T, poly, line, point };
}

/** 只随数据包变化的图层数据 */
export function staticData(s: State): Record<string, Data> {
  const { T, poly, line, point } = makeGeo(s);
  const v = s.venue!, e = s.event!, idx = s.index!;
  const { center, radius } = extentOf(v), rim: Vec2[] = Array.from({ length: 181 }, (_, i) => [center[0] + Math.cos((i * Math.PI) / 90) * radius, center[1] + Math.sin((i * Math.PI) / 90) * radius]);
  const far = 60_000, frame: Vec2[] = [[-far, -far], [far, -far], [far, far], [-far, far], [-far, -far]];
  const usage = new Map(e.usage.map((u) => [u.space, u]));
  const desks: Data['features'] = [], nums: Data['features'] = [], mids: Data['features'] = [], corp: Data['features'] = [], corpNums: Data['features'] = [];
  idx.booths.forEach((b, i) => {
    if (b.kind === 'corporate') {
      const [a0, b0, a1, b1] = bbox(b.polygon);
      corp.push(poly(b.polygon, { key: b.key, level: b.level }, i));
      // CPA33 与 CPS33 在同一个馆里，只写数字分不清
      corpNums.push(point(b.center, { key: b.key, level: b.level, text: e.numbering.corporate?.heads ? b.key : String(b.no), size: Math.min((a1 - a0) * (e.numbering.corporate?.heads ? 0.8 : 1), b1 - b0) }));
      return;
    }
    desks.push(poly(b.polygon, { key: b.key, level: b.level, blocked: b.blocked }, i));
    if (!b.blocked) nums.push(point(b.center, { level: b.level, text: String(b.no).padStart(2, '0'), ...(b.along < 1.2 ? { tight: true, rank: b.no % 10 ? (b.no % 5 ? 2 : 1) : 0 } : {}) }));
    if (!idx.splits) return;
    const ang = ((b.seq + 90) * Math.PI) / 180, [a0, b0, a1, b1] = bbox(b.polygon);
    const half = (Math.abs(Math.cos(ang)) > 0.7 ? a1 - a0 : b1 - b0) / 2;
    mids.push(line([[b.center[0] - Math.cos(ang) * half, b.center[1] - Math.sin(ang) * half], [b.center[0] + Math.cos(ang) * half, b.center[1] + Math.sin(ang) * half]], { level: b.level }));
  });
  const blockLabels = e.blocks.flatMap((b) => {
    const mine = idx.booths.filter((x) => x.block === b);
    const at = b.labels.length ? b.labels : mine.length ? [mine[Math.floor(mine.length / 2)]!.center] : [];
    return at.map((p) => point(p, { level: b.level, text: b.name }));
  });
  return {
    base: fc(v.basemap.filter((b) => b.kind !== 'road' && b.kind !== 'path' && b.kind !== 'rail').map((b) => poly(b.points, { kind: b.kind, height: b.height ?? 0, minHeight: b.minHeight ?? 0 }))),
    lines: fc(v.basemap.filter((b) => b.kind === 'road' || b.kind === 'path' || b.kind === 'rail').map((b) => line(b.points, { kind: b.kind, width: b.width ?? 3, underground: !!b.underground }))),
    names: fc(v.basemap.filter((b) => b.kind === 'building' && b.name).map((b) => { const [a, c, d, f] = bbox(b.points); return point([(a + d) / 2, (c + f) / 2], { text: tn(b.name!), area: Math.abs(polygonArea(b.points)) }); })),
    veil: fc([poly(rim.slice(1), {})]),
    outside: fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [frame.map(T), [...rim].reverse().map(T)] } }, line(rim, {})]),
    spaces: fc(v.spaces.map((sp) => poly(sp.polygon, { id: sp.id, level: sp.level, kind: usage.get(sp.id)?.use === 'closed' || sp.kind === 'unavailable' ? 'closed' : sp.kind }))),
    spaceNames: fc(v.spaces.map((sp) => {
      const [a, b, c, d] = bbox(sp.polygon), u = usage.get(sp.id);
      return point([(a + c) / 2, (b + d) / 2], { level: sp.level, kind: sp.kind, text: tn(sp.name), sub: u?.use === 'closed' ? tr('不使用') : u?.use === 'cosplay' ? tr('Cosplay 区') : u?.use === 'corporate' ? tr('企业摊位') : '' });
    })),
    structures: fc(e.structures.flatMap((g) => g.polygons.map((p) => poly(p, { level: g.level })))),
    zones: fc(e.zones.map((z) => poly(z.polygon, { level: z.level, kind: z.kind, text: tn(z.name) }))),
    desks: fc(desks), deskNums: fc(nums), deskMids: fc(mids), corp: fc(corp), corpNums: fc(corpNums), blockLabels: fc(blockLabels),
    pois: fc(allPois(s).map((p) => point(p.at, { id: p.id, level: p.level, kind: p.kind, icon: `poi-${p.kind}`, text: tn(p.name), minzoom: POI_STYLE[p.kind].minzoom, rank: POI_STYLE[p.kind].rank }))),
  };
}
/** 各入场口的路线颜色，与官方无关，只为互相区分 */
const GATE_COLOR = ['#0a7d4f', '#b35600', '#8a3fc7', '#b8336a'];
/** 入场叠加层：从附近车站、巴士站到各入场口的步行路线，以及公共停车场 */
export function accessData(s: State): { access: Data; accessPois: Data } {
  if (!s.settings.access) return { access: fc([]), accessPois: fc([]) };
  const { line, point } = makeGeo(s), list = gates(s), from = origins(s, list), color = (i: number) => GATE_COLOR[i % GATE_COLOR.length]!;
  // 多条路线共用的路段只画一次；通往不同入口的路线重合时左右错开
  const users = new Map<string, Set<number>>(), key = (x: Path['segments'][number]) => [x.from, x.to].map((p) => p.map((v) => v.toFixed(1)).join()).sort().join('|') + x.level;
  for (const { paths } of from) paths.forEach((p, i) => { for (const x of p?.segments ?? []) users.set(key(x), (users.get(key(x)) ?? new Set()).add(i)); });
  const lines: Data['features'] = [];
  list.forEach((g, i) => {
    const drawn = new Set<string>();
    for (const { paths } of from) {
      let pts: Vec2[] = [], side = 0;
      const flush = () => { if (pts.length > 1) lines.push(line(pts, { color: color(i), side, text: tn(g.label) })); pts = []; };
      for (const x of paths[i]?.segments ?? []) {
        const k = key(x), shared = users.get(k)!.size > 1 ? (i === [...users.get(k)!].sort()[0] ? -1 : 1) : 0;
        if (drawn.has(k)) { flush(); continue; }
        drawn.add(k);
        if (pts.length && shared !== side) flush();
        side = shared;
        if (!pts.length) pts.push(x.from);
        pts.push(x.to);
      }
      flush();
    }
  });
  const minutes = (p: Path | null) => (p ? fmtMin(p.seconds) : tr('走不到'));
  const stops = from.map(({ poi, paths }) => point(poi.at, { id: poi.id, icon: `poi-${poi.kind}`, text: tn(poi.name), sub: list.map((g, i) => `${tn(g.label)} ${minutes(paths[i]!)}`).join('\n'), minzoom: poi.kind === 'station' ? 12 : 14.8, rank: poi.kind === 'station' ? 1 : 3 }));
  const lots = (s.venue!.parking ?? []).map((p) => point(p.at, { id: p.id, icon: 'poi-parking', text: tn(p.name), sub: '', minzoom: 12, rank: 2 }));
  return { access: fc(lines), accessPois: fc([...list.map((g) => point(g.at, { id: g.id, icon: 'poi-entrance', text: tn(g.label), sub: '', minzoom: 12, rank: 0 })), ...stops, ...lots]) };
}
const fan = (p: Vec2, n: number): Vec2 => (n ? [p[0] + Math.cos(n * 2.4) * 9 * Math.sqrt(n), p[1] + Math.sin(n * 2.4) * 9 * Math.sqrt(n)] : p);
/** 当天要显示的用户标记 */
export function shownEntries(s: State) {
  const order = new Map(s.plan?.result.stops.map((x, i) => [x.id, i + 1]));
  const halls = new Map<string, number>();
  return s.entries.flatMap((entry) => {
    if (entry.day != null && entry.day !== s.day) return [];
    const place = placeOf(s, entry);
    if (!place) return [];
    const r = entry.code ? s.index!.get(entry.code) : null, done = entry.status !== 'todo';
    // 只知道在哪个馆的几条排在馆中央，免得图钉叠成一个
    if (r?.booth.approx) { const n = halls.get(place.space!) ?? 0; halls.set(place.space!, n + 1); place.at = fan(place.at, n); }
    return [{ entry, place, done, label: done ? '' : String(order.get(entry.id) ?? ''), polygon: r && !r.booth.approx && s.index!.splitPolygon(r.booth, r.split) }];
  });
}

export function entryData(s: State): { marks: Data; pins: Data } {
  const { poly, point } = makeGeo(s);
  const marks: Data['features'] = [], pins: Data['features'] = [];
  for (const { entry: e, place: p, done, label, polygon } of shownEntries(s)) {
    if (polygon) marks.push(poly(polygon, { id: e.id, level: p.level, color: done ? DONE_COLOR : PRIORITY_COLOR[e.priority], done }));
    pins.push(point(p.at, { id: e.id, level: p.level, icon: done ? 'pin-done' : `pin-${e.priority}`, text: label, rank: done ? 9 : e.priority, name: e.name || e.code || tr('标记') }));
  }
  return { marks: fc(marks), pins: fc(pins) };
}

/** 活动资料的标记：同一位置只画一个 */
export function infoData(s: State): Data {
  if (!s.settings.infoPins || !s.info.datasets.size) return fc([]);
  const { point } = makeGeo(s);
  return fc(infoSpots(s).map((x) => {
    const live = x.items.filter((i) => !i.off), n = live.filter((i) => i.type !== 'place').length, people = live.filter((i) => i.coser).length;
    const kind = people ? 'coser' : live.some((i) => i.type === 'activity') ? 'activity' : n ? 'material' : 'place';
    const text = x.code ? (n > 1 ? tr('{0} 等 {1} 项', [(live.find((i) => i.type !== 'place') ?? live[0] ?? x.items[0])!.name, n]) : (live.find((i) => i.type !== 'place') ?? x.items[0]!).name) : people ? tr('{0} · {1} 位 Coser', [x.label, people]) : n ? tr('{0} · {1} 项', [x.label, n]) : x.label;
    return point(x.at, { id: x.key, code: x.code ?? '', level: x.level, icon: `info-${kind}`, text, rank: kind === 'coser' ? 0 : kind === 'place' ? 3 : 1 });
  }));
}

/** 要画出的路线；active 为当前导航段，没有导航时整条计划都算 */
export function routeLegs(s: State): { path: Path; active: boolean }[] {
  const nav = s.nav, legs: { path: Path; active: boolean }[] = [];
  if (nav?.path) legs.push({ path: nav.path, active: true });
  if (s.plan) for (const l of s.plan.legs) {
    if (nav?.target.kind === 'place') break;
    const target = l.toId && s.entries.find((e) => e.id === l.toId);
    // 已走完的段与正在走的段不再重复画
    if (target && (target.status !== 'todo' || (nav?.target.kind === 'stop' && nav.target.id === target.id))) continue;
    legs.push({ path: l.path, active: !nav });
  }
  return legs;
}

export function routeData(s: State): { route: Data; transfers: Data } {
  const { line, point } = makeGeo(s);
  const seen = new Set<string>();
  const route: Data['features'] = [], transfers: Data['features'] = [];
  for (const { path, active } of routeLegs(s)) for (const part of pathPolylines(path)) {
    if (part.level === part.toLevel) route.push(line(part.points, { level: part.level, active }));
    else {
      const p = part.points[0]!;
      const to = s.venue!.levels.find((l) => l.id === part.toLevel)!, from = s.venue!.levels.find((l) => l.id === part.level)!;
      const icon = `xfer-${to.ordinal > from.ordinal ? 'up' : 'down'}-${to.id}`, key = `${icon}${p}`;
      // 往返都用同一部扶梯时只标一次
      if (!seen.has(key)) { seen.add(key); transfers.push(point(p, { level: part.level, icon })); }
    }
  }
  return { route: fc(route), transfers: fc(transfers) };
}
