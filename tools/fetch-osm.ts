/**
 * 从 Overpass 取场馆周边的 OpenStreetMap 数据，裁成生成场馆包所需的最小子集。
 *   node tools/fetch-osm.ts [场馆 id] [--from 本地 Overpass JSON]
 * 数据采用 ODbL 许可，使用时须署名 © OpenStreetMap contributors。
 */
import fs from 'node:fs';
import path from 'node:path';
import { bbox, GeoFrame, type Vec2 } from '@cmmap/core';
import { ROOT } from './paths.ts';

const args = process.argv.slice(2);
const from = args.includes('--from') ? args[args.indexOf('--from') + 1]! : null;
const id = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--from') ?? 'tokyo-big-sight';
const dir = path.join(ROOT, 'packs/venues', id);
const src = JSON.parse(fs.readFileSync(path.join(dir, 'venue.source.json'), 'utf8')) as { georef: { origin: Vec2; bearing: number }; bounds: [Vec2, Vec2]; core: [Vec2, Vec2]; osm: { file: string } };

const geo = new GeoFrame(src.georef);
const [[x0, y0], [x1, y1]] = src.bounds;
const corners = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Vec2[]).map((p) => geo.toLngLat(p));
const boxOf = (cs: Vec2[]) => [Math.min(...cs.map((c) => c[1])), Math.min(...cs.map((c) => c[0])), Math.max(...cs.map((c) => c[1])), Math.max(...cs.map((c) => c[0]))];
const box = boxOf(corners);
// 会场本体一带保留全部细节；更远的地方只留认路需要的要素，控制数据包体积
const [[cx0, cy0], [cx1, cy1]] = src.core;
const coreBox = boxOf(([[cx0, cy0], [cx1, cy0], [cx1, cy1], [cx0, cy1]] as Vec2[]).map((p) => geo.toLngLat(p))).map((v) => v.toFixed(5)).join(',');

type El = { type: string; id: number; lat?: number; lon?: number; tags?: Record<string, string>; nodes?: number[]; members?: { type: string; ref: number; role: string }[] };
let raw: { elements: El[]; osm3s?: { timestamp_osm_base?: string } };
if (from) raw = JSON.parse(fs.readFileSync(from, 'utf8'));
else {
  const bb = box.map((v) => v.toFixed(5)).join(',');
  // 线路关系只要成员编号，不能递归，否则会把全城的公交道路都取回来
  const q = `[out:json][timeout:90][bbox:${bb}];(way[building];way["building:part"];way[highway];way[railway];way[indoor](${coreBox});way[natural=water];way[man_made~"^(island|bridge)$"];way[leisure];way[amenity=parking];relation[building];)->.g;(.g;.g >;node[shop=convenience](${coreBox});node[amenity](${coreBox});node[railway~"^(station|subway_entrance)$"];node[highway=bus_stop];relation[route=bus];);out body;`;
  const endpoint = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';
  console.log(`请求 ${endpoint} …`);
  const res = await fetch(endpoint, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'user-agent': 'map-data-tools/1.0' }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`Overpass 返回 ${res.status}，可稍后重试或用 OVERPASS_URL 指定其它镜像`);
  raw = await res.json() as typeof raw;
}

const KEEP = ['building', 'building:part', 'building:levels', 'height', 'min_height', 'highway', 'railway', 'light_rail', 'indoor', 'natural', 'water', 'man_made', 'place', 'leisure', 'landuse', 'amenity', 'shop', 'level', 'layer', 'bridge', 'tunnel', 'covered', 'oneway', 'access', 'foot', 'service', 'name', 'name:en', 'name:zh', 'name:zh-Hans', 'operator', 'ref', 'roof:shape', 'footway', 'crossing', 'area', 'conveying'];
const pick = (t: Record<string, string> = {}) => Object.fromEntries(KEEP.filter((k) => t[k] !== undefined).map((k) => [k, t[k]!]));
const P = new Map<number, Vec2>();
for (const e of raw.elements) if (e.type === 'node') P.set(e.id, [e.lon!, e.lat!]);
const M = 60;
const inside = (p: Vec2 | undefined) => { if (!p) return false; const [x, y] = geo.toLocal(p); return x > x0 - M && x < x1 + M && y > y0 - M && y < y1 + M; };
const core = (p: Vec2 | undefined) => { if (!p) return false; const [x, y] = geo.toLocal(p); return x > cx0 - M && x < cx1 + M && y > cy0 - M && y < cy1 + M; };
/** 会场以外不需要的要素：停车场内的通道、车棚之类的小建筑 */
const minor = (t: Record<string, string>, ns: number[]) => {
  if (/^(parking_aisle|driveway|drive-through)$/.test(t['service'] ?? '') || t['indoor']) return true;
  if ((t['building'] || t['building:part']) && !t['name']) { const b = bbox(ns.map((n) => P.get(n)).filter((p) => p !== undefined).map((p) => geo.toLocal(p))); return (b[2] - b[0]) * (b[3] - b[1]) < 90; }
  return false;
};
const nodes: Record<string, Vec2> = {};
const ways = new Map<number, { id: number; tags: Record<string, string>; nodes: number[] }>();
const wanted = /^(building|building:part|highway|railway|indoor|leisure|amenity)$/;
const outer = new Set<number>();
for (const e of raw.elements) if (e.type === 'relation' && e.tags?.['building']) for (const m of e.members ?? []) if (m.type === 'way' && m.role === 'outer') outer.add(m.ref);
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.nodes?.length) continue;
  const t = pick(e.tags);
  const land = t['man_made'] === 'island' || t['natural'] === 'water';
  if (!land && !outer.has(e.id) && !Object.keys(t).some((k) => wanted.test(k))) continue;
  if (t['railway'] && /platform/.test(t['railway'])) continue;
  if (!land && !e.nodes.some((n) => inside(P.get(n)))) continue;
  if (!land && minor(t, e.nodes) && !e.nodes.some((n) => core(P.get(n)))) continue;
  if (outer.has(e.id) && !t['building']) t['building'] = 'yes';
  // 陆地/水面多边形可能很大，但顶点不多；其余要素整条保留，生成时再裁剪
  ways.set(e.id, { id: e.id, tags: t, nodes: e.nodes });
  for (const n of e.nodes) { const p = P.get(n); if (p) nodes[n] = [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7]; }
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
const out = { source: 'OpenStreetMap', license: 'ODbL 1.0 © OpenStreetMap contributors', timestamp: raw.osm3s?.timestamp_osm_base ?? null, nodes, ways: [...ways.values()].sort((a, b) => a.id - b.id), pois };
const file = path.join(dir, src.osm.file);
fs.writeFileSync(file, JSON.stringify(out).replace(/\{"id":/g, '\n{"id":') + '\n');
console.log(`${path.relative(ROOT, file)}：${ways.size} 条路径、${pois.length} 个地点，${(fs.statSync(file).size / 1024).toFixed(0)} KB，快照 ${out.timestamp}`);
