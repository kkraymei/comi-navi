import { describe, expect, it } from 'vitest';
import { buildGuidance, defaultRouteOptions, validateEvent, validateVenue, type Poi } from '../src/index.ts';
import { demo, graph, venue } from './fixtures.ts';

const pois = [...venue.pois, ...demo.pois], poi = (id: string) => pois.find((p) => p.id === id)!;
const stations = venue.pois.filter((p) => p.kind === 'station'), lots = venue.parking!, access = demo.access!;
const snap = (p: Poi) => graph.snap(p.level, p.at, 80)!;
const route = (a: Poi, b: Poi, stepFree = false) => graph.route(snap(a), snap(b), { ...defaultRouteOptions(), stepFree, ...(stepFree ? { conditions: { elevator: true } } : {}) });

describe('从车站到会场入口', () => {
  it('两个入口都登记了位置，推荐车站是国际展示场站', () => {
    expect(access.entrances.map((e) => poi(e.poi).kind)).toEqual(['entrance', 'entrance']);
    expect(poi(access.recommended!).name).toContain('国際展示場駅');
    // 西南入口在 2F 入口广场，东入口在东 7 馆外的地面
    expect(access.entrances.map((e) => poi(e.poi).level)).toEqual(['2F', '1F']);
  });
  it('每个车站都能走到每个入口，距离合理', () => {
    expect(stations.length).toBe(10);
    for (const s of stations) for (const e of access.entrances) {
      const to = poi(e.poi), p = route(s, to), d = Math.hypot(s.at[0] - to.at[0], s.at[1] - to.at[1]);
      expect(p, `${s.name} → ${e.name}`).not.toBeNull();
      expect(p!.meters, `${s.name} → ${e.name}`).toBeGreaterThan(d * 0.8);
      expect(p!.meters, `${s.name} → ${e.name}`).toBeLessThan(d * 1.5 + 100);
    }
  });
  it('主要车站有无台阶路线', () => {
    for (const s of ['v5', 'v6', 'v7']) for (const e of access.entrances) {
      const p = route(poi(s), poi(e.poi), true);
      expect(p, `${s} → ${e.name}`).not.toBeNull();
      expect(p!.segments.some((x) => x.kind === 'stairs' || x.kind === 'escalator')).toBe(false);
    }
  });
  it('指引步骤精简，过马路的提示紧跟在所在的那一步后面', () => {
    const steps = buildGuidance(route(poi('v6'), poi(access.entrances[1]!.poi))!, { levelName: (l) => l, levelOrdinal: () => 0, destination: '东入口' });
    expect(steps.length).toBeLessThan(18);
    const at = steps.flatMap((s, i) => (s.kind === 'crossing' ? [i] : []));
    expect(at.length).toBe(2);
    for (const i of at) {
      const [a, b, c] = [steps[i - 1]!, steps[i]!, steps[i + 1]!];
      expect(Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1])).toBeLessThan(a.meters + 15);
      expect(Math.hypot(c.at[0] - b.at[0], c.at[1] - b.at[1])).toBeLessThan(a.meters + 15);
    }
  });
});

describe('公共停车场', () => {
  it('位置在取景框内，都能走到两个入口，不含展会期间包场的场馆停车场', () => {
    const [[x0, y0], [x1, y1]] = venue.bounds;
    expect(lots.length).toBeGreaterThan(5);
    expect(new Set([...lots, ...pois].map((x) => x.id)).size).toBe(lots.length + pois.length);
    for (const p of lots) {
      expect(p.at[0] > x0 && p.at[0] < x1 && p.at[1] > y0 && p.at[1] < y1, p.name).toBe(true);
      for (const e of access.entrances) expect(route({ ...p, kind: 'parking' }, poi(e.poi)), `${p.name} → ${e.name}`).not.toBeNull();
      expect(p.name).not.toMatch(/会議棟|東棟|南棟|有明東臨時|東雲臨時/);
    }
  });
  it('校验能发现错误的引用；没有这些字段的旧数据包仍然有效', () => {
    const codes = (x: { code: string; level: string }[]) => x.filter((i) => i.level === 'error').map((i) => i.code);
    expect(codes(validateVenue({ ...venue, parking: [{ ...lots[0]!, level: '9F' }] }))).toEqual(['parking']);
    expect(codes(validateEvent({ ...demo, access: { entrances: [{ poi: 'none', name: 'x' }] } }, venue))).toEqual(['access-poi']);
    const { parking: _p, ...v } = venue, { access: _a, i18n: _i, ...e } = demo;
    expect([...codes(validateVenue(v)), ...codes(validateEvent(e, v))]).toEqual([]);
  });
});
