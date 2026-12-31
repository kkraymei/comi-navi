import type { Path, PathSegment } from './graph.ts';
import { pathPolylines } from './graph.ts';
import { angleOf, dist, normDeg, polylineLength, projectToSegment } from './geo.ts';
import { tn, tr } from './i18n.ts';
import type { LevelId, Vec2 } from './types.ts';

export type StepKind = 'start' | 'left' | 'right' | 'slight-left' | 'slight-right' | 'back' | 'up' | 'down' | 'crossing' | 'arrive';

export interface GuidanceStep {
  kind: StepKind;
  text: string;
  /** 本步之后要走的距离 */
  meters: number;
  at: Vec2;
  level: LevelId;
}

export interface GuidanceContext {
  levelName(id: LevelId): string;
  levelOrdinal(id: LevelId): number;
  /** 某处可作地标的名称，如「東シ 块」「东2 馆口」 */
  landmark?(level: LevelId, p: Vec2): string | null;
  destination: string;
}

/** Douglas–Peucker 折线化简，去掉路网骨架上的细碎抖动 */
export function simplify(pts: readonly Vec2[], tol: number): Vec2[] {
  if (pts.length < 3) return pts.slice();
  const a = pts[0]!, b = pts[pts.length - 1]!;
  let far = 0, idx = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = projectToSegment(pts[i]!, a, b).dist;
    if (d > far) { far = d; idx = i; }
  }
  if (far <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

/** 去掉「右拐两步又左拐回来」的小错位：短边两侧方向相同时合并为一条直线 */
function dejog(pts: Vec2[], short = 4): Vec2[] {
  const out = pts.slice();
  for (let i = 2; i < out.length - 1; i++) {
    const [a, b, c, d] = [out[i - 2]!, out[i - 1]!, out[i]!, out[i + 1]!];
    if (dist(b, c) < short && Math.abs(normDeg(angleOf(a, b) - angleOf(c, d))) < 25) { out.splice(i - 1, 2, [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2]); i = Math.max(1, i - 2); }
  }
  return out;
}

/** 室外的路宽，几米的弯折不值得单独说一步；馆内通道窄，每个转弯都要说 */
function outline(points: Vec2[], outdoor: boolean[]): Vec2[] {
  const out: Vec2[] = [points[0]!];
  for (let i = 0; i < outdoor.length;) {
    let j = i;
    while (j < outdoor.length && outdoor[j] === outdoor[i]) j++;
    const run = points.slice(i, j + 1);
    out.push(...(outdoor[i] ? dejog(simplify(run, 6), 14) : dejog(simplify(run, 1.6))).slice(1));
    i = j;
  }
  return out;
}

const m = (x: number) => (x < 10 ? tr('{0} 米', [Math.max(1, Math.round(x))]) : tr('{0} 米', [Math.round(x / 5) * 5]));

export function buildGuidance(path: Path, ctx: GuidanceContext): GuidanceStep[] {
  const steps: GuidanceStep[] = [];
  const parts = pathPolylines(path);
  let heading: number | null = null;
  // 相邻两步在同一地标旁时只说一次
  let said: string | null = null;
  const near = (level: LevelId, p: Vec2) => {
    const l = ctx.landmark?.(level, p) ?? null, repeat = l === said;
    said = l;
    return l && !repeat ? tr('，在{0}旁', [l]) : '';
  };
  const kinds = new Map<string, { kind: string; name?: string }>();
  for (const s of path.segments) if (s.level !== s.toLevel) kinds.set(`${s.from[0]},${s.from[1]},${s.level}`, { kind: s.kind, ...(s.name ? { name: s.name } : {}) });

  let seg = 0;
  for (const part of parts) {
    const mine = path.segments.slice(seg, seg += part.points.length - 1);
    if (part.level !== part.toLevel) {
      const first = part.points[0]!;
      const info = kinds.get(`${first[0]},${first[1]},${part.level}`);
      const up = ctx.levelOrdinal(part.toLevel) > ctx.levelOrdinal(part.level);
      const how = info?.kind === 'escalator' ? tr('乘扶梯') : info?.kind === 'elevator' ? tr('乘电梯') : info?.kind === 'ramp' ? tr('沿坡道') : tr('走楼梯');
      const label = info?.name ? tr('（{0}）', [tn(info.name)]) : '';
      const last = steps[steps.length - 1];
      const text = tr('{0}{1}到 {2}{3}', [how, up ? tr('上') : tr('下'), ctx.levelName(part.toLevel), label]);
      if (last && last.text === text && last.meters === 0) continue;
      steps.push({ kind: up ? 'up' : 'down', text, meters: 0, at: first, level: part.level });
      heading = null;
      continue;
    }
    const pts = outline(part.points, mine.map((s) => s.kind === 'outdoor' || s.kind === 'crossing')), first = steps.length;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const len = dist(a, b);
      if (len < 0.3) continue;
      const h = angleOf(a, b);
      if (heading === null) {
        steps.push({ kind: 'start', text: steps.length ? tr('继续前行{0}', [near(part.level, a)]) : tr('出发{0}', [near(part.level, a)]), meters: len, at: a, level: part.level });
      } else {
        const turn = normDeg(h - heading);
        const abs = Math.abs(turn);
        if (abs < 30) {
          steps[steps.length - 1]!.meters += len;
        } else {
          const left = turn > 0;
          const kind: StepKind = abs > 150 ? 'back' : abs < 55 ? (left ? 'slight-left' : 'slight-right') : left ? 'left' : 'right';
          const verb = kind === 'back' ? tr('掉头') : kind === 'slight-left' ? tr('靠左前方') : kind === 'slight-right' ? tr('靠右前方') : left ? tr('左转') : tr('右转');
          steps.push({ kind, text: `${verb}${near(part.level, a)}`, meters: len, at: a, level: part.level });
        }
      }
      heading = h;
    }
    // 每一步对应原折线上的起点，人行横道插到它所在的那一步后面；同一步里的几处只说一次
    let from = 0;
    const starts = steps.slice(first).map((s) => { for (let i = from; i < part.points.length; i++) if (dist(part.points[i]!, s.at) < dist(part.points[from]!, s.at)) from = i; return from; });
    const cross = new Map<number, PathSegment>();
    mine.forEach((s, i) => { const k = starts.findLastIndex((x) => x <= i); if (s.kind === 'crossing' && k >= 0 && !cross.has(k)) cross.set(k, s); });
    for (const [k, s] of [...cross].reverse()) steps.splice(first + k + 1, 0, { kind: 'crossing', text: s.name ? tr('通过{0}', [tn(s.name)]) : tr('过人行横道，注意车辆'), meters: 0, at: s.from, level: part.level });
  }
  for (const s of steps) if (s.meters > 0) s.text += tr('，直行 {0}', [m(s.meters)]);
  const end = path.segments[path.segments.length - 1];
  steps.push({ kind: 'arrive', text: tr('到达 {0}', [ctx.destination]), meters: 0, at: end?.to ?? [0, 0], level: end?.toLevel ?? parts[0]?.level ?? '' });
  return steps;
}

/** 当前位置到路径的最近距离与剩余长度，用于偏航判断 */
export function progressOnPath(path: Path, level: LevelId, p: Vec2): { off: number; remaining: number } {
  const lines = pathPolylines(path);
  let off = Infinity, remaining = path.meters, passed = 0;
  for (const l of lines) {
    for (let i = 1; i < l.points.length; i++) {
      const a = l.points[i - 1]!, b = l.points[i]!;
      const len = dist(a, b);
      if (l.level === level) {
        const q = projectToSegment(p, a, b);
        if (q.dist < off) { off = q.dist; remaining = Math.max(0, polylineTotal(lines) - passed - len * q.t); }
      }
      passed += len;
    }
  }
  return { off, remaining };
}
const polylineTotal = (ls: { points: Vec2[] }[]) => ls.reduce((s, l) => s + polylineLength(l.points), 0);
