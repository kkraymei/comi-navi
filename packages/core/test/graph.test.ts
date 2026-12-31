import { describe, expect, it } from 'vitest';
import { auditEvent, buildGuidance, defaultRouteOptions, NavGraph, pathPolylines, type Anchor, type RouteOptions, type Vec2 } from '../src/index.ts';
import { demo, graph, index, random, tinyVenue, venue } from './fixtures.ts';

const o = (p: Partial<RouteOptions> = {}): RouteOptions => ({ ...defaultRouteOptions(), crowd: 1, ...p });
const g = NavGraph.build(tinyVenue());
const at = (l: string, p: Vec2) => g.snap(l, p)!;
const levels = (a: Anchor, b: Anchor, opt: RouteOptions, t?: number) => g.route(a, b, opt, t);

describe('寻路', () => {
  it('单向边只能顺着走', () => {
    const a = at('1F', [0, 5]), b = at('1F', [0, 35]);
    expect(levels(a, b, o())!.meters).toBeCloseTo(30, 3);
    // 反方向要绕方环一圈
    expect(levels(b, a, o())!.meters).toBeGreaterThan(120);
  });
  it('条件路段默认不走，启用且在开放时段内才走', () => {
    const a = at('1F', [40, 1]), b = at('1F', [1, 40]);
    const off = levels(a, b, o({ pace: 0.3 }), 12 * 60)!, on = levels(a, b, o({ pace: 0.3, conditions: { gate: true } }), 12 * 60 + 30)!, late = levels(a, b, o({ pace: 0.3, conditions: { gate: true } }), 15 * 60)!;
    expect(on.meters).toBeLessThan(off.meters);
    expect(late.meters).toBeCloseTo(off.meters, 6);
  });
  it('无台阶模式改走电梯', () => {
    const a = at('1F', [1, 40]), b = at('2F', [1, 40]);
    const stairs = levels(a, b, o())!, lift = levels(a, b, o({ stepFree: true }))!;
    expect(stairs.segments.some((s) => s.kind === 'stairs')).toBe(true);
    expect(lift.segments.some((s) => s.kind === 'elevator')).toBe(true);
    expect(lift.segments.some((s) => s.kind === 'stairs')).toBe(false);
  });
  it('标记不通后绕开；全部不通时返回 null', () => {
    const a = at('1F', [5, 0]), b = at('1F', [35, 0]);
    const direct = levels(a, b, o())!;
    const blocked = new Set([g.snap('1F', [20, 0])!.edge]);
    const far = at('1F', [40, 20]);
    expect(direct.meters).toBeCloseTo(30, 3);
    expect(levels(at('1F', [40, 1]), far, o({ blocked }))).not.toBeNull();
    const island = NavGraph.build(tinyVenue({ edges: [[0, 1, 1, 0], [2, 3, 1, 0]], conditions: {} }));
    expect(island.route(island.snap('1F', [5, 0])!, island.snap('1F', [5, 40])!, o())).toBeNull();
  });
  it('同一条边上的两点直接连接', () => {
    const p = levels(at('1F', [10, 0]), at('1F', [30, 0]), o())!;
    expect(p.meters).toBeCloseTo(20, 6);
    expect(pathPolylines(p)[0]!.points).toHaveLength(2);
  });
});

describe('最短路正确性', () => {
  it('随机图上与 Floyd–Warshall 结果一致', () => {
    const r = random(7);
    for (let round = 0; round < 12; round++) {
      const n = 14, nodes = Array.from({ length: n }, () => [Math.round(r() * 100), Math.round(r() * 100), 0] as [number, number, number]);
      const edges: [number, number, number, number][] = [];
      for (let i = 1; i < n; i++) edges.push([Math.floor(r() * i), i, 1, 0]);
      for (let k = 0; k < 14; k++) { const a = Math.floor(r() * n), b = Math.floor(r() * n); if (a !== b) edges.push([a, b, 1, r() < 0.4 ? 1 : 0]); }
      const h = NavGraph.build(tinyVenue({ nodes, edges, conditions: {} }));
      const D = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : Infinity)));
      for (let e = 0; e < h.edgeCount; e++) { const a = h.ea[e]!, b = h.eb[e]!; D[a]![b] = Math.min(D[a]![b]!, h.cost(e, true, o())); D[b]![a] = Math.min(D[b]![a]!, h.cost(e, false, o())); }
      for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) D[i]![j] = Math.min(D[i]![j]!, D[i]![k]! + D[k]![j]!);
      const anchorOf = (v: number): Anchor => { const e = [...h.ea.keys()].find((x) => h.ea[x] === v || h.eb[x] === v)!; return { ...h.snap('1F', h.nodePoint(v))!, edge: e, t: h.ea[e] === v ? 0 : 1 }; };
      const anchors = [...Array(n).keys()].map(anchorOf), m = h.matrix(anchors, o());
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) expect(m.seconds[i * n + j], `${i}→${j}`).toBeCloseTo(D[i]![j]!, 5);
    }
  });
  it('示例展会：矩阵与逐条寻路一致，且满足三角不等式', () => {
    const r = random(3), booths = Array.from({ length: 12 }, () => index.booths[Math.floor(r() * index.booths.length)]!);
    const anchors = booths.map((b) => graph.snap(b.level, b.access)!), n = anchors.length, opt = defaultRouteOptions();
    const m = graph.matrix(anchors, opt, 12 * 60), s = (i: number, j: number) => m.seconds[i * n + j]!;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      expect(graph.route(anchors[i]!, anchors[j]!, opt, 12 * 60)!.seconds).toBeCloseTo(s(i, j), 4);
      for (let k = 0; k < n; k++) expect(s(i, j)).toBeLessThanOrEqual(s(i, k) + s(k, j) + 1e-4);
    }
  });
});

describe('示例展会 路网', () => {
  it('从正门可达每个摊位并能返回，全程可避开台阶', () => {
    const a = auditEvent(venue, demo);
    expect(a.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect([a.reachable, a.stepFree]).toEqual([a.total, a.total]);
  });
  it('步行距离合理：不短于直线，馆内不离谱绕路', () => {
    const r = random(11), same = index.booths.filter((b) => b.space === 'e1');
    for (let k = 0; k < 200; k++) {
      const a = same[Math.floor(r() * same.length)]!, b = same[Math.floor(r() * same.length)]!;
      const p = graph.route(graph.snap(a.level, a.access)!, graph.snap(b.level, b.access)!, defaultRouteOptions())!;
      const d = Math.hypot(a.access[0] - b.access[0], a.access[1] - b.access[1]);
      expect(p.meters).toBeGreaterThanOrEqual(d - 1.5);
      expect(p.meters).toBeLessThan(d * 1.5 + 40);
    }
  });
  it('指引忽略通道错位，不重复同一地标', () => {
    const seg = (from: Vec2, to: Vec2) => ({ from, to, level: '1F', toLevel: '1F', kind: 'aisle' as const, meters: Math.hypot(to[0] - from[0], to[1] - from[1]), seconds: 1, edge: 0 });
    const path = { meters: 63, seconds: 60, segments: [seg([0, 0], [30, 0]), seg([30, 0], [30, 3]), seg([30, 3], [60, 3]), seg([60, 3], [60, 30])] };
    const steps = buildGuidance(path as never, { levelName: (l) => l, levelOrdinal: () => 0, destination: 'X', landmark: () => '柱子' });
    expect(steps.map((s) => s.kind)).toEqual(['start', 'left', 'arrive']);
    expect(steps[0]!.text).toContain('柱子');
    expect(steps[1]!.text).not.toContain('柱子');
  });
  it('西→东走官方单向动线，换层与到达都有文字指引', () => {
    const w = index.get('西ぬ-10')!, e = index.get('東シ-20')!;
    const p = graph.route(graph.snap(w.booth.level, w.booth.access)!, graph.snap(e.booth.level, e.booth.access)!, defaultRouteOptions(), 12 * 60)!;
    const steps = buildGuidance(p, { levelName: (l) => l, levelOrdinal: (l) => venue.levels.find((x) => x.id === l)!.ordinal, destination: e.code });
    expect(steps[0]!.kind).toBe('start');
    expect(steps.at(-1)).toMatchObject({ kind: 'arrive' });
    expect(steps.some((s) => s.kind === 'up' || s.kind === 'down')).toBe(true);
    expect(steps.reduce((x, s) => x + s.meters, 0)).toBeGreaterThan(p.meters * 0.6);
  });
});
