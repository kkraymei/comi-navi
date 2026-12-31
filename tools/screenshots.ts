/**
 * 用虚构的示例展会重新生成文档截图：跑一遍端到端流程取图，再转成 docs/images/*.webp。
 *   npm run build && npm run screenshots
 *   node tools/screenshots.ts <已有截图目录>   只转换
 * 截图不含任何真实展会的图面；示例工程的配置图也是自制的。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ROOT } from './paths.ts';

/** 文档用名 → 端到端截图名 */
const NAMES: Record<string, string> = {
  map: 'map', booth: 'booth', kana: 'kana', list: 'list', plan: 'plan', nav: 'navigate', access: 'access-map', entrance: 'access', floor: 'map-3d', stack: 'map-stack', english: 'english',
  generate: 'generate', pending: 'pending', 'editor-booths': 'editor-booths', 'editor-network': 'editor-network',
};
const given = process.argv[2], dir = given ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cmmap-shots-')), out = path.join(ROOT, 'docs/images');
if (!given) {
  const runs = ['navi', 'pdf', 'editor'].map((suite) => new Promise<void>((ok, no) => spawn(process.execPath, [path.join(ROOT, 'tools/e2e.ts'), '--only', suite, '--shots', dir], { stdio: 'inherit' }).on('exit', (c) => (c ? no(new Error(`${suite} 流程没有通过，截图未更新`)) : ok()))));
  await Promise.all(runs);
}
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge' }), page = await browser.newPage();
for (const [name, from] of Object.entries(NAMES)) {
  const png = fs.readFileSync(path.join(dir, `${from}.png`)).toString('base64');
  const webp = await page.evaluate(async ([src, width]) => {
    const img = new Image(); img.src = `data:image/png;base64,${src}`; await img.decode();
    const k = Math.min(1, Number(width) / img.width), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.86).split(',')[1]!;
  }, [png, name.startsWith('editor') ? 1440 : 585] as const);
  fs.writeFileSync(path.join(out, `${name}.webp`), Buffer.from(webp, 'base64'));
}
await browser.close();
if (!given) fs.rmSync(dir, { recursive: true, force: true });
console.log(`已更新 ${Object.keys(NAMES).length} 张截图`);
