import type { GeoRef, Vec2 } from './types.ts';

const RAD = Math.PI / 180;

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const add = (a: Vec2, b: Vec2, k = 1): Vec2 => [a[0] + b[0] * k, a[1] + b[1] * k];
export const dirVec = (deg: number): Vec2 => [Math.cos(deg * RAD), Math.sin(deg * RAD)];
export const angleOf = (a: Vec2, b: Vec2): number => Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD;

/** 归一化到 (-180, 180] */
export function normDeg(d: number): number {
  let r = d % 360;
  if (r <= -180) r += 360;
  if (r > 180) r -= 360;
  return r;
}

/** 场馆局部米制坐标 ⇄ WGS84。场馆尺度（约 1 km）内用切平面近似，误差小于 1 cm 量级。 */
export class GeoFrame {
  readonly ref: GeoRef;
  private readonly kx: number;
  private readonly ky: number;
  private readonly s: number;
  private readonly c: number;

  constructor(ref: GeoRef) {
    this.ref = ref;
    const la = ref.origin[1] * RAD;
    this.kx = 111412.84 * Math.cos(la) - 93.5 * Math.cos(3 * la) + 0.118 * Math.cos(5 * la);
    this.ky = 111132.92 - 559.82 * Math.cos(2 * la) + 1.175 * Math.cos(4 * la);
    this.s = Math.sin(ref.bearing * RAD);
    this.c = Math.cos(ref.bearing * RAD);
  }

  toLngLat(p: Vec2): Vec2 {
    const e = p[0] * this.c + p[1] * this.s;
    const n = -p[0] * this.s + p[1] * this.c;
    return [this.ref.origin[0] + e / this.kx, this.ref.origin[1] + n / this.ky];
  }

  toLocal(ll: Vec2): Vec2 {
    const e = (ll[0] - this.ref.origin[0]) * this.kx;
    const n = (ll[1] - this.ref.origin[1]) * this.ky;
    return [e * this.c - n * this.s, e * this.s + n * this.c];
  }
}

export function pointInPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function projectToSegment(p: Vec2, a: Vec2, b: Vec2): { t: number; point: Vec2; dist: number } {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  const point: Vec2 = [a[0] + dx * t, a[1] + dy * t];
  return { t, point, dist: dist(p, point) };
}

export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

export function polygonDistance(p: Vec2, poly: readonly Vec2[]): number {
  if (pointInPolygon(p, poly)) return 0;
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) m = Math.min(m, projectToSegment(p, poly[i]!, poly[(i + 1) % poly.length]!).dist);
  return m;
}

export function polygonArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function centroid(poly: readonly Vec2[]): Vec2 {
  const A = polygonArea(poly);
  if (Math.abs(A) < 1e-9) {
    const n = poly.length || 1;
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  let x = 0, y = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const f = a[0] * b[1] - b[0] * a[1];
    x += (a[0] + b[0]) * f;
    y += (a[1] + b[1]) * f;
  }
  return [x / (6 * A), y / (6 * A)];
}

export function bbox(points: readonly Vec2[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

/** 以中心、宽高、旋转角生成矩形四角（逆时针） */
export function rectCorners(c: Vec2, w: number, h: number, deg = 0): Vec2[] {
  const u = dirVec(deg), v: Vec2 = [-u[1], u[0]];
  const hw = w / 2, hh = h / 2;
  return ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as Vec2[]).map(([a, b]) => [
    c[0] + u[0] * a + v[0] * b,
    c[1] + u[1] * a + v[1] * b,
  ]);
}

export function polylineLength(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1]!, pts[i]!);
  return s;
}
