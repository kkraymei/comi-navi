/**
 * 画一张虚构展会的配置图（图片型），供自动测试使用。用的是自己的字形表，不需要系统字体，也不含任何第三方图面。
 * 画法与官方图片常见的一样：一格一格的小摊位、写在旁边的编号、两排之间的排号、写着编号的企业展台。
 */
import { createCanvas } from '@napi-rs/canvas';
import type { VenuePackage } from '@cmmap/core';
import type { Bitmap, Box, MapProject } from '@cmmap/mapkit';
import { DIGITS, GLYPH_H, GLYPH_W, LETTERS, TIGHT_DIGITS } from '../packages/mapkit/src/glyphs.ts';

const W = 3300, H = 1432, INK = [85, 85, 85], BLUE = [28, 92, 140], BASE = [131, 185, 223];

function draw(): Bitmap {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const mix = (x: number, y: number, [r, g, b]: number[], a: number) => { const p = (y * W + x) * 4; [r!, g!, b!].forEach((v, i) => { data[p + i] = data[p + i]! * (1 - a) + v * a; }); };
  const fill = ([x0, y0, x1, y1]: Box, c: number[], a = 1) => { for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) mix(x, y, c, a); };
  const glyph = (s: string, [x0, y0, x1, y1]: Box, c: number[]) => {
    for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) {
      const gx = Math.min(GLYPH_W - 1, Math.floor(((x + 0.5 - x0) / (x1 - x0)) * GLYPH_W)), gy = Math.min(GLYPH_H - 1, Math.floor(((y + 0.5 - y0) / (y1 - y0)) * GLYPH_H));
      mix(x, y, c, Math.max(0, Math.min(1, parseInt(s[gy * GLYPH_W + gx]!, 16) / 15)));
    }
  };
  /** 一块：左右两排，编号从左排上方往下、再从右排下方往上；每隔三格标一个数字 */
  const island = (x: number, y: number, letter: string, each: number, star = -1) => {
    for (const [side, cx] of [[-1, x - 21], [1, x + 21]] as const) for (let k = 0; k < each; k++) {
      const no = side < 0 ? k + 1 : 2 * each - k, cy = y + k * 12.5;
      fill([cx - 6.5, cy - 5, cx + 6.5, cy + 5.5], INK);
      if (k % 4 === 0 || k === each - 1) [...String(no).padStart(2, '0')].forEach((d, i) => { const l = cx + (side < 0 ? -17.5 : 18) + (i - 1) * 8.6; glyph(DIGITS[d]!, [l, cy - 4.5, l + 8.6, cy + 6.5], INK); });
      if (side > 0 && k === star) for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) if (Math.abs(i) + Math.abs(j) <= 5) mix(Math.round(cx + i), Math.round(cy + j), [220, 40, 40], 1);
    }
    // 馆字只用来定位排号，画成「目」字形
    const ly = y + (each / 2) * 12.5 - 20;
    for (const q of [[-10.5, 0, -6.5, 21], [6.5, 0, 10.5, 21], [-10.5, 0, 10.5, 3], [-10.5, 6, 10.5, 9], [-10.5, 12, 10.5, 15], [-10.5, 18, 10.5, 21]]) fill([x + q[0]!, ly + q[1]!, x + q[2]!, ly + q[3]!], BLUE);
    glyph(LETTERS[letter]!, [x - 8, ly + 29, x + 8, ly + 47], BLUE);
  };
  const stand = (b: Box, text: string) => {
    fill(b, BASE);
    let x = (b[0] + b[2]) / 2 - text.length * 7;
    for (const ch of text) { const narrow = ch === '1'; glyph(/\d/.test(ch) ? TIGHT_DIGITS[ch]! : LETTERS[ch]!, [x + (narrow ? 3 : 0), (b[1] + b[3]) / 2 - 9, x + (narrow ? 9 : 12), (b[1] + b[3]) / 2 + 9], [20, 20, 20]); x += 14; }
  };
  island(700, 400, 'A', 20); island(900, 400, 'B', 20, 7); island(1100, 400, 'H', 16);
  fill([990, 800, 1012, 822], [214, 60, 48]);
  stand([2000, 400, 2090, 470], '32'); stand([2200, 400, 2290, 470], '45'); stand([2000, 700, 2140, 800], 'CPS26');
  return { x: 0, y: 0, width: W, height: H, data };
}

export function samplePicture(venue: VenuePackage): { bitmap: Bitmap; project: MapProject; png(scale?: number): Buffer } {
  const bitmap = draw(), page = (p: readonly number[]): [number, number] => [20 + ((398 - p[1]!) / 266) * 3260, 20 + ((118 - p[0]!) / 112) * 1392];
  const hall = venue.spaces.find((s) => s.id === 'h1')!.polygon, gate = venue.network.nodes[venue.network.portals['h1.a']!]!;
  const project: MapProject = {
    format: 'cmmap.project', schema: 1,
    event: { id: 'picture-demo', version: '1.0.0', name: { ja: '图片示例展', zh: '图片示例展（虚构）' }, sample: true, venue: { id: venue.id, minVersion: venue.version }, timezone: 'Asia/Shanghai', days: [{ id: 1, date: '2030-05-01', label: '第 1 天', weekday: '水' }], numbering: { pad: 2, splits: [], corporate: { prefix: '企业', digits: [2, 2], heads: ['CPA', 'CPS'] }, areas: { 壹: ['1', '1.1', '一'] } }, usage: [{ space: 'h1', use: 'circle' }], closedPortals: [], conditions: [], notes: [] },
    sources: [{ id: 'map', title: '虚构的配置图', url: 'https://example.com/', file: 'sample.png' }],
    frames: [{
      id: 'h1', title: '1.1 馆', source: 'map', pages: [], region: [0, 0, W, H], kind: 'circle', level: '0m', area: '壹', blocks: ['A', 'B', 'H'], spaces: [{ space: 'h1' }],
      control: [[398, 118], [132, 118], [398, 6], [132, 6]].map(([y, x]) => ({ page: page([x!, y!]), venue: [x!, y!] })),
      picture: { width: W, height: H, rows: [600, 350, 1200, 850], numbers: 'A 1-40, B 1-40, H 1-32', booths: [{ region: [1900, 350, 2400, 850], prefix: 'CPA', full: ['CPS'] }], expect: { desks: 112, corporate: 3 } },
      nav: { region: [hall.map(page)], clearance: 0.3, cell: 0.25, spur: 3, ignoreSmall: 1.5, open: 9 }, gates: [{ id: 'h1.a', at: page(gate) }],
    }],
  };
  return {
    bitmap, project,
    png(scale = 1) {
      const c = createCanvas(W, H), g = c.getContext('2d'), im = g.createImageData(W, H);
      im.data.set(bitmap.data); g.putImageData(im, 0, 0);
      if (scale === 1) return c.toBuffer('image/png');
      const o = createCanvas(Math.round(W * scale), Math.round(H * scale)), q = o.getContext('2d');
      q.imageSmoothingQuality = 'high'; q.drawImage(c, 0, 0, o.width, o.height);
      return o.toBuffer('image/png');
    },
  };
}
