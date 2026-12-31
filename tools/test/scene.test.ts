import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultRouteOptions, EventIndex, NavGraph, pointInPolygon, type EventPackage, type VenuePackage } from '@cmmap/core';
import { buildMarks, buildMeshes, buildRoute, CUT, STRIDE } from '../../apps/navi/src/map/mesh.ts';
import { ROOT } from '../paths.ts';

const read = <T>(f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', f), 'utf8')) as T;
const venue = read<VenuePackage>('venues/tokyo-big-sight/tokyo-big-sight.venue.json'), event = read<EventPackage>('events/demo/demo.event.json');
const index = new EventIndex(event), graph = NavGraph.build(venue, event);

describe('立体模型', () => {
  const meshes = buildMeshes(venue, event, index);
  it('顶点坐标有效，索引不越界，规模适合手机', () => {
    let vertices = 0;
    for (const [name, m] of Object.entries(meshes)) {
      const { vertices: v, indices } = m.data(), f = new Float32Array(v);
      expect(m.count, name).toBeGreaterThan(0);
      expect(v.byteLength, name).toBe(m.count * STRIDE);
      let bad = 0, max = 0;
      for (let i = 0; i < m.count; i++) for (let k = 0; k < 4; k++) if (!Number.isFinite(f[i * 5 + k])) bad++;
      for (const i of indices) max = Math.max(max, i);
      expect(bad, name).toBe(0); expect(max, name).toBeLessThan(m.count);
      vertices += m.count;
    }
    expect(vertices * STRIDE).toBeLessThan(16 * 1024 * 1024);
  });
  it('每个展馆与每层楼都有外形，高度落在合理范围', () => {
    const parts = venue.model!, levels = new Map(venue.levels.map((l) => [l.id, l.elevation]));
    for (const s of venue.spaces.filter((x) => x.kind === 'hall')) {
      const c: [number, number] = [s.polygon.reduce((a, p) => a + p[0], 0) / s.polygon.length, s.polygon.reduce((a, p) => a + p[1], 0) / s.polygon.length];
      const over = parts.filter((p) => pointInPolygon(c, p.polygon) && p.z[1] > levels.get(s.level)! + CUT);
      expect(over.length, `${s.name} 上方没有墙或屋顶`).toBeGreaterThan(0);
    }
    for (const l of venue.levels) expect(parts.some((p) => p.level === l.id), l.id).toBe(true);
    for (const p of parts) { expect(p.z[1]).toBeGreaterThan(p.z[0]); expect(p.z[1]).toBeLessThan(70); }
  });
  it('标记与路线按楼层高度摆放', () => {
    const b = index.get('東シ-45b')!.booth, heights = (m: { count: number; data(): { vertices: ArrayBuffer } }) => { const v = m.data().vertices, f = new Float32Array(v); return Array.from({ length: m.count }, (_, i) => f[i * 5 + 2]!); };
    const mark = heights(buildMarks([{ polygon: index.splitPolygon(b, 'b'), z: 10, mat: 'p1' }]));
    expect(Math.min(...mark)).toBeGreaterThanOrEqual(10); expect(Math.max(...mark)).toBeLessThan(10 + CUT);
    const gate = venue.pois.find((p) => p.kind === 'entrance')!, elevation = (id: string) => venue.levels.find((l) => l.id === id)!.elevation;
    const p = graph.route(graph.snap(gate.level, gate.at)!, graph.snap(b.level, b.access)!, defaultRouteOptions())!, z = heights(buildRoute([{ path: p, active: true }], elevation));
    expect(Math.min(...z)).toBeLessThan(elevation('1F') + 3); expect(Math.max(...z)).toBeGreaterThan(elevation('2F'));
  });
});

describe('其他场馆的立体模型', () => {
  it.each(['poly-pwtc', 'necc-shanghai'])('%s：每个馆上方有屋顶或楼上的馆，每层都有外形，规模适合手机', (id) => {
    const v = read<VenuePackage>(`venues/${id}/${id}.venue.json`), e = read<EventPackage>(`events/${id === 'poly-pwtc' ? 'firefly40' : 'bw2026'}/${id === 'poly-pwtc' ? 'firefly40' : 'bw2026'}.event.json`), z = new Map(v.levels.map((l) => [l.id, l.elevation]));
    for (const s of v.spaces.filter((x) => x.kind === 'hall')) {
      const c: [number, number] = [s.polygon.reduce((a, p) => a + p[0], 0) / s.polygon.length, s.polygon.reduce((a, p) => a + p[1], 0) / s.polygon.length];
      expect(v.model!.some((p) => p.z[1] > z.get(s.level)! + CUT && pointInPolygon(c, p.polygon)), s.name).toBe(true);
    }
    for (const l of v.levels) expect(v.model!.some((p) => p.level === l.id), l.id).toBe(true);
    let bytes = 0;
    for (const m of Object.values(buildMeshes(v, e, new EventIndex(e)))) { const { vertices } = m.data(); bytes += vertices.byteLength; expect(new Float32Array(vertices.slice(0, 12)).every(Number.isFinite)).toBe(true); }
    expect(bytes).toBeLessThan(16 * 1024 * 1024);
  });
});

describe('周边交通', () => {
  const stations = venue.pois.filter((p) => p.kind === 'station'), gate = venue.pois.find((p) => p.kind === 'entrance')!;
  it('包含附近多个车站与巴士站', () => {
    expect(stations.length).toBeGreaterThanOrEqual(8);
    expect(venue.pois.filter((p) => p.kind === 'bus').length).toBeGreaterThan(20);
  });
  it.each(stations.map((s) => [s.name, s] as const))('%s 往返正门都有路，无台阶也能走', (_, s) => {
    for (const stepFree of [false, true]) {
      const o = { ...defaultRouteOptions(), stepFree, conditions: { elevator: stepFree } }, a = graph.snap(s.level, s.at, 200)!, b = graph.snap(gate.level, gate.at, 60)!;
      const go = graph.route(a, b, o), back = graph.route(b, a, o);
      expect(go && back, `stepFree=${stepFree}`).toBeTruthy();
      expect(go!.meters).toBeLessThan(3500);
    }
  });
});
