/**
 * 下载地图工程引用的官方 PDF 到 .sources/（只在本机使用，不随软件分发），并核对 sha256。
 *   node tools/fetch-sources.ts [工程文件]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MapProject } from '@cmmap/mapkit';
import { findSource } from './picture.ts';
import { LOCAL_DIR, RECIPE_DIR } from './paths.ts';

const file = path.resolve(process.argv[2] ?? path.join(RECIPE_DIR, 'c109.project.json'));
const project = JSON.parse(fs.readFileSync(file, 'utf8')) as MapProject;
const dir = LOCAL_DIR;
fs.mkdirSync(dir, { recursive: true });
let bad = 0;
for (const s of project.sources) {
  // 图片所在的页面不提供固定的下载地址，要自己打开页面保存
  if (!/\.pdf$/i.test(s.file)) { const f = findSource(dir, s.file, s.sha256); console.log(f ? `${s.title}：已在 ${path.relative(dir, f)}` : `${s.title}：请打开 ${s.url} 自行保存原图，放进 ${dir}`); if (!f) bad++; continue; }
  const to = path.join(dir, s.file);
  if (!fs.existsSync(to)) {
    if (!s.url) { console.log(`${s.file}：缺少，且工程里没有下载地址`); bad++; continue; }
    console.log(`下载 ${s.url}`);
    const res = await fetch(s.url, { signal: AbortSignal.timeout(300_000) });
    if (!res.ok) { console.log(`  失败：HTTP ${res.status}`); bad++; continue; }
    fs.writeFileSync(to, new Uint8Array(await res.arrayBuffer()));
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(to)).digest('hex');
  if (s.sha256 && s.sha256 !== hash) { console.log(`${s.file}：内容与工程记录的版本不同（官方可能更新了图面），请在编辑器中复核\n  记录 ${s.sha256}\n  实际 ${hash}`); bad++; }
  else console.log(`${s.file}：一致`);
}
process.exit(bad ? 1 : 0);
