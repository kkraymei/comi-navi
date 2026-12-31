/**
 * 校验 packs/ 下全部数据包：格式、引用关系，以及「从正门能走到每一个摊位、也能走回来」。
 *   node tools/validate-packs.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  auditEvent, defaultRouteOptions, EventIndex, NavGraph, validateEvent, validateVenue,
  type Anchor, type EventPackage, type PackIssue, type Vec2, type VenuePackage,
} from '@cmmap/core';
import { INDEX_FILE, indexJson, listPacks } from './pack-index.ts';
import { EVENT_DIR, ROOT, VENUE_DIR } from './paths.ts';

const find = (dir: string, suffix: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? find(path.join(dir, d.name), suffix) : d.name.endsWith(suffix) ? [path.join(dir, d.name)] : []));
const read = <T>(f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
let errors = 0;
const report = (issues: PackIssue[]) => { for (const i of issues) { console.log(`  [${i.level}] ${i.message}`); if (i.level === 'error') errors++; } };
const fail = (message: string) => { console.log(`  [error] ${message}`); errors++; };

const venues = new Map<string, VenuePackage>();
for (const f of find(VENUE_DIR, '.venue.json')) {
  const v = read<VenuePackage>(f);
  console.log(`场馆包 ${path.relative(ROOT, f)}（${v.version}）`);
  report(validateVenue(v));
  venues.set(v.id, v);
}

for (const f of find(EVENT_DIR, '.event.json')) {
  const e = read<EventPackage>(f), v = venues.get(e.venue.id);
  console.log(`展会包 ${path.relative(ROOT, f)}（${e.version}）`);
  report(validateEvent(e, v));
  if (!v) { fail(`找不到场馆包 ${e.venue.id}`); continue; }
  const g = NavGraph.build(v, e), idx = new EventIndex(e);
  const entrance = v.pois.find((p) => p.kind === 'entrance');
  const from = entrance && g.snap(entrance.level, entrance.at);
  if (!from) { fail('场馆包没有可用的入口'); continue; }
  if (e.numbering.halls?.length && !idx.booths.length) {
    // 没有平面图的展会：每个入场口都要能走到每个馆，再走回来
    const o = { ...defaultRouteOptions(), stepFree: true, conditions: { elevator: true } };
    let ok = 0;
    for (const h of e.numbering.halls) for (const x of e.access?.entrances ?? []) {
      const p = v.pois.find((q) => q.id === x.poi), a = p && g.snap(p.level, p.at, 5), b = g.snap(h.level, h.access, 1);
      if (a && b && g.route(a, b, defaultRouteOptions()) && g.route(b, a, defaultRouteOptions()) && g.route(a, b, o)) ok++; else fail(`${x.name} 与 ${h.space} 之间走不通`);
    }
    console.log(`  没有摊位地图，编号标到 ${e.numbering.halls.length} 个馆；入场口与各馆之间 ${ok} 条路线可走`);
    continue;
  }
  const audit = auditEvent(v, e);
  report(audit.issues);
  console.log(`  从正门可达 ${audit.reachable}/${audit.total} 个摊位，无台阶可达 ${audit.stepFree}/${audit.total}`);
  const sample = (label: string, a: Anchor | null, b: Anchor | null, o = defaultRouteOptions()) => { if (!a || !b) return; const p = g.route(a, b, o, 13 * 60); console.log(`  ${label}：${p ? `${p.meters.toFixed(0)} m，${(p.seconds / 60).toFixed(1)} 分` : '无路线'}`); };
  const first = (space: string) => { const b = idx.booths.find((x) => x.space === space && !x.blocked); return b ? g.snap(b.level, b.access) : null; };
  const st = v.pois.find((p) => p.kind === 'station')!;
  sample(`${st.name} → 正门`, g.snap(st.level, st.at as Vec2), from);
  for (const s of e.spaces) sample(`正门 → ${s}`, from, first(s));
  sample('西1 → 东1（馆内绕行）', first('w1'), first('e1'));
  sample('西1 → 东1（室外横道开放）', first('w1'), first('e1'), { ...defaultRouteOptions(), conditions: { 'crosswalk-we': true } });
  sample('东1 → 西1', first('e1'), first('w1'));
}
if (!fs.existsSync(INDEX_FILE) || fs.readFileSync(INDEX_FILE, 'utf8') !== indexJson(listPacks())) fail('packs/index.json 不是最新的，请运行 npm run pack:index');
if (errors) { console.log(`\n共 ${errors} 个错误`); process.exit(1); }
console.log('\n全部数据包通过校验');
