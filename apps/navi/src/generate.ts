import { tr, validateEvent, type EventPackage, type VenuePackage } from '@cmmap/core';
import { buildEvent, type BuiltFrame, type Frame, type MapProject, type PageModel } from '@cmmap/mapkit';
import { frameModel, openPdf, sha256, type PdfDoc } from '@cmmap/mapkit/pdf';
import type { FrameReply } from './frame.worker.ts';

/** 用户选的一份 PDF。exact = 与编写布局规则时所用的是同一版本 */
export interface PickedPdf { name: string; data: ArrayBuffer; exact: boolean }
export type Picked = Record<string, PickedPdf>;

/** 按指纹、再按文件名对上规则里的来源；指定了 source 时直接采用 */
export async function matchPdfs(project: MapProject, files: Iterable<File>, source?: string): Promise<{ picked: Picked; unknown: string[] }> {
  const picked: Picked = {}, unknown: string[] = [];
  for (const f of files) {
    const data = await f.arrayBuffer();
    if (new TextDecoder('latin1').decode(data.slice(0, 1024)).indexOf('%PDF-') < 0) throw new Error(tr('「{0}」不是 PDF 文件', [f.name]));
    const sha = await sha256(data), stem = (n: string) => n.replace(/(?:\s*\(\d+\))?\.pdf$/i, '').toLowerCase();
    const hit = project.sources.find((s) => s.sha256 === sha) ?? (source ? project.sources.find((s) => s.id === source) : project.sources.find((s) => stem(s.file) === stem(f.name)));
    if (hit) picked[hit.id] = { name: f.name, data, exact: hit.sha256 === sha }; else unknown.push(f.name);
  }
  return { picked, unknown };
}

export interface Generated { pack: EventPackage; warnings: string[]; errors: string[] }

/** 由布局规则与用户的 PDF 生成展会地图。缺少某份 PDF 时，对应的馆不会出现 */
export async function generate(project: MapProject, picked: Picked, venue: VenuePackage, onProgress: (done: number, total: number, title: string) => void): Promise<Generated> {
  const frames = project.frames.filter((f) => picked[f.source]), docs = new Map<string, PdfDoc>(), built: BuiltFrame[] = [], errors: string[] = [], warnings: string[] = [];
  const worker = new Worker(new URL('./frame.worker.ts', import.meta.url), { type: 'module' });
  const run = (frame: Frame, model: PageModel) => new Promise<FrameReply>((ok, no) => {
    worker.onmessage = (e: MessageEvent<FrameReply>) => ok(e.data);
    worker.onerror = (e) => no(new Error(e.message || tr('地图没有生成成功')));
    worker.postMessage({ frame, model });
  });
  try {
    for (const [i, f] of frames.entries()) {
      onProgress(i, frames.length, f.title);
      let doc = docs.get(f.source);
      if (!doc) {
        try { doc = await openPdf(picked[f.source]!.data); } catch (e) { console.error(e); throw new Error(/^(Password|InvalidPDF|Format)/.test((e as Error).name) ? tr('「{0}」无法读取，文件可能已损坏或设有密码', [picked[f.source]!.name]) : tr('这台设备无法读取 PDF。请更新系统 WebView 或浏览器后重试')); }
        docs.set(f.source, doc);
      }
      const r = await run(f, await frameModel(doc, f));
      if (!r.ok) { errors.push(`${f.title}：${r.message}`); continue; }
      built.push(r.result);
      for (const x of r.result.issues) (x.level === 'error' ? errors : warnings).push(x.message);
    }
  } finally {
    worker.terminate();
    for (const d of docs.values()) void d.loadingTask.destroy();
  }
  const pack = buildEvent(project, built, venue);
  for (const x of validateEvent(pack, venue)) (x.level === 'error' ? errors : warnings).push(x.message);
  if (!pack.desks.no.length && !pack.corporate.length) errors.push(tr('没有从 PDF 里读出任何摊位'));
  return { pack, warnings, errors };
}
