/**
 * 由地图工程生成展会包（全部自动，不需要打开编辑器）：
 *   node tools/build-event.ts <工程文件>
 * packs/recipes 里的工程引用官方 PDF，生成的地图写到 .sources/（不入库、不分发）；其它工程写在工程文件旁边。
 */
import fs from 'node:fs';
import path from 'node:path';
import { validateEvent, type VenuePackage } from '@cmmap/core';
import { buildEvent, buildFrame, type BuiltFrame, type MapProject } from '@cmmap/mapkit';
import { SourceReader } from './pdf.ts';
import { INDEX_FILE, indexJson, listPacks } from './pack-index.ts';
import { LOCAL_DIR, RECIPE_DIR, ROOT, VENUE_DIR } from './paths.ts';

const file = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? path.join(RECIPE_DIR, 'c109.project.json')), dir = path.dirname(file), local = dir === RECIPE_DIR;
const project = JSON.parse(fs.readFileSync(file, 'utf8')) as MapProject;
const venueId = project.event.venue.id;
const venue = JSON.parse(fs.readFileSync(path.join(VENUE_DIR, venueId, `${venueId}.venue.json`), 'utf8')) as VenuePackage;
const reader = new SourceReader(project, local ? LOCAL_DIR : dir);
const built: BuiltFrame[] = [];
let bad = false;
for (const f of project.frames) {
  const t = performance.now();
  const b = buildFrame(f, await reader.frame(f));
  built.push(b);
  console.log(`${f.title}：桌位 ${b.desks.length}，柱位/空位 ${b.desks.filter((d) => d.blocked).length}，企业 ${b.corporate.length}，路网 ${b.network.nodes.length}/${b.network.edges.length}，${Math.round(performance.now() - t)} ms`);
  for (const i of b.issues) { console.log(`  [${i.level}] ${i.message}${i.at ? ` @ ${i.at.map((v) => v.toFixed(1)).join(', ')}` : ''}`); bad ||= i.level === 'error'; }
}
await reader.close();
const pack = buildEvent(project, built, venue);
for (const i of validateEvent(pack, venue)) { console.log(`  [${i.level}] ${i.message}`); bad ||= i.level === 'error'; }
if (bad) { console.error('存在错误，未写出数据包'); process.exit(1); }
const out = path.join(local ? LOCAL_DIR : dir, `${pack.id}.event.json`);
fs.writeFileSync(out, JSON.stringify(pack));
console.log(`${path.relative(ROOT, out)}：${pack.desks.no.length} 桌（${pack.desks.no.length * 2} sp）、企业 ${pack.corporate.length}、块 ${pack.blocks.length}，${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
fs.writeFileSync(INDEX_FILE, indexJson(listPacks()));
