/** 圆形范围的裁剪，以及由海岸线围出陆地。坐标都是以场馆为原点的米。 */
import { polygonArea, type Vec2 } from '@cmmap/core';

export interface Circle { center: Vec2; radius: number }
const TAU = Math.PI * 2, STEPS = 128;
export const within = (c: Circle, p: Vec2): boolean => Math.hypot(p[0] - c.center[0], p[1] - c.center[1]) <= c.radius;
const onCircle = (c: Circle, a: number): Vec2 => [c.center[0] + Math.cos(a) * c.radius, c.center[1] + Math.sin(a) * c.radius];

/** Sutherland–Hodgman：把多边形裁到圆内（圆用内接 128 边形近似） */
export function clipPolygon(poly: readonly Vec2[], c: Circle): Vec2[] {
  if (poly.every((p) => within({ ...c, radius: c.radius * Math.cos(Math.PI / STEPS) }, p))) return [...poly];
  let out: Vec2[] = [...poly];
  for (let i = 0; i < STEPS && out.length; i++) {
    const a = onCircle(c, (i / STEPS) * TAU), b = onCircle(c, ((i + 1) / STEPS) * TAU);
    const side = (p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const next: Vec2[] = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length]!, sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp >= 0 !== sq >= 0) { const t = sp / (sp - sq); next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    });
    out = next;
  }
  return out;
}

/** 折线在圆内的各段；开头、结尾标明是不是落在圆周上 */
function runs(pts: readonly Vec2[], c: Circle): { pts: Vec2[]; enters: boolean; exits: boolean }[] {
  const out: { pts: Vec2[]; enters: boolean; exits: boolean }[] = [];
  let cur: Vec2[] = [], enters = false;
  const end = (exits: boolean) => { if (cur.length > 1) out.push({ pts: cur, enters, exits }); cur = []; };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - c.center[0], fy = a[1] - c.center[1];
    const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), D = B * B - 4 * A * (fx * fx + fy * fy - c.radius ** 2);
    if (A === 0) continue;
    if (D <= 0) { end(false); continue; }
    const t0 = Math.max(0, (-B - Math.sqrt(D)) / (2 * A)), t1 = Math.min(1, (-B + Math.sqrt(D)) / (2 * A));
    if (t0 >= t1) { end(false); continue; }
    const at = (t: number): Vec2 => [a[0] + dx * t, a[1] + dy * t];
    if (!cur.length) { cur = [at(t0)]; enters = t0 > 0; }
    cur.push(at(t1));
    if (t1 < 1) end(true);
  }
  end(false);
  return out;
}
export const clipLine = (pts: readonly Vec2[], c: Circle): Vec2[][] => runs(pts, c).map((r) => r.pts);

/** 把首尾相接的路径连成尽量长的链；directed 时只按原方向相接 */
export function join(ways: readonly (readonly number[])[], directed = false): number[][] {
  const pool = ways.map((w) => [...w]), out: number[][] = [];
  while (pool.length) {
    let c = pool.pop()!;
    for (let hit = true; hit && c[0] !== c.at(-1);) {
      hit = false;
      for (let i = 0; i < pool.length && !hit; i++) {
        const w = pool[i]!;
        if (w[0] === c.at(-1)) c = [...c, ...w.slice(1)];
        else if (w.at(-1) === c[0]) c = [...w, ...c.slice(1)];
        else if (!directed && w.at(-1) === c.at(-1)) c = [...c, ...w.reverse().slice(1)];
        else if (!directed && w[0] === c[0]) c = [...w.reverse(), ...c.slice(1)];
        else continue;
        pool.splice(i, 1); hit = true;
      }
    }
    out.push(c);
  }
  return out;
}

/**
 * 由海岸线围出圆内的陆地。OSM 约定陆地在海岸线前进方向的左侧：
 * 闭合的逆时针环是岛；穿过圆的线段从离开点沿圆周逆时针走到下一个进入点，围成一块。
 */
export function landFrom(chains: readonly (readonly Vec2[])[], closed: readonly boolean[], c: Circle): Vec2[][] {
  const land: Vec2[][] = [], open: Vec2[][] = [];
  chains.forEach((pts, i) => {
    if (closed[i] && pts.every((p) => within(c, p))) { if (polygonArea(pts as Vec2[]) > 0) land.push(pts.slice(0, -1)); return; }
    // 闭合环从圆外的一点开始走，避免把一段拆成两半
    const k = closed[i] ? pts.findIndex((p) => !within(c, p)) : 0, line = k > 0 ? [...pts.slice(k, -1), ...pts.slice(0, k + 1)] : pts;
    for (const r of runs(line, c)) {
      if (!r.enters || !r.exits) throw new Error(`海岸线在范围内中断：${r.pts[0]!.map(Math.round).join()} → ${r.pts.at(-1)!.map(Math.round).join()}`);
      open.push(r.pts);
    }
  });
  const angle = (p: Vec2) => Math.atan2(p[1] - c.center[1], p[0] - c.center[0]), turn = (a: number, b: number) => (((b - a) % TAU) + TAU) % TAU;
  const left = new Set(open.keys());
  while (left.size) {
    const first = [...left][0]!, ring: Vec2[] = [];
    for (let i = first; ;) {
      left.delete(i);
      ring.push(...open[i]!);
      const from = angle(open[i]!.at(-1)!), next = [...open.keys()].map((k) => ({ k, d: turn(from, angle(open[k]![0]!)) })).sort((a, b) => a.d - b.d)[0]!;
      for (let s = 1; s * (TAU / STEPS) < next.d; s++) ring.push(onCircle(c, from + s * (TAU / STEPS)));
      if (next.k === first) break;
      if (!left.has(next.k)) throw new Error('海岸线方向不一致，无法围出陆地');
      i = next.k;
    }
    land.push(ring);
  }
  return land;
}

/** 把洞接到外环上，成为一个不带洞的环 */
export function keyhole(outer: Vec2[], holes: Vec2[][]): Vec2[] {
  let ring = polygonArea(outer) > 0 ? outer : [...outer].reverse();
  for (const h0 of [...holes].sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])))) {
    const h = polygonArea(h0) < 0 ? h0 : [...h0].reverse();
    let best = [0, 0, Infinity];
    ring.forEach((p, i) => h.forEach((q, j) => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < best[2]!) best = [i, j, d]; }));
    const [i, j] = best as [number, number, number];
    ring = [...ring.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...ring.slice(i)];
  }
  return ring;
}
