import type { Frame } from '@cmmap/mapkit';
import type { PdfDoc } from '@cmmap/mapkit/pdf';

export { frameModel, openPdf, sha256, type PdfDoc } from '@cmmap/mapkit/pdf';
export const modelKey = (sha: string, f: Pick<Frame, 'pages'>): string => `${sha}|${f.pages.map((p) => `${p.page},${p.dx ?? 0},${p.dy ?? 0}`).join(';')}`;

/** 把图幅涉及的页面渲染到一张位图，作为画布底图 */
export async function renderPages(doc: PdfDoc, pages: Frame['pages'], scale: number): Promise<{ image: HTMLCanvasElement; scale: number; width: number; height: number }> {
  const ps = await Promise.all(pages.map(async (p) => ({ page: await doc.getPage(p.page), dx: p.dx ?? 0, dy: p.dy ?? 0 })));
  const sizes = ps.map((p) => p.page.getViewport({ scale: 1 }));
  const width = Math.max(...ps.map((p, i) => p.dx + sizes[i]!.width)), height = Math.max(...ps.map((p, i) => p.dy + sizes[i]!.height));
  // 画布过大时部分浏览器会静默失败
  const s = Math.min(scale, 8000 / Math.max(width, height), Math.sqrt(40e6 / (width * height)));
  const image = document.createElement('canvas');
  image.width = Math.ceil(width * s); image.height = Math.ceil(height * s);
  const g = image.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, image.width, image.height);
  for (const p of ps) {
    const vp = p.page.getViewport({ scale: s }), c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    await p.page.render({ canvas: c, viewport: vp }).promise;
    g.drawImage(c, p.dx * s, p.dy * s);
  }
  return { image, scale: s, width, height };
}
