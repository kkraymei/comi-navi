/**
 * 从 Overpass 取场馆周边的 OpenStreetMap 数据，裁成生成场馆包所需的最小子集。
 *   node tools/fetch-osm.ts [场馆 id] [--from 本地 Overpass JSON] [--save 保存原始响应的文件]
 * 数据采用 ODbL 许可，使用时须署名 © OpenStreetMap contributors。
 */
import fs from 'node:fs';
import path from 'node:path';
import { bbox, GeoFrame, polygonArea, type Vec2 } from '@cmmap/core';
import { ROOT } from './paths.ts';

const args = process.argv.slice(2);
const from = args.includes('--from') ? args[args.indexOf('--from') + 1]! : null;
const saveTo = args.includes('--save') ? args[args.indexOf('--save') + 1]! : null;
const id = args.find((a, i) => !a.startsWith('--') && !/^--(from|save)$/.test(args[i - 1] ?? '')) ?? 'tokyo-big-sight';
const dir = path.join(ROOT, 'packs/venues', id);
const src = JSON.parse(fs.readFileSync(path.join(dir, 'venue.source.json'), 'utf8')) as { georef: { origin: Vec2; bearing: number }; extent: { center: Vec2; radius: number; surround: number }; core: [Vec2, Vec2]; osm: { file: string } };

const geo = new GeoFrame(src.georef);
const { center: [ex, ey], radius: R, surround } = src.extent;
const square = (r: number) => ([[ex - r, ey - r], [ex + r, ey - r], [ex + r, ey + r], [ex - r, ey + r]] as Vec2[]).map((p) => geo.toLngLat(p));
const boxOf = (cs: Vec2[]) => [Math.min(...cs.map((c) => c[1])), Math.min(...cs.map((c) => c[0])), Math.max(...cs.map((c) => c[1])), Math.max(...cs.map((c) => c[0]))];
const box = boxOf(square(R));
/** 圆外临近区块：只作 3D 远景，取大一点的建筑与干道 */
const wide = boxOf(square(R + surround)).map((v) => v.toFixed(5)).join(',');
// 会场本体一带保留全部细节；更远的地方只留认路需要的要素，控制数据包体积
const [[cx0, cy0], [cx1, cy1]] = src.core;
const coreBox = boxOf(([[cx0, cy0], [cx1, cy0], [cx1, cy1], [cx0, cy1]] as Vec2[]).map((p) => geo.toLngLat(p))).map((v) => v.toFixed(5)).join(',');

type El = { type: string; id: number; lat?: number; lon?: number; tags?: Record<string, string>; nodes?: number[]; members?: { type: string; ref: number; role: string }[] };
let raw: { elements: El[]; osm3s?: { timestamp_osm_base?: string } };
if (from) raw = JSON.parse(fs.readFileSync(from, 'utf8'));
else {
  const bb = box.map((v) => v.toFixed(5)).join(',');
  // 线路关系只要成员编号，不能递归，否则会把全城的公交道路都取回来
  // 不用全局 [bbox]：它会与每条语句自己的范围取交集，远景外圈会缺一块
  const q = `[out:json][timeout:120];(way[building](${bb});way["building:part"](${bb});way[highway](${bb});way[railway](${bb});way[indoor](${coreBox});way[man_made=bridge](${bb});way[leisure](${bb});way[amenity=parking](${bb});relation[building](${bb});)->.g;(way[building](${wide});way[highway~"^(motorway|trunk|primary)$"](${wide});way[natural~"^(coastline|water)$"](${wide});relation[natural=water](${wide});)->.h;(.g;.g >;node[shop=convenience](${coreBox});node[amenity](${coreBox});node[railway~"^(station|subway_entrance)$"](${bb});node[highway=bus_stop](${bb});relation[route=bus](${bb});.h;.h >;);out body;`;
  const endpoint = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';
  console.log(`请求 ${endpoint} …`);
  const res = await fetch(endpoint, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'user-agent': 'map-data-tools/1.0' }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`Overpass 返回 ${res.status}，可稍后重试或用 OVERPASS_URL 指定其它镜像`);
  raw = await res.json() as typeof raw;
  if (saveTo) fs.writeFileSync(saveTo, JSON.stringify(raw));
}

const KEEP = ['building', 'building:part', 'building:levels', 'height', 'min_height', 'highway', 'railway', 'light_rail', 'indoor', 'natural', 'water', 'man_made', 'place', 'leisure', 'landuse', 'amenity', 'shop', 'level', 'layer', 'bridge', 'tunnel', 'covered', 'oneway', 'access', 'foot', 'service', 'name', 'name:en', 'name:zh', 'name:zh-Hans', 'operator', 'ref', 'roof:shape', 'footway', 'crossing', 'area', 'conveying'];
const pick = (t: Record<string, string> = {}) => Object.fromEntries(KEEP.filter((k) => t[k] !== undefined).map((k) => [k, t[k]!]));
const P = new Map<number, Vec2>();
for (const e of raw.elements) if (e.type === 'node') P.set(e.id, [e.lon!, e.lat!]);
const M = 60;
const away = (p: Vec2) => { const [x, y] = geo.toLocal(p); return Math.hypot(x - ex, y - ey); };
const inside = (p: Vec2 | undefined) => !!p && away(p) < R + M;
const core = (p: Vec2 | undefined) => { if (!p) return false; const [x, y] = geo.toLocal(p); return x > cx0 - M && x < cx1 + M && y > cy0 - M && y < cy1 + M; };
/** 会场以外不需要的要素：停车场内的通道、车棚之类的小建筑 */
const minor = (t: Record<string, string>, ns: number[]) => {
  if (/^(parking_aisle|driveway|drive-through)$/.test(t['service'] ?? '') || t['indoor']) return true;
  if ((t['building'] || t['building:part']) && !t['name']) { const b = bbox(ns.map((n) => P.get(n)).filter((p) => p !== undefined).map((p) => geo.toLocal(p))); return (b[2] - b[0]) * (b[3] - b[1]) < 90; }
  return false;
};
const nodes: Record<string, Vec2> = {};
const keep = (ns: number[]) => { for (const n of ns) { const p = P.get(n); if (p) nodes[n] = [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7]; } };
/** 圆外的远景：占地 400 m² 以上的建筑与干道，只留高度 */
const far: { id: number; tags: Record<string, string>; nodes: number[] }[] = [];
const distant = (id: number, t: Record<string, string>, ns: number[]) => {
  const pts = ns.map((n) => P.get(n)).filter((p) => p !== undefined);
  if (!pts.some((p) => away(p) < R + surround)) return;
  const road = /^(motorway|trunk|primary)$/.test(t['highway'] ?? '') && t['tunnel'] !== 'yes';
  if (!road && !((t['building'] || outer.has(id)) && Math.abs(polygonArea(pts.map((p) => geo.toLocal(p)))) >= 400)) return;
  far.push({ id, tags: Object.fromEntries(['building', 'building:levels', 'height', 'highway'].filter((k) => t[k]).map((k) => [k, t[k]!])), nodes: ns });
  keep(ns);
};
const ways = new Map<number, { id: number; tags: Record<string, string>; nodes: number[] }>();
const wanted = /^(building|building:part|highway|railway|indoor|leisure|amenity)$/;
const outer = new Set<number>();
/** 水面关系：成员首尾相接成环 */
const waters = new Map<number, string>(), water = raw.elements.filter((e) => e.type === 'relation' && e.tags?.['natural'] === 'water')
  .map((e) => ({ id: e.id, members: (e.members ?? []).filter((m) => m.type === 'way').map((m) => { waters.set(m.ref, m.role); return [m.ref, m.role === 'inner' ? 1 : 0] as [number, number]; }) }));
for (const e of raw.elements) if (e.type === 'relation' && e.tags?.['building']) for (const m of e.members ?? []) if (m.type === 'way' && m.role === 'outer') outer.add(m.ref);
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.nodes?.length) continue;
  const t = pick(e.tags);
  // 陆地由海岸线围出，水面另有关系；两者整条保留，生成时再裁剪
  const land = t['natural'] === 'coastline' || t['natural'] === 'water' || waters.has(e.id);
  if (!land && !outer.has(e.id) && !Object.keys(t).some((k) => wanted.test(k))) continue;
  if (t['railway'] && /platform/.test(t['railway'])) continue;
  if (!land && !e.nodes.some((n) => inside(P.get(n)))) { distant(e.id, t, e.nodes); continue; }
  if (!land && minor(t, e.nodes) && !e.nodes.some((n) => core(P.get(n)))) continue;
  if (outer.has(e.id) && !t['building']) t['building'] = 'yes';
  ways.set(e.id, { id: e.id, tags: t, nodes: e.nodes });
  keep(e.nodes);
}
/** 公交站停靠的线路，取自线路关系；机场大巴等没有编号的不列 */
const routes = new Map<number, Set<string>>();
for (const e of raw.elements) if (e.type === 'relation' && e.tags?.['route'] === 'bus' && e.tags['ref']) {
  const ref = e.tags['ref'].replace(/\s*[（(].*$/, '');
  if (/出入$/.test(ref)) continue;
  for (const m of e.members ?? []) if (m.type === 'node') { const s = routes.get(m.ref) ?? new Set<string>(); s.add(ref); routes.set(m.ref, s); }
}
const pois = raw.elements.filter((e) => e.type === 'node' && inside(P.get(e.id)) && (e.tags?.['shop'] === 'convenience' || /^(atm|toilets|post_office|taxi)$/.test(e.tags?.['amenity'] ?? '') || e.tags?.['highway'] === 'bus_stop' || e.tags?.['railway'] === 'station' || e.tags?.['railway'] === 'subway_entrance'))
  // 便利店、厕所等只留会场一带；车站与公交站全部保留
  .filter((e) => core(P.get(e.id)) || e.tags?.['highway'] === 'bus_stop' || e.tags?.['railway'])
  .map((e) => ({ id: e.id, at: P.get(e.id)!, tags: pick(e.tags), ...(e.tags?.['railway'] ? { railway: e.tags['railway'] } : {}), ...(routes.has(e.id) ? { routes: [...routes.get(e.id)!].sort() } : {}) }));
const out = { source: 'OpenStreetMap', license: 'ODbL 1.0 © OpenStreetMap contributors', timestamp: raw.osm3s?.timestamp_osm_base ?? null, nodes, ways: [...ways.values()].sort((a, b) => a.id - b.id), water, far: far.sort((a, b) => a.id - b.id), pois };
const file = path.join(dir, src.osm.file);
fs.writeFileSync(file, JSON.stringify(out).replace(/\{"id":/g, '\n{"id":') + '\n');
console.log(`${path.relative(ROOT, file)}：${ways.size} 条路径、远景 ${far.length} 条、${pois.length} 个地点，${(fs.statSync(file).size / 1024).toFixed(0)} KB，快照 ${out.timestamp}`);
