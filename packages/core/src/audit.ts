import { defaultRouteOptions, NavGraph, type Anchor, type RouteOptions } from './graph.ts';
import { EventIndex, type PackIssue } from './pack.ts';
import type { EventPackage, Vec2, VenuePackage } from './types.ts';

export interface AuditResult {
  issues: (PackIssue & { at?: Vec2; space?: string })[];
  total: number;
  /** 从正门可达的摊位数 */
  reachable: number;
  /** 启用电梯、避开楼梯扶梯时可达的摊位数 */
  stepFree: number;
}

/** 导航可靠性审计：到访点必须落在路网上；每个摊位都能从正门走到，每个馆都能走回正门。 */
export function auditEvent(venue: VenuePackage, event: EventPackage): AuditResult {
  const issues: AuditResult['issues'] = [];
  const g = NavGraph.build(venue, event), idx = new EventIndex(event);
  const entrance = venue.pois.find((p) => p.kind === 'entrance');
  const from = entrance && g.snap(entrance.level, entrance.at);
  if (!from) return { issues: [{ level: 'error', code: 'route', message: '场馆包没有可用的入口' }], total: 0, reachable: 0, stepFree: 0 };
  const anchors: { key: string; space: string; at: Vec2; a: Anchor }[] = [];
  for (const b of idx.booths) {
    if (b.blocked) continue;
    const a = g.snap(b.level, b.access, 2);
    if (!a || a.off > 0.3) issues.push({ level: 'error', code: 'access', message: `${b.key} 的到访点不在路网上（${a ? a.off.toFixed(2) : '>2'} m）`, at: b.center, space: b.space });
    else anchors.push({ key: b.key, space: b.space, at: b.center, a });
  }
  const check = (label: string, level: 'error' | 'warn', o: RouteOptions): number => {
    const out = g.reachable(from, o);
    const missing = anchors.filter(({ a }) => !out.has(g.ea[a.edge]!) && !out.has(g.eb[a.edge]!));
    const by = new Map<string, typeof missing>();
    for (const m of missing) by.set(m.space, [...(by.get(m.space) ?? []), m]);
    for (const [space, ms] of by) issues.push({ level, code: 'route', message: `${label}：${space} 有 ${ms.length} 个摊位不可达（${ms.slice(0, 6).map((m) => m.key).join('、')}${ms.length > 6 ? '…' : ''}）`, at: ms[0]!.at, space });
    return anchors.length - missing.length;
  };
  const reachable = check('从正门出发', 'error', defaultRouteOptions());
  // 只用部分馆的展会，电梯可能要经过没有收录的馆，因此只提醒，不阻止导出
  const stepFree = check('无台阶路线', 'warn', { ...defaultRouteOptions(), stepFree: true, conditions: { elevator: true } });
  const seen = new Set<string>();
  for (const { key, space, a, at } of anchors) {
    if (seen.has(space)) continue;
    seen.add(space);
    if (!g.route(a, from, defaultRouteOptions())) issues.push({ level: 'error', code: 'route', message: `${key} 无法返回正门`, at, space });
  }
  return { issues, total: idx.booths.filter((b) => !b.blocked).length, reachable, stepFree };
}
