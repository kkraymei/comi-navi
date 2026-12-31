import type { Matrix } from './graph.ts';

/**
 * 巡回路线求解：带优先级、停留时间、到达时限和总时限的定向问题（orienteering with time windows）。
 * 先用多种构造得到初解，再做 2-opt / or-opt / 换位局部搜索与扰动。随机数固定种子，同样的输入得到同样的结果。
 */
export type PlanMode = 'balanced' | 'priority' | 'shortest';

/** 可参加的时段（当天秒数）。fixed：必须在开始前到，并留到结束 */
export interface PlanWindow { id: string; from: number; to: number; fixed?: boolean; /** 最晚到达 */ arriveBy?: number }

export interface PlanStop {
  id: string;
  /** 在矩阵中的序号 */
  index: number;
  priority: 1 | 2 | 3 | 4;
  staySec: number;
  /** 开始接待/最晚到达，当天零点起的秒数 */
  openAt?: number;
  deadline?: number;
  /** 有时段的活动：赶上其中一段即可，停留必须在时段内完成 */
  windows?: PlanWindow[];
  /** 必须先完成的站点（例如先领整理券）；不在本次规划里的忽略 */
  after?: string[];
}

/** 某一时段内有效的耗时矩阵；from 为当天秒数 */
export interface MatrixRegime {
  from: number;
  matrix: Matrix;
}

export interface PlanInput {
  stops: PlanStop[];
  regimes: MatrixRegime[];
  startIndex: number;
  endIndex: number | null;
  departAt: number;
  finishBy: number | null;
  mode: PlanMode;
  /** 求解时间上限（毫秒） */
  budgetMs?: number;
  /** 必须排在最前的站点（例如正在前往的一站） */
  pinnedFirst?: string | null;
}

export type SkipReason = 'unreachable' | 'deadline' | 'time-budget' | 'window' | 'prerequisite';

export interface PlannedStop {
  id: string;
  arriveAt: number;
  startAt: number;
  leaveAt: number;
  travelSec: number;
  travelMeters: number;
  /** 安排在哪一段 */
  window?: string;
}

export interface PlanResult {
  stops: PlannedStop[];
  skipped: { id: string; reason: SkipReason }[];
  finishAt: number;
  travelSec: number;
  travelMeters: number;
  /** 从最后一站到终点 */
  tail: { travelSec: number; travelMeters: number } | null;
  cost: number;
}

const DROP: Record<number, number> = { 1: 400_000, 2: 90_000, 3: 20_000, 4: 6_000 };
/** 优先级对「尽早到达」的权重（每秒） */
const EARLY: Record<PlanMode, Record<number, number>> = {
  shortest: { 1: 0, 2: 0, 3: 0, 4: 0 },
  balanced: { 1: 0.12, 2: 0.03, 3: 0, 4: 0 },
  priority: { 1: 1.2, 2: 0.3, 3: 0.05, 4: 0 },
};

/** 到达后最早能结束的一段；都赶不上或停留不足时为 null */
export function fitWindow(s: PlanStop, arrive: number): { start: number; leave: number; window?: string } | null {
  const ready = s.openAt !== undefined ? Math.max(arrive, s.openAt) : arrive;
  if (!s.windows) return { start: ready, leave: ready + s.staySec };
  let best: { start: number; leave: number; window: string } | null = null;
  for (const w of s.windows) {
    if (arrive > (w.arriveBy ?? Infinity) || (w.fixed && ready > w.from)) continue;
    const start = Math.max(ready, w.from), leave = w.fixed ? w.to : start + s.staySec;
    if (leave <= w.to && (!best || leave < best.leave)) best = { start, leave, window: w.id };
  }
  return best;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function solvePlan(input: PlanInput): PlanResult {
  const { regimes, startIndex, endIndex, departAt, finishBy, mode } = input;
  const base = regimes[0]!.matrix;
  const n = base.n;
  const early = EARLY[mode];
  const at = (t: number): Matrix => {
    let m = base;
    for (const r of regimes) if (r.from <= t) m = r.matrix; else break;
    return m;
  };

  // 任何时段都到不了的站点直接剔除，不参与搜索
  const unreachable: PlanStop[] = [];
  const stops: PlanStop[] = [];
  for (const s of input.stops) {
    const ok = regimes.some((r) => r.matrix.seconds[startIndex * n + s.index]! < Infinity)
      && (endIndex == null || regimes.some((r) => r.matrix.seconds[s.index * n + endIndex]! < Infinity));
    (ok ? stops : unreachable).push(s);
  }
  const N = stops.length;
  const pinned = input.pinnedFirst ? stops.findIndex((s) => s.id === input.pinnedFirst) : -1;

  const at0 = new Map(stops.map((s, i) => [s.id, i])), needs = stops.map((s) => (s.after ?? []).map((id) => at0.get(id)).filter((i): i is number => i !== undefined)), ordered = needs.some((x) => x.length);
  /** 按给定顺序模拟行走；赶不上的站点当场跳过。 */
  const simulate = (order: readonly number[], detail?: { stops: PlannedStop[]; skipped: { id: string; reason: SkipReason }[] }) => {
    let t = departAt, pos = startIndex, cost = 0, travel = 0, meters = 0;
    const done = ordered ? new Set<number>() : null;
    for (let i = 0; i < order.length; i++) {
      const s = stops[order[i]!]!;
      const m = at(t);
      const d = m.seconds[pos * n + s.index]!;
      if (d === Infinity) { cost += DROP[s.priority]!; detail?.skipped.push({ id: s.id, reason: 'unreachable' }); continue; }
      const arrive = t + d;
      if (s.deadline !== undefined && arrive > s.deadline) { cost += DROP[s.priority]!; detail?.skipped.push({ id: s.id, reason: 'deadline' }); continue; }
      if (done && needs[order[i]!]!.some((x) => !done.has(x))) { cost += DROP[s.priority]!; detail?.skipped.push({ id: s.id, reason: 'prerequisite' }); continue; }
      const fit = fitWindow(s, arrive);
      if (!fit) { cost += DROP[s.priority]!; detail?.skipped.push({ id: s.id, reason: 'window' }); continue; }
      const { start, leave } = fit;
      if (finishBy != null) {
        const back = endIndex == null ? 0 : at(leave).seconds[s.index * n + endIndex]!;
        if (leave + back > finishBy) { cost += DROP[s.priority]!; detail?.skipped.push({ id: s.id, reason: 'time-budget' }); continue; }
      }
      const dm = m.meters[pos * n + s.index]!;
      travel += d; meters += dm;
      cost += d + (start - arrive) * 0.6 + early[s.priority]! * (start - departAt);
      detail?.stops.push({ id: s.id, arriveAt: arrive, startAt: start, leaveAt: leave, travelSec: d, travelMeters: dm, ...(fit.window ? { window: fit.window } : {}) });
      done?.add(order[i]!);
      t = leave; pos = s.index;
    }
    let tail: PlanResult['tail'] = null;
    if (endIndex != null && pos !== endIndex) {
      const m = at(t);
      const d = m.seconds[pos * n + endIndex]!;
      if (d < Infinity) { tail = { travelSec: d, travelMeters: m.meters[pos * n + endIndex]! }; cost += d; t += d; travel += d; meters += tail.travelMeters; }
      else cost += 1e6;
    }
    return { cost, t, travel, meters, tail };
  };
  const costOf = (o: readonly number[]) => simulate(o).cost;

  const nearest = (weight: number): number[] => {
    const left = new Set(stops.keys());
    const out: number[] = [];
    let pos = startIndex, t = departAt;
    if (pinned >= 0) { out.push(pinned); left.delete(pinned); pos = stops[pinned]!.index; }
    while (left.size) {
      let best = -1, bc = Infinity;
      for (const i of left) {
        const s = stops[i]!;
        let c = at(t).seconds[pos * n + s.index]!;
        if (c === Infinity) c = 1e7;
        c = c * (1 + weight * (s.priority - 1)) + (s.deadline !== undefined ? Math.max(0, s.deadline - t) * 0.02 : 0) + (s.windows ? Math.max(0, Math.min(...s.windows.map((w) => (w.to > t ? w.from : t + 1e6))) - t) : 0);
        if (c < bc) { bc = c; best = i; }
      }
      const s = stops[best]!;
      const d = at(t).seconds[pos * n + s.index]!;
      if (d < Infinity) t = fitWindow(s, t + d)?.leave ?? t + d;
      pos = s.index;
      left.delete(best); out.push(best);
    }
    return out;
  };

  const insertion = (): number[] => {
    const rank = [...stops.keys()].filter((i) => i !== pinned).sort((a, b) => stops[a]!.priority - stops[b]!.priority || (stops[a]!.deadline ?? 1e9) - (stops[b]!.deadline ?? 1e9) || a - b);
    const out: number[] = pinned >= 0 ? [pinned] : [];
    for (const i of rank) {
      let bestAt = out.length, bc = Infinity;
      for (let k = lo; k <= out.length; k++) {
        out.splice(k, 0, i);
        const c = costOf(out);
        out.splice(k, 1);
        if (c < bc) { bc = c; bestAt = k; }
      }
      out.splice(bestAt, 0, i);
    }
    return out;
  };

  const lo = pinned >= 0 ? 1 : 0;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const until = now() + (input.budgetMs ?? 600);

  const improve = (order: number[]): number => {
    let cur = costOf(order);
    let better = true;
    while (better && now() < until) {
      better = false;
      // or-opt：把长度 1–3 的片段（可反向）移到别处
      for (let len = 1; len <= 3 && now() < until; len++) {
        for (let i = lo; i + len <= order.length; i++) {
          const seg = order.slice(i, i + len);
          const rest = [...order.slice(0, i), ...order.slice(i + len)];
          let bestK = -1, bestRev = false, bc = cur - 1e-6;
          for (let k = lo; k <= rest.length; k++) {
            for (const rev of len > 1 ? [false, true] : [false]) {
              if (k === i && !rev) continue;
              const s = rev ? [...seg].reverse() : seg;
              const c = costOf([...rest.slice(0, k), ...s, ...rest.slice(k)]);
              if (c < bc) { bc = c; bestK = k; bestRev = rev; }
            }
          }
          if (bestK >= 0) {
            const s = bestRev ? [...seg].reverse() : seg;
            const next = [...rest.slice(0, bestK), ...s, ...rest.slice(bestK)];
            for (let q = 0; q < next.length; q++) order[q] = next[q]!;
            cur = bc; better = true;
          }
        }
      }
      // 2-opt：反转区间。路网有单向段，整段重新评估
      for (let i = lo; i < order.length - 1 && now() < until; i++) {
        for (let j = i + 1; j < order.length; j++) {
          reverse(order, i, j);
          const c = costOf(order);
          if (c < cur - 1e-6) { cur = c; better = true; } else reverse(order, i, j);
        }
      }
    }
    return cur;
  };

  let best: number[] = [], bestCost = Infinity;
  if (N) {
    const seeds = [nearest(0), nearest(0.6)];
    if (N <= 80) seeds.push(insertion());
    for (const o of seeds) {
      const c = improve(o);
      if (c < bestCost) { bestCost = c; best = o.slice(); }
    }
    // 双桥扰动 + 局部搜索。迭代次数固定，时间只作保险，保证结果可复现
    const rand = rng(N * 7919 + 13);
    const rounds = N < 5 ? 0 : N <= 25 ? 30 : N <= 60 ? 10 : 3;
    for (let r = 0; r < rounds && now() < until; r++) {
      const o = best.slice();
      const m = o.length - lo;
      const cuts = [1, 2, 3].map(() => lo + 1 + Math.floor(rand() * (m - 1))).sort((a, b) => a - b);
      const next = [...o.slice(0, cuts[0]), ...o.slice(cuts[1], cuts[2]), ...o.slice(cuts[0], cuts[1]), ...o.slice(cuts[2])];
      const c = improve(next);
      if (c < bestCost - 1e-6) { bestCost = c; best = next; }
    }
  }

  const detail = { stops: [] as PlannedStop[], skipped: [] as { id: string; reason: SkipReason }[] };
  const r = simulate(best, detail);
  return {
    stops: detail.stops,
    skipped: [...unreachable.map((s) => ({ id: s.id, reason: 'unreachable' as const })), ...detail.skipped],
    finishAt: r.t, travelSec: r.travel, travelMeters: r.meters, tail: r.tail, cost: r.cost,
  };
}

function reverse(a: number[], i: number, j: number): void {
  while (i < j) { const t = a[i]!; a[i++] = a[j]!; a[j--] = t; }
}
