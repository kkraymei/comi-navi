import { bbox as bboxOf, pointInPolygon, polygonArea, simplify, type Vec2 } from '@cmmap/core';
import { luminance, type Glyph, type PageModel, type Shape } from './page.ts';

export type Box = [number, number, number, number];

export interface Cell {
  /** 页面坐标 */
  box: Box;
  no: number | null;
  text: string;
  /** 覆盖在格子上的灰/黑块比例，官方图用来表示柱位 */
  shaded: boolean;
}

export interface Island {
  cells: Cell[];
  box: Box;
  kind: 'island' | 'wall';
  axis: 'x' | 'y';
  /** 双排岛的对号和（= 块内最大编号 + 1） */
  pairSum: number | null;
}

export interface Label { ch: string; x: number; y: number; size: number }

export interface DetectedBlock {
  name: string;
  wall: boolean;
  cells: Cell[];
  labels: Label[];
  /** 缺失 / 重复的编号 */
  missing: number[];
  duplicate: number[];
}

export interface DetectResult {
  cells: Cell[];
  islands: Island[];
  blocks: DetectedBlock[];
  unassigned: Island[];
  issues: string[];
}

const inBox = (x: number, y: number, b: Box, pad = 0) => x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
const cx = (b: Box) => (b[0] + b[2]) / 2;
const cy = (b: Box) => (b[1] + b[3]) / 2;
const W = (b: Box) => b[2] - b[0];
const H = (b: Box) => b[3] - b[1];

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

function isAxisRect(s: Shape): boolean {
  if (s.subpaths.length !== 1 || s.curved) return false;
  const p = s.subpaths[0]!;
  if (p.length < 4 || p.length > 5) return false;
  const [x0, y0, x1, y1] = s.bbox;
  const e = 0.06 * Math.min(x1 - x0, y1 - y0) + 0.01;
  return p.every(([x, y]) => (Math.abs(x - x0) < e || Math.abs(x - x1) < e) && (Math.abs(y - y0) < e || Math.abs(y - y1) < e));
}

class GlyphGrid {
  private readonly m = new Map<string, Glyph[]>();
  private readonly s: number;
  constructor(gs: readonly Glyph[], size = 20) {
    this.s = size;
    for (const g of gs) {
      const k = `${Math.floor(g.x / size)}:${Math.floor(g.y / size)}`;
      const c = this.m.get(k);
      if (c) c.push(g); else this.m.set(k, [g]);
    }
  }
  within(b: Box): Glyph[] {
    const out: Glyph[] = [];
    for (let x = Math.floor(b[0] / this.s); x <= Math.floor(b[2] / this.s); x++)
      for (let y = Math.floor(b[1] / this.s); y <= Math.floor(b[3] / this.s); y++)
        for (const g of this.m.get(`${x}:${y}`) ?? []) if (inBox(g.x, g.y, b)) out.push(g);
    return out;
  }
}

export interface CellOptions {
  region: Box;
  /** 桌格边长范围（pt）；缺省时自动取众数 */
  size?: [number, number];
}

/** 找出装着数字的小矩形。编号来自格内字形，不依赖文字顺序或分段方式。 */
export function detectCells(model: PageModel, o: CellOptions): Cell[] {
  const grid = new GlyphGrid(model.glyphs);
  const rects = model.shapes.filter((s) => isAxisRect(s) && inBox(cx(s.bbox), cy(s.bbox), o.region));
  const numbered = rects.map((s) => ({ s, t: grid.within(s.bbox).sort((a, b) => a.x - b.x).map((g) => g.ch).join('') })).filter((r) => /^\d{1,3}$/.test(r.t));
  if (!numbered.length) return [];
  let [lo, hi] = o.size ?? [0, 0];
  if (!o.size) {
    const sizes = numbered.map((r) => Math.sqrt(W(r.s.bbox) * H(r.s.bbox))).sort((a, b) => a - b);
    const mid = sizes[sizes.length >> 1]!;
    lo = mid * 0.6; hi = mid * 1.6;
  }
  const fits = (b: Box) => { const v = Math.sqrt(W(b) * H(b)); return v >= lo && v <= hi; };
  const out: Cell[] = [];
  // 柱位底色只盖住一两张桌；更大的灰底是「某日不设摊」的说明区域
  const shades = rects.filter((s) => s.fill && luminance(s.fill) < 0.62 && W(s.bbox) * H(s.bbox) < lo * lo * 20);
  // 桌格是描边矩形；柱位底色、柱子是填充矩形，常与桌格重叠并压住同样的数字，因此描边者优先
  numbered.sort((a, b) => Number(b.s.paint === 'stroke') - Number(a.s.paint === 'stroke'));
  for (const { s, t } of numbered) {
    if (!fits(s.bbox)) continue;
    const area = W(s.bbox) * H(s.bbox);
    if (out.some((c) => overlap(c.box, s.bbox) > 0.3 * Math.min(area, W(c.box) * H(c.box)))) continue;
    const shaded = shades.some((q) => {
      return overlap(q.bbox, s.bbox) > area * 0.45;
    });
    out.push({ box: s.bbox, no: Number(t), text: t, shaded });
  }
  return out;
}

/** 把相接的格子连成岛，并区分双排岛与单排壁位 */
export function groupIslands(cells: readonly Cell[]): Island[] {
  const n = cells.length;
  const parent = cells.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  const touches = (a: Box, b: Box) => {
    const e = 0.18 * Math.min(W(a), H(a));
    const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return ox > -e && oy > -e && (ox > e || oy > e);
  };
  const order = cells.map((_, i) => i).sort((a, b) => cells[a]!.box[0] - cells[b]!.box[0]);
  const maxW = Math.max(...cells.map((c) => W(c.box)), 0);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = cells[order[i]!]!, b = cells[order[j]!]!;
    if (b.box[0] - a.box[0] > maxW * 1.4) break;
    if (touches(a.box, b.box)) parent[find(order[j]!)] = find(order[i]!);
  }
  const groups = new Map<number, Cell[]>();
  cells.forEach((c, i) => { const r = find(i); const g = groups.get(r); if (g) g.push(c); else groups.set(r, [c]); });
  return [...groups.values()].map(classify);
}

function classify(cs: Cell[]): Island {
  const box = bboxOf(cs.flatMap((c) => [[c.box[0], c.box[1]], [c.box[2], c.box[3]]] as Vec2[]));
  const across = (axis: 'x' | 'y') => {
    const sums = new Map<number, number>();
    let paired = 0;
    for (const c of cs) {
      const p = partnerOf(c, cs, axis);
      if (!p || c.no == null || p.no == null) continue;
      paired++;
      sums.set(c.no + p.no, (sums.get(c.no + p.no) ?? 0) + 1);
    }
    const top = [...sums.entries()].sort((a, b) => b[1] - a[1])[0];
    return { paired, sum: top?.[0] ?? null, share: top ? top[1] / cs.length : 0 };
  };
  // axis 为岛的长边方向；对号在另一方向上
  const y = across('y'), x = across('x');
  const best = y.share >= x.share ? { axis: 'y' as const, ...y } : { axis: 'x' as const, ...x };
  const rows = best.axis === 'y' ? W(box) / W(cs[0]!.box) : H(box) / H(cs[0]!.box);
  if (cs.length >= 4 && best.share >= 0.8 && rows < 2.4) return { cells: cs, box, kind: 'island', axis: best.axis, pairSum: best.sum };
  return { cells: cs, box, kind: 'wall', axis: W(box) >= H(box) ? 'x' : 'y', pairSum: null };
}

/** 岛内背靠背的另一张桌 */
export function partnerOf(c: Cell, cs: readonly Cell[], axis: 'x' | 'y'): Cell | null {
  const w = W(c.box), h = H(c.box);
  for (const o of cs) {
    if (o === c) continue;
    const dx = Math.abs(cx(o.box) - cx(c.box)), dy = Math.abs(cy(o.box) - cy(c.box));
    if (axis === 'y' ? dy < h * 0.3 && dx > w * 0.5 && dx < w * 1.6 : dx < w * 0.3 && dy > h * 0.5 && dy < h * 1.6) return o;
  }
  return null;
}

/** 孤立的单个假名/字母，即块标 */
export function detectLabels(model: PageModel, region: Box, cells: readonly Cell[], allowed: ReadonlySet<string>): Label[] {
  const gs = model.glyphs.filter((g) => inBox(g.x, g.y, region));
  const out: Label[] = [];
  for (const g of gs) {
    const ch = g.ch.normalize('NFKC');
    if (!allowed.has(ch)) continue;
    if (gs.some((o) => o !== g && Math.abs(o.y - g.y) < g.size * 1.3 && Math.abs(o.x - g.x) < g.size * 1.6 && !/\d/.test(o.ch))) continue;
    if (cells.some((c) => inBox(g.x, g.y, c.box))) continue;
    out.push({ ch, x: g.x, y: g.y, size: g.size });
  }
  return out;
}

export interface BlockOptions extends CellOptions {
  /** 本区域应有的块（用于过滤说明文字里的假名，也用于漏检报告） */
  blocks: string[];
  /** 壁位所属的块 */
  wallBlock: string;
}

export function detectBlocks(model: PageModel, o: BlockOptions): DetectResult {
  const cells = detectCells(model, o);
  const islands = groupIslands(cells);
  const labels = detectLabels(model, o.region, cells, new Set(o.blocks));
  const issues: string[] = [];
  const by = new Map<string, { cells: Cell[]; islands: Island[] }>();
  const put = (name: string, is: Island) => {
    const b = by.get(name) ?? { cells: [], islands: [] };
    b.cells.push(...is.cells); b.islands.push(is);
    by.set(name, b);
  };
  const unassigned: Island[] = [];
  const islandLabels = labels.filter((l) => l.ch !== o.wallBlock);
  // 先把与块标对齐的岛按距离排序分配；同一块内编号不允许重复
  const pairs: { is: Island; l: Label; cost: number }[] = [];
  for (const is of islands) {
    if (is.kind === 'wall') { put(o.wallBlock, is); continue; }
    for (const l of islandLabels) {
      const b = is.box;
      const cw = Math.min(W(is.cells[0]!.box), H(is.cells[0]!.box));
      const gapX = Math.max(b[0] - l.x, l.x - b[2], 0), gapY = Math.max(b[1] - l.y, l.y - b[3], 0);
      const aligned = is.axis === 'y' ? gapX < cw * 0.6 : gapY < cw * 0.6;
      if (!aligned) continue;
      pairs.push({ is, l, cost: is.axis === 'y' ? gapY + gapX * 3 : gapX + gapY * 3 });
    }
  }
  pairs.sort((a, b) => a.cost - b.cost);
  const placed = new Set<Island>();
  for (const { is, l } of pairs) {
    if (placed.has(is)) continue;
    const cur = by.get(l.ch);
    if (cur?.islands.length) {
      const nos = new Set(cur.cells.map((c) => c.no));
      if (is.cells.some((c) => nos.has(c.no))) continue;
      if (cur.islands[0]!.pairSum !== is.pairSum) continue;
    }
    put(l.ch, is);
    placed.add(is);
  }
  for (const is of islands) if (is.kind === 'island' && !placed.has(is)) unassigned.push(is);
  if (unassigned.length) issues.push(`${unassigned.length} 个岛没有匹配到块标`);

  const blocks: DetectedBlock[] = [];
  for (const [name, b] of by) {
    const count = new Map<number, number>();
    for (const c of b.cells) if (c.no != null) count.set(c.no, (count.get(c.no) ?? 0) + 1);
    const max = b.islands.find((i) => i.pairSum)?.pairSum ?? 0;
    const top = max ? max - 1 : Math.max(...count.keys());
    const missing: number[] = [];
    for (let k = 1; k <= top; k++) if (!count.has(k)) missing.push(k);
    const duplicate = [...count].filter(([, n]) => n > 1).map(([k]) => k);
    if (missing.length) issues.push(`${name} 缺少 ${missing.join(', ')}`);
    if (duplicate.length) issues.push(`${name} 重复 ${duplicate.join(', ')}`);
    blocks.push({ name, wall: name === o.wallBlock, cells: b.cells, labels: labels.filter((l) => l.ch === name), missing, duplicate });
  }
  for (const n of o.blocks) if (!by.has(n)) issues.push(`没有找到块 ${n}`);
  blocks.sort((a, b) => o.blocks.indexOf(a.name) - o.blocks.indexOf(b.name));
  return { cells, islands, blocks, unassigned, issues };
}

// ───────────────────────── 企业摊位 ─────────────────────────

export interface CorporateHit { no: string; box: Box; via: 'inside' | 'leader' }
export interface CorporateResult { booths: CorporateHit[]; orphans: { no: string; x: number; y: number }[]; blanks: { box: Box; solid: boolean }[] }

/** 灰色、近似矩形的色块：空展台、机房等 */
function isGreyBox(s: Shape): boolean {
  const c = [1, 3, 5].map((i) => parseInt(s.fill!.slice(i, i + 2), 16));
  if (Math.max(...c) - Math.min(...c) > 24) return false;
  const p = s.subpaths[0]!;
  return Math.abs(polygonArea(p)) > 0.85 * W(s.bbox) * H(s.bbox);
}

/** 色块内含 3–4 位数字即为企业摊位；小摊位的编号在外侧，由引线连接。 */
export function detectCorporate(model: PageModel, region: Box, within: (x: number, y: number) => boolean = () => true): CorporateResult {
  // 先拼出完整编号再判断是否在范围内，避免框线切过「3211」时读成「321」
  const digits = model.glyphs.filter((g) => /^\d$/.test(g.ch) && inBox(g.x, g.y, region, g.size * 4));
  // 把同一行紧邻的数字串成编号；同一编号常被描边与填充各画一次
  const nums = new Map<string, { no: string; x: number; y: number; size: number }>();
  const used = new Set<Glyph>();
  const sorted = [...digits].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const g of sorted) {
    if (used.has(g)) continue;
    const run = [g];
    used.add(g);
    for (;;) {
      const last = run[run.length - 1]!;
      const next = sorted.find((o) => !used.has(o) && Math.abs(o.y - last.y) < g.size * 0.25 && o.x - last.x > last.w * 0.4 && o.x - last.x < last.w * 1.7 && Math.abs(o.size - g.size) < 0.5);
      if (!next) break;
      used.add(next); run.push(next);
    }
    for (const o of sorted) if (!used.has(o) && run.some((r) => r.ch === o.ch && Math.hypot(r.x - o.x, r.y - o.y) < g.size * 0.2)) used.add(o);
    const no = run.map((r) => r.ch).join('');
    if (!/^\d{3,4}$/.test(no)) continue;
    // 紧邻其它文字的是名称里的数字（如「072 Project」），不是摊位编号
    const tail = run[run.length - 1]!;
    if (model.glyphs.some((o) => !/\d/.test(o.ch) && Math.abs(o.y - g.y) < g.size * 0.4 && ((o.x > tail.x && o.x - tail.x < g.size * 1.4) || (o.x < run[0]!.x && run[0]!.x - o.x < g.size * 1.4)))) continue;
    const x = (run[0]!.x + run[run.length - 1]!.x) / 2;
    if (!inBox(x, g.y, region) || !within(x, g.y)) continue;
    if (!nums.has(no)) nums.set(no, { no, x, y: g.y, size: g.size });
  }
  const seen = new Set<string>();
  const boxes: { box: Box; lum: number; grey: boolean }[] = [];
  for (const s of model.shapes) {
    if (!s.fill || !inBox(cx(s.bbox), cy(s.bbox), region) || !within(cx(s.bbox), cy(s.bbox))) continue;
    const l = luminance(s.fill);
    if (l > 0.9 || l < 0.05) continue;
    const w = W(s.bbox), h = H(s.bbox);
    if (w < 5 || h < 5 || w > 400 || h > 400) continue;
    const k = s.bbox.map((v) => Math.round(v)).join();
    if (seen.has(k)) continue;
    seen.add(k);
    boxes.push({ box: s.bbox, lum: l, grey: isGreyBox(s) });
  }
  const booths: CorporateHit[] = [];
  const taken = new Set<Box>();
  const orphans: CorporateResult['orphans'] = [];
  const area = (b: Box) => W(b) * H(b);
  for (const n of nums.values()) {
    const hit = boxes.filter((b) => inBox(n.x, n.y, b.box) && !taken.has(b.box) && Math.min(W(b.box), H(b.box)) > n.size * 0.9).sort((a, b) => area(a.box) - area(b.box))[0];
    if (hit && area(hit.box) < 40000) { booths.push({ no: n.no, box: hit.box, via: 'inside' }); taken.add(hit.box); } else orphans.push(n);
  }
  // 引线：直线段，或被展开成轮廓的细长条。两端分别靠近编号与小方块
  const lines: [Vec2, Vec2][] = [];
  for (const s of model.shapes) {
    if (s.stroke && s.subpaths.length === 1 && s.subpaths[0]!.length === 2) lines.push(s.subpaths[0]! as [Vec2, Vec2]);
    else if (s.fill && Math.min(W(s.bbox), H(s.bbox)) <= 5 && Math.max(W(s.bbox), H(s.bbox)) >= 7) {
      const b = s.bbox;
      lines.push(W(b) > H(b) ? [[b[0], cy(b)], [b[2], cy(b)]] : [[cx(b), b[1]], [cx(b), b[3]]]);
    }
  }
  const left: CorporateResult['orphans'] = [];
  for (const o of orphans) {
    let best: { box: Box; d: number } | null = null;
    for (const [p, q] of lines) for (const [a, b] of [[p, q], [q, p]] as const) {
      const da = Math.hypot(Math.max(Math.abs(a[0] - o.x) - 11, 0), Math.max(Math.abs(a[1] - o.y) - 5, 0));
      if (da > 4) continue;
      const t = boxes.find((x) => !taken.has(x.box) && inBox(b[0], b[1], x.box, 2) && area(x.box) < 200);
      if (t && (!best || da < best.d)) best = { box: t.box, d: da };
    }
    if (best) { booths.push({ no: o.no, box: best.box, via: 'leader' }); taken.add(best.box); } else left.push(o);
  }
  const blanks = boxes.filter((b) => !taken.has(b.box) && area(b.box) > 60).map((b) => ({ box: b.box, solid: b.grey && b.lum > 0.2 && b.lum < 0.75 }));
  booths.sort((a, b) => a.no.localeCompare(b.no, 'en', { numeric: true }));
  return { booths, orphans: left, blanks };
}

// ───────────────────────── 墙体与障碍 ─────────────────────────

/** 包含指定点、最小的一块浅色底，即馆内地面。太小的是展台或图标，近白色的是纸面 */
export function detectFloor(model: PageModel, at: Vec2, region: Box): Vec2[] | null {
  const min = 0.15 * W(region) * H(region);
  let best: Vec2[] | null = null, area = Infinity;
  for (const s of model.shapes) {
    if (!s.fill || luminance(s.fill) < 0.6 || luminance(s.fill) > 0.985) continue;
    for (const p of s.subpaths) {
      const a = p.length < 3 ? 0 : Math.abs(polygonArea(p));
      if (a < min || a >= area || !pointInPolygon(at, p)) continue;
      best = p; area = a;
    }
  }
  return best && dedupe(simplify([...best, best[0]!], 0.8));
}

/** 深色直线多边形视为墙体、柱、封闭房间；带曲线的是图标，忽略。 */
export function detectWalls(model: PageModel, region: Box, opts: { maxLuminance?: number; minSize?: number } = {}): Vec2[][] {
  const out: Vec2[][] = [];
  for (const s of model.shapes) {
    if (!s.fill || s.curved || luminance(s.fill) > (opts.maxLuminance ?? 0.22)) continue;
    const b = s.bbox;
    if (b[0] < region[0] || b[1] < region[1] || b[2] > region[2] || b[3] > region[3]) continue;
    if (Math.max(W(b), H(b)) < (opts.minSize ?? 3)) continue;
    for (const p of s.subpaths) {
      const q = dedupe(p);
      if (q.length >= 3) out.push(q);
    }
  }
  return out;
}

function dedupe(p: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const v of p) { const l = out[out.length - 1]; if (!l || Math.hypot(l[0] - v[0], l[1] - v[1]) > 0.05) out.push(v); }
  if (out.length > 1 && Math.hypot(out[0]![0] - out[out.length - 1]![0], out[0]![1] - out[out.length - 1]![1]) <= 0.05) out.pop();
  return out;
}
