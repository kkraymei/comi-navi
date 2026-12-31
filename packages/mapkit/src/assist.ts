import type { Vec2 } from '@cmmap/core';
import type { Box } from './detect.ts';
import type { PageModel } from './page.ts';

/** 从图面推荐块名：区域内孤立的单字，取字号最集中的一组，按从右到左、从上到下排序 */
export function suggestBlocks(model: PageModel, region: Box): string[] {
  const gs = model.glyphs.filter((g) => g.x >= region[0] && g.x <= region[2] && g.y >= region[1] && g.y <= region[3]);
  // 块标在不同版式里可能比编号大也可能更小，因此不看大小，只看是否孤立
  const solo = gs.filter((g) => {
    if (!/^[\p{Script=Hiragana}\p{Script=Katakana}A-Za-z]$/u.test(g.ch.normalize('NFKC'))) return false;
    return !gs.some((o) => {
      const dx = Math.abs(o.x - g.x) / g.size, dy = Math.abs(o.y - g.y) / g.size;
      // 横排文字的左右邻字，或竖排文字的上下邻字；同一字重复绘制（描边+填充）不算
      return dx + dy > 0.2 && ((dy < 0.9 && dx < 1.7) || (dx < 0.5 && dy < 1.7 && !/\d/.test(o.ch)));
    });
  });
  const groups = new Map<number, Map<string, Vec2>>();
  for (const g of solo) {
    const k = Math.round(g.size * 2) / 2, m = groups.get(k) ?? new Map<string, Vec2>();
    const ch = g.ch.normalize('NFKC');
    if (!m.has(ch)) m.set(ch, [g.x, g.y]);
    groups.set(k, m);
  }
  const best = [...groups.values()].sort((a, b) => b.size - a.size)[0];
  if (!best) return [];
  const pts = [...best];
  const xs = pts.map(([, p]) => p[0]), ys = pts.map(([, p]) => p[1]);
  const wide = Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys);
  return pts.sort(([, a], [, b]) => (wide ? b[0] - a[0] || a[1] - b[1] : a[1] - b[1] || b[0] - a[0])).map(([c]) => c);
}

/** 框选范围内大小一致的矩形（桌格）。用于文字已转曲线、读不到编号的图。 */
export function rectsIn(model: PageModel, box: Box): Box[] {
  const all = model.shapes.filter((s) => s.subpaths.length === 1 && !s.curved && s.subpaths[0]!.length >= 4 && s.subpaths[0]!.length <= 5)
    .map((s) => s.bbox as Box).filter((b) => b[0] >= box[0] - 1 && b[2] <= box[2] + 1 && b[1] >= box[1] - 1 && b[3] <= box[3] + 1 && b[2] - b[0] > 2 && b[3] - b[1] > 2);
  if (!all.length) return [];
  const bucket = new Map<string, Box[]>();
  for (const b of all) { const k = `${Math.round((b[2] - b[0]) * 2)}x${Math.round((b[3] - b[1]) * 2)}`; bucket.set(k, [...(bucket.get(k) ?? []), b]); }
  const best = [...bucket.values()].sort((a, b) => b.length - a.length)[0]!;
  const out: Box[] = [];
  for (const b of best) if (!out.some((o) => Math.abs(o[0] - b[0]) < 1 && Math.abs(o[1] - b[1]) < 1)) out.push(b);
  return out;
}

export type GridOrder =
  /** 双排岛：右列自下而上，接着左列自上而下（Comiket 常见排法） */
  | 'loop'
  /** 逐列，自下而上 */
  | 'columns'
  /** 逐行，自左而右 */
  | 'rows';

export interface GridSpec { box: Box; cols: number; rows: number; start: number; order: GridOrder; flipX?: boolean; flipY?: boolean }

/** 等分网格并编号。loop 以外的排法均可用 flip 反向。 */
export function gridCells(g: GridSpec, rects: readonly Box[] = []): { no: number; box: Box }[] {
  const { box: [x0, y0, x1, y1], cols, rows } = g;
  const w = (x1 - x0) / cols, h = (y1 - y0) / rows;
  // (c, r)：c 自左向右，r 自上向下
  const seq: [number, number][] = [];
  if (g.order === 'rows') for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) seq.push([c, r]);
  else if (g.order === 'columns') for (let c = 0; c < cols; c++) for (let r = rows - 1; r >= 0; r--) seq.push([c, r]);
  else for (let k = 0; k < cols; k++) { const c = cols - 1 - k; for (let r = 0; r < rows; r++) seq.push([c, k % 2 ? r : rows - 1 - r]); }
  return seq.map(([c, r], i) => {
    const cc = g.flipX ? cols - 1 - c : c, rr = g.flipY ? rows - 1 - r : r;
    const b: Box = [x0 + cc * w, y0 + rr * h, x0 + (cc + 1) * w, y0 + (rr + 1) * h];
    // 图上有实际桌格时贴合它，避免等分误差
    const m: Vec2 = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    const hit = rects.find((q) => m[0] > q[0] && m[0] < q[2] && m[1] > q[1] && m[1] < q[3]);
    return { no: g.start + i, box: hit ?? b };
  });
}
