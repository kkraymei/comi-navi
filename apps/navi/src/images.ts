import { tr, newId } from '@cmmap/core';
import { putImage } from './db.ts';

const MAX = 1600;
/** 压缩后入库：最长边 1600 px，统一转 WebP（不支持时 JPEG），同时去掉照片里的定位等元数据 */
export async function storeImage(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error(tr('无法读取这张图片')); });
  const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const to = (type: string) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.84));
  const webp = await to('image/webp');
  const blob = webp?.type === 'image/webp' ? webp : await to('image/jpeg');
  if (!blob) throw new Error(tr('图片压缩失败'));
  const id = newId();
  await putImage({ id, blob, width: c.width, height: c.height, createdAt: Date.now() });
  return id;
}
