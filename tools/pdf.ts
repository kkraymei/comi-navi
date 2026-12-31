import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './paths.ts';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPage, mergePages, type Frame, type MapProject, type PageModel } from '@cmmap/mapkit';

export { ROOT } from './paths.ts';
const PDFJS = path.join(ROOT, 'node_modules/pdfjs-dist');

/** 按需打开工程引用的官方 PDF，并缓存解析结果 */
export class SourceReader {
  private readonly docs = new Map<string, Promise<pdfjs.PDFDocumentProxy>>();
  private readonly pages = new Map<string, Promise<PageModel>>();
  private readonly project: MapProject;
  private readonly dir: string;

  constructor(project: MapProject, dir: string) {
    this.project = project;
    this.dir = dir;
  }

  private page(source: string, page: number): Promise<PageModel> {
    const key = `${source}#${page}`;
    let p = this.pages.get(key);
    if (!p) {
      let doc = this.docs.get(source);
      if (!doc) {
        const file = path.join(this.dir, this.project.sources.find((s) => s.id === source)!.file);
        if (!fs.existsSync(file)) throw new Error(`缺少官方 PDF：${file}\n先运行 npm run pack:fetch`);
        doc = pdfjs.getDocument({
          data: new Uint8Array(fs.readFileSync(file)), cMapUrl: path.join(PDFJS, 'cmaps') + '/', cMapPacked: true,
          standardFontDataUrl: path.join(PDFJS, 'standard_fonts') + '/', verbosity: 0,
        }).promise;
        this.docs.set(source, doc);
      }
      p = doc.then(async (d) => extractPage(await d.getPage(page), pdfjs.OPS));
      this.pages.set(key, p);
    }
    return p;
  }

  async frame(f: Frame): Promise<PageModel> {
    return mergePages(await Promise.all(f.pages.map(async (p) => ({ model: await this.page(f.source, p.page), dx: p.dx ?? 0, dy: p.dy ?? 0 }))));
  }

  async close(): Promise<void> {
    for (const d of this.docs.values()) await (await d).loadingTask.destroy();
  }
}
