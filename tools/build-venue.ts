/**
 * 生成场馆包：人工维护的 venue.source.json（馆轮廓、楼层、馆间通道、通行条件）+ OSM 周边底图与步行网。
 *   node tools/build-venue.ts [场馆 id]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  bbox, dist, EDGE_KINDS, EDGE_ONEWAY, GeoFrame, pointInPolygon, polygonArea, simplify, validateVenue,
  type AccessCondition, type BasemapFeature, type EdgeKind, type Level, type LocalizedName, type ModelPart, type Poi, type SourceRef, type Space, type Vec2, type ParkingLot, type VenuePackage,
} from '@cmmap/core';
import { ROOT } from './paths.ts';

type N3 = [number, number, string];
interface EdgeSrc { path: string[]; kind: EdgeKind; name?: string; oneway?: boolean; cond?: string }
interface VenueSource {
  id: string; version: string; name: LocalizedName; georef: { origin: Vec2; bearing: number }; levels: Level[];
  view: { center: Vec2; zoom: number }; bounds: [Vec2, Vec2]; core: [Vec2, Vec2]; conditions: AccessCondition[];
  spaces: (Omit<Space, 'polygon'> & { polygon?: Vec2[]; osm?: number })[];
  network: { nodes: Record<string, N3>; portals: Record<string, N3>; edges: EdgeSrc[]; attach: string[] };
  pois: Omit<Poi, 'id'>[];
  osm: { file: string; buildingExclude: number[]; poiLevel: Record<string, string>; walkThrough: string[]; /** 核心区里与场馆高架平台无关、属于街道人行道的桥 */ streetBridges: number[] };
  parking: Omit<ParkingLot, 'id' | 'level'>[];
  sources: SourceRef[]; disclaimer: string;
  /** osm 引用建筑分层轮廓；space 引用本场馆的空间；box 是轴对齐矩形 [x0, y0, x1, y1] */
  model: (Omit<ModelPart, 'polygon' | 'top'> & { osm?: number; space?: string; box?: [number, number, number, number]; polygon?: Vec2[]; topOsm?: number; note?: string })[];
  i18n: Record<'zh' | 'en', Record<string, string>>;
}
interface Osm { timestamp: string; nodes: Record<string, Vec2>; ways: { id: number; tags: Record<string, string>; nodes: number[] }[]; pois: { id: number; at: Vec2; tags: Record<string, string>; railway?: string; routes?: string[] }[] }

const id = process.argv[2] ?? 'tokyo-big-sight';
const dir = path.join(ROOT, 'packs/venues', id);
const src = JSON.parse(fs.readFileSync(path.join(dir, 'venue.source.json'), 'utf8')) as VenueSource;
const osm = JSON.parse(fs.readFileSync(path.join(dir, src.osm.file), 'utf8')) as Osm;
const geo = new GeoFrame(src.georef);
const [[X0, Y0], [X1, Y1]] = src.bounds;
const [[CX0, CY0], [CX1, CY1]] = src.core;
/** 会场本体一带。这里的高架平台、天桥由人工路网描述；更远处的天桥直接并入地面步行网 */
const inCore = (p: Vec2) => p[0] >= CX0 && p[0] <= CX1 && p[1] >= CY0 && p[1] <= CY1;
const i18n: VenueSource['i18n'] = { zh: { ...src.i18n.zh }, en: { ...src.i18n.en } };
/** OSM 自带的译名；人工译名优先 */
const learn = (name: string | undefined, t: Record<string, string>) => {
  if (!name) return;
  const zh = t['name:zh-Hans'];
  if (t['name:en'] && !(name in i18n.en)) i18n.en[name] = t['name:en'];
  if (zh && !(name in i18n.zh)) i18n.zh[name] = zh;
};
const r1 = (p: Vec2): Vec2 => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
const local = (n: number): Vec2 => geo.toLocal(osm.nodes[n]!);
const wayById = new Map(osm.ways.map((w) => [w.id, w]));
const ring = (nodes: number[]): Vec2[] => { const pts = nodes.map(local); if (nodes.length > 3 && nodes[0] === nodes.at(-1)) pts.pop(); return pts; };

/** Sutherland–Hodgman：把多边形裁到场馆范围（可外扩 m 米） */
function clipPolygon(poly: Vec2[], m = 0): Vec2[] {
  const [X0, Y0, X1, Y1] = [src.bounds[0][0] - m, src.bounds[0][1] - m, src.bounds[1][0] + m, src.bounds[1][1] + m];
  const sides: [(p: Vec2) => boolean, (a: Vec2, b: Vec2) => Vec2][] = [
    [(p) => p[0] >= X0, (a, b) => [X0, a[1] + ((X0 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]], [(p) => p[0] <= X1, (a, b) => [X1, a[1] + ((X1 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]],
    [(p) => p[1] >= Y0, (a, b) => [a[0] + ((Y0 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), Y0]], [(p) => p[1] <= Y1, (a, b) => [a[0] + ((Y1 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), Y1]],
  ];
  let out = poly;
  for (const [ins, cut] of sides) {
    const next: Vec2[] = [];
    out.forEach((a, i) => { const b = out[(i + 1) % out.length]!; if (ins(a)) next.push(a); if (ins(a) !== ins(b)) next.push(cut(a, b)); });
    out = next;
  }
  return out;
}
/** 折线裁剪，可能断成多段 */
function clipLine(pts: Vec2[]): Vec2[][] {
  const out: Vec2[][] = [];
  let cur: Vec2[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[a[0] - b[0], a[0] - X0], [b[0] - a[0], X1 - a[0]], [a[1] - b[1], a[1] - Y0], [b[1] - a[1], Y1 - a[1]]] as [number, number][]) {
      if (p === 0) { if (q < 0) ok = false; continue; }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    }
    if (!ok || t0 >= t1) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    const at = (t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (!cur.length || t0 > 0) { if (cur.length > 1) out.push(cur); cur = [at(t0)]; }
    cur.push(at(t1));
    if (t1 < 1) { out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

// ── 空间 ──
const spaces: Space[] = src.spaces.map(({ osm: way, polygon, ...s }) => {
  const poly = polygon ?? (way && wayById.has(way) ? ring(wayById.get(way)!.nodes) : null);
  if (!poly) throw new Error(`空间 ${s.id} 没有轮廓（OSM way ${way} 不存在）`);
  return { ...s, polygon: poly.map(r1) };
});

// ── 底图 ──
const basemap: BasemapFeature[] = [];
const exclude = new Set(src.osm.buildingExclude);
const ROAD: Record<string, number> = { motorway: 16, trunk: 14, primary: 14, primary_link: 7, secondary: 13, tertiary: 10, motorway_link: 7, trunk_link: 7, secondary_link: 7, tertiary_link: 7, unclassified: 7, residential: 7, service: 5 };
const num = (v?: string) => (v && Number.isFinite(parseFloat(v)) ? parseFloat(v) : undefined);
const area = (kind: BasemapFeature['kind'], pts: Vec2[], extra: Partial<BasemapFeature> = {}) => {
  // 陆地与水面多留一圈，避免竖屏缩小时裁剪边被误认成海岸
  const near = pts.some(inCore), c = simplify(clipPolygon(pts, kind === 'land' || kind === 'water' ? 1500 : 0), near ? 0.4 : 1.2).map(r1);
  if (c.length >= 3 && Math.abs(polygonArea(c)) > (near ? 12 : 60)) basemap.push({ kind, points: c, ...extra });
};
for (const w of osm.ways) {
  const t = w.tags, closed = w.nodes.length > 3 && w.nodes[0] === w.nodes.at(-1);
  if (closed) {
    if (t['man_made'] === 'island') { area('land', ring(w.nodes)); continue; }
    if (t['natural'] === 'water') { area('water', ring(w.nodes)); continue; }
    if (t['building']) {
      if (exclude.has(w.id) || t['indoor']) continue;
      const h = num(t['height']) ?? (num(t['building:levels']) ? num(t['building:levels'])! * 3.6 : t['building'] === 'roof' ? 5 : 10);
      const m = num(t['min_height']);
      learn(t['name'], t);
      area('building', ring(w.nodes), { height: Math.round(h * 10) / 10, ...(m ? { minHeight: m } : {}), ...(t['name'] ? { name: t['name'] } : {}) });
      continue;
    }
    if (/^(park|garden|pitch)$/.test(t['leisure'] ?? '') || /^(grass|forest|flowerbed)$/.test(t['landuse'] ?? '')) { area('park', ring(w.nodes), t['name'] ? { name: t['name'] } : {}); continue; }
    if (t['amenity'] === 'parking') { area('parking', ring(w.nodes)); continue; }
    if (t['highway'] === 'pedestrian' && !t['indoor'] && !t['bridge']) { area('plaza', ring(w.nodes)); continue; }
  }
  const hw = t['highway'], underground = t['tunnel'] === 'yes' || num(t['layer'])! < 0;
  const line = (kind: 'road' | 'path' | 'rail', width: number) => { for (const c of clipLine(w.nodes.map(local))) basemap.push({ kind, points: simplify(c, c.some(inCore) ? 0.4 : 1).map(r1), width, ...(underground && kind === 'rail' ? { underground: true as const } : {}) }); };
  if (hw && ROAD[hw] && !underground) line('road', ROAD[hw]!);
  else if (/^(light_rail|rail|subway)$/.test(t['railway'] ?? '')) line('rail', 4);
  else if (hw && /^(footway|path|pedestrian|cycleway|steps)$/.test(hw) && !t['indoor'] && (hw !== 'steps' || !w.nodes.map(local).some(inCore))) line('path', 2.5);
}

// ── 路网：人工 ──
const levelIds = src.levels.map((l) => l.id);
const nodes: [number, number, number][] = [];
const edges: [number, number, number, number][] = [];
const names: Record<string, string> = {}, conditions: Record<string, string> = {}, portals: Record<string, number> = {};
const nodeId = new Map<string, number>();
const addNode = (x: number, y: number, level: string): number => {
  const li = levelIds.indexOf(level);
  if (li < 0) throw new Error(`未定义的楼层 ${level}`);
  return nodes.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100, li]) - 1;
};
for (const [k, [x, y, l]] of Object.entries(src.network.nodes)) nodeId.set(k, addNode(x, y, l));
for (const [k, [x, y, l]] of Object.entries(src.network.portals)) { const n = addNode(x, y, l); nodeId.set(k, n); portals[k] = n; }
const addEdge = (a: number, b: number, kind: EdgeKind, o: { name?: string; oneway?: boolean; cond?: string } = {}) => {
  const i = edges.push([a, b, EDGE_KINDS.indexOf(kind), o.oneway ? EDGE_ONEWAY : 0]) - 1;
  if (o.name) names[i] = o.name;
  if (o.cond) conditions[i] = o.cond;
};
for (const e of src.network.edges) for (let i = 0; i + 1 < e.path.length; i++) {
  const a = nodeId.get(e.path[i]!), b = nodeId.get(e.path[i + 1]!);
  if (a === undefined || b === undefined) throw new Error(`路网引用了未定义的节点：${e.path[i]} → ${e.path[i + 1]}`);
  addEdge(a, b, e.kind, e);
}

// ── 路网：OSM 地面步行道 ──（tunnel 在这里多指高架平台下方的地面通道，保留）
const ground = levelIds[0]!;
const solid = spaces.filter((s) => (s.kind === 'hall' || s.kind === 'corridor') && s.level === ground && !src.osm.walkThrough.includes(s.id)).map((s) => s.polygon);
const walk = osm.ways.filter(({ id, tags: t, nodes: ns }) => {
  if (!/^(footway|path|pedestrian|cycleway|crossing|steps)$/.test(t['highway'] ?? '') || t['indoor'] || /^(no|private)$/.test(t['access'] ?? '') || t['foot'] === 'no') return false;
  return src.osm.streetBridges.includes(id) || !ns.map(local).some(inCore) || (t['highway'] !== 'steps' && !t['bridge'] && !(num(t['level'])! >= 1) && !(num(t['layer'])! >= 1));
});
const uses = new Map<number, number>();
for (const w of walk) w.nodes.forEach((n, i) => uses.set(n, (uses.get(n) ?? 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1)));
const segs: { a: number; b: number; pts: Vec2[]; kind: EdgeKind }[] = [];
for (const w of walk) {
  let from = 0;
  for (let i = 1; i < w.nodes.length; i++) if (uses.get(w.nodes[i]!)! > 1) {
    const ids = w.nodes.slice(from, i + 1), pts = ids.map(local);
    from = i;
    if (pts.some((p) => p[0] < X0 || p[0] > X1 || p[1] < Y0 || p[1] > Y1 || solid.some((s) => pointInPolygon(p, s)))) continue;
    segs.push({ a: ids[0]!, b: ids.at(-1)!, pts: simplify(pts, pts.some(inCore) ? 0.6 : 1.5), kind: w.tags['highway'] === 'steps' ? 'stairs' : w.tags['footway'] === 'crossing' || w.tags['highway'] === 'crossing' ? 'crossing' : 'outdoor' });
  }
}
// 只保留最大连通分量，避免把用户吸附到孤立小径
const parent = new Map<number, number>();
const find = (x: number): number => { let r = x; while ((parent.get(r) ?? r) !== r) r = parent.get(r)!; parent.set(x, r); return r; };
for (const s of segs) parent.set(find(s.a), find(s.b));
const count = new Map<number, number>();
for (const s of segs) count.set(find(s.a), (count.get(find(s.a)) ?? 0) + 1);
const main = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
const osmNode = new Map<number, number>();
const groundNodes: number[] = [];
const osmN = (n: number, p: Vec2) => { let v = osmNode.get(n); if (v === undefined) { v = addNode(p[0], p[1], ground); osmNode.set(n, v); groundNodes.push(v); } return v; };
for (const s of segs) {
  if (find(s.a) !== main || (s.a === s.b && s.pts.length < 3)) continue;
  let prev = osmN(s.a, s.pts[0]!);
  for (let i = 1; i < s.pts.length; i++) {
    const last = i === s.pts.length - 1;
    const n = last ? osmN(s.b, s.pts[i]!) : addNode(s.pts[i]![0], s.pts[i]![1], ground);
    if (!last) groundNodes.push(n);
    if (n !== prev) addEdge(prev, n, s.kind);
    prev = n;
  }
}
for (const k of src.network.attach) {
  const n = nodeId.get(k)!;
  const p: Vec2 = [nodes[n]![0], nodes[n]![1]];
  const near = groundNodes.map((g) => ({ g, d: dist(p, [nodes[g]![0], nodes[g]![1]]) })).sort((a, b) => a.d - b.d)[0];
  if (!near || near.d > 40) throw new Error(`${k} 附近 40 m 内没有步行网（最近 ${near?.d.toFixed(0)} m）`);
  addEdge(n, near.g, 'outdoor');
  console.log(`  ${k} 接入步行网，距离 ${near.d.toFixed(1)} m`);
}

// ── 地点 ──
const pois: Poi[] = src.pois.map((p, i) => ({ id: `v${i}`, ...p }));
for (const p of osm.pois) {
  const at = r1(geo.toLocal(p.at)), t = p.tags;
  if (at[0] < X0 || at[0] > X1 || at[1] < Y0 || at[1] > Y1) continue;
  const kind: Poi['kind'] | null = p.railway === 'station' ? 'station' : t['shop'] === 'convenience' ? 'store' : t['amenity'] === 'atm' ? 'atm' : t['amenity'] === 'toilets' ? 'toilet' : t['highway'] === 'bus_stop' ? 'bus' : null;
  if (!kind) continue;
  // OSM 的 level=1 在 Big Sight 一带指 2F；场馆外统一算地面
  const inVenue = spaces.find((s) => s.level !== ground && pointInPolygon(at, s.polygon));
  const level = src.osm.poiLevel[p.id] ?? (Number(t['level']) >= 1 && inVenue ? inVenue.level : ground);
  if (kind === 'station') {
    // 会场旁的几座车站人工给出了准确的站台楼层，不重复添加
    const line = { ゆりかもめ: 'ゆりかもめ', 東京臨海高速鉄道: 'りんかい線' }[t['operator'] ?? ''];
    if (!line || pois.some((x) => x.kind === 'station' && dist(x.at, at) < 60)) continue;
    const name = `${line} ${t['name']}駅`;
    learn(name, { ...(t['name:en'] ? { 'name:en': `${t['name:en'].replace(/ ?Station$/, '')} Sta. (${line === 'りんかい線' ? 'Rinkai Line' : 'Yurikamome'})` } : {}) });
    pois.push({ id: `o${p.id}`, kind, level: ground, at, name });
    continue;
  }
  if (kind === 'bus') learn(t['name'], t);
  const fallback = { store: '便利店', atm: 'ATM', toilet: '公共厕所', bus: '巴士站' }[kind as 'store'];
  pois.push({ id: `o${p.id}`, kind, level, at, name: t['name'] ?? fallback, ...(p.routes ? { lines: p.routes } : {}) });
}

// ── 3D 外形 ──
const model: ModelPart[] = src.model.map(({ osm: way, space, topOsm, box: b, note: _note, polygon, ...m }) => {
  const shape = (id: number) => { const w = wayById.get(id); if (!w) throw new Error(`3D 部件引用的 OSM way ${id} 不存在`); return ring(w.nodes); };
  /** 渐变体上下两圈顶点要一一对应，取外接矩形 */
  const rect = (p: Vec2[]): Vec2[] => { const [x0, y0, x1, y1] = bbox(p); return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; };
  const base = b ? rect([[b[0], b[1]], [b[2], b[3]]]) : space ? spaces.find((s) => s.id === space)!.polygon : polygon ?? simplify(shape(way!), 0.3);
  return { ...m, polygon: (m.shape === 'prism' || m.shape === 'shell' ? base : rect(base)).map(r1), ...(topOsm ? { top: rect(shape(topOsm)).map(r1) } : {}) };
});
// 只保留用得到的译文
const parking: ParkingLot[] = src.parking.map((p, i) => ({ id: `p${i}`, level: ground, ...p }));
const used = new Set<string>([...parking.flatMap((p) => [p.name, p.note ?? '']), ...spaces.map((s) => s.name), ...pois.flatMap((p) => [p.name, p.note ?? '']), ...basemap.map((b) => b.name ?? ''), ...Object.values(names), ...src.conditions.flatMap((c) => [c.label, c.note ?? '']), ...src.sources.map((s) => s.title), src.disclaimer]);
for (const l of ['zh', 'en'] as const) i18n[l] = Object.fromEntries(Object.entries(i18n[l]).filter(([k, v]) => used.has(k) && v !== k));
const missing = [...new Set([...parking.flatMap((p) => [p.name, p.note ?? '']), ...spaces.map((s) => s.name), ...pois.map((p) => p.name), ...basemap.map((b) => b.name ?? ''), ...Object.values(names), ...src.conditions.map((c) => c.label)])].filter((n) => !(n in i18n.en) && /[^\x00-\x7f]/.test(n));
if (missing.length) console.log(`  没有英文名：${missing.join('、')}`);

const pack: VenuePackage = {
  format: 'cmmap.venue', schema: 1, id: src.id, version: src.version, name: src.name, georef: src.georef, levels: src.levels,
  view: { ...src.view, bearing: src.georef.bearing }, bounds: src.bounds, spaces, pois, parking, basemap,
  network: { levels: levelIds, nodes, edges, portals, conditions, names }, conditions: src.conditions, model, i18n,
  sources: src.sources.map((s) => (s.title === 'OpenStreetMap' ? { ...s, retrieved: osm.timestamp.slice(0, 10) } : s)), disclaimer: src.disclaimer,
};
const issues = validateVenue(pack);
for (const i of issues) console.log(`  [${i.level}] ${i.message}`);
if (issues.some((i) => i.level === 'error')) process.exit(1);
const out = path.join(dir, `${id}.venue.json`);
fs.writeFileSync(out, JSON.stringify(pack));
const kinds: Record<string, number> = {};
for (const b of basemap) kinds[b.kind] = (kinds[b.kind] ?? 0) + 1;
console.log(`${path.relative(ROOT, out)}：${spaces.length} 个空间，${pois.length} 个地点，路网 ${nodes.length} 点 / ${edges.length} 边，底图 ${JSON.stringify(kinds)}，${(fs.statSync(out).size / 1024).toFixed(0)} KB，范围 ${bbox(spaces.flatMap((s) => s.polygon)).map(Math.round).join(', ')}`);
