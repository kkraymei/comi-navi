import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditEvent, EventIndex, validateEvent, type EventPackage, type VenuePackage } from '@cmmap/core';
import { buildEvent, buildFrame, suggestBlocks, type BuiltFrame, type MapProject } from '@cmmap/mapkit';
import { INDEX_FILE, indexJson, listPacks } from '../pack-index.ts';
import { EVENT_DIR, LOCAL_DIR, RECIPE_DIR, ROOT, VENUE_DIR } from '../paths.ts';
import { SourceReader } from '../pdf.ts';

const read = <T>(f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const venue = read<VenuePackage>(path.join(VENUE_DIR, 'tokyo-big-sight/tokyo-big-sight.venue.json'));
const demo = read<MapProject>(path.join(EVENT_DIR, 'demo/demo.project.json')), c109 = read<MapProject>(path.join(RECIPE_DIR, 'c109.project.json'));

async function generate(project: MapProject, dir: string): Promise<EventPackage> {
  const r = new SourceReader(project, dir), built: BuiltFrame[] = [];
  for (const f of project.frames) {
    const model = await r.frame(f);
    built.push(buildFrame(f, model));
    if (f.kind === 'circle') expect([...suggestBlocks(model, f.region)].sort(), f.title).toEqual([...f.blocks!].sort());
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
  it('仓库里的 PDF 只有自制的示例，展会地图只有虚构展会', () => {
    expect(files.filter((f) => /\.pdf$/i.test(f))).toEqual(['packs/events/demo/demo.pdf']);
    const events = files.filter((f) => f.endsWith('.event.json'));
    expect(events).toEqual(['packs/events/demo/demo.event.json']);
    for (const f of events) expect(read<EventPackage>(path.join(ROOT, f)).sample).toBe(true);
  });
  it('布局规则只有解析参数：没有图片、逐桌坐标、企业摊位或描出的轮廓', () => {
    const recipes = files.filter((f) => f.startsWith('packs/recipes/') && f.endsWith('.json'));
    expect(recipes.length).toBeGreaterThan(0);
    for (const f of recipes) {
      const text = fs.readFileSync(path.join(ROOT, f), 'utf8'), p = JSON.parse(text) as MapProject & Record<string, unknown>;
      expect(text).not.toMatch(/data:|base64|%PDF/);
      for (const k of ['desks', 'corporate', 'structures']) expect(p[k], k).toBeUndefined();
      for (const x of p.frames) {
        expect(x.nav.region.flat().length, `${x.title} 的可走区域不应照图描绘，改用 nav.floor`).toBeLessThanOrEqual(8);
        expect((x.edits?.addCells?.length ?? 0) + (x.edits?.addCorporate?.length ?? 0) + (x.edits?.network?.nodes.length ?? 0), x.title).toBe(0);
      }
    }
  });
  it('只有布局规则、还没有地图的展会也能打开', () => {
    const e = buildEvent(c109, [], venue);
    expect(validateEvent(e, venue).filter((i) => i.level === 'error')).toEqual([]);
    expect([e.desks.no.length, e.corporate.length, e.days.length, new EventIndex(e).booths.length]).toEqual([0, 0, 3, 0]);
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
