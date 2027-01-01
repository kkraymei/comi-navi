import { buildFrame, type BuiltFrame, type Bitmap, type Frame, type PageModel } from '@cmmap/mapkit';

/** 图面解析与路网生成在 Worker 里进行，界面不卡顿 */
export type FrameReply = { ok: true; result: BuiltFrame } | { ok: false; message: string };
self.onmessage = (e: MessageEvent<{ frame: Frame; model: PageModel | Bitmap }>) => {
  let r: FrameReply;
  try { r = { ok: true, result: { ...buildFrame(e.data.frame, e.data.model), raster: null } }; } catch (err) { r = { ok: false, message: err instanceof Error ? err.message : String(err) }; }
  self.postMessage(r);
};
