import { tr, validateEvent, type EventPackage, type VenuePackage } from '@cmmap/core';
import { buildEvent, imageSize, MIN_SCALE, pictureScale, type Bitmap, type BuiltFrame, type Frame, type MapProject, type PageModel } from '@cmmap/mapkit';
import { frameModel, openPdf, sha256, type PdfDoc } from '@cmmap/mapkit/pdf';
import { openPicture, type OpenPicture } from '@cmmap/mapkit/picture';
import type { FrameReply } from './frame.worker.ts';
import { pictureOf } from './packs.ts';

/** 用户选的一份官方图（PDF 或图片）。exact = 与编写布局规则时所用的是同一版本 */
export interface PickedFile { name: string; data: ArrayBuffer; exact: boolean }
export type Picked = Record<string, PickedFile>;

/** 按指纹、再按文件名（图片按长宽比）对上规则里的来源；指定了 source 时直接采用 */
export async function matchFiles(project: MapProject, files: Iterable<File>, source?: string): Promise<{ picked: Picked; unknown: string[] }> {
  const picked: Picked = {}, unknown: string[] = [], pdfs = project.sources.filter((s) => !pictureOf(project, s.id)), pics = project.sources.filter((s) => pictureOf(project, s.id));
  for (const f of files) {
    const data = await f.arrayBuffer(), size = imageSize(new Uint8Array(data)), isPdf = new TextDecoder('latin1').decode(data.slice(0, 1024)).includes('%PDF-');
    const want = project.sources.find((s) => s.id === source);
    if (!isPdf && !(size && pics.length)) throw new Error(want && pics.includes(want) || !pdfs.length ? tr('「{0}」不是能识别的图片，请选择 JPG、PNG 或 WebP', [f.name]) : tr('「{0}」不是 PDF 文件', [f.name]));
    const sha = await sha256(data), stem = (n: string) => n.replace(/(?:\s*\(\d+\))?\.\w+$/, '').toLowerCase(), pool = isPdf ? pdfs : pics, slot = want && pool.includes(want) ? want : undefined;
    let hit = pool.find((s) => s.sha256 === sha);
    if (!hit && isPdf) hit = slot ?? pool.find((s) => stem(s.file) === stem(f.name));
    if (!hit && !isPdf) {
      // 手机存下来的图片名字不固定，也可能被重新压缩过：长宽比一样才是同一张图
      const like = (slot ? [slot] : pool).map((s) => ({ s, k: pictureScale(pictureOf(project, s.id)!, size!.width, size!.height) })).find((x) => x.k !== null);
      if (like && 1 / like.k! < MIN_SCALE) { const p = pictureOf(project, like.s.id)!; throw new Error(tr('这张图只有 {0}×{1}，编号小到认不清。请保存原图（{2}×{3}），不要用缩略图或截图', [size!.width, size!.height, p.width, p.height])); }
      if (!like && (slot || pdfs.length === 0)) throw new Error(tr('「{0}」不是所需的那张图：长宽比不一样。请选择没有裁剪过的原图', [f.name]));
      hit = like?.s;
    }
    if (hit) picked[hit.id] = { name: f.name, data, exact: hit.sha256 === sha }; else unknown.push(f.name);
  }
  return { picked, unknown };
}

export interface Generated { pack: EventPackage; warnings: string[]; errors: string[]; /** 与官方公布的数量相比少认出多少个 */ missed: number }

/** 由布局规则与用户的官方图生成展会地图。缺少某一份时，对应的馆不会出现 */
export async function generate(project: MapProject, picked: Picked, venue: VenuePackage, onProgress: (done: number, total: number, title: string) => void): Promise<Generated> {
  const frames = project.frames.filter((f) => picked[f.source]), docs = new Map<string, PdfDoc>(), pics = new Map<string, OpenPicture>(), built: BuiltFrame[] = [], errors: string[] = [], warnings: string[] = [];
  // 认图片很费时间，几个馆同时进行；线程太多时手机内存吃不消
  const width = Math.min(frames.length, frames.some((f) => f.picture) ? Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) >> 1)) : 1);
  const workers = Array.from({ length: width }, () => new Worker(new URL('./frame.worker.ts', import.meta.url), { type: 'module' }));
  const run = (worker: Worker, frame: Frame, model: PageModel | Bitmap) => new Promise<FrameReply>((ok, no) => {
    worker.onmessage = (e: MessageEvent<FrameReply>) => ok(e.data);
    worker.onerror = (e) => no(new Error(e.message || tr('地图没有生成成功')));
    worker.postMessage({ frame, model }, 'data' in model ? [model.data.buffer] : []);
  });
  const load = async (f: Frame): Promise<PageModel | Bitmap> => {
    const p = picked[f.source]!;
    if (f.picture) {
      let pic = pics.get(f.source);
      try {
        if (!pic) pics.set(f.source, (pic = await openPicture(new Blob([p.data]), f.picture)));
        return pic.frame(f);
      } catch (e) { console.error(e); throw new Error(tr('「{0}」打不开。图片可能已损坏，或这台设备的内存不够，可以关掉其他应用再试', [p.name])); }
    }
    let doc = docs.get(f.source);
    if (!doc) {
      try { doc = await openPdf(p.data); } catch (e) { console.error(e); throw new Error(/^(Password|InvalidPDF|Format)/.test((e as Error).name) ? tr('「{0}」无法读取，文件可能已损坏或设有密码', [p.name]) : tr('这台设备无法读取 PDF。请更新系统 WebView 或浏览器后重试')); }
      docs.set(f.source, doc);
    }
    return frameModel(doc, f);
  };
  let missed = 0, expected = 0, next = 0, done = 0;
  const replies: FrameReply[] = [];
  try {
    await Promise.all(workers.map(async (worker) => {
      while (next < frames.length) {
        const i = next++, f = frames[i]!;
        onProgress(done, frames.length, f.title);
        replies[i] = await run(worker, f, await load(f));
        done++;
        if (next >= frames.length && done < frames.length) onProgress(done, frames.length, frames.find((_, k) => !replies[k])!.title);
      }
    }));
    for (const [i, f] of frames.entries()) {
      const r = replies[i]!;
      if (!r.ok) { errors.push(`${f.title}：${r.message}`); continue; }
      built.push(r.result);
      for (const x of r.result.issues) (x.level === 'error' ? errors : warnings).push(x.message);
      const { desks = 0, corporate = 0 } = f.picture?.expect ?? {};
      expected += desks + corporate;
      missed += Math.max(0, desks - r.result.desks.length) + Math.max(0, corporate - r.result.corporate.length);
    }
  } finally {
    next = frames.length;
    for (const w of workers) w.terminate();
    for (const d of docs.values()) void d.loadingTask.destroy();
    for (const p of pics.values()) p.close();
  }
  const pack = buildEvent(project, built, venue);
  for (const x of validateEvent(pack, venue)) (x.level === 'error' ? errors : warnings).push(x.message);
  if (!pack.desks.no.length && !pack.corporate.length) errors.push(tr('没有从图里读出任何摊位'));
  else if (missed > expected * 0.3) errors.push(tr('应有 {0} 个摊位，只认出 {1} 个。图片可能被压缩过，请换成原图', [expected, expected - missed]));
  const notes = [
    ...(missed ? [tr('图上有 {0} 个摊位没有认出来，地图上不会显示。', [missed])] : []),
    ...(frames.some((f) => f.picture && !picked[f.source]!.exact) ? [tr('所用图片与规则编写时的原图不是同一个文件，个别编号可能认错，请对照官方图确认。')] : []),
  ];
  if (notes.length) pack.quality = { ...pack.quality!, notes: [...notes, ...(pack.quality?.notes ?? [])] };
  return { pack, warnings, errors, missed };
}
