import { describe, expect, it } from 'vitest';
import { defaultRouteOptions, solvePlan, type Matrix, type PlanInput, type PlanStop } from '../src/index.ts';
import { graph, index, random } from './fixtures.ts';

const matrix = (d: number[][]): Matrix => { const n = d.length, f = Float64Array.from(d.flat()); return { n, seconds: f, meters: f.slice() } as Matrix; };
/** 0 号是起点；不对称的随机点阵 */
const field = (n: number, seed: number) => {
  const r = random(seed), p = Array.from({ length: n }, () => [r() * 600, r() * 600] as const);
  return p.map((a) => p.map((b) => (a === b ? 0 : Math.hypot(a[0] - b[0], a[1] - b[1]) * (1 + (a[0] > b[0] ? 0.2 : 0)))));
};
const stops = (n: number, f: (i: number) => Partial<PlanStop> = () => ({})): PlanStop[] => Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, index: i + 1, priority: 2, staySec: 60, ...f(i + 1) }));
const base = (d: number[][], s: PlanStop[], p: Partial<PlanInput> = {}): PlanInput => ({ stops: s, regimes: [{ from: 0, matrix: matrix(d) }], startIndex: 0, endIndex: null, departAt: 36_000, finishBy: null, mode: 'shortest', budgetMs: 4000, ...p });

/** Held–Karp：不回起点的最短哈密顿路 */
function exact(d: number[][]): number {
  const n = d.length - 1, size = 1 << n, best = Array.from({ length: size }, () => new Float64Array(n).fill(Infinity));
  for (let i = 0; i < n; i++) best[1 << i]![i] = d[0]![i + 1]!;
  for (let s = 1; s < size; s++) for (let i = 0; i < n; i++) { const c = best[s]![i]!; if (c === Infinity) continue; for (let j = 0; j < n; j++) if (!(s & (1 << j))) { const t = s | (1 << j); best[t]![j] = Math.min(best[t]![j]!, c + d[i + 1]![j + 1]!); } }
  return Math.min(...best[size - 1]!);
}

describe('路线求解', () => {
  it('30 组 11 站随机算例：平均不超过最优解 0.5%，最差不超过 4%', () => {
    let sum = 0, worst = 0;
    for (let k = 0; k < 30; k++) { const d = field(12, 100 + k), got = solvePlan(base(d, stops(11))), gap = got.travelSec / exact(d) - 1; expect(got.stops).toHaveLength(11); sum += gap; worst = Math.max(worst, gap); }
    expect(sum / 30).toBeLessThan(0.005);
    expect(worst).toBeLessThan(0.04);
  });
  it('同样输入得到同样结果', () => {
    const d = field(26, 5), s = stops(25);
    expect(solvePlan(base(d, s)).stops.map((x) => x.id)).toEqual(solvePlan(base(d, s)).stops.map((x) => x.id));
  });
  it('赶得上的截止时间一定遵守，赶不上的说明原因', () => {
    const d = field(9, 21), s = stops(8, (i) => (i === 5 ? { deadline: 36_000 + d[0]![5]! + 5, priority: 1 } : i === 7 ? { deadline: 36_010 } : {}));
    const r = solvePlan(base(d, s));
    expect(r.stops[0]!.id).toBe('s5');
    expect(r.skipped).toEqual([{ id: 's7', reason: 'deadline' }]);
    for (const x of r.stops) { const q = s.find((y) => y.id === x.id)!; if (q.deadline) expect(x.arriveAt).toBeLessThanOrEqual(q.deadline); }
  });
  it('总时间不够时先舍弃低优先级，并预留到终点的时间', () => {
    const d = field(13, 33), s = stops(12, (i) => ({ priority: (i <= 3 ? 1 : i <= 6 ? 2 : 4) as 1 }));
    const r = solvePlan(base(d, s, { mode: 'balanced', endIndex: 0, finishBy: 36_000 + 1900 }));
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(r.skipped.every((x) => x.reason === 'time-budget')).toBe(true);
    expect(['s1', 's2', 's3'].every((id) => r.stops.some((x) => x.id === id))).toBe(true);
    expect(r.finishAt).toBeLessThanOrEqual(36_000 + 1900 + 1e-6);
  });
  it('优先级模式让必去的更早到达', () => {
    const d = field(16, 44), s = stops(15, (i) => ({ priority: (i % 5 === 0 ? 1 : 3) as 1 }));
    const mean = (mode: PlanInput['mode']) => { const r = solvePlan(base(d, s, { mode })); const t = r.stops.filter((x) => Number(x.id.slice(1)) % 5 === 0).map((x) => x.arriveAt); return t.reduce((a, b) => a + b, 0) / t.length; };
    expect(mean('priority')).toBeLessThan(mean('shortest'));
  });
  it('未开放的摊位等到开放，正在前往的一站保持在最前', () => {
    const d = field(6, 55);
    const r = solvePlan(base(d, stops(5, (i) => (i === 2 ? { openAt: 40_000 } : {})), { pinnedFirst: 's4' }));
    expect(r.stops[0]!.id).toBe('s4');
    expect(r.stops.find((x) => x.id === 's2')!.startAt).toBeGreaterThanOrEqual(40_000);
  });
  it('走不到的站点单独列出；空清单不出错', () => {
    const d = field(5, 66); for (let i = 0; i < 5; i++) if (i !== 3) { d[i]![3] = Infinity; }
    const r = solvePlan(base(d, stops(4)));
    expect(r.skipped).toEqual([{ id: 's3', reason: 'unreachable' }]);
    expect(solvePlan(base(d, [])).stops).toEqual([]);
  });
  it('分时段通行：捷径开放后才使用', () => {
    const slow = [[0, 900, 900], [900, 0, 900], [900, 900, 0]], fast = [[0, 900, 900], [900, 0, 60], [900, 60, 0]];
    const r = solvePlan(base(slow, stops(2), { regimes: [{ from: 0, matrix: matrix(slow) }, { from: 36_900, matrix: matrix(fast) }] }));
    expect(r.stops[1]!.travelSec).toBe(60);
  });
  it('示例展会 上 60 站在 2 秒内完成', () => {
    const r = random(9), pick = Array.from({ length: 60 }, () => index.booths[Math.floor(r() * index.booths.length)]!);
    const anchors = [index.get('東シ-01')!.booth, ...pick].map((b) => graph.snap(b.level, b.access)!);
    const t = performance.now(), m = graph.matrix(anchors, defaultRouteOptions(), 660);
    const res = solvePlan({ stops: stops(60), regimes: [{ from: 0, matrix: m }], startIndex: 0, endIndex: null, departAt: 39_600, finishBy: null, mode: 'balanced', budgetMs: 1200 });
    expect(res.stops).toHaveLength(60);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});
