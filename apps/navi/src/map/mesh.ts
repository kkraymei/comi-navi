import earcut from 'earcut';
import { bbox, dist, pathPolylines, polygonArea, type BasemapFeature, type EventIndex, type EventPackage, type ModelPart, type Path, type Vec2, type VenuePackage } from '@cmmap/core';

type Vec3 = [number, number, number];

/** 材质编号，与 scene.ts 的调色板一一对应 */
export const MATS = ['land', 'water', 'park', 'parking', 'plaza', 'road', 'path', 'rail', 'subway', 'building', 'wall', 'section', 'hall', 'corridor', 'closed', 'slab', 'desk', 'deskBlocked', 'corp', 'structure', 'roof', 'metal', 'glass', 'column', 'deck', 'cosplay', 'p1', 'p2', 'p3', 'p4', 'done', 'route', 'routeRest', 'edge'] as const;
export type Mat = (typeof MATS)[number];
const M = Object.fromEntries(MATS.map((m, i) => [m, i])) as Record<Mat, number>;

/** 单层视图从所选楼层地面往上 2.4 m 处水平剖切，剖切面以上虚化 */
export const CUT = 2.4;
export const STRIDE = 20;

/**
 * 顶点：位置（局部米制坐标）、key、法线、材质。
 * key 决定顶点在剖切面哪一侧：墙体取自身高度，可以被从中间剖开；屋顶整块取底面标高，要么完整显示，要么整体虚化。
 */
export class Mesh {
  private buf = new ArrayBuffer(STRIDE * 1024);
  private f = new Float32Array(this.buf);
  private b = new Int8Array(this.buf);
  private idx: number[] = [];
  count = 0;

  vertex(p: Vec3, key: number, n: Vec3, mat: Mat): number {
    if ((this.count + 1) * STRIDE > this.buf.byteLength) {
      const next = new ArrayBuffer(this.buf.byteLength * 2);
      new Uint8Array(next).set(new Uint8Array(this.buf));
      this.buf = next; this.f = new Float32Array(next); this.b = new Int8Array(next);
    }
    const i = this.count++, f = i * 5, b = i * STRIDE + 16;
    this.f[f] = p[0]; this.f[f + 1] = p[1]; this.f[f + 2] = p[2]; this.f[f + 3] = key;
    this.b[b] = Math.round(n[0] * 127); this.b[b + 1] = Math.round(n[1] * 127); this.b[b + 2] = Math.round(n[2] * 127); this.b[b + 3] = M[mat];
    return i;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  line(a: Vec3, b: Vec3, ka = a[2], kb = b[2]): void { this.idx.push(this.vertex(a, ka, [0, 0, 1], 'edge'), this.vertex(b, kb, [0, 0, 1], 'edge')); }

  quad(p: [Vec3, Vec3, Vec3, Vec3], mat: Mat, key?: number, n = normal(p[0], p[1], p[2])): void {
    const [a, b, c, d] = p.map((v) => this.vertex(v, key ?? v[2], n, mat)) as [number, number, number, number];
    this.tri(a, b, c); this.tri(a, c, d);
  }
  /** 水平多边形 */
  cap(ring: readonly Vec2[], z: number, mat: Mat, key = z): void {
    const base = this.count;
    for (const [x, y] of ring) this.vertex([x, y, z], key, [0, 0, 1], mat);
    for (const i of earcut(ring.flat())) this.idx.push(base + i);
  }
  /** 四周立面；从外侧看逆时针 */
  sides(ring: readonly Vec2[], z0: number, z1: number, mat: Mat, key?: number): void {
    const r = ccw(ring);
    r.forEach((a, i) => { const b = r[(i + 1) % r.length]!; if (dist(a, b) > 0.02) this.quad([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], mat, key); });
  }
  prism(ring: readonly Vec2[], z0: number, z1: number, mat: Mat, key?: number, top: Mat = mat): void { this.sides(ring, z0, z1, mat, key); this.cap(ring, z1, top, key ?? z1); }
  box([x0, y0, x1, y1]: readonly [number, number, number, number], z0: number, z1: number, mat: Mat): void { this.prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, mat); }

  data(): { vertices: ArrayBuffer; indices: Uint32Array } { return { vertices: this.buf.slice(0, this.count * STRIDE), indices: Uint32Array.from(this.idx) }; }
}

const normal = (a: Vec3, b: Vec3, c: Vec3): Vec3 => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
};
const ccw = (ring: readonly Vec2[]): Vec2[] => (polygonArea(ring as Vec2[]) < 0 ? [...ring].reverse() : [...ring]);
const at = (p: Vec2, z: number): Vec3 => [p[0], p[1], z];

/** 折线加宽成带状多边形，用于道路与墙 */
export function ribbon(pts: readonly Vec2[], width: number): Vec2[][] {
  const out: Vec2[][] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, L = dist(a, b);
    if (L < 0.05) continue;
    const h = width / 2, ux = ((b[0] - a[0]) / L) * h, uy = ((b[1] - a[1]) / L) * h;
    // 两端各伸出半宽，转角处不会出现缺口
    const p: Vec2 = [a[0] - ux, a[1] - uy], q: Vec2 = [b[0] + ux, b[1] + uy];
    out.push([[p[0] + uy, p[1] - ux], [q[0] + uy, q[1] - ux], [q[0] - uy, q[1] + ux], [p[0] - uy, p[1] + ux]]);
  }
  return out;
}

/** 轮廓线：上下两圈，加上转角处的竖线 */
function outline(e: Mesh, ring: readonly Vec2[], z0: number, z1: number, key?: number): void {
  const n = ring.length;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % n]!, o = ring[(i + n - 1) % n]!;
    e.line(at(p, z1), at(q, z1), key, key);
    const a = Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(p[1] - o[1], p[0] - o[0]);
    if (Math.abs(Math.sin(a)) > 0.35) e.line(at(p, z0), at(p, z1), key, key);
  });
}

function part(m: Mesh, e: Mesh, p: ModelPart): void {
  const [z0, z1] = p.z, key = p.roof ? z0 : undefined, mat = p.material, ring = ccw(p.polygon);
  if (p.shape === 'shell') { m.sides(ring, z0, z1, mat, key); outline(e, ring, z0, z1, key); return; }
  if (p.shape === 'prism') { m.prism(ring, z0, z1, mat, key); outline(e, ring, z0, z1, key); return; }
  const [x0, y0, x1, y1] = bbox(ring), w = x1 - x0, h = y1 - y0;
  if (p.shape === 'vault') {
    const along = w >= h, N = 14, half = (along ? h : w) / 2, mid = along ? (y0 + y1) / 2 : (x0 + x1) / 2, [s, t] = along ? [x0, x1] : [y0, y1];
    const pt = (u: number, i: number): Vec3 => { const a = Math.PI * (1 - i / N), o = mid + Math.cos(a) * half, z = z0 + Math.sin(a) * (z1 - z0); return along ? [u, o, z] : [o, u, z]; };
    const nor = (i: number): Vec3 => { const a = Math.PI * (1 - i / N), c = Math.cos(a) / half, k = Math.sin(a) / (z1 - z0), l = Math.hypot(c, k); return along ? [0, c / l, k / l] : [c / l, 0, k / l]; };
    for (let i = 0; i < N; i++) {
      const v = [[s, i], [t, i], [t, i + 1], [s, i + 1]].map(([u, j]) => m.vertex(pt(u!, j!), key ?? pt(u!, j!)[2], nor(j!), mat)) as [number, number, number, number];
      m.tri(v[0], v[1], v[2]); m.tri(v[0], v[2], v[3]);
      for (const u of [s, t]) e.line(pt(u, i), pt(u, i + 1), key, key);
    }
    for (const u of [s, t]) {
      const n: Vec3 = along ? [u === s ? -1 : 1, 0, 0] : [0, u === s ? -1 : 1, 0], base = m.count;
      for (let i = 0; i <= N; i++) m.vertex(pt(u, i), key ?? pt(u, i)[2], n, mat);
      for (let i = 1; i < N; i++) m.tri(base, base + i, base + i + 1);
    }
    for (const i of [0, N]) e.line(pt(s, i), pt(t, i), key, key);
    return;
  }
  const low: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], k = Math.min(w, h) * 0.3;
  const top: Vec2[] = p.shape === 'taper' && p.top ? p.top : [[x0 + k, y0 + k], [x1 - k, y0 + k], [x1 - k, y1 - k], [x0 + k, y1 - k]];
  low.forEach((a, i) => {
    const j = (i + 1) % 4, b = low[j]!, c = top[j]!, d = top[i]!;
    m.quad([at(a, z0), at(b, z0), at(c, z1), at(d, z1)], mat, key);
    e.line(at(a, z0), at(b, z0), key, key); e.line(at(d, z1), at(c, z1), key, key); e.line(at(a, z0), at(d, z1), key, key);
  });
  m.cap(top, z1, mat, key ?? z1);
}

export interface SceneMeshes { ground: Mesh; /** 可观察范围外的低精度远景 */ far: Mesh; city: Mesh; cityEdges: Mesh; venue: Mesh; venueEdges: Mesh; furniture: Mesh }

/** 只随数据包变化的几何 */
export function buildMeshes(v: VenuePackage, e: EventPackage, idx: EventIndex): SceneMeshes {
  const ground = new Mesh(), far = new Mesh(), city = new Mesh(), cityEdges = new Mesh(), venue = new Mesh(), venueEdges = new Mesh(), furniture = new Mesh();
  const elevation = new Map(v.levels.map((l) => [l.id, l.elevation])), closed = new Set(e.usage.filter((u) => u.use === 'closed').map((u) => u.space));
  const Z = (level: string) => elevation.get(level) ?? 0;

  const flat: BasemapFeature['kind'][] = ['land', 'water', 'park', 'parking', 'plaza'];
  for (const k of flat) for (const b of v.basemap) if (b.kind === k) ground.cap(b.points, 0, k as Mat);
  for (const k of ['path', 'road', 'rail'] as const) for (const b of v.basemap) if (b.kind === k) for (const r of ribbon(b.points, b.width ?? 3)) ground.cap(r, 0, b.underground ? 'subway' : k);
  for (const b of v.basemap) if (b.kind === 'building') { const z0 = b.minHeight ?? 0, z1 = Math.max(z0 + 0.5, b.height ?? 8); city.prism(b.points, z0, z1, 'building', 0); outline(cityEdges, b.points, z0, z1, 0); }

  for (const b of v.far ?? []) {
    if (b.kind === 'road') for (const r of ribbon(b.points, b.width ?? 10)) ground.cap(r, 0, 'road');
    if (b.kind === 'building') far.prism(b.points, 0, Math.max(3, b.height ?? 8), 'building', 0);
  }

  v.spaces.forEach((s) => {
    const z = Z(s.level), hall = s.kind === 'hall', mat: Mat = closed.has(s.id) || s.kind === 'unavailable' ? 'closed' : hall ? 'hall' : 'corridor';
    // 同层空间可能重叠：展馆比通道略高，避免闪烁
    const top = z + (hall ? 0.12 : 0.04);
    if (z > 0) { venue.sides(s.polygon, z - 0.8, z, 'slab'); venue.cap(ccw(s.polygon).reverse(), z - 0.8, 'slab'); outline(venueEdges, s.polygon, z - 0.8, z); }
    venue.cap(s.polygon, top, mat);
    if (!hall) return;
    const h = z + (s.height ?? 10);
    for (const r of ribbon([...s.polygon, s.polygon[0]!], 0.6)) venue.prism(r, z, h, 'wall');
    outline(venueEdges, s.polygon, z, h);
  });
  for (const p of v.model ?? []) part(venue, venueEdges, p);

  for (const z of e.zones) if (z.kind !== 'other') furniture.cap(z.polygon, Z(z.level) + 0.2, z.kind === 'closed' ? 'closed' : 'cosplay');
  for (const g of e.structures) for (const p of g.polygons) furniture.prism(p, Z(g.level), Z(g.level) + CUT, 'structure');
  for (const b of idx.booths) {
    const z = Z(b.level);
    if (b.kind === 'corporate') furniture.prism(b.polygon, z, z + 1.4, 'corp'); else furniture.box(bbox(b.polygon), z, z + 0.75, b.blocked ? 'deskBlocked' : 'desk');
  }
  return { ground, far, city, cityEdges, venue, venueEdges, furniture };
}

/** 已标记的摊位 */
export function buildMarks(items: { polygon: readonly Vec2[]; z: number; mat: Mat }[]): Mesh {
  const m = new Mesh();
  for (const { polygon, z, mat } of items) m.prism(polygon, z + 0.1, z + (mat === 'done' ? 0.85 : 1.7), mat);
  return m;
}

/** 立体路线。顶点先落在中心线上，宽度由着色器按缩放展开：法线存横向与端头方向的一半。 */
export function buildRoute(legs: { path: Path; active: boolean }[], elevation: (level: string) => number): Mesh {
  const m = new Mesh();
  for (const { path, active } of [...legs].sort((a, b) => Number(a.active) - Number(b.active))) for (const run of pathPolylines(path)) {
    const za = elevation(run.level) + 0.8, zb = elevation(run.toLevel) + 0.8, mat = active ? 'route' : 'routeRest';
    for (let i = 1; i < run.points.length; i++) {
      const a = run.points[i - 1]!, b = run.points[i]!, L = dist(a, b);
      const [ux, uy] = L > 0.05 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [1, 0];
      if (L <= 0.05 && za === zb) continue;
      const v = ([[a, za, 1, -1], [b, zb, 1, 1], [b, zb, -1, 1], [a, za, -1, -1]] as const).map(([p, z, side, end]) => m.vertex(at(p, z), 0, [(uy * side + ux * end) / 2, (-ux * side + uy * end) / 2, 0], mat)) as [number, number, number, number];
      m.tri(v[0], v[1], v[2]); m.tri(v[0], v[2], v[3]);
    }
  }
  return m;
}
