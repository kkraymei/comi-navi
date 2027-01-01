import { bbox, dist, projectToSegment, simplify, type Vec2 } from '@cmmap/core';

/**
 * 通行网络自动生成：
 * 可走区域栅格化 → 障碍膨胀 → Zhang–Suen 骨架细化 → 提取图 → 去毛刺/并路口/化简 → 接入馆口。
 * 输出的边都是通道中线，便于人工校正。
 */
export interface NavGenInput {
  /** 可走区域外轮廓（米），多个取并集 */
  region: Vec2[][];
  /** 障碍多边形（墙、柱、桌位、展台） */
  obstacles: Vec2[][];
  /** 墙与柱；其中小于 ignoreSmall 的细柱不参与中线计算 */
  walls?: Vec2[][];
  /** 需要接入的馆口 */
  gates: { id: string; at: Vec2 }[];
  /** 栅格边长（米） */
  cell?: number;
  /** 行人半径：障碍向外膨胀的距离 */
  clearance?: number;
  /** 短于此长度的断头支路视为毛刺 */
  spur?: number;
  /** 忽略小于此尺寸的独立障碍（如细柱），避免中线绕柱成环 */
  ignoreSmall?: number;
  /** 大片空地里没有通道可言，中线会离两边很远：按这个间隔（米）铺成网格走道 */
  open?: number;
}

export interface NavGenResult {
  nodes: Vec2[];
  edges: [number, number][];
  /** gateId → 节点 */
  gates: Record<string, number>;
  raster: Raster;
  issues: string[];
}

export class Raster {
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
  readonly cell: number;
  /** 1 = 可走 */
  readonly free: Uint8Array;

  constructor(x0: number, y0: number, w: number, h: number, cell: number) {
    this.x0 = x0; this.y0 = y0; this.w = w; this.h = h; this.cell = cell;
    this.free = new Uint8Array(w * h);
  }
  col(x: number): number { return Math.floor((x - this.x0) / this.cell); }
  row(y: number): number { return Math.floor((y - this.y0) / this.cell); }
  center(i: number): Vec2 { return [this.x0 + ((i % this.w) + 0.5) * this.cell, this.y0 + (Math.floor(i / this.w) + 0.5) * this.cell]; }
  isFree(p: Vec2): boolean {
    const c = this.col(p[0]), r = this.row(p[1]);
    return c >= 0 && r >= 0 && c < this.w && r < this.h && this.free[r * this.w + c] === 1;
  }
  /** 扫描线填充多边形 */
  fill(poly: readonly Vec2[], v: 0 | 1): void {
    const [, by0, , by1] = bbox(poly);
    for (let r = Math.max(0, this.row(by0)); r <= Math.min(this.h - 1, this.row(by1)); r++) {
      const y = this.y0 + (r + 0.5) * this.cell;
      const xs: number[] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
        if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k]! - this.x0) / this.cell - 0.5)), c1 = Math.min(this.w - 1, Math.floor((xs[k + 1]! - this.x0) / this.cell - 0.5));
        for (let c = c0; c <= c1; c++) this.free[r * this.w + c] = v;
      }
    }
  }
  /** 直线可视：全程在可走格内。tol 为允许的连续受阻长度（米） */
  visible(a: Vec2, b: Vec2, tol = 0): boolean {
    const n = Math.max(1, Math.ceil(dist(a, b) / (this.cell * 0.5)));
    let blocked = 0;
    for (let i = 0; i <= n; i++) {
      const p: Vec2 = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
      if (this.isFree(p)) { blocked = 0; continue; }
      blocked += this.cell * 0.5;
      if (blocked > tol) return false;
    }
    return true;
  }
}

function dilate(blocked: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return blocked;
  const out = blocked.slice();
  const offs: [number, number][] = [];
  const R = Math.ceil(r);
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= r * r) offs.push([dx, dy]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!blocked[y * w + x]) continue;
    // 只需处理边缘格
    if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && blocked[y * w + x - 1] && blocked[y * w + x + 1] && blocked[(y - 1) * w + x] && blocked[(y + 1) * w + x]) continue;
    for (const [dx, dy] of offs) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < w && Y < h) out[Y * w + X] = 1;
    }
  }
  return out;
}

/** Zhang–Suen 细化；只反复检查上一轮仍存活的边界像素 */
function thin(src: Uint8Array, w: number, h: number): Uint8Array {
  const g = src.slice();
  for (let x = 0; x < w; x++) { g[x] = 0; g[(h - 1) * w + x] = 0; }
  for (let y = 0; y < h; y++) { g[y * w] = 0; g[y * w + w - 1] = 0; }
  let active: number[] = [];
  for (let i = 0; i < g.length; i++) if (g[i]) active.push(i);
  const N = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1];
  let changed = true;
  while (changed) {
    changed = false;
    for (let phase = 0; phase < 2; phase++) {
      const del: number[] = [];
      for (const i of active) {
        const p = N.map((d) => g[i + d]!);
        const b = p.reduce((s, v) => s + v, 0);
        if (b < 2 || b > 6) continue;
        let a = 0;
        for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) a++;
        if (a !== 1) continue;
        const [n, , e, , s, , o] = p as [number, number, number, number, number, number, number, number];
        if (phase === 0 ? n * e * s || e * s * o : n * e * o || n * s * o) continue;
        del.push(i);
      }
      for (const i of del) g[i] = 0;
      if (del.length) { changed = true; active = active.filter((i) => g[i]); }
    }
  }
  return g;
}

export function rasterize(input: NavGenInput): Raster {
  const cell = input.cell ?? 0.25;
  const [x0, y0, x1, y1] = bbox(input.region.flat());
  const pad = 1;
  const r = new Raster(x0 - pad, y0 - pad, Math.ceil((x1 - x0 + 2 * pad) / cell), Math.ceil((y1 - y0 + 2 * pad) / cell), cell);
  for (const p of input.region) r.fill(p, 1);
  const small = input.ignoreSmall ?? 0;
  for (const p of input.obstacles) r.fill(p, 0);
  for (const p of input.walls ?? []) {
    if (small) { const [a, b, c, d] = bbox(p); if (Math.max(c - a, d - b) < small) continue; }
    r.fill(p, 0);
  }
  const blocked = r.free.map((v) => (v ? 0 : 1));
  const grown = dilate(blocked, r.w, r.h, (input.clearance ?? 0.35) / cell);
  for (let i = 0; i < grown.length; i++) r.free[i] = grown[i] ? 0 : 1;
  return r;
}

/** 在离障碍足够远的地方放上虚拟的小方块，细化后就成了网格。只影响中线，不影响可走范围 */
function lattice(r: Raster, step: number): Uint8Array {
  const { w, h, cell } = r, d = new Float32Array(w * h), out = r.free.slice();
  for (let i = 0; i < d.length; i++) d[i] = r.free[i] ? 1e9 : 0;
  const relax = (i: number, j: number, c: number) => { const v = d[j]! + c; if (v < d[i]!) d[i] = v; };
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!d[i]) continue; relax(i, i - 1, 1); relax(i, i - w, 1); relax(i, i - w - 1, 1.41); relax(i, i - w + 1, 1.41); }
  for (let y = h - 2; y > 0; y--) for (let x = w - 2; x > 0; x--) { const i = y * w + x; if (!d[i]) continue; relax(i, i + 1, 1); relax(i, i + w, 1); relax(i, i + w + 1, 1.41); relax(i, i + w - 1, 1.41); }
  const s = Math.round(step / cell), half = Math.round(s / 5), need = half * 1.41 + 1.2 / cell;
  for (let y = s >> 1; y < h; y += s) for (let x = s >> 1; x < w; x += s) {
    if (d[y * w + x]! < need) continue;
    for (let b = -half; b <= half; b++) for (let a = -half; a <= half; a++) out[(y + b) * w + x + a] = 0;
  }
  return out;
}

export function generateNetwork(input: NavGenInput): NavGenResult {
  const issues: string[] = [];
  const raster = rasterize(input);
  const { w, h } = raster;
  const sk = thin(input.open ? lattice(raster, input.open) : raster.free, w, h);

  // ── 像素骨架 → 图 ──
  const N8 = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1];
  const nbrs = (i: number) => {
    const out: number[] = [];
    // 对角邻居若可经正交邻居到达则忽略，避免路口处出现三角小环
    for (let k = 0; k < 4; k++) if (sk[i + N8[k]!]) out.push(i + N8[k]!);
    const [n, e, s, o] = [sk[i - w], sk[i + 1], sk[i + w], sk[i - 1]];
    if (sk[i - w + 1] && !n && !e) out.push(i - w + 1);
    if (sk[i + w + 1] && !s && !e) out.push(i + w + 1);
    if (sk[i + w - 1] && !s && !o) out.push(i + w - 1);
    if (sk[i - w - 1] && !n && !o) out.push(i - w - 1);
    return out;
  };
  const isNode = new Map<number, number>();
  let nodes: Vec2[] = [];
  let edges: [number, number][] = [];
  const addNode = (p: Vec2) => nodes.push(p) - 1;
  const px: number[] = [];
  for (let i = 0; i < sk.length; i++) if (sk[i]) px.push(i);
  for (const i of px) if (nbrs(i).length !== 2) isNode.set(i, addNode(raster.center(i)));
  const seen = new Set<string>();
  const covered = new Uint8Array(sk.length);
  const trace = (start: number, first: number) => {
    if (seen.has(`${start}>${first}`)) return;
    const path = [start, first];
    let prev = start, cur = first;
    while (!isNode.has(cur)) {
      const nx = nbrs(cur).find((q) => q !== prev);
      if (nx === undefined) break;
      prev = cur; cur = nx; path.push(cur);
      if (path.length > 200000) break;
    }
    for (const i of path) covered[i] = 1;
    seen.add(`${start}>${first}`); seen.add(`${cur}>${prev}`);
    if (!isNode.has(cur)) return;
    const pts = simplify(path.map((i) => raster.center(i)), raster.cell * 1.7);
    let a = isNode.get(start)!;
    for (let k = 1; k < pts.length; k++) {
      const b = k === pts.length - 1 ? isNode.get(cur)! : addNode(pts[k]!);
      if (a !== b) edges.push([a, b]);
      a = b;
    }
  };
  for (const i of [...isNode.keys()]) for (const q of nbrs(i)) trace(i, q);
  // 没有岔口的环（例如小房间里只有一个岛）没有天然节点，任取一点作起点
  for (const i of px) if (!covered[i] && !isNode.has(i)) { isNode.set(i, addNode(raster.center(i))); trace(i, nbrs(i)[0]!); }

  // ── 接入馆口：先接，再去毛刺，否则通向馆口的支路会被删掉 ──
  const gates: Record<string, number> = {};
  const isGate = new Set<number>();
  for (const g of input.gates) {
    let best: { e: number; p: Vec2; d: number } | null = null;
    let any: { e: number; p: Vec2; d: number } | null = null;
    edges.forEach(([a, b], e) => {
      const q = projectToSegment(g.at, nodes[a]!, nodes[b]!);
      if (q.dist > 25) return;
      if (!any || q.dist < any.d) any = { e, p: q.point, d: q.dist };
      if ((!best || q.dist < best.d) && raster.visible(q.point, g.at, 3)) best = { e, p: q.point, d: q.dist };
    });
    const hit = best as { e: number; p: Vec2; d: number } | null;
    if (!hit) { issues.push(`馆口 ${g.id} 附近没有可接入的通道${any ? `（最近 ${(any as { d: number }).d.toFixed(1)} m，但被障碍阻隔）` : ''}`); continue; }
    const id = addNode(g.at);
    const [a, b] = edges[hit.e]!;
    const m = addNode(hit.p);
    edges.splice(hit.e, 1, [a, m], [m, b], [m, id]);
    gates[g.id] = id;
    isGate.add(id);
  }

  ({ nodes, edges } = tidy(nodes, edges, isGate, gates, input.spur ?? 3, raster));
  return { nodes, edges, gates, raster, issues };
}


function tidy(nodes: Vec2[], edges: [number, number][], keep: Set<number>, gates: Record<string, number>, spur: number, raster: Raster) {
  const adjOf = () => {
    const m = new Map<number, Set<number>>();
    for (const [a, b] of edges) {
      if (!m.has(a)) m.set(a, new Set()); if (!m.has(b)) m.set(b, new Set());
      m.get(a)!.add(b); m.get(b)!.add(a);
    }
    return m;
  };
  const uniq = () => {
    const s = new Set<string>();
    edges = edges.filter(([a, b]) => { if (a === b) return false; const k = a < b ? `${a},${b}` : `${b},${a}`; if (s.has(k)) return false; s.add(k); return true; });
  };
  uniq();

  // 去毛刺：反复删除短的断头支路
  for (let round = 0; round < 6; round++) {
    const adj = adjOf();
    const drop = new Set<string>();
    for (const [n, ns] of adj) {
      if (ns.size !== 1 || keep.has(n)) continue;
      const chain = [n];
      let prev = n, cur = [...ns][0]!, len = dist(nodes[n]!, nodes[cur]!);
      while (adj.get(cur)!.size === 2 && !keep.has(cur)) {
        const nx = [...adj.get(cur)!].find((q) => q !== prev)!;
        chain.push(cur); len += dist(nodes[cur]!, nodes[nx]!); prev = cur; cur = nx;
        if (len > spur) break;
      }
      if (len <= spur) { chain.push(cur); for (let i = 1; i < chain.length; i++) drop.add(chain[i - 1]! < chain[i]! ? `${chain[i - 1]},${chain[i]}` : `${chain[i]},${chain[i - 1]}`); }
    }
    if (!drop.size) break;
    edges = edges.filter(([a, b]) => !drop.has(a < b ? `${a},${b}` : `${b},${a}`));
  }

  // 合并相距很近的路口
  const parent = nodes.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  {
    const adj = adjOf();
    const sorted = [...edges].sort((p, q) => dist(nodes[p[0]]!, nodes[p[1]]!) - dist(nodes[q[0]]!, nodes[q[1]]!));
    for (const [a, b] of sorted) {
      const A = find(a), B = find(b);
      if (A === B || keep.has(A) || keep.has(B) || dist(nodes[A]!, nodes[B]!) > 1.3) continue;
      if ((adj.get(a)?.size ?? 0) < 3 && (adj.get(b)?.size ?? 0) < 3) continue;
      const mid: Vec2 = [(nodes[A]![0] + nodes[B]![0]) / 2, (nodes[A]![1] + nodes[B]![1]) / 2];
      if (!raster.isFree(mid)) continue;
      parent[B] = A; nodes[A] = mid;
    }
    edges = edges.map(([a, b]) => [find(a), find(b)]);
    uniq();
  }

  // 去掉近乎共线的中间点
  for (let round = 0; round < 3; round++) {
    const adj = adjOf();
    let changed = false;
    for (const [n, ns] of adj) {
      if (ns.size !== 2 || keep.has(n)) continue;
      const [a, b] = [...ns] as [number, number];
      if (a === b || adj.get(a)?.has(b)) continue;
      const q = projectToSegment(nodes[n]!, nodes[a]!, nodes[b]!);
      if (q.dist > 0.35 || !raster.visible(nodes[a]!, nodes[b]!, 0.3)) continue;
      edges = edges.filter(([x, y]) => x !== n && y !== n);
      edges.push([a, b]);
      adj.get(a)!.delete(n); adj.get(a)!.add(b); adj.get(b)!.delete(n); adj.get(b)!.add(a); ns.clear();
      changed = true;
    }
    if (!changed) break;
  }
  uniq();

  // 只保留含馆口的连通分量；没有馆口时保留最大的一个
  const adj = adjOf();
  const comp = new Map<number, number>();
  let c = 0;
  const size: number[] = [];
  for (const s of adj.keys()) {
    if (comp.has(s) || !adj.get(s)!.size) continue;
    const st = [s];
    comp.set(s, c); let n = 0;
    while (st.length) { const u = st.pop()!; n++; for (const v of adj.get(u)!) if (!comp.has(v)) { comp.set(v, c); st.push(v); } }
    size.push(n); c++;
  }
  const good = new Set([...keep].map((k) => comp.get(k)).filter((v): v is number => v !== undefined));
  if (!good.size && size.length) good.add(size.indexOf(Math.max(...size)));
  edges = edges.filter(([a]) => good.has(comp.get(a)!));

  const map = new Map<number, number>();
  const out: Vec2[] = [];
  const id = (i: number) => { let v = map.get(i); if (v === undefined) { v = out.push(nodes[i]!) - 1; map.set(i, v); } return v; };
  const e2 = edges.map(([a, b]) => [id(a), id(b)] as [number, number]);
  for (const [k, n] of Object.entries(gates)) { if (map.has(n)) gates[k] = map.get(n)!; else delete gates[k]; }
  return { nodes: out, edges: e2 };
}

/** 到网络的最近可达点：连线不穿过障碍（桌位自身边缘允许 tol 米） */
export function accessOnNetwork(from: Vec2, nodes: readonly Vec2[], edges: readonly [number, number][], raster: Raster, maxDist = 12, tol = 1.2): { point: Vec2; dist: number } | null {
  const c: { point: Vec2; dist: number }[] = [];
  for (const [a, b] of edges) {
    const q = projectToSegment(from, nodes[a]!, nodes[b]!);
    if (q.dist <= maxDist) c.push({ point: q.point, dist: q.dist });
  }
  c.sort((x, y) => x.dist - y.dist);
  for (const q of c.slice(0, 24)) if (raster.visible(from, q.point, tol)) return q;
  return null;
}

