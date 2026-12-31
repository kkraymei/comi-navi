import type { Vec2 } from '@cmmap/core';

/** 页面坐标：pt，原点左上，y 向下（与渲染一致）。 */
export interface Glyph {
  ch: string;
  /** 字形中心 */
  x: number;
  y: number;
  /** 基线起点 */
  x0: number;
  y0: number;
  w: number;
  size: number;
}

export interface Shape {
  paint: 'fill' | 'stroke' | 'both';
  /** 每个子路径的顶点；曲线已展平 */
  subpaths: Vec2[][];
  curved: boolean;
  bbox: [number, number, number, number];
  fill: string | null;
  stroke: string | null;
}

export interface PageModel {
  width: number;
  height: number;
  glyphs: Glyph[];
  shapes: Shape[];
}

type M = [number, number, number, number, number, number];
const mul = (a: M, b: readonly number[]): M => [
  a[0] * b[0]! + a[2] * b[1]!, a[1] * b[0]! + a[3] * b[1]!,
  a[0] * b[2]! + a[2] * b[3]!, a[1] * b[2]! + a[3] * b[3]!,
  a[0] * b[4]! + a[2] * b[5]! + a[4], a[1] * b[4]! + a[3] * b[5]! + a[5],
];
const apply = (m: M, x: number, y: number): Vec2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** pdf.js 的最小接口，避免 mapkit 直接依赖具体构建（浏览器与 Node 使用不同入口） */
export interface PdfPageLike {
  getViewport(o: { scale: number }): { width: number; height: number; transform: number[] };
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
}
export type PdfOps = Record<string, number>;

interface GlyphArg { unicode?: string; width?: number; isSpace?: boolean }

interface State {
  ctm: M; fill: string | null; stroke: string | null;
  tc: number; tw: number; th: number; tl: number; rise: number; size: number;
}

/** 解释 PDF 绘图指令，取出字形位置与矢量图形。不依赖渲染，因此编号坐标精确到排版位置。 */
export async function extractPage(page: PdfPageLike, OPS: PdfOps): Promise<PageModel> {
  const vp = page.getViewport({ scale: 1 });
  const list = await page.getOperatorList();
  const glyphs: Glyph[] = [];
  const shapes: Shape[] = [];
  let st: State = { ctm: vp.transform as M, fill: '#000000', stroke: '#000000', tc: 0, tw: 0, th: 1, tl: 0, rise: 0, size: 1 };
  const stack: State[] = [];
  let tm: M = [1, 0, 0, 1, 0, 0], tx = 0, ty = 0, lx = 0, ly = 0;
  const save = () => { stack.push({ ...st }); };
  const restore = () => { const s = stack.pop(); if (s) st = s; };
  const op = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k])) as Record<number, string>;
  const color = (a: unknown[]): string | null => (typeof a[0] === 'string' ? a[0] : a.length >= 3 && a.every((v) => typeof v === 'number') ? '#' + a.slice(0, 3).map((v) => Math.round(v as number).toString(16).padStart(2, '0')).join('') : null);

  for (let i = 0; i < list.fnArray.length; i++) {
    const name = op[list.fnArray[i]!];
    const a = (list.argsArray[i] ?? []) as unknown[];
    switch (name) {
      case 'save': save(); break;
      case 'restore': restore(); break;
      case 'transform': st.ctm = mul(st.ctm, a as number[]); break;
      case 'paintFormXObjectBegin': save(); if (a[0]) st.ctm = mul(st.ctm, a[0] as number[]); break;
      case 'paintFormXObjectEnd': restore(); break;
      case 'setFillRGBColor': st.fill = color(a); break;
      case 'setStrokeRGBColor': st.stroke = color(a); break;
      case 'setFillColorN': st.fill = null; break;
      case 'setStrokeColorN': st.stroke = null; break;
      case 'setCharSpacing': st.tc = a[0] as number; break;
      case 'setWordSpacing': st.tw = a[0] as number; break;
      case 'setHScale': st.th = (a[0] as number) / 100; break;
      case 'setLeading': st.tl = -(a[0] as number); break;
      case 'setTextRise': st.rise = a[0] as number; break;
      case 'setFont': st.size = Math.abs(a[1] as number); break;
      case 'beginText': tm = [1, 0, 0, 1, 0, 0]; tx = ty = lx = ly = 0; break;
      case 'setTextMatrix': tm = ((Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as number[]).slice() as M; tx = ty = lx = ly = 0; break;
      case 'moveText': lx += a[0] as number; ly += a[1] as number; tx = lx; ty = ly; break;
      case 'setLeadingMoveText': st.tl = a[1] as number; lx += a[0] as number; ly += a[1] as number; tx = lx; ty = ly; break;
      case 'nextLine': ly += st.tl; tx = lx; ty = ly; break;
      case 'showText': {
        const m = mul(st.ctm, tm);
        let x = 0;
        for (const g of a[0] as (GlyphArg | number | null)[]) {
          if (g == null) continue;
          if (typeof g === 'number') { x -= (g * st.size) / 1000; continue; }
          const w = ((g.width ?? 0) * st.size) / 1000;
          if (g.unicode?.trim()) {
            const o = apply(m, tx + x * st.th, ty + st.rise);
            const c = apply(m, tx + (x + w / 2) * st.th, ty + st.rise + st.size * 0.36);
            glyphs.push({ ch: g.unicode, x: c[0], y: c[1], x0: o[0], y0: o[1], w: w * st.th * Math.hypot(m[0], m[1]), size: st.size * Math.hypot(m[2], m[3]) });
          }
          x += w + st.tc + (g.isSpace ? st.tw : 0);
        }
        tx += x * st.th;
        break;
      }
      case 'constructPath': {
        const paint = op[a[0] as number] ?? '';
        const data = (a[1] as ArrayLike<number>[])[0];
        if (!data || paint === 'endPath') break;
        const subpaths: Vec2[][] = [];
        let cur: Vec2[] = [], curved = false, px = 0, py = 0;
        const to = (x: number, y: number) => { cur.push(apply(st.ctm, x, y)); px = x; py = y; };
        for (let k = 0; k < data.length;) {
          switch (data[k++]) {
            case 0: if (cur.length) subpaths.push(cur); cur = []; to(data[k++]!, data[k++]!); break;
            case 1: to(data[k++]!, data[k++]!); break;
            case 2: {
              curved = true;
              const [x1, y1, x2, y2, x3, y3] = [data[k]!, data[k + 1]!, data[k + 2]!, data[k + 3]!, data[k + 4]!, data[k + 5]!];
              k += 6;
              const sx = px, sy = py;
              for (let q = 1; q <= 5; q++) {
                const t = q / 5, u = 1 - t;
                to(u * u * u * sx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * sy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
              }
              break;
            }
            case 3: curved = true; k += 2; to(data[k++]!, data[k++]!); break;
            default: break; // closePath
          }
        }
        if (cur.length) subpaths.push(cur);
        const all = subpaths.flat();
        if (!all.length) break;
        const lower = paint.toLowerCase();
        const fills = lower.includes('fill'), strokes = lower.includes('stroke');
        if (!fills && !strokes) break;
        const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
        shapes.push({
          paint: fills && strokes ? 'both' : fills ? 'fill' : 'stroke', subpaths, curved,
          bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
          fill: fills ? st.fill : null, stroke: strokes ? st.stroke : null,
        });
        break;
      }
      default: break;
    }
  }
  return { width: vp.width, height: vp.height, glyphs, shapes };
}

export function luminance(hex: string | null): number {
  if (!hex || !/^#[0-9a-f]{6}/i.test(hex)) return 1;
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
}
