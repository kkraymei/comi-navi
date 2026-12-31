import './compat.ts';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from './pdf-worker.ts?worker&url';
import { extractPage, type PageModel } from './page.ts';
import { mergePages, type Frame } from './project.ts';

/** 在浏览器里读 PDF（App 与编辑器共用）。文件只在本机内存中解析，不会发往任何地方。用 legacy 版本以兼容较旧的 WebView */
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type PdfDoc = pdfjs.PDFDocumentProxy;
/** 字符表与字体由页面读取再交给 Worker：旧 WebView 的 Worker 读不到安装包内的文件 */
export async function openPdf(data: ArrayBuffer): Promise<PdfDoc> {
  const base = new URL('./pdfjs/', document.baseURI).href;
  return pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/`, iccUrl: `${base}iccs/`, useWorkerFetch: false, verbosity: 0 }).promise;
}
export async function sha256(data: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const models = new WeakMap<PdfDoc, Map<number, Promise<PageModel>>>();
const pageModel = (doc: PdfDoc, page: number): Promise<PageModel> => {
  let m = models.get(doc);
  if (!m) models.set(doc, (m = new Map()));
  let p = m.get(page);
  if (!p) m.set(page, (p = doc.getPage(page).then((x) => extractPage(x, pdfjs.OPS))));
  return p;
};
export async function frameModel(doc: PdfDoc, f: Pick<Frame, 'pages'>): Promise<PageModel> {
  return mergePages(await Promise.all(f.pages.map(async (p) => ({ model: await pageModel(doc, p.page), dx: p.dx ?? 0, dy: p.dy ?? 0 }))));
}
