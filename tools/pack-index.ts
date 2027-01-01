/** 数据包目录。命令行运行时写出 packs/index.json，App 的「检查更新」据此发现新地图。 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PackIndex, PackListing } from '@cmmap/core';
import { EVENT_DIR, RECIPE_DIR, ROOT, VENUE_DIR } from './paths.ts';

export const PACKS_DIR = path.join(ROOT, 'packs');
export const INDEX_FILE = path.join(PACKS_DIR, 'index.json');

/** @param flat 应用内置时所有包放在同一层 */
export function listPacks(flat = false): (PackListing & { path: string })[] {
  const walk = (d: string): string[] => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
  return [...walk(VENUE_DIR).filter((f) => f.endsWith('.venue.json')), ...walk(EVENT_DIR).filter((f) => f.endsWith('.event.json')), ...walk(RECIPE_DIR).filter((f) => f.endsWith('.project.json'))].sort().map((f) => {
    const buf = fs.readFileSync(f), x = JSON.parse(buf.toString('utf8')), type = f.endsWith('.venue.json') ? 'venue' as const : f.endsWith('.event.json') ? 'event' as const : 'recipe' as const, p = type === 'recipe' ? x.event : x;
    return {
      type, id: p.id, version: p.version, name: p.name.zh ?? p.name.ja, ...(p.name.en ? { nameEn: p.name.en as string } : {}), ...(type !== 'venue' ? { venue: p.venue.id as string } : {}), ...(type === 'recipe' && x.minApp && !flat ? { minApp: x.minApp as string } : {}),
      file: flat ? path.basename(f) : path.relative(PACKS_DIR, f).replaceAll('\\', '/'), size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), path: f,
    };
  });
}
export const indexJson = (packs: (PackListing & { path: string })[]): string =>
{
  const all = packs.map(({ path: _p, ...p }) => p), gated = all.filter((p) => p.minApp);
  return `${JSON.stringify({ format: 'cmmap.index', schema: 1, packs: all.filter((p) => !p.minApp), ...(gated.length ? { gated } : {}) } satisfies PackIndex, null, 1)}\n`;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packs = listPacks();
  fs.writeFileSync(INDEX_FILE, indexJson(packs));
  console.log(`packs/index.json：${packs.map((p) => `${p.id} ${p.version}`).join('，')}`);
}
