import type { Vec2 } from '@cmmap/core';
import type { Box } from './detect.ts';
import { BLACK_DIGITS, TIGHT_DIGITS } from './glyphs.ts';
import { bilinear, blobs, decode, dot, letterT, sample, type Bitmap } from './rows.ts';

/**
 * 从图片读出企业展台：纯色方块，里面写着两位编号，或「CPS12」这样带字母的完整编号。
 * 同一展台的底色会被文字切成几段，这里按「中间隔着的是文字还是分隔线」重新拼合。
 */
export interface BoothsResult { booths: { no: string; box: Box; score: number }[]; /** 没有编号、或小到认不出编号的展台，以及仓库、设施等 */ solid: Box[]; pillars: Box[]; issues: string[] }
export interface BoothStyle {
  /** 两位编号在图上省略的前缀，例如 CPA */
  prefix: string;
  /** 写全的编号里，数字前面的字母，例如 CPS。长的在前 */
  full: string[];
  /** 每种字头的编号从几到几 */
  numbers?: ReadonlyMap<string, Vec2>;
}

interface Glyph { x0: number; y0: number; x1: number; y1: number }
const tight = Array.from({ length: 10 }, (_, i) => [decode(TIGHT_DIGITS[i]!), decode(BLACK_DIGITS[i]!)]);
const W = (b: Box) => b[2] - b[0], H = (b: Box) => b[3] - b[1], area = (b: Box) => Math.max(0, W(b)) * Math.max(0, H(b));
const meet = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const both = (a: Box, b: Box) => { const m = meet(a, b); return W(m) > 0 && H(m) > 0 ? area(m) : 0; };

export function readBooths(bmp: Bitmap, style: BoothStyle): BoothsResult {
  const { width: w, height: h, data: d } = bmp, n = w * h, lum = new Float32Array(n), kind = new Uint8Array(n);
  const like = (p: number, r: number, g: number, b: number, t: number) => Math.abs(d[p]! - r) < t && Math.abs(d[p + 1]! - g) < t && Math.abs(d[p + 2]! - b) < t;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    lum[i] = (0.299 * d[p]! + 0.587 * d[p + 1]! + 0.114 * d[p + 2]!) / 255;
    // 1 展台底色 2 灰块 3 柱子 4 文字 5 浅黄设施 6 橙色边框（成组的小摊位）
    kind[i] = like(p, 131, 185, 223, 22) ? 1 : like(p, 170, 170, 170, 14) ? 2 : like(p, 232, 148, 48, 24) ? 6 : d[p]! > 180 && d[p]! - d[p + 1]! > 75 && d[p]! - d[p + 2]! > 90 ? 3 : lum[i]! < 0.45 && d[p]! - d[p + 2]! < 40 ? 4 : like(p, 252, 241, 211, 10) ? 5 : 0;
  }
  const of = (k: number, min: number): Box[] => blobs(w, h, (i) => kind[i] === k).filter((b) => b.n >= min).map((b) => [b.x0, b.y0, b.x1, b.y1]);

  // ── 编号 ──
  const marks: Glyph[] = blobs(w, h, (i) => kind[i] === 4).filter((b) => b.n >= 4);
  const inkAt = bilinear(lum.map((v) => 1 - v), w, h);
  // 压缩过的图笔画会发虚或粘连，由常用的明暗开始，换几档再各找一遍
  const linesAt = (dark: number): Glyph[][] => {
    const glyphs = blobs(w, h, (i) => lum[i]! < dark && d[i * 4]! - d[i * 4 + 2]! < 40).filter((b) => b.n > 12 && b.y1 - b.y0 >= 8 && b.y1 - b.y0 < 70 && b.x1 - b.x0 < (b.y1 - b.y0) * 1.5 && b.x1 - b.x0 > 2);
    const lines: Glyph[][] = [], used = new Set<Glyph>();
    for (const g of [...glyphs].sort((a, b) => a.x0 - b.x0)) {
      if (used.has(g)) continue;
      const line = [g], gh = g.y1 - g.y0;
      used.add(g);
      for (let last = g; ;) {
        const next = glyphs.filter((o) => !used.has(o) && o.x0 >= last.x1 - 2 && o.x0 - last.x1 < gh * 0.5 && Math.abs(o.y1 - last.y1) <= Math.max(1.5, gh * 0.12) && Math.abs(o.y1 - o.y0 - gh) <= Math.max(2, gh * 0.18)).sort((a, b) => a.x0 - b.x0)[0];
        if (!next) break;
        used.add(next); line.push(next); last = next;
      }
      lines.push(line);
    }
    return lines;
  };
  const look = (g: Glyph) => sample(inkAt, g.x0, g.y0, g.x1, g.y1), digit = (g: Glyph): { v: number; s: number } => {
    // 这种粗黑体里只有 1 是窄的
    if ((g.x1 - g.x0) / (g.y1 - g.y0) < 0.6) return { v: 1, s: 0.8 };
    const v = look(g), s = tight.map((t) => Math.max(...t.map((q) => dot(v, q))));
    // 细一些的字体里 1 有底座，没那么窄
    s[1] = (g.x1 - g.x0) / (g.y1 - g.y0) < 0.78 ? dot(v, tight[1]![1]!) : -1;
    const m = s.indexOf(Math.max(...s));
    return { v: m, s: s[m]! };
  };
  const letter = (g: Glyph, ch: string) => { const v = look(g); return Math.max(...letterT.filter((t) => t.ch === ch).map((t) => dot(v, t.v))); };
  const tokens: { no: string; box: Box; score: number }[] = [];
  for (const dark of [0.45, 0.38, 0.52, 0.32]) for (const l of linesAt(dark)) {
    const box = l.reduce<Box>((b, g) => join(b, [g.x0, g.y0, g.x1, g.y1]), [1e9, 1e9, -1e9, -1e9]);
    const head = style.full.find((f) => l.length === f.length + 2 && [...f].every((ch, i) => letter(l[i]!, ch) > 0.45));
    if (!head && (l.length !== 2 || !style.prefix)) continue;
    const ds = l.slice(-2).map(digit), score = Math.min(...ds.map((q) => q.s));
    // 只有两位数字时更容易和名称里的字混淆（OC 像 06），要求高一些
    if (score < (head ? 0.5 : dark === 0.45 ? 0.6 : 0.7)) continue;
    if (tokens.some((t) => both(t.box, box) > 0)) continue;
    const no = ds[0]!.v * 10 + ds[1]!.v, [lo, hi] = style.numbers?.get(head ?? style.prefix) ?? [0, 99];
    if (no < lo || no > hi) continue;
    tokens.push({ no: `${head ?? style.prefix}${ds.map((q) => q.v).join('')}`, box, score });
  }
  // 两位编号旁边紧挨着别的字，是名称的一部分
  const real = tokens.filter((t) => !marks.some((g) => (g.x1 <= t.box[0] || g.x0 >= t.box[2]) && Math.abs((g.y0 + g.y1) / 2 - (t.box[1] + t.box[3]) / 2) < H(t.box) * 0.6 && g.x0 - t.box[2] < H(t.box) * 0.5 && t.box[0] - g.x1 < H(t.box) * 0.5));

  // ── 底色拼合 ──
  let fills = of(1, 30).filter((b) => W(b) >= 4 && H(b) >= 2);
  const textIn = (b: Box) => { let s = 0; for (let y = Math.max(0, b[1]); y < Math.min(h, b[3]); y++) for (let x = Math.max(0, b[0]); x < Math.min(w, b[2]); x++) if (kind[y * w + x] === 4) s++; return s; };
  const holds = (b: Box) => real.filter((t) => { const x = (t.box[0] + t.box[2]) / 2, y = (t.box[1] + t.box[3]) / 2; return x > b[0] && x < b[2] && y > b[1] && y < b[3]; }).length;
  // 从隔得最近的开始拼；拼出来的一块最多只能有一个编号
  for (;;) {
    let best: { i: number; j: number; gap: number } | null = null;
    for (let i = 0; i < fills.length; i++) for (let j = i + 1; j < fills.length; j++) {
      const a = fills[i]!, b = fills[j]!, ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]), gap = Math.max(0, -ox, -oy);
      if (gap > 60 || (best && gap >= best.gap)) continue;
      const inside = ox > 0 && oy > 0 && both(a, b) > 0.5 * Math.min(area(a), area(b));
      const stacked = oy <= 0 && ox > 0.7 * Math.min(W(a), W(b)) && ox > 0.5 * Math.max(W(a), W(b)) && textIn([Math.max(a[0], b[0]), Math.min(a[3], b[3]) - 1, Math.min(a[2], b[2]), Math.max(a[1], b[1]) + 1]) >= 6;
      const beside = ox <= 0 && oy > 0.8 * Math.max(H(a), H(b)) && textIn([Math.min(a[2], b[2]) - 1, Math.max(a[1], b[1]), Math.max(a[0], b[0]) + 1, Math.min(a[3], b[3])]) >= 6;
      const cut = oy <= 0 && ox > 0.7 * Math.max(W(a), W(b)) && real.some((t) => t.box[1] < Math.max(a[1], b[1]) && t.box[3] > Math.min(a[3], b[3]) && t.box[0] > a[0] - 4 && t.box[2] < a[2] + 4);
      if ((inside || stacked || beside || cut) && holds(join(a, b)) <= 1) best = { i, j, gap };
    }
    if (!best) break;
    fills[best.i] = join(fills[best.i]!, fills[best.j]!);
    fills.splice(best.j, 1);
  }
  fills = fills.filter((b) => W(b) >= 14 && H(b) >= 10);

  const solid0 = of(2, 120).filter((b) => W(b) > 8 && H(b) > 8);
  const issues: string[] = [], got = new Map<Box, typeof real>(), loose: typeof real = [];
  for (const t of real) {
    const hit = fills.map((b) => ({ b, o: both(b, [t.box[0] - 2, t.box[1] - 2, t.box[2] + 2, t.box[3] + 5]) })).filter((q) => q.o > 0).sort((a, b) => b.o - a.o)[0];
    if (hit) (got.get(hit.b) ?? got.set(hit.b, []).get(hit.b)!).push(t); else loose.push(t);
  }
  // 写全的编号总在展台里：没有底色可对时，先用文字的位置占着
  for (const t of [...loose]) if (style.full.some((f) => t.no.startsWith(f))) { const b: Box = [t.box[0] - 4, t.box[1] - 4, t.box[2] + 4, t.box[3] + 4]; fills.push(b); got.set(b, [t]); loose.splice(loose.indexOf(t), 1); }
  // 说明文字把底色切碎的，碎片并回同一展台；并完不能压到别的展台
  for (let again = true; again;) {
    again = false;
    for (const f of fills) {
      if (got.has(f)) continue;
      const near = [...got.keys()].map((b) => ({ b, gap: Math.max(0, f[0] - b[2], b[0] - f[2], f[1] - b[3], b[1] - f[3]) })).filter(({ b, gap }) => {
        if (gap > 30) return false;
        const u = join(b, f), t = got.get(b)![0]!, apart = [Math.max(b[0], f[0]), Math.max(b[1], f[1]), Math.min(b[2], f[2]), Math.min(b[3], f[3])] as Box;
        if (fills.some((o) => o !== f && o !== b && both(o, u) > 0.15 * Math.min(area(o), area(u)) && got.has(o)) || solid0.some((o) => both(o, u) > 20)) return false;
        return both(b, f) > 0 || both(t.box, u) > 0.5 * area(t.box) && textIn([Math.min(apart[0], apart[2]) - 1, Math.min(apart[1], apart[3]) - 1, Math.max(apart[0], apart[2]) + 1, Math.max(apart[1], apart[3]) + 1]) >= 6;
      }).sort((p, q) => p.gap - q.gap)[0];
      if (!near) continue;
      const u = join(near.b, f), ts = got.get(near.b)!;
      got.delete(near.b);
      fills = [...fills.filter((o) => o !== f && o !== near.b), u];
      got.set(u, ts);
      again = true;
      break;
    }
  }
  const count = (b: Box) => { let s = 0; for (let y = Math.max(0, b[1]); y < Math.min(h, b[3]); y++) for (let x = Math.max(0, b[0]); x < Math.min(w, b[2]); x++) if (kind[y * w + x] === 1) s++; return s; };
  const tint = (x: number, b: Box) => count([x - 6, b[1] - 8, x + 6, b[3] + 12]) >= 20;
  const booths: BoothsResult['booths'] = [], put = (t: (typeof real)[number], b: Box) => { const y0 = Math.min(b[1], t.box[1] - 4), y1 = Math.max(b[3], t.box[3] + 4);
    // 文字两端还在底色里，说明展台至少有这么宽
    const x0 = t.box[0] < b[0] && tint(t.box[0], t.box) ? t.box[0] - 4 : b[0], x1 = t.box[2] > b[2] && tint(t.box[2], t.box) ? t.box[2] + 4 : b[2];
    booths.push({ no: t.no, score: t.score, box: [bmp.x + x0, bmp.y + y0, bmp.x + x1, bmp.y + y1] });
   };
  const split = (b: Box, ts: typeof real): void => {
    if (ts.length === 1) { put(ts[0]!, b); return; }
    const c = (t: (typeof real)[number], k: 0 | 1) => (t.box[k]! + t.box[k + 2]!) / 2, spread = (k: 0 | 1) => Math.max(...ts.map((t) => c(t, k))) - Math.min(...ts.map((t) => c(t, k))), k: 0 | 1 = spread(0) > spread(1) ? 0 : 1;
    const s = [...ts].sort((p, q) => c(p, k) - c(q, k)), cut = k ? s[1]!.box[1] - 4 : (c(s[0]!, 0) + c(s[1]!, 0)) / 2, a: Box = [...b], z: Box = [...b];
    a[k + 2] = cut - 1; z[k] = cut + 1;
    split(a, [s[0]!]); split(z, s.slice(1));
  };
  for (const [b, ts] of got) split(b, ts);
  const around = (b: Box) => count([b[0] - 6, b[1] - 6, b[2] + 6, b[3] + 6]);
  // 文字把底色全盖住了：以编号为准，给一个和文字一样大的框
  for (const t of loose) if (t.score > 0.6 && (t.no.length > style.prefix.length + 2 || style.full.some((f) => t.no.startsWith(f)) || around(t.box) > 20)) put(t, [t.box[0] - 4, t.box[1] - 4, t.box[2] + 4, t.box[3] + 8]);
  const seen = new Map<string, number>();
  for (const b of booths) seen.set(b.no, (seen.get(b.no) ?? 0) + 1);
  for (const [no, c] of seen) if (c > 1) issues.push(`企业编号 ${no} 出现 ${c} 次`);
  const shift = (b: Box): Box => [b[0] + bmp.x, b[1] + bmp.y, b[2] + bmp.x, b[3] + bmp.y];
  return {
    booths, issues,
    solid: [...fills.filter((b) => !got.has(b)), ...solid0, ...of(5, 400), ...of(6, 90).filter((b) => W(b) > 24 && H(b) > 24 && W(b) < 320 && H(b) < 320)].map(shift),
    pillars: blobs(w, h, (i) => kind[i] === 3).filter((b) => b.n >= 80 && Math.abs(b.x1 - b.x0 - b.y1 + b.y0) <= 3 && b.x1 - b.x0 <= 60 && b.n > (b.x1 - b.x0) * (b.y1 - b.y0) * 0.84).map((b) => shift([b.x0, b.y0, b.x1, b.y1])),
  };
}
