/**
 * 生成 packages/mapkit/src/glyphs.ts：图片识别用的小字形。
 * 数字与字母取自 Roboto Bold，天干取自 Noto Sans SC Bold，都是开源字体；不取自任何展会的图。
 * 用法：node tools/glyphs.ts（需要本机装有这两款字体）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { ROOT } from './paths.ts';

const W = 8, H = 12, S = 20;
for (const f of ['Roboto', 'Noto Sans SC']) if (!GlobalFonts.has(f)) throw new Error(`本机没有 ${f}`);
/** tight：按墨迹外框取样；否则按字宽取样，「1」这类窄字保留两侧空白 */
function glyph(ch: string, font: string, tight: boolean, weight = 700): string {
  const c = createCanvas(600, 600), g = c.getContext('2d');
  g.font = `${weight} 300px "${font}"`;
  const ref = g.measureText('0');
  g.fillText(ch, 150, 400);
  const d = g.getImageData(0, 0, 600, 600).data, on = (x: number, y: number) => d[(y * 600 + x) * 4 + 3]!;
  let box = [150, 400 - ref.actualBoundingBoxAscent, 150 + g.measureText(ch).width, 400];
  if (tight) {
    box = [600, 600, 0, 0];
    for (let y = 0; y < 600; y++) for (let x = 0; x < 600; x++) if (on(x, y) > 127) box = [Math.min(box[0]!, x), Math.min(box[1]!, y), Math.max(box[2]!, x + 1), Math.max(box[3]!, y + 1)];
  }
  let out = '';
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let s = 0;
    for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) s += on(Math.floor(box[0]! + ((i + (a + 0.5) / S) / W) * (box[2]! - box[0]!)), Math.floor(box[1]! + ((j + (b + 0.5) / S) / H) * (box[3]! - box[1]!)));
    out += Math.round((s / S / S / 255) * 15).toString(16);
  }
  return out;
}
const set = (chars: string, font: string, tight: boolean, weight = 700) => `{\n${[...chars].map((c) => `  '${c}': '${glyph(c, font, tight, weight)}',`).join('\n')}\n}`;
fs.writeFileSync(path.join(ROOT, 'packages/mapkit/src/glyphs.ts'), `/** 由 tools/glyphs.ts 生成，不要手改。每个字形 ${W}×${H} 格，每格一位十六进制墨量。字体：Roboto（Apache-2.0）、Noto Sans SC（SIL OFL 1.1） */
export const GLYPH_W = ${W}, GLYPH_H = ${H};
/** 按字宽取样的数字 */
export const DIGITS: Readonly<Record<string, string>> = ${set('0123456789', 'Roboto', false)};
/** 按墨迹外框取样的数字 */
export const TIGHT_DIGITS: Readonly<Record<string, string>> = ${set('0123456789', 'Roboto', true)};
/** 同上，特粗 */
export const BLACK_DIGITS: Readonly<Record<string, string>> = ${set('0123456789', 'Noto Sans SC', true, 900)};
/** 按墨迹外框取样的字母与天干 */
export const LETTERS: Readonly<Record<string, string>> = ${set('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'Roboto', true).replace(/\n}$/, '')}
${set('甲乙丙丁戊己庚辛壬癸', 'Noto Sans SC', true).replace(/^{\n/, '')};
`);
