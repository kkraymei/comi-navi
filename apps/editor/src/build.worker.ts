import { buildFrame, type BuiltFrame, type Frame, type PageModel } from '@cmmap/mapkit';

/** 解析与路网生成放在 Worker 里，编辑时界面不卡顿。页面模型只传一次。 */
export type BuildRequest = { type: 'model'; key: string; model: PageModel } | { type: 'build'; id: number; key: string; frame: Frame };
export type BuildReply = { id: number; ok: true; result: BuiltFrame; ms: number } | { id: number; ok: false; message: string };

const models = new Map<string, PageModel>();
self.onmessage = (e: MessageEvent<BuildRequest>) => {
  const m = e.data;
  if (m.type === 'model') { models.set(m.key, m.model); return; }
  const t = performance.now();
  try {
    const model = models.get(m.key);
    if (!model) throw new Error('页面尚未载入');
    const result = buildFrame(m.frame, model);
    self.postMessage({ id: m.id, ok: true, result: { ...result, raster: null }, ms: performance.now() - t } satisfies BuildReply);
  } catch (err) {
    self.postMessage({ id: m.id, ok: false, message: err instanceof Error ? err.message : String(err) } satisfies BuildReply);
  }
};
