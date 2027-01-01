import type { PictureSpec } from './picture.ts';
import type { Frame } from './project.ts';
import type { Bitmap } from './rows.ts';

/** 在浏览器里取图片的像素。整张图只解码一次，按图幅一块一块取，免得手机内存不够 */
export interface OpenPicture { frame(f: Pick<Frame, 'region'>): Bitmap; close(): void }

export async function openPicture(data: Blob, spec: PictureSpec): Promise<OpenPicture> {
  const img = await createImageBitmap(data), k = img.width / spec.width;
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) { img.close(); throw new Error('canvas'); }
  return {
    frame({ region }) {
      const [x0, y0, x1, y1] = region.map(Math.round) as [number, number, number, number], w = x1 - x0, h = y1 - y0;
      canvas.width = w; canvas.height = h;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, x0 * k, y0 * k, w * k, h * k, 0, 0, w, h);
      return { x: x0, y: y0, width: w, height: h, data: g.getImageData(0, 0, w, h).data };
    },
    close() { img.close(); canvas.width = canvas.height = 0; },
  };
}
