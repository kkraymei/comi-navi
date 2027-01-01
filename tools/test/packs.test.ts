import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditEvent, defaultRouteOptions, EventIndex, NavGraph, parsePackIndex, pointInPolygon, validateEvent, validateVenue, type EventPackage, type VenuePackage } from '@cmmap/core';
import { buildEvent, buildFrame, suggestBlocks, type BuiltFrame, type MapProject } from '@cmmap/mapkit';
import { INDEX_FILE, indexJson, listPacks } from '../pack-index.ts';
import { EVENT_DIR, LOCAL_DIR, RECIPE_DIR, ROOT, VENUE_DIR } from '../paths.ts';
import { SourceReader } from '../pdf.ts';

const read = <T>(f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const venue = read<VenuePackage>(path.join(VENUE_DIR, 'tokyo-big-sight/tokyo-big-sight.venue.json'));
const demo = read<MapProject>(path.join(EVENT_DIR, 'demo/demo.project.json')), c109 = read<MapProject>(path.join(RECIPE_DIR, 'c109.project.json'));
const necc = read<VenuePackage>(path.join(VENUE_DIR, 'necc-shanghai/necc-shanghai.venue.json')), cp33 = read<MapProject>(path.join(RECIPE_DIR, 'cp33.project.json'));

async function generate(project: MapProject, dir: string): Promise<EventPackage> {
  const r = new SourceReader(project, dir), built: BuiltFrame[] = [];
  for (const f of project.frames) {
    const model = await r.frame(f);
    built.push(buildFrame(f, model));
    if (!('data' in model) && f.kind === 'circle') expect([...suggestBlocks(model, f.region)].sort(), f.title).toEqual([...f.blocks!].sort());
  }
  await r.close();
  return buildEvent(project, built, venue);
}

it('数据包目录与文件一致', () => expect(fs.readFileSync(INDEX_FILE, 'utf8')).toBe(indexJson(listPacks())));

describe('示例展会', () => {
  it('由自制的 PDF 重新生成，结果与仓库中的数据包逐字节一致；块名能自动识别', async () => {
    const pdf = fs.readFileSync(path.join(EVENT_DIR, 'demo/demo.pdf'));
    expect(crypto.createHash('sha256').update(pdf).digest('hex')).toBe(demo.sources[0]!.sha256);
    expect(JSON.stringify(await generate(demo, path.join(EVENT_DIR, 'demo')))).toBe(fs.readFileSync(path.join(EVENT_DIR, 'demo/demo.event.json'), 'utf8'));
  }, 60_000);
});

describe('分发边界', () => {
  // 未提交的新文件也要查
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && fs.existsSync(path.join(ROOT, f)));
  it('仓库里的 PDF 只有自制的示例，带摊位的展会地图只有虚构展会', () => {
    expect(files.filter((f) => /\.pdf$/i.test(f))).toEqual(['packs/events/demo/demo.pdf']);
    const events = files.filter((f) => f.endsWith('.event.json'));
    expect(events).toContain('packs/events/demo/demo.event.json');
    for (const f of events) {
      const e = read<EventPackage>(path.join(ROOT, f));
      if (e.sample) continue;
      // 真实展会只收日期、入场口与用馆这些事实，不收图面上的任何东西
      expect([e.desks.no.length, e.blocks.length, e.corporate.length, e.structures.length, e.zones.length], f).toEqual([0, 0, 0, 0, 0]);
      expect(e.sources.length, f).toBeGreaterThan(0);
      for (const x of e.sources) expect(x.url, f).toMatch(/^https:/);
    }
  });
  it('布局规则只有解析参数：没有图片、逐桌坐标、企业摊位或描出的轮廓', () => {
    const recipes = files.filter((f) => f.startsWith('packs/recipes/') && f.endsWith('.json'));
    expect(recipes.length).toBeGreaterThan(0);
    for (const f of recipes) {
      const text = fs.readFileSync(path.join(ROOT, f), 'utf8'), p = JSON.parse(text) as MapProject & Record<string, unknown>;
      expect(text).not.toMatch(/data:|base64|%PDF/);
      for (const k of ['desks', 'corporate', 'structures']) expect(p[k], k).toBeUndefined();
      for (const x of p.frames) if (x.picture) {
        // 图片型：只有去哪里认、编号从几到几、官方公布的总数
        expect(Object.keys(x.picture).sort().filter((k) => !['width', 'height', 'rows', 'numbers', 'booths', 'expect'].includes(k)), x.title).toEqual([]);
        expect(x.picture.booths?.length ?? 0, x.title).toBeLessThanOrEqual(3);
        expect(p.minApp, '0.5.0 及以前不认得图片型规则').toBe('0.5.1');
      }
      for (const x of p.frames) {
        expect(x.nav.region.flat().length, `${x.title} 的可走区域不应照图描绘，改用 nav.floor`).toBeLessThanOrEqual(8);
        expect((x.edits?.addCells?.length ?? 0) + (x.edits?.addCorporate?.length ?? 0) + (x.edits?.network?.nodes.length ?? 0), x.title).toBe(0);
      }
    }
  });
  it('仓库里没有官方图片：能当作来源的图一张也不收', () => {
    const shas = new Set([c109, cp33].flatMap((p) => p.sources.map((s) => s.sha256)));
    for (const f of files.filter((f) => /\.(jpe?g|png|webp|gif|bmp|pdf)$/i.test(f))) expect(shas.has(crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex')), f).toBe(false);
  });
  it('图片型规则不让旧版 App 看到', () => {
    const json = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) as { packs: { id: string }[]; gated: { id: string; minApp: string }[] };
    expect(json.packs.some((p) => p.id === 'cp33')).toBe(false);
    expect(json.gated.map((p) => [p.id, p.minApp])).toEqual([['cp33', '0.5.1']]);
    expect(parsePackIndex(json, '0.5.0').some((p) => p.id === 'cp33')).toBe(false);
    expect(parsePackIndex(json, '0.5.1').some((p) => p.id === 'cp33')).toBe(true);
  });
  it('图片型展会没有地图时也能打开，编号能写能读', () => {
    const e = buildEvent(cp33, [], necc);
    expect(validateEvent(e, necc).filter((i) => i.level === 'error')).toEqual([]);
    for (const x of e.access!.entrances) expect(necc.pois.some((p) => p.id === x.poi), x.poi).toBe(true);
    const en = cp33.event.i18n!.en!;
    for (const t of [...e.access!.entrances.flatMap((x) => [x.name, x.note ?? '']), e.access!.note!, ...e.days.map((d) => d.label), ...cp33.sources.map((x) => x.title)]) if (/[^\x00-\x7f]/.test(t)) expect(en[t] ? null : t).toBeNull();
  });
  it('只有布局规则、还没有地图的展会也能打开', () => {
    const e = buildEvent(c109, [], venue);
    expect(validateEvent(e, venue).filter((i) => i.level === 'error')).toEqual([]);
    expect([e.desks.no.length, e.corporate.length, e.days.length, new EventIndex(e).booths.length]).toEqual([0, 0, 3, 0]);
  });
});

describe('没有平面图、只标到馆的展会', () => {
  const load = (id: string) => { const project = read<MapProject>(path.join(EVENT_DIR, id, `${id}.project.json`)), v = read<VenuePackage>(path.join(VENUE_DIR, project.event.venue.id, `${project.event.venue.id}.venue.json`)); return { project, venue: v, event: read<EventPackage>(path.join(EVENT_DIR, id, `${id}.event.json`)) }; };
  it.each(['firefly40', 'bw2026'])('%s：由工程重新生成结果一致；从每个入场口都能走到每个馆再走回来，无台阶也行', (id) => {
    const { project, venue: v, event } = load(id), g = NavGraph.build(v, event);
    expect(JSON.stringify(buildEvent(project, [], v))).toBe(JSON.stringify(event));
    expect(validateEvent(event, v)).toEqual([]);
    const gates = event.access!.entrances.map((x) => v.pois.find((p) => p.id === x.poi)!);
    expect(gates.length).toBeGreaterThan(2);
    for (const h of event.numbering.halls!) for (const p of gates) for (const stepFree of [false, true]) {
      const o = { ...defaultRouteOptions(), stepFree, conditions: { elevator: stepFree } }, a = g.snap(p.level, p.at, 5)!, b = g.snap(h.level, h.access, 1)!;
      expect(pointInPolygon(h.at, v.spaces.find((x) => x.id === h.space)!.polygon)).toBe(true);
      expect(g.route(a, b, o) && g.route(b, a, o), `${p.name} → ${h.space} stepFree=${stepFree}`).toBeTruthy();
    }
  });
  it.each(['poly-pwtc', 'necc-shanghai'])('%s：内陆场馆整圆都是陆地；每个车站都能走到入口；名称都有英文', (id) => {
    const v = read<VenuePackage>(path.join(VENUE_DIR, id, `${id}.venue.json`)), g = NavGraph.build(v), { center, radius } = v.extent!;
    expect(validateVenue(v)).toEqual([]);
    for (let a = 0; a < 6; a++) expect(v.basemap.some((b) => b.kind === 'land' && pointInPolygon([center[0] + Math.cos(a) * (radius - 5), center[1] + Math.sin(a) * (radius - 5)], b.points))).toBe(true);
    const gate = v.pois.find((p) => p.kind === 'entrance')!, stations = v.pois.filter((p) => p.kind === 'station');
    expect(stations.length).toBeGreaterThan(2);
    for (const s of stations) { const p = g.route(g.snap(s.level, s.at, 200)!, g.snap(gate.level, gate.at, 5)!, defaultRouteOptions()); expect(p, s.name).toBeTruthy(); expect(p!.meters, s.name).toBeLessThan(4 * Math.hypot(s.at[0] - gate.at[0], s.at[1] - gate.at[1]) + 100); }
    // 设施与停车场：离路不超过 App 的吸附距离，走得到入口；说明也有英文
    const fixed = v.pois.filter((p) => /^(toilet|info|aid|locker|food|atm)$/.test(p.kind));
    expect(fixed.some((p) => p.kind === 'toilet')).toBe(true);
    expect(v.parking!.length).toBeGreaterThan(4);
    const e = read<EventPackage>(path.join(EVENT_DIR, id === 'poly-pwtc' ? 'firefly40' : 'bw2026', `${id === 'poly-pwtc' ? 'firefly40' : 'bw2026'}.event.json`)), full = NavGraph.build(v, e);
    for (const p of [...fixed, ...v.parking!]) { const from = full.snap(p.level, p.at, 80); expect(from && full.route(from, full.snap(gate.level, gate.at, 5)!, defaultRouteOptions()), `${p.name} ${p.level}`).toBeTruthy(); }
    for (const n of [v.parkingNote!, ...[...fixed, ...v.parking!].map((x) => x.note ?? ''), ...v.parking!.map((x) => x.name)]) expect(/[^\x00-\x7f]/.test(n) && !v.i18n!.en![n] ? n : null).toBeNull();
    for (const n of [...v.spaces, ...v.pois].map((x) => x.name)) expect(/[^\x00-\x7f]/.test(n) && !v.i18n!.en![n] ? n : null).toBeNull();
    // 地面层在最前，App 以它为默认楼层
    expect(v.levels[0]!.elevation).toBe(0);
  });
});

// 官方 PDF 不随仓库分发；本机有（npm run pack:fetch）时才验证完整流水线
const ready = c109.sources.every((s) => fs.existsSync(path.join(LOCAL_DIR, s.file)));
describe.skipIf(!ready)('官方 PDF → C109 地图（只在本机）', () => {
  it('编号、桌位与企业摊位的指纹不变，每个摊位都走得到', async () => {
    const e = await generate(c109, LOCAL_DIR);
    expect([e.desks.no.length, e.corporate.length, e.blocks.length]).toEqual([5607, 127, 114]);
    expect(crypto.createHash('sha256').update(JSON.stringify([e.blocks, e.desks, e.corporate.map((c) => [c.no, c.space, c.polygon])])).digest('hex')).toBe('7bcce4cf8bcf509dfa81d78aa5b744c3d6027841382a2726f0882ce1d9142825');
    expect(validateEvent(e, venue).filter((i) => i.level === 'error')).toEqual([]);
    const a = auditEvent(venue, e);
    expect([a.reachable, a.stepFree]).toEqual([a.total, a.total]);
  }, 60_000);
});
