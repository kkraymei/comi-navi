import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditEvent, validateEvent, type VenuePackage } from '@cmmap/core';
import { buildEvent, buildFrame, type BuiltFrame, type MapProject } from '@cmmap/mapkit';
import { LOCAL_DIR, RECIPE_DIR, VENUE_DIR } from '../paths.ts';
import { SourceReader } from '../pdf.ts';
import { findSource } from '../picture.ts';

const read = <T>(f: string) => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const necc = read<VenuePackage>(path.join(VENUE_DIR, 'necc-shanghai/necc-shanghai.venue.json')), cp33 = read<MapProject>(path.join(RECIPE_DIR, 'cp33.project.json'));

// 官方图片要自己保存；本机有时才验证
const shot = cp33.sources.every((s) => findSource(LOCAL_DIR, s.file, s.sha256));
describe.skipIf(!shot)('官方图片 → CP33 地图（只在本机）', () => {
  it('编号与位置的指纹不变，每个摊位都走得到', async () => {
    const r = new SourceReader(cp33, LOCAL_DIR), built: BuiltFrame[] = [];
    for (const f of cp33.frames) built.push(buildFrame(f, await r.frame(f)));
    const e = buildEvent(cp33, built, necc);
    expect([e.desks.no.length, e.corporate.length, e.blocks.length]).toEqual([10244, 222, 156]);
    expect(crypto.createHash('sha256').update(JSON.stringify([e.blocks.map((b) => [b.area, b.name]), e.desks, e.corporate.map((c) => [c.no, c.space, c.polygon])])).digest('hex')).toBe('254298a93916beed31531e02a1872842d8567879fe3dfdab5c381ff0788b4a93');
    expect(validateEvent(e, necc).filter((i) => i.level === 'error')).toEqual([]);
    const a = auditEvent(necc, e);
    expect([a.reachable, a.stepFree]).toEqual([a.total, a.total]);
  }, 120_000);
});
