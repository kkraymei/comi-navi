import { dist, lerp, projectToSegment } from './geo.ts';
import type { AccessCondition, EdgeKind, EventPackage, Level, LevelId, NetworkData, Vec2, VenuePackage } from './types.ts';
import { EDGE_KINDS, EDGE_ONEWAY } from './types.ts';

/** 各类通道的基准步速（米/秒）。展厅内按人流系数再折减。 */
const SPEED: Record<EdgeKind, number> = {
  aisle: 0.9, corridor: 1.15, door: 0.8, outdoor: 1.25, crossing: 1.1, stairs: 0.55, escalator: 0.6, elevator: 0.5, ramp: 1.0,
};
/** 固定耗时（秒）：等扶梯、等电梯、过路口 */
const FIXED: Partial<Record<EdgeKind, number>> = { escalator: 15, elevator: 75, crossing: 25 };

export interface RouteOptions {
  /** 步速系数，1 = 普通步行 */
  pace: number;
  /** 展厅内拥挤系数，1 = 畅通，2 = 时间翻倍 */
  crowd: number;
  /** 避开楼梯与扶梯（轮椅、婴儿车、大件行李） */
  stepFree: boolean;
  /** 通行条件开关：id → 是否启用；未列出时取默认值 */
  conditions: Record<string, boolean>;
  /** 用户标记为不可通行的边 */
  blocked: ReadonlySet<number>;
}

export const defaultRouteOptions = (): RouteOptions => ({ pace: 1, crowd: 1.3, stepFree: false, conditions: {}, blocked: new Set() });

/** 路网上的附着点 */
export interface Anchor {
  edge: number;
  t: number;
  point: Vec2;
  level: LevelId;
  /** 原始点到路网的距离 */
  off: number;
}

export interface PathSegment {
  from: Vec2;
  to: Vec2;
  level: LevelId;
  toLevel: LevelId;
  kind: EdgeKind;
  name?: string;
  meters: number;
  seconds: number;
  edge: number;
}

export interface Path {
  segments: PathSegment[];
  meters: number;
  seconds: number;
}

export interface Matrix {
  n: number;
  seconds: Float64Array;
  meters: Float64Array;
}

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** 二叉最小堆，键为 Float64，值为 Int32 */
class Heap {
  private k = new Float64Array(1024);
  private v = new Int32Array(1024);
  size = 0;
  clear(): void { this.size = 0; }
  push(key: number, val: number): void {
    if (this.size === this.k.length) {
      const k = new Float64Array(this.size * 2), v = new Int32Array(this.size * 2);
      k.set(this.k); v.set(this.v);
      this.k = k; this.v = v;
    }
    let i = this.size++;
    const { k, v } = this;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!; v[i] = v[p]!; i = p;
    }
    k[i] = key; v[i] = val;
  }
  topKey(): number { return this.k[0]!; }
  pop(): number {
    const { k, v } = this;
    const top = v[0]!;
    const n = --this.size;
    if (n > 0) {
      const key = k[n]!, val = v[n]!;
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1]! < k[c]!) c++;
        if (k[c]! >= key) break;
        k[i] = k[c]!; v[i] = v[c]!; i = c;
      }
      k[i] = key; v[i] = val;
    }
    return top;
  }
}

const CELL = 10;

export class NavGraph {
  readonly levels: Level[];
  readonly conditions: AccessCondition[];
  readonly nx: number[] = [];
  readonly ny: number[] = [];
  readonly nl: number[] = [];
  readonly ea: number[] = [];
  readonly eb: number[] = [];
  readonly ek: number[] = [];
  readonly ef: number[] = [];
  readonly ec: number[] = [];
  readonly elen: number[] = [];
  readonly names = new Map<number, string>();
  /** portalId → 节点 */
  readonly portals = new Map<string, number>();
  private readonly closedNodes = new Set<number>();
  private adjStart: Int32Array = new Int32Array(0);
  private adjEdge: Int32Array = new Int32Array(0);
  private grid = new Map<string, number[]>();
  private readonly heap = new Heap();
  private dSec: Float64Array = new Float64Array(0);
  private dMet: Float64Array = new Float64Array(0);
  private prev: Int32Array = new Int32Array(0);

  constructor(levels: Level[], conditions: AccessCondition[]) {
    this.levels = levels;
    this.conditions = conditions;
  }

  /** 场馆底图路网 + 展会路网，经同名 portal 拼接 */
  static build(venue: VenuePackage, event?: EventPackage): NavGraph {
    const g = new NavGraph(venue.levels, [...venue.conditions, ...(event?.conditions ?? [])]);
    g.append(venue.network);
    if (event) g.append(event.network);
    for (const p of event?.closedPortals ?? []) {
      const n = g.portals.get(p);
      if (n !== undefined) g.closedNodes.add(n);
    }
    g.finalize();
    return g;
  }

  private append(net: NetworkData): void {
    const levelIdx = net.levels.map((id) => {
      const i = this.levels.findIndex((l) => l.id === id);
      if (i < 0) throw new Error(`路网引用了未定义的楼层：${id}`);
      return i;
    });
    const map: number[] = [];
    const portalOf = new Map(Object.entries(net.portals).map(([id, n]) => [n, id]));
    net.nodes.forEach(([x, y, l], i) => {
      const pid = portalOf.get(i);
      const existing = pid !== undefined ? this.portals.get(pid) : undefined;
      if (existing !== undefined) { map[i] = existing; return; }
      const id = this.nx.length;
      this.nx.push(x); this.ny.push(y); this.nl.push(levelIdx[l]!);
      map[i] = id;
      if (pid !== undefined) this.portals.set(pid, id);
    });
    net.edges.forEach(([a, b, k, f], i) => {
      const A = map[a]!, B = map[b]!;
      if (A === B) return;
      const id = this.ea.length;
      this.ea.push(A); this.eb.push(B); this.ek.push(k); this.ef.push(f);
      const cond = net.conditions?.[i];
      this.ec.push(cond === undefined ? -1 : this.conditions.findIndex((c) => c.id === cond));
      const horizontal = Math.hypot(this.nx[A]! - this.nx[B]!, this.ny[A]! - this.ny[B]!);
      const dz = Math.abs(this.levels[this.nl[A]!]!.elevation - this.levels[this.nl[B]!]!.elevation);
      const kind = EDGE_KINDS[k]!;
      // 楼梯/扶梯按斜长计；层高 1 m 约对应 2 m 行程，避免短投影低估耗时
      this.elen.push(kind === 'elevator' ? horizontal : dz ? Math.max(Math.hypot(horizontal, dz), dz * 2) : horizontal);
      const name = net.names?.[i];
      if (name) this.names.set(id, name);
    });
  }

  private finalize(): void {
    const n = this.nx.length, m = this.ea.length;
    const deg = new Int32Array(n + 1);
    for (let e = 0; e < m; e++) { deg[this.ea[e]! + 1]!++; deg[this.eb[e]! + 1]!++; }
    for (let i = 0; i < n; i++) deg[i + 1]! += deg[i]!;
    this.adjStart = deg.slice();
    this.adjEdge = new Int32Array(2 * m);
    const at = deg.slice();
    for (let e = 0; e < m; e++) { this.adjEdge[at[this.ea[e]!]!++] = e; this.adjEdge[at[this.eb[e]!]!++] = e; }
    this.dSec = new Float64Array(n); this.dMet = new Float64Array(n); this.prev = new Int32Array(n);
    this.grid.clear();
    for (let e = 0; e < m; e++) {
      const a = this.ea[e]!, b = this.eb[e]!;
      if (this.nl[a] !== this.nl[b]) continue;
      const x0 = Math.floor(Math.min(this.nx[a]!, this.nx[b]!) / CELL), x1 = Math.floor(Math.max(this.nx[a]!, this.nx[b]!) / CELL);
      const y0 = Math.floor(Math.min(this.ny[a]!, this.ny[b]!) / CELL), y1 = Math.floor(Math.max(this.ny[a]!, this.ny[b]!) / CELL);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = `${this.nl[a]}:${x}:${y}`;
        const c = this.grid.get(k);
        if (c) c.push(e); else this.grid.set(k, [e]);
      }
    }
  }

  get nodeCount(): number { return this.nx.length; }
  get edgeCount(): number { return this.ea.length; }
  nodePoint(i: number): Vec2 { return [this.nx[i]!, this.ny[i]!]; }
  levelId(i: number): LevelId { return this.levels[this.nl[i]!]!.id; }

  /** 一条边在某方向上的耗时；不可通行时为 Infinity */
  cost(e: number, forward: boolean, o: RouteOptions, minuteOfDay?: number): number {
    if (o.blocked.has(e)) return Infinity;
    if (!forward && this.ef[e]! & EDGE_ONEWAY) return Infinity;
    if (this.closedNodes.has(this.ea[e]!) || this.closedNodes.has(this.eb[e]!)) return Infinity;
    const kind = EDGE_KINDS[this.ek[e]!]!;
    if (o.stepFree && (kind === 'stairs' || kind === 'escalator')) return Infinity;
    const ci = this.ec[e]!;
    if (ci >= 0) {
      const c = this.conditions[ci]!;
      if (!(o.conditions[c.id] ?? c.defaultEnabled)) return Infinity;
      if (c.hours && minuteOfDay !== undefined && (minuteOfDay < minutes(c.hours[0]) || minuteOfDay >= minutes(c.hours[1]))) return Infinity;
    }
    const crowd = kind === 'aisle' || kind === 'door' ? o.crowd : 1 + (o.crowd - 1) / 2;
    return (this.elen[e]! / (SPEED[kind] * o.pace)) * crowd + (FIXED[kind] ?? 0);
  }

  /** 吸附到最近的边 */
  snap(level: LevelId, p: Vec2, maxDist = 60, usable?: (edge: number) => boolean): Anchor | null {
    const li = this.levels.findIndex((l) => l.id === level);
    if (li < 0) return null;
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    let best: Anchor | null = null;
    const seen = new Set<number>();
    const R = Math.ceil(maxDist / CELL) + 1;
    for (let r = 0; r <= R; r++) {
      if (best && best.off <= (r - 1) * CELL) break;
      for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
        for (const e of this.grid.get(`${li}:${x}:${y}`) ?? []) {
          if (seen.has(e)) continue;
          seen.add(e);
          if (usable && !usable(e)) continue;
          const q = projectToSegment(p, this.nodePoint(this.ea[e]!), this.nodePoint(this.eb[e]!));
          if (q.dist <= maxDist && (!best || q.dist < best.off)) best = { edge: e, t: q.t, point: q.point, level, off: q.dist };
        }
      }
    }
    return best;
  }

  private run(src: Anchor, o: RouteOptions, minute: number | undefined, targets: readonly Anchor[]): void {
    const { dSec, dMet, prev, heap } = this;
    dSec.fill(Infinity); dMet.fill(Infinity); prev.fill(-1); heap.clear();
    const seed = (node: number, sec: number, met: number) => {
      if (sec < dSec[node]!) { dSec[node] = sec; dMet[node] = met; prev[node] = -1; heap.push(sec, node); }
    };
    const f = this.cost(src.edge, true, o, minute), b = this.cost(src.edge, false, o, minute), L = this.elen[src.edge]!;
    if (f < Infinity) seed(this.eb[src.edge]!, (1 - src.t) * f, (1 - src.t) * L);
    if (b < Infinity) seed(this.ea[src.edge]!, src.t * b, src.t * L);
    const want = new Set<number>();
    for (const t of targets) { want.add(this.ea[t.edge]!); want.add(this.eb[t.edge]!); }
    const done = new Set<number>();
    while (heap.size) {
      const key = heap.topKey(), u = heap.pop();
      if (key > dSec[u]!) continue;
      if (want.has(u)) { done.add(u); if (done.size === want.size) break; }
      for (let i = this.adjStart[u]!; i < this.adjStart[u + 1]!; i++) {
        const e = this.adjEdge[i]!;
        const fwd = this.ea[e] === u;
        const w = this.cost(e, fwd, o, minute);
        if (w === Infinity) continue;
        const v = fwd ? this.eb[e]! : this.ea[e]!;
        const nd = key + w;
        if (nd < dSec[v]!) { dSec[v] = nd; dMet[v] = dMet[u]! + this.elen[e]!; prev[v] = e; heap.push(nd, v); }
      }
    }
  }

  private finish(src: Anchor, dst: Anchor, o: RouteOptions, minute?: number): { sec: number; met: number; via: 'a' | 'b' | 'direct' } {
    const f = this.cost(dst.edge, true, o, minute), b = this.cost(dst.edge, false, o, minute), L = this.elen[dst.edge]!;
    const A = this.ea[dst.edge]!, B = this.eb[dst.edge]!;
    let sec = this.dSec[A]! + (f < Infinity ? dst.t * f : Infinity), met = this.dMet[A]! + dst.t * L;
    let via: 'a' | 'b' | 'direct' = 'a';
    const sb = this.dSec[B]! + (b < Infinity ? (1 - dst.t) * b : Infinity);
    if (sb < sec) { sec = sb; met = this.dMet[B]! + (1 - dst.t) * L; via = 'b'; }
    if (src.edge === dst.edge) {
      const dt = dst.t - src.t;
      const w = dt >= 0 ? f : b;
      const s = dt === 0 ? 0 : w < Infinity ? Math.abs(dt) * w : Infinity;
      if (s <= sec) { sec = s; met = Math.abs(dt) * L; via = 'direct'; }
    }
    return { sec, met, via };
  }

  route(src: Anchor, dst: Anchor, o: RouteOptions, minuteOfDay?: number): Path | null {
    this.run(src, o, minuteOfDay, [dst]);
    const end = this.finish(src, dst, o, minuteOfDay);
    if (end.sec === Infinity) return null;
    const segments: PathSegment[] = [];
    const seg = (e: number, from: Vec2, to: Vec2, fwd: boolean, frac: number) => {
      if (frac <= 1e-9) return;
      const A = this.ea[e]!, B = this.eb[e]!;
      const name = this.names.get(e);
      segments.push({
        from, to, level: this.levelId(fwd ? A : B), toLevel: this.levelId(fwd ? B : A), kind: EDGE_KINDS[this.ek[e]!]!,
        ...(name ? { name } : {}), meters: this.elen[e]! * frac, seconds: this.cost(e, fwd, o, minuteOfDay) * frac, edge: e,
      });
    };
    if (end.via === 'direct') {
      seg(src.edge, src.point, dst.point, dst.t >= src.t, Math.abs(dst.t - src.t));
    } else {
      const last = end.via === 'a' ? this.ea[dst.edge]! : this.eb[dst.edge]!;
      const chain: { e: number; from: number; to: number }[] = [];
      let u = last;
      while (this.prev[u]! >= 0) {
        const e = this.prev[u]!;
        const from = this.ea[e] === u ? this.eb[e]! : this.ea[e]!;
        chain.push({ e, from, to: u });
        u = from;
      }
      chain.reverse();
      const fwd0 = this.eb[src.edge] === u && !(this.ea[src.edge] === u);
      seg(src.edge, src.point, this.nodePoint(u), fwd0, fwd0 ? 1 - src.t : src.t);
      for (const c of chain) seg(c.e, this.nodePoint(c.from), this.nodePoint(c.to), this.ea[c.e] === c.from, 1);
      const fwd1 = end.via === 'a';
      seg(dst.edge, this.nodePoint(last), dst.point, fwd1, fwd1 ? dst.t : 1 - dst.t);
    }
    return { segments, meters: end.met, seconds: end.sec };
  }

  /** 全对全耗时矩阵（有向：m[i*n+j] = i→j） */
  matrix(anchors: readonly Anchor[], o: RouteOptions, minuteOfDay?: number): Matrix {
    const n = anchors.length;
    const seconds = new Float64Array(n * n), meters = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      this.run(anchors[i]!, o, minuteOfDay, anchors);
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const r = this.finish(anchors[i]!, anchors[j]!, o, minuteOfDay);
        seconds[i * n + j] = r.sec; meters[i * n + j] = r.met;
      }
    }
    return { n, seconds, meters };
  }

  /** 从某附着点出发可到达的节点集合，用于连通性校验 */
  reachable(src: Anchor, o: RouteOptions, minuteOfDay?: number): Set<number> {
    this.run(src, o, minuteOfDay, []);
    const out = new Set<number>();
    for (let i = 0; i < this.dSec.length; i++) if (this.dSec[i]! < Infinity) out.add(i);
    return out;
  }

  /** 某点附近的边（用于「此处不通」标记） */
  edgesNear(level: LevelId, p: Vec2, radius: number): number[] {
    const li = this.levels.findIndex((l) => l.id === level);
    const out = new Set<number>();
    const R = Math.ceil(radius / CELL);
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    for (let x = cx - R; x <= cx + R; x++) for (let y = cy - R; y <= cy + R; y++)
      for (const e of this.grid.get(`${li}:${x}:${y}`) ?? [])
        if (projectToSegment(p, this.nodePoint(this.ea[e]!), this.nodePoint(this.eb[e]!)).dist <= radius) out.add(e);
    return [...out];
  }

  /** 展会中会随时间切换的通行状态分界点（分钟） */
  regimeBreaks(o: RouteOptions): number[] {
    const out = new Set<number>();
    for (const c of this.conditions) if (c.hours && (o.conditions[c.id] ?? c.defaultEnabled)) c.hours.forEach((h) => out.add(minutes(h)));
    return [...out].sort((a, b) => a - b);
  }

  pointAt(a: Anchor): Vec2 {
    return lerp(this.nodePoint(this.ea[a.edge]!), this.nodePoint(this.eb[a.edge]!), a.t);
  }
}

/** 把路径折线合并为按楼层连续的若干段，供绘制 */
export function pathPolylines(path: Path): { level: LevelId; toLevel: LevelId; points: Vec2[] }[] {
  const out: { level: LevelId; toLevel: LevelId; points: Vec2[] }[] = [];
  for (const s of path.segments) {
    const last = out[out.length - 1];
    if (last && s.level === s.toLevel && last.toLevel === s.level && last.level === s.level && dist(last.points[last.points.length - 1]!, s.from) < 0.05) last.points.push(s.to);
    else out.push({ level: s.level, toLevel: s.toLevel, points: [s.from, s.to] });
  }
  return out;
}

export { minutes as hhmmToMinutes };
