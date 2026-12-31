/**
 * OCR 辅助定位的扩展点。
 * 识别结果只是一段文字，交给 calibrateByBooths 从中找出摊位编号并剔除离群值，因此任何识别引擎都能接入。
 * 内置实现使用浏览器自带的 TextDetector（目前仅部分 Android Chrome 提供）；没有时界面引导用户使用
 * 系统相机的取字功能（iOS 实况文本、Google Lens）后粘贴。
 */
export interface OcrProvider {
  id: string;
  label: string;
  available(): Promise<boolean>;
  recognize(image: ImageBitmap): Promise<string>;
}

interface TextDetectorLike { detect(i: ImageBitmap): Promise<{ rawValue: string }[]> }
const native: OcrProvider = {
  id: 'text-detector', label: '系统文字识别',
  available: async () => 'TextDetector' in globalThis,
  recognize: async (image) => {
    const D = (globalThis as unknown as { TextDetector: new () => TextDetectorLike }).TextDetector;
    return (await new D().detect(image)).map((x) => x.rawValue).join('\n');
  },
};

const providers: OcrProvider[] = [native];
/** 注册其它识别引擎（例如离线 WASM OCR），后注册的优先 */
export const registerOcrProvider = (p: OcrProvider): void => { providers.unshift(p); };
export async function ocrProvider(): Promise<OcrProvider | null> {
  for (const p of providers) if (await p.available().catch(() => false)) return p;
  return null;
}
