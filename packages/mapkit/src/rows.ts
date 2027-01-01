import type { Vec2 } from '@cmmap/core';
import type { Box } from './detect.ts';
import { DIGITS, GLYPH_H, GLYPH_W, LETTERS } from './glyphs.ts';

/**
 * 从图片读出成排的摊位：小方格连成一排，编号只标在一部分格子旁边，排号写在两排之间。
 * 先找格子，再用整排的旁注一起推定编号（单个数字看不清也不要紧），最后按排号归块。
 * 全部在本机计算，不用外部识别引擎。
 */
export interface Bitmap {
  /** 左上角在整张图上的位置 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** RGBA */
  data: Uint8ClampedArray;
}

export type Side = 'left' | 'right' | 'up' | 'down';
export interface RowCell { box: Box; no: number; block: string; /** 编号写在哪一侧，也就是朝向通道的一侧 */ side: Side; /** 集章标记盖住的格子 */ marked: boolean }
export interface RowsResult {
  cells: RowCell[];
  labels: { block: string; x: number; y: number; score: number }[];
  issues: string[];
  /** 两排之间的摊主区 */
  backs: Box[];
  /** 柱子 */
  pillars: Box[];
  /** 每排的推定依据：旁注平均相似度、与第二可能的差距 */
  rows: { block: string; from: number; to: number; cells: number; score: number; margin: number }[];
}

interface Cell { cx: number; cy: number; w: number; h: number; marked: boolean }
interface Row { cells: Cell[]; axis: 'x' | 'y'; pitch: number }

/** 各项尺寸以竖排格距 12.5 像素为准；图片要先缩放到规则记录的大小 */
const PITCH = 12.5, PITCH_X = 14;

export function planes(b: Bitmap) {
  const n = b.width * b.height, lum = new Float32Array(n), red = new Uint8Array(n), blue = new Int16Array(n), d = b.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p]!, g = d[p + 1]!, c = d[p + 2]!;
    lum[i] = (0.299 * r + 0.587 * g + 0.114 * c) / 255;
    if (r > 130 && r - g > 55 && r - c > 60) red[i] = 1;
    blue[i] = c - r;
  }
  return { w: b.width, h: b.height, lum, red, blue };
}
type Planes = ReturnType<typeof planes>;

interface Blob { x0: number; y0: number; x1: number; y1: number; n: number }
/** 连通区 */
export function blobs(w: number, h: number, on: (i: number) => boolean): Blob[] {
  const seen = new Uint8Array(w * h), st: number[] = [], out: Blob[] = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !on(s)) continue;
    const b: Blob = { x0: w, y0: h, x1: 0, y1: 0, n: 0 };
    st.push(s); seen[s] = 1;
    while (st.length) {
      const p = st.pop()!, x = p % w, y = (p / w) | 0;
      b.n++;
      if (x < b.x0) b.x0 = x; if (x >= b.x1) b.x1 = x + 1; if (y < b.y0) b.y0 = y; if (y >= b.y1) b.y1 = y + 1;
      if (x > 0 && !seen[p - 1] && on(p - 1)) { seen[p - 1] = 1; st.push(p - 1); }
      if (x < w - 1 && !seen[p + 1] && on(p + 1)) { seen[p + 1] = 1; st.push(p + 1); }
      if (y > 0 && !seen[p - w] && on(p - w)) { seen[p - w] = 1; st.push(p - w); }
      if (y < h - 1 && !seen[p + w] && on(p + w)) { seen[p + w] = 1; st.push(p + w); }
    }
    out.push(b);
  }
  return out;
}

function findCells(p: Planes): Cell[] {
  const out: Cell[] = [], grid = new Map<number, Cell[]>(), key = (x: number, y: number) => Math.floor(x / 16) * 65536 + Math.floor(y / 16);
  // 底色深浅不一，多个阈值各找一遍
  for (const t of [0.38, 0.44, 0.5, 0.56, 0.62]) for (const b of blobs(p.w, p.h, (i) => p.lum[i]! <= t && !p.red[i])) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (w < 9 || w > 17 || h < 8 || h > 14 || b.n < w * h * 0.8) continue;
    const c: Cell = { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w, h, marked: false };
    let dup = false;
    for (let i = -1; i <= 1 && !dup; i++) for (let j = -1; j <= 1 && !dup; j++) dup = (grid.get(key(c.cx + i * 16, c.cy + j * 16)) ?? []).some((o) => Math.abs(o.cx - c.cx) < 7 && Math.abs(o.cy - c.cy) < 6);
    if (dup) continue;
    out.push(c);
    const k = key(c.cx, c.cy);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(c);
  }
  return out;
}


/** 连成排，并补上被星标盖住的格子 */
function findRows(p: Planes, cells: Cell[]): Row[] {
  const stars = blobs(p.w, p.h, (i) => p.red[i] === 1).filter((b) => b.x1 - b.x0 >= 5 && b.x1 - b.x0 <= 14 && b.y1 - b.y0 >= 5 && b.y1 - b.y0 <= 14 && b.n < (b.x1 - b.x0) * (b.y1 - b.y0) * 0.82 && b.n >= 20)
    .map((b) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }));
  const used = new Set<Cell>(), rows: Row[] = [];
  /** 旁注的数字碰到格子时两者连成一块，按大小就找不到了：直接看下一格的位置是不是一样深、一样匀 */
  const patch = (x: number, y: number): [number, number] => { let lo = 1, hi = 0, s = 0, n = 0; for (let j = -3; j <= 3; j++) for (let i = -4; i <= 4; i++) { const v = p.lum[Math.min(p.h - 1, Math.max(0, Math.round(y + j - 0.5))) * p.w + Math.min(p.w - 1, Math.max(0, Math.round(x + i - 0.5)))]!; lo = Math.min(lo, v); hi = Math.max(hi, v); s += v; n++; } return [s / n, hi - lo]; };
  const probe = (c: Cell, axis: 'x' | 'y', d: number): Cell | null => {
    const x = axis === 'y' ? c.cx : c.cx + d, y = axis === 'y' ? c.cy + d : c.cy, [m, r] = patch(x, y), [m0] = patch(c.cx, c.cy);
    if (x < 8 || y < 8 || x > p.w - 8 || y > p.h - 8 || r > 0.12 || m > 0.56 || m > m0 + 0.14 || c.marked) return null;
    return { ...c, cx: x, cy: y };
  };
  const build = (axis: 'x' | 'y', pool: Cell[]) => {
    const P = axis === 'y' ? PITCH : PITCH_X, along = (c: Cell) => (axis === 'y' ? c.cy : c.cx), across = (c: Cell) => (axis === 'y' ? c.cx : c.cy);
    const sorted = [...pool].sort((a, b) => along(a) - along(b)), taken = new Set<Cell>();
    for (const s of sorted) {
      if (taken.has(s)) continue;
      const row = [s];
      taken.add(s);
      for (let last = s; ;) {
        let next = sorted.find((c) => !taken.has(c) && Math.abs(across(c) - across(last)) < 3 && along(c) - along(last) > P * 0.72 && along(c) - along(last) < P * 1.3);
        if (!next) {
          const hit = stars.find((q) => { const d = (axis === 'y' ? q.y : q.x) - along(last), e = (axis === 'y' ? q.x : q.y) - across(last); return Math.abs(e) < 3.5 && d > P * 0.6 && d < P * 1.4; });
          if (hit) next = { ...last, cx: axis === 'y' ? last.cx : last.cx + P, cy: axis === 'y' ? last.cy + P : last.cy, marked: true };
        }
        next ??= probe(last, axis, P) ?? undefined;
        if (!next) break;
        taken.add(next); row.push(next); last = next;
      }
      // 开头的星标
      for (;;) {
        const first = row[0]!, hit = stars.find((q) => { const d = along(first) - (axis === 'y' ? q.y : q.x), e = (axis === 'y' ? q.x : q.y) - across(first); return Math.abs(e) < 3.5 && d > P * 0.6 && d < P * 1.4; });
        const more = hit ? { ...first, cx: axis === 'y' ? first.cx : first.cx - P, cy: axis === 'y' ? first.cy - P : first.cy, marked: true } : probe(first, axis, -P);
        if (!more) break;
        row.unshift(more);
      }
      if (row.length < 2) continue;
      for (const c of row) used.add(c);
      rows.push({ cells: row, axis, pitch: P });
    }
  };
  build('y', cells);
  build('x', cells.filter((c) => !used.has(c)));
  // 两段之间、或落单的格子：同一列上离已有的排不远才算
  for (const c of cells) if (!used.has(c) && rows.some((r) => r.axis === 'y' && Math.abs(r.cells[0]!.cx - c.cx) < 3 && r.cells.some((o) => Math.abs(o.cy - c.cy) < PITCH * 8))) rows.push({ cells: [c], axis: 'y', pitch: PITCH });
  return rows;
}

// ───────────────────────── 字形比对 ─────────────────────────

const N = GLYPH_W * GLYPH_H;
function normalize(v: Float32Array): Float32Array {
  let m = 0;
  for (const x of v) m += x;
  m /= v.length;
  let q = 0;
  for (let i = 0; i < v.length; i++) { v[i]! -= m; q += v[i]! * v[i]!; }
  q = Math.sqrt(q) || 1;
  for (let i = 0; i < v.length; i++) v[i]! /= q;
  return v;
}
export const decode = (s: string) => normalize(Float32Array.from(s, (c) => parseInt(c, 16)));
const digitT = Array.from({ length: 10 }, (_, i) => decode(DIGITS[i]!));
export const letterT = Object.entries(LETTERS).map(([ch, s]) => ({ ch, v: decode(s) }));
export const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < N; i++) s += a[i]! * b[i]!; return s; };

/** 在原图上取一个小框，缩到字形网格。值越大越像墨迹 */
export function sample(val: (x: number, y: number) => number, x0: number, y0: number, x1: number, y1: number, q = 2): Float32Array {
  const v = new Float32Array(N);
  for (let j = 0; j < GLYPH_H; j++) for (let i = 0; i < GLYPH_W; i++) {
    let s = 0;
    for (let b = 0; b < q; b++) for (let a = 0; a < q; a++) s += val(x0 + ((i + (a + 0.5) / q) / GLYPH_W) * (x1 - x0), y0 + ((j + (b + 0.5) / q) / GLYPH_H) * (y1 - y0));
    v[j * GLYPH_W + i] = s;
  }
  return normalize(v);
}
/** 每格只取一点的 sample()，结果相同；读旁注时要调用几百万次，所以把取值展开写 */
function samplePoints(a: Float32Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): Float32Array {
  const v = new Float32Array(N);
  for (let i = 0; i < GLYPH_W; i++) {
    const fx = Math.min(w - 1.001, Math.max(0, x0 + ((i + 0.5) / GLYPH_W) * (x1 - x0) - 0.5)), X = fx | 0, u = fx - X;
    for (let j = 0; j < GLYPH_H; j++) {
      const fy = Math.min(h - 1.001, Math.max(0, y0 + ((j + 0.5) / GLYPH_H) * (y1 - y0) - 0.5)), Y = fy | 0, t = fy - Y, p = Y * w + X;
      v[j * GLYPH_W + i] = (a[p]! * (1 - u) + a[p + 1]! * u) * (1 - t) + (a[p + w]! * (1 - u) + a[p + w + 1]! * u) * t;
    }
  }
  return normalize(v);
}
export function bilinear(a: ArrayLike<number>, w: number, h: number) {
  return (x: number, y: number) => {
    const fx = Math.min(w - 1.001, Math.max(0, x - 0.5)), fy = Math.min(h - 1.001, Math.max(0, y - 0.5)), X = fx | 0, Y = fy | 0, u = fx - X, t = fy - Y, i = Y * w + X;
    return (a[i]! * (1 - u) + a[i + 1]! * u) * (1 - t) + (a[i + w]! * (1 - u) + a[i + w + 1]! * u) * t;
  };
}

const NUM_MAX = 120, DW = 8.6, DH = 11, FLOOR = 0.5;

/** 旁注离格子中心的位置 */
const OFFSET: Record<Side, Vec2> = { left: [-17.5, 1], right: [18, 1], up: [0, -15], down: [0, 16] };

interface Ink { a: Float32Array; w: number; h: number; at: (x: number, y: number) => number }
function noteScores(ink: Ink, c: Cell, side: Side, tpl: Float32Array[], top: number): Float32Array {
  const out = new Float32Array(NUM_MAX).fill(-1), [ox, oy] = OFFSET[side];
  // 大多数格子旁边没有字：底色是平的就不用比了
  let lo = 1, hi = 0;
  for (let y = -4; y <= 4; y += 2) for (let x = -8; x <= 8; x++) { const v = ink.at(c.cx + ox + x, c.cy + oy + y); if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 0.1) return out;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x = c.cx + ox + dx, y = c.cy + oy + dy;
    const g = [-1, 0].map((k) => samplePoints(ink.a, ink.w, ink.h, x + k * DW, y - DH / 2, x + (k + 1) * DW, y + DH / 2)), s = g.map((v) => tpl.map((t) => dot(v, t)));
    for (let n = 0; n < Math.min(100, top); n++) { const v = (s[0]![(n / 10) | 0]! + s[1]![n % 10]!) / 2; if (v > out[n]!) out[n] = v; }
    // 三位数向外侧多占一位
    if (top > 100 && (side === 'left' || side === 'right')) {
      const k0 = side === 'left' ? -2 : -1, h = [0, 1, 2].map((k) => (k + k0 === -1 ? s[0]! : k + k0 === 0 ? s[1]! : tpl.map((t) => dot(samplePoints(ink.a, ink.w, ink.h, x + (k + k0) * DW, y - DH / 2, x + (k + k0 + 1) * DW, y + DH / 2), t))));
      for (let n = 100; n < top; n++) { const v = (h[0]![1]! + h[1]![((n / 10) | 0) % 10]! + h[2]![n % 10]!) / 3; if (v > out[n]!) out[n] = v; }
    }
  }
  return out;
}

interface Guess { from: number; dir: 1 | -1; side: Side; score: number }
function guesses(row: Row, scores: Map<Cell, Record<string, Float32Array>>): Guess[] {
  const sides: Side[] = row.axis === 'y' ? ['left', 'right'] : ['up', 'down'], n = row.cells.length, out: Guess[] = [];
  for (const side of sides) for (const dir of [1, -1] as const) for (let from = 0; from < NUM_MAX; from++) {
    const to = from + dir * (n - 1);
    if (to < 0 || to >= NUM_MAX) continue;
    if (n === 1 && dir < 0) continue;
    let s = 0;
    row.cells.forEach((c, k) => { s += Math.max(0, scores.get(c)![side]![from + dir * k]! - FLOOR); });
    out.push({ from, dir, side, score: s });
  }
  return out.sort((a, b) => b.score - a.score);
}

interface LetterMark { block: string; x: number; y: number; score: number; all: { block: string; score: number }[] }
/** 排号：半透明的蓝色字。压缩过的图里蓝色会变淡，叠在橙色底上几乎看不出来，但明暗一直清楚，所以先按颜色找，再只按明暗找 */
function findLabels(p: Planes, cells: Cell[], allowed: readonly string[]): LetterMark[] {
  // 同一处每一遍的得分合起来看：颜色那几遍会缺笔画，P 少了半圈就像 F
  const spots: { x: number; y: number; sum: Map<string, number>; n: number }[] = [];
  for (const [blue, lum] of [[50, 0.56], [38, 0.56], [-256, 0.56], [-256, 0.5], [-256, 0.62]] as const) for (const m of labelsAt(p, cells, allowed, blue, lum)) {
    if (m.score < (blue < 0 ? 0.62 : 0.45) || (blue < 0 && m.block === 'I')) continue;
    let o = spots.find((q) => Math.hypot(q.x - m.x, q.y - m.y) < 16);
    if (!o) spots.push((o = { x: m.x, y: m.y, sum: new Map(), n: 0 }));
    if (m.block === 'I') continue;
    // 明暗清楚的那几遍更可靠
    const k = blue < 0 ? 2 : 1;
    o.n += k;
    for (const q of m.all) o.sum.set(q.block, (o.sum.get(q.block) ?? 0) + q.score * k);
  }
  let out: LetterMark[] = spots.map((o) => {
    if (!o.n) return { block: 'I', score: 0.9, x: o.x, y: o.y, all: [] };
    const all = [...o.sum].map(([block, v]) => ({ block, score: v / o.n })).sort((i, j) => j.score - i.score);
    return { block: all[0]!.block, score: all[0]!.score, x: o.x, y: o.y, all };
  });
  // 每个排号都该出现：有缺的，就看哪个重复的排号其实更可能是它；分不清就不用那个排号
  // 现在的认法得分低、换成缺的那个又损失小，就越可疑
  const doubt = (q: { m: LetterMark; alt: number }) => 2 * q.m.score - q.alt;
  for (const block of allowed) {
    if (out.some((m) => m.block === block)) continue;
    const c = out.filter((m) => out.some((o) => o !== m && o.block === m.block)).map((m) => ({ m, alt: m.all.find((q) => q.block === block)?.score ?? -1 })).filter((q) => q.alt >= 0.2 && q.m.score - q.alt < 0.25).sort((i, j) => doubt(i) - doubt(j)), [first, next] = c;
    if (!first) continue;
    if (next && next.m.block === first.m.block && doubt(next) - doubt(first) < 0.05) { const drop = next.m.score < first.m.score ? next.m : first.m; out = out.filter((m) => m !== drop); continue; }
    first.m.block = block; first.m.score = first.alt;
  }
  return out;
}
/** 馆字与字母上下或左右排列 */
function labelsAt(p: Planes, cells: Cell[], allowed: readonly string[], blue: number, lum: number): LetterMark[] {
  const mask = new Uint8Array(p.lum.length);
  for (let i = 0; i < mask.length; i++) if (p.lum[i]! < lum && p.blue[i]! > blue) mask[i] = 1;
  for (const c of cells) for (let y = Math.max(0, Math.floor(c.cy - c.h / 2 - 1)); y < Math.min(p.h, c.cy + c.h / 2 + 2); y++) for (let x = Math.max(0, Math.floor(c.cx - c.w / 2 - 1)); x < Math.min(p.w, c.cx + c.w / 2 + 2); x++) mask[y * p.w + x] = 0;
  const parts = blobs(p.w, p.h, (i) => mask[i] === 1).filter((b) => b.n >= 6 && b.x1 - b.x0 <= 30 && b.y1 - b.y0 <= 30);
  // 笔画拼成字：由近到远合并，合并后不能超过一个字的大小，免得上下两个字粘在一起
  let groups = parts;
  for (const gap of [1, 2, 3.5]) for (let again = true; again;) {
    again = false;
    const next: Blob[] = [];
    for (const g of groups) {
      const i = next.findIndex((o) => {
        const x0 = Math.min(o.x0, g.x0), y0 = Math.min(o.y0, g.y0), x1 = Math.max(o.x1, g.x1), y1 = Math.max(o.y1, g.y1);
        return Math.max(o.x0, g.x0) - Math.min(o.x1, g.x1) <= gap && Math.max(o.y0, g.y0) - Math.min(o.y1, g.y1) <= gap && x1 - x0 <= 24 && y1 - y0 <= 24;
      });
      if (i < 0) { next.push({ ...g }); continue; }
      const o = next[i]!;
      next[i] = { x0: Math.min(o.x0, g.x0), y0: Math.min(o.y0, g.y0), x1: Math.max(o.x1, g.x1), y1: Math.max(o.y1, g.y1), n: o.n + g.n };
      again = true;
    }
    groups = next;
  }
  const ink = bilinear(mask, p.w, p.h), out: LetterMark[] = [];
  for (const g of groups) {
    // 馆字约 21×21，字母或天干在它下方 28 像素，或在它右侧
    const w = g.x1 - g.x0, h = g.y1 - g.y0, gx = (g.x0 + g.x1) / 2, gy = (g.y0 + g.y1) / 2;
    if (w < 18 || w > 25 || h < 17 || h > 25 || g.n < 100) continue;
    const mate = (dx0: number, dy0: number, dx1: number, dy1: number): Box | null => {
      const hit = groups.filter((o) => o !== g && o.n >= 30 && o.y1 - o.y0 >= 13 && o.y1 - o.y0 <= 25 && (o.x0 + o.x1) / 2 - gx >= dx0 && (o.x0 + o.x1) / 2 - gx <= dx1 && (o.y0 + o.y1) / 2 - gy >= dy0 && (o.y0 + o.y1) / 2 - gy <= dy1);
      return hit.length ? [Math.min(...hit.map((o) => o.x0)), Math.min(...hit.map((o) => o.y0)), Math.max(...hit.map((o) => o.x1)), Math.max(...hit.map((o) => o.y1))] : null;
    };
    const below = mate(-13, 23, 13, 33), box = below ?? mate(14, -4, 38, 5);
    if (!box) continue;
    // 收紧到墨迹
    let t = [box[2], box[3], box[0], box[1]];
    for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) if (mask[y * p.w + x]) t = [Math.min(t[0]!, x), Math.min(t[1]!, y), Math.max(t[2]!, x + 1), Math.max(t[3]!, y + 1)];
    if (t[2]! <= t[0]!) continue;
    const [x0, y0, x1, y1] = t as Box;
    // I 收紧后是一整块，没有字形可比，只看宽高比
    const letter = (ch: string, a: number, b: number): number => {
      const slim = (b - a) / (y1 - y0) < 0.42;
      return ch === 'I' ? (slim ? 0.9 : -1) : slim ? -1 : Math.max(-1, ...letterT.filter((q) => q.ch === ch).map((q) => dot(sample(ink, a, y0, b, y1), q.v)));
    };
    let cut: Vec2 | null = null;
    for (let x = x0 + 3, from = -1; x <= x1 - 3; x++) { let s = 0; for (let y = y0; y < y1; y++) s += mask[y * p.w + x]!; if (s <= 1) { if (from < 0) from = x; cut = [from, x + 1]; } else if (cut) break; }
    if (!cut && x1 - x0 > 1.15 * (y1 - y0)) cut = [Math.round((x0 + x1) / 2), Math.round((x0 + x1) / 2)];
    const all = allowed.map((block) => ({ block, score: block.length === 2 ? (cut ? Math.min(letter(block[0]!, x0, cut[0]), letter(block[1]!, cut[1], x1)) : -1) : letter(block, x0, x1) })).sort((a, b) => b.score - a.score);
    out.push({ block: all[0]!.block, score: all[0]!.score, x: (Math.min(g.x0, x0) + Math.max(g.x1, x1)) / 2, y: (Math.min(g.y0, y0) + Math.max(g.y1, y1)) / 2, all });
  }
  return out;
}

/** 柱子：比星标大的红色方块 */
const findPillars = (p: Planes): Box[] => blobs(p.w, p.h, (i) => p.red[i] === 1).filter((b) => { const w = b.x1 - b.x0, h = b.y1 - b.y0; return w >= 9 && w <= 34 && Math.abs(w - h) <= 3 && b.n > w * h * 0.84; }).map((b) => [b.x0, b.y0, b.x1, b.y1]);

interface Numbered { row: Row; from: number; dir: 1 | -1; side: Side; score: number; margin: number }

export function readRows(bmp: Bitmap, allowed: readonly string[], ranges: ReadonlyMap<string, Vec2> = new Map()): RowsResult {
  const p = planes(bmp), rows = findRows(p, findCells(p)), dark = p.lum.map((v) => 1 - v), ink: Ink = { a: dark, w: p.w, h: p.h, at: bilinear(dark, p.w, p.h) }, scores = new Map<Cell, Record<string, Float32Array>>();
  // 知道编号最大到几，就不用去比更大的
  const top = allowed.every((b) => ranges.has(b)) ? Math.min(NUM_MAX, Math.max(...allowed.map((b) => ranges.get(b)![1])) + 1) : NUM_MAX;
  for (const r of rows) for (const c of r.cells) scores.set(c, Object.fromEntries((r.axis === 'y' ? ['left', 'right'] : ['up', 'down']).map((s) => [s, noteScores(ink, c, s as Side, digitT, top)])));
  const done: Numbered[] = [], open: Row[] = [], across = (r: Row) => (r.axis === 'y' ? r.cells[0]!.cx : r.cells[0]!.cy), start = (r: Row) => (r.axis === 'y' ? r.cells[0]!.cy : r.cells[0]!.cx);
  const end = (r: Row) => { const c = r.cells[r.cells.length - 1]!; return r.axis === 'y' ? c.cy : c.cx; };
  for (const row of rows) {
    const g = guesses(row, scores), a = g[0], b = g.find((q) => a && (q.from !== a.from || q.dir !== a.dir));
    if (a && row.cells.length > 2 && a.score >= 0.5 && a.score > (b?.score ?? 0) * 1.25) done.push({ row, from: a.from, dir: a.dir, side: a.side, score: a.score, margin: a.score - (b?.score ?? 0) }); else open.push(row);
  }
  // 没有旁注的短排：前后两段的编号正好差这么多，才认
  const issues: string[] = [];
  for (const row of open) {
    const same = done.filter((d) => d.row.axis === row.axis && Math.abs(across(d.row) - across(row)) < 3), n = row.cells.length;
    const before = same.filter((d) => end(d.row) < start(row)).sort((a, b) => end(b.row) - end(a.row))[0], after = same.filter((d) => start(d.row) > end(row)).sort((a, b) => start(a.row) - start(b.row))[0];
    if (before && after && before.dir === after.dir && before.from + before.dir * (before.row.cells.length + n) === after.from) done.push({ row, from: before.from + before.dir * before.row.cells.length, dir: before.dir, side: before.side, score: 0, margin: 0 });
    else if (n > 2) issues.push(`有一排 ${n} 个格子读不出编号（${Math.round(bmp.x + row.cells[0]!.cx)}, ${Math.round(bmp.y + row.cells[0]!.cy)}）`);
  }
  const marks = findLabels(p, rows.flatMap((r) => r.cells), allowed);
  // 排归到离得最近、编号又不重复的排号
  const pairs = done.flatMap((d) => marks.map((l) => {
    const a = d.row.axis === 'y' ? [l.x - across(d.row), l.y] : [l.y - across(d.row), l.x], out = Math.max(0, start(d.row) - a[1]!, a[1]! - end(d.row));
    return { d, l, cost: Math.abs(a[0]!) + out * 0.5 };
  })).filter((q) => q.cost < 260).sort((a, b) => a.cost - b.cost);
  const owner = new Map<Numbered, string>(), taken = new Map<string, Set<number>>(), nos = (d: Numbered) => d.row.cells.map((_, k) => d.from + d.dir * k);
  const fits = (d: Numbered, block: string) => { const [lo, hi] = ranges.get(block) ?? [0, NUM_MAX], t = taken.get(block); return nos(d).every((n) => n >= lo && n <= hi && !t?.has(n)); };
  const assign = (d: Numbered, block: string) => { owner.set(d, block); const t = taken.get(block) ?? taken.set(block, new Set()).get(block)!; for (const n of nos(d)) t.add(n); };
  for (const { d, l } of pairs) if (!owner.has(d) && fits(d, l.block)) assign(d, l.block);
  // 排号没认出来的：只剩一个排号正好缺这些编号时，才归给它
  if (ranges.size) for (let again = true; again;) {
    again = false;
    for (const d of done) {
      if (owner.has(d)) continue;
      const c = allowed.filter((b) => ranges.has(b) && fits(d, b));
      if (c.length === 1) { assign(d, c[0]!); again = true; }
    }
  }
  const cells: RowCell[] = [], box = (c: Cell): Box => [bmp.x + c.cx - c.w / 2, bmp.y + c.cy - c.h / 2, bmp.x + c.cx + c.w / 2, bmp.y + c.cy + c.h / 2];
  for (const d of done) {
    const block = owner.get(d);
    if (!block) { issues.push(`编号 ${d.from}–${d.from + d.dir * (d.row.cells.length - 1)} 的一排找不到排号`); continue; }
    d.row.cells.forEach((c, k) => cells.push({ box: box(c), no: d.from + d.dir * k, block, side: d.side, marked: c.marked }));
  }
  const backs: Box[] = [];
  for (const a of done) for (const b of done) {
    if (a.row.axis !== b.row.axis || !((a.side === 'left' && b.side === 'right') || (a.side === 'up' && b.side === 'down')) || owner.get(a) !== owner.get(b)) continue;
    const gap = across(b.row) - across(a.row), from = Math.max(start(a.row), start(b.row)) - 6, to = Math.min(end(a.row), end(b.row)) + 6;
    if (gap < 20 || gap > 60 || to <= from) continue;
    backs.push(a.row.axis === 'y' ? [bmp.x + across(a.row), bmp.y + from, bmp.x + across(b.row), bmp.y + to] : [bmp.x + from, bmp.y + across(a.row), bmp.x + to, bmp.y + across(b.row)]);
  }
  return {
    cells, backs, issues, labels: marks.map((l) => ({ block: l.block, x: bmp.x + l.x, y: bmp.y + l.y, score: l.score })),
    pillars: findPillars(p).map((b) => [b[0] + bmp.x, b[1] + bmp.y, b[2] + bmp.x, b[3] + bmp.y]),
    rows: done.map((d) => ({ block: owner.get(d) ?? '', from: d.from, to: d.from + d.dir * (d.row.cells.length - 1), cells: d.row.cells.length, score: d.score, margin: d.margin })),
  };
}
