import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { MIN_SCALE, pictureScale, type Bitmap, type Frame } from '@cmmap/mapkit';

/** 手机存下来的图片文件名不固定：按名字找不到时，在目录里按指纹找 */
export function findSource(dir: string, file: string, sha256?: string): string | null {
  const direct = path.join(dir, file);
  if (fs.existsSync(direct)) return direct;
  if (!sha256 || !fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const f = path.join(e.parentPath, e.name);
    if (e.isFile() && /\.(jpe?g|png|webp)$/i.test(e.name) && crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === sha256) return f;
  }
  return null;
}
const images = new Map<string, Promise<Image>>();
/** 取出一个图幅的像素，缩放到规则记录的大小 */
export async function readBitmap(file: string, f: Frame): Promise<Bitmap> {
  let p = images.get(file);
  if (!p) images.set(file, (p = loadImage(file)));
  const img = await p, s = pictureScale(f.picture!, img.width, img.height);
  if (s === null || 1 / s < MIN_SCALE) throw new Error(`${path.basename(file)}：${img.width}×${img.height}，与规则要求的 ${f.picture!.width}×${f.picture!.height} 对不上`);
  const [x0, y0, x1, y1] = f.region.map(Math.round) as [number, number, number, number], w = x1 - x0, h = y1 - y0, g = createCanvas(w, h).getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, x0 / s, y0 / s, w / s, h / s, 0, 0, w, h);
  return { x: x0, y: y0, width: w, height: h, data: g.getImageData(0, 0, w, h).data };
}
