import type { Vec2 } from '@cmmap/core';
import { readBooths } from './booths.ts';
import type { Box } from './detect.ts';
import { readRows, type Bitmap, type RowCell } from './rows.ts';

/**
 * 官方只发图片（没有 PDF）时的图幅参数。这里只写「到哪里、按什么样式去认」和编号规则，不写任何摊位的位置。
 * 坐标以整张图缩放到 width 之后的像素为准。
 */
export interface PictureSpec {
  /** 整张图的尺寸；别的尺寸按宽度缩放后再认 */
  width: number;
  height: number;
  /** 成排的摊位 */
  rows?: Box;
  /** 每个排号的编号从几到几，写成「A 1-72, B 1-82」。用来排除认错的排号，没写的排号不限 */
  numbers?: string;
  /** 企业展台。prefix 是图上省略的编号字头，full 是图上写全的字头；两者都不写时只取轮廓，不认编号 */
  booths?: { region: Box; prefix?: string; full?: string[]; /** 写法同上：「CPA 1-99, CPS 1-36」 */ numbers?: string }[];
  /** 官方公布的数量，只用来判断有没有漏认 */
  expect?: { desks?: number; corporate?: number };
}

export interface PictureReading {
  cells: RowCell[];
  labels: { block: string; x: number; y: number }[];
  backs: Box[];
  pillars: Box[];
  booths: { no: string; box: Box }[];
  /** 没有编号、但走不过去的东西 */
  solid: Box[];
  issues: string[];
}

export const parseNumbers = (s = ''): Map<string, Vec2> => new Map([...s.matchAll(/(\S+) (\d+)-(\d+)/g)].map((m) => [m[1]!, [Number(m[2]), Number(m[3])]]));

/** 图片比规则小太多时，编号只剩几个像素，认出来也靠不住 */
export const MIN_SCALE = 0.9;
/** 这张图是不是规则要的那一张：只看长宽比和大小。返回缩放倍数，不是则为 null */
export function pictureScale(spec: Pick<PictureSpec, 'width' | 'height'>, width: number, height: number): number | null {
  const s = spec.width / width;
  return Math.abs(height * s - spec.height) <= spec.height * 0.004 ? s : null;
}

const meet = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
function crop(b: Bitmap, box: Box): Bitmap {
  const [x0, y0, x1, y1] = meet(box, [b.x, b.y, b.x + b.width, b.y + b.height]).map(Math.round) as Box, w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  if (w === b.width && h === b.height) return b;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) { const from = ((y0 - b.y + y) * b.width + x0 - b.x) * 4; data.set(b.data.subarray(from, from + w * 4), y * w * 4); }
  return { x: x0, y: y0, width: w, height: h, data };
}

export function readPicture(spec: PictureSpec, blocks: readonly string[], bmp: Bitmap): PictureReading {
  const out: PictureReading = { cells: [], labels: [], backs: [], pillars: [], booths: [], solid: [], issues: [] };
  if (spec.rows) {
    const r = readRows(crop(bmp, spec.rows), blocks, parseNumbers(spec.numbers)), used = new Set(r.cells.map((c) => c.block));
    out.cells = r.cells; out.backs = r.backs; out.pillars.push(...r.pillars); out.issues.push(...r.issues);
    // 同一块有几处排号时都留着；没有对应格子的是误认
    out.labels = r.labels.filter((l) => used.has(l.block));
  }
  const on = (b: Box) => out.cells.some((c) => { const m = meet(c.box, b); return m[2] > m[0] && m[3] > m[1]; });
  for (const z of spec.booths ?? []) {
    const r = readBooths(crop(bmp, z.region), { prefix: z.prefix ?? '', full: z.full ?? [], numbers: parseNumbers(z.numbers) });
    out.booths.push(...r.booths); out.solid.push(...r.solid.filter((b) => !on(b))); out.pillars.push(...r.pillars); out.issues.push(...r.issues);
  }
  return out;
}

/** 只读文件头就得到图片尺寸（JPEG、PNG、WebP）；不是图片时返回 null */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return { width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length > 30 && tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') {
    const k = tag(12, 4);
    if (k === 'VP8X') return { width: 1 + b[24]! + b[25]! * 256 + b[26]! * 65536, height: 1 + b[27]! + b[28]! * 256 + b[29]! * 65536 };
    if (k === 'VP8L') { const n = v.getUint32(21, true); return { width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff) }; }
    return k === 'VP8 ' ? { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff } : null;
  }
  if (b.length < 4 || v.getUint16(0) !== 0xffd8) return null;
  for (let p = 2; p + 9 < b.length;) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1]!;
    if (m === 0xff) { p++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: v.getUint16(p + 7), height: v.getUint16(p + 5) };
    p += 2 + v.getUint16(p + 2);
  }
  return null;
}
