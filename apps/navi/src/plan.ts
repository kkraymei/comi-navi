import { tr,
  buildGuidance, dist, fitWindow, tn, hhmmToMinutes, progressOnPath, solvePlan,
  type Anchor, type Entry, type GuidanceStep, type LevelId, type Path, type PlanInput, type PlanResult, type PlanStop, type Poi, type UserPosition, type Vec2, type VisitStatus,
} from '@cmmap/core';
import * as db from './db.ts';
import { mapRef } from './map/controller.ts';
import { prerequisites, refPlan } from './info.ts';
import { isPending } from './packs.ts';
import { allPois, anchorFor, get, levelName, placeOf, routeOptions, set, setPosition, spaceName, toast, updateEntry, type Leg, type NavState, type PlaceRef, type PlanState, type State } from './store.ts';
import { defaultDepart, eventNow, fmtMin, toHHMM, toSec } from './time.ts';

// ───────────── 求解放在 Worker，避免卡住地图 ─────────────

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (r: PlanResult) => void; no: (e: Error) => void }>();
function solve(input: PlanInput): Promise<PlanResult> {
  if (typeof Worker === 'undefined') return Promise.resolve(solvePlan(input));
  if (!worker) {
    worker = new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: PlanResult; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.result) w?.ok(e.data.result); else w?.no(new Error(e.data.error));
    };
    worker.onerror = () => { worker = null; for (const w of waiting.values()) w.no(new Error(tr('规划线程异常'))); waiting.clear(); };
  }
  const id = ++seq;
  return new Promise((ok, no) => { waiting.set(id, { ok, no }); worker!.postMessage({ id, input }); });
}

// ───────────── 位置引用 ─────────────

export interface Place { label: string; level: LevelId; at: Vec2 }
export function resolvePlace(s: State, r: PlaceRef | null): Place | null {
  if (!r) return null;
  if (r.type === 'position') return s.position ? { label: s.position.label ?? '当前位置', level: s.position.level, at: s.position.at } : null;
  if (r.type === 'spot') return r;
  const p = allPois(s).find((x) => x.id === r.id);
  return p ? { label: p.name, level: p.level, at: p.at } : null;
}
/** 没有定位时的默认起点：正门 */
export function defaultStart(s: State): Place | null {
  const p = s.venue?.pois.find((x) => x.kind === 'entrance');
  return p ? { label: p.name, level: p.level, at: p.at } : null;
}

const stopLabel = (e: Entry) => (e.code ? `${e.code}${e.name ? ` ${e.name}` : ''}` : e.name || tr('自定义标记'));

/** 筛出可参与规划的条目，并说明其余条目被排除的原因 */
function collect(s: State, day: number) {
  const stops: { e: Entry; a: Anchor }[] = [], excluded: PlanState['excluded'] = [];
  for (const e of s.entries) {
    if (e.status !== 'todo' || (e.day != null && e.day !== day) || !s.planConfig.priorities.includes(e.priority)) continue;
    const p = placeOf(s, e);
    if (!p) { excluded.push({ id: e.id, reason: e.code ? '编号在本届地图中不存在' : '没有位置' }); continue; }
    if (p.noRoute) { excluded.push({ id: e.id, reason: '这个区域没有可靠的通行数据' }); continue; }
    const why = refPlan(s, e, day)?.why;
    if (why) { excluded.push({ id: e.id, reason: why }); continue; }
    const booth = e.code ? s.index!.get(e.code)!.booth : null;
    if (booth && !s.index!.isOpenOn(booth, day)) { excluded.push({ id: e.id, reason: '该块当天不设摊' }); continue; }
    const a = anchorFor(s, p.level, p.access);
    if (!a) { excluded.push({ id: e.id, reason: '附近没有可走的通道' }); continue; }
    stops.push({ e, a });
  }
  return { stops, excluded };
}

/** 一站的停留与时间限制，规划与推演共用 */
function stopTimes(s: State, e: Entry, day: number): Pick<PlanStop, 'staySec' | 'openAt' | 'deadline' | 'windows'> {
  const d = s.event!.days.find((x) => x.id === day)!, booth = e.code ? s.index!.get(e.code)?.booth : undefined, x = refPlan(s, e, day);
  const hours = booth?.kind === 'corporate' ? d.hours.corporate ?? d.hours.circle : d.hours.circle, close = e.code ? toSec(hours[1]) : 86400;
  // 只公布了开始时间的，用户同意后从那时起按开放时间安排
  const first = x && !x.windows.length && x.open.length ? Math.min(...x.open.map((y) => toSec(y.start!))) : 0;
  return {
    staySec: (e.stayMin ?? s.settings.defaultStay) * 60, openAt: Math.max(e.code && !x?.windows.length ? toSec(hours[0]) : 0, e.openFrom ? toSec(e.openFrom) : 0, first), deadline: Math.min(e.deadline ? toSec(e.deadline) : 86400, close),
    ...(x?.windows.length ? { windows: x.windows.map((w) => (w.fixed ? w : { ...w, to: Math.min(w.to, close) })) } : {}),
  };
}

let running = 0;
/**
 * 计算（或重新计算）巡回路线。
 * keepNext：导航途中重算时保留正在前往的一站，避免目标来回跳。
 */
export async function computePlan(opts: { keepNext?: boolean; silent?: boolean } = {}): Promise<PlanState | null> {
  const s = get();
  const { graph, event, day } = s;
  if (!graph || !event) return null;
  const token = ++running;
  const { stops, excluded } = collect(s, day);
  const start = resolvePlace(s, s.planConfig.start) ?? defaultStart(s);
  const end = resolvePlace(s, s.planConfig.end);
  if (!start) { toast(tr('找不到起点，请先设置当前位置')); return null; }
  const a0 = anchorFor(s, start.level, start.at), a1 = end ? anchorFor(s, end.level, end.at) : null;
  if (!a0) { toast(tr('起点附近没有可走的通道')); return null; }
  if (!stops.length) { set({ plan: null, nav: s.nav?.target.kind === 'stop' ? null : s.nav }); if (!opts.silent) toast(isPending(event) ? tr('这场展会还没有地图。') : excluded.length ? tr('没有可规划的摊位：编号无效或当天不设摊') : tr('当天没有未访问的摊位')); return null; }

  const now = defaultDepart(event, day);
  // 已经在路上时一律按现在的时间算
  const departAt = s.planConfig.departAt && !(now.live && s.nav) ? toSec(s.planConfig.departAt) : now.sec;
  const o = routeOptions(s);
  const anchors = [a0, ...stops.map((x) => x.a), ...(a1 ? [a1] : [])];
  // 有时段限制的通道（如室外横道）启用时，按时段分别计算耗时矩阵
  const breaks = [0, ...graph.regimeBreaks(o)].filter((m, i, all) => i === 0 || m > all[i - 1]!);
  const regimes = breaks.map((m) => ({ from: m * 60, matrix: graph.matrix(anchors, o, m) }));
  set({ planning: true });
  try {
    const input: PlanInput = {
      stops: stops.map(({ e }, i): PlanStop => {
        const after = prerequisites(s, e);
        return { id: e.id, index: i + 1, priority: e.priority, ...stopTimes(s, e, day), ...(after.length ? { after } : {}) };
      }),
      regimes, startIndex: 0, endIndex: a1 ? anchors.length - 1 : null, departAt, finishBy: s.planConfig.finishBy ? toSec(s.planConfig.finishBy) : null,
      mode: s.planConfig.mode, budgetMs: stops.length > 60 ? 1500 : 700,
      pinnedFirst: opts.keepNext && s.nav?.target.kind === 'stop' ? s.nav.target.id : null,
    };
    const result = await solve(input);
    if (token !== running) return null;
    const plan: PlanState = { day, result, legs: buildLegs(get(), result, start, end), startLabel: start.label, excluded, computedAt: Date.now(), departAt };
    set({ plan });
    persist(start, end);
    return plan;
  } catch (e) { console.error(e); toast(tr('路线规划失败，请重试')); return null; }
  finally { if (token === running) set({ planning: false }); }
}

function buildLegs(s: State, r: PlanResult, start: Place, end: Place | null): Leg[] {
  const g = s.graph!, o = routeOptions(s), legs: Leg[] = [];
  let from = anchorFor(s, start.level, start.at)!, label = start.label;
  for (const st of r.stops) {
    const e = s.entries.find((x) => x.id === st.id);
    const p = e && placeOf(s, e), a = p && anchorFor(s, p.level, p.access);
    if (!e || !a) continue;
    const path = g.route(from, a, o, Math.floor((st.arriveAt - st.travelSec) / 60));
    if (path) legs.push({ fromLabel: label, toId: e.id, toLabel: stopLabel(e), path });
    from = a; label = stopLabel(e);
  }
  const a1 = end && anchorFor(s, end.level, end.at);
  if (end && a1) { const path = g.route(from, a1, o, Math.floor(r.finishAt / 60)); if (path) legs.push({ fromLabel: label, toId: null, toLabel: end.label, path }); }
  return legs;
}

// ───────────── 会话保存：手机回收页面后能接着走 ─────────────

interface Session { day: number; result: PlanResult; start: Place; end: Place | null; excluded: PlanState['excluded']; departAt: number; computedAt: number }
const key = () => `session:${get().event!.id}`;
function persist(start: Place, end: Place | null): void {
  const p = get().plan;
  if (p) void db.setKv(key(), { day: p.day, result: p.result, start, end, excluded: p.excluded, departAt: p.departAt, computedAt: p.computedAt } satisfies Session).catch(console.warn);
}
type SavedNav = NavState['target'] & { savedAt?: number };
const persistNav = () => void db.setKv(`nav:${get().event!.id}`, (get().nav && { ...get().nav!.target, savedAt: Date.now() }) satisfies SavedNav | null).catch(console.warn);
export async function restoreSession(): Promise<void> {
  const s = get();
  const [ses, target] = await Promise.all([db.getKv<Session>(key()), db.getKv<SavedNav | null>(`nav:${s.event!.id}`)]);
  if (ses && ses.day === s.day && Date.now() - ses.computedAt < 18 * 3600_000 && ses.result.stops.some((x) => s.entries.some((e) => e.id === x.id))) {
    set({ plan: { day: ses.day, result: ses.result, legs: buildLegs(s, ses.result, ses.start, ses.end), startLabel: ses.start.label, excluded: ses.excluded, computedAt: ses.computedAt, departAt: ses.departAt } });
    // 页面可能恰好在标记已购时被回收，此时接着去下一站
    const id = target?.kind === 'stop' ? (s.entries.some((e) => e.id === target.id && e.status === 'todo') ? target.id : nextStop()) : null;
    if (id) startStop(id);
  }
  if (target?.kind === 'place' && Date.now() - (target.savedAt ?? 0) < 6 * 3600_000) startPlace(target, target.from);
}
export async function clearPlan(): Promise<void> {
  const { plan, nav } = get(), k = key(), saved = await db.getKv<Session>(k);
  set({ plan: null, nav: null }); persistNav();
  await db.setKv(k, null);
  toast(tr('已清除路线'), { label: tr('撤销'), run: () => {
    if (saved) void db.setKv(k, saved).catch(console.warn);
    if (key() === k && !get().plan) { set({ plan, nav }); persistNav(); }
  } });
}

// ───────────── 导航 ─────────────

const currentAnchor = (s: State): { a: Anchor; label: string } | null => {
  const p = s.position ? { label: s.position.label ?? '当前位置', level: s.position.level, at: s.position.at } : resolvePlace(s, s.planConfig.start) ?? defaultStart(s);
  const a = p && anchorFor(s, p.level, p.at);
  return a && p ? { a, label: p.label } : null;
};
function navPath(s: State, to: { level: LevelId; at: Vec2; from?: Place }): Path | null {
  const own = to.from && anchorFor(s, to.from.level, to.from.at), from = to.from ? own && { a: own } : currentAnchor(s), dst = anchorFor(s, to.level, to.at);
  if (!from || !dst) return null;
  const n = eventNow(s.event!.timezone);
  const live = s.event!.days.some((d) => d.date === n.date);
  return s.graph!.route(from.a, dst, routeOptions(s), live ? Math.floor(n.sec / 60) : undefined);
}
/** 开始走一段时，把地图移到这一段在起始楼层的部分；等面板高度稳定后再取景 */
function showLeg(): void {
  const first = get().nav?.path?.segments[0]?.level;
  if (!first) return;
  set({ level: first });
  setTimeout(() => {
    const segs = get().nav?.path?.segments ?? [], end = segs.findIndex((x) => x.level !== first || x.toLevel !== first);
    mapRef()?.fit(segs.slice(0, end < 0 ? segs.length : end + 1).flatMap((x) => [x.from, x.to]), 18);
  }, 300);
}
export function startStop(id: string): void {
  const s = get(), e = s.entries.find((x) => x.id === id), p = e && placeOf(s, e);
  if (!e || !p) { toast(tr('这一站没有可用的位置')); return; }
  set({ nav: { target: { kind: 'stop', id }, path: navPath(s, { level: p.level, at: p.access }), label: stopLabel(e) }, selection: null, tab: 'plan' });
  persistNav();
  showLeg();
}
export function startPlace(place: Place, from?: Place): void {
  const s = get(), target = { kind: 'place' as const, label: place.label, level: place.level, at: place.at, ...(from ? { from: { label: from.label, level: from.level, at: from.at } } : {}) };
  set({ nav: { target, path: navPath(s, target), label: place.label }, selection: null, tab: 'plan' });
  persistNav();
  showLeg();
  if (!get().nav!.path) toast(tr('按当前通行条件找不到路线'));
}
export function stopNav(): void { set({ nav: null }); persistNav(); }
/** 到达单独指定的地点：把当前位置移过去，后面的路线从这里算起 */
export function arrive(): void {
  const t = get().nav?.target;
  if (t?.kind === 'place') setPosition({ level: t.level, at: t.at, source: 'visit', accuracy: 5, time: Date.now(), label: t.label });
  stopNav();
}

// ───────────── 从车站到会场入口 ─────────────

export interface Gate extends Place { id: string; note?: string }
/** 展会包写明的入场口；没有写明时用场馆的入口 */
export function gates(s: State): Gate[] {
  const pois = allPois(s), list = s.event?.access?.entrances ?? pois.filter((p) => p.kind === 'entrance').map((p) => ({ poi: p.id, name: p.name, note: p.note }));
  return list.flatMap((x) => { const p = pois.find((y) => y.id === x.poi); return p ? [{ id: p.id, label: x.name, level: p.level, at: p.at, ...(x.note ? { note: x.note } : {}) }] : []; });
}
/** 起点到入口的步行路线；每次改通行条件才需要重算 */
export const walk = (s: State, from: Place, to: Place): Path | null => navPath(s, { ...to, from });

export function nextStop(s: State = get()): string | null {
  return s.plan?.result.stops.find((x) => s.entries.find((e) => e.id === x.id)?.status === 'todo')?.id ?? null;
}

/** 到访后的处理：更新状态、把当前位置移到该摊位、前往下一站 */
export async function finishStop(id: string, status: Exclude<VisitStatus, 'todo'>): Promise<void> {
  const s = get(), e = s.entries.find((x) => x.id === id);
  if (!e) return;
  const p = placeOf(s, e), navigating = s.nav?.target.kind === 'stop';
  const before = { status: e.status, position: s.position };
  await updateEntry(id, { status });
  if (p && status !== 'skipped') setPosition({ level: p.level, at: p.access, source: 'visit', accuracy: 3, time: Date.now(), label: e.code ?? e.name });
  if (navigating) {
    set({ nav: null });
    const next = nextStop();
    if (next) startStop(next); else { persistNav(); toast(tr('计划中的摊位都走完了')); }
    if (get().settings.autoReplan) void replanIfNeeded('status');
  }
  toast(tr('{0}：{1}', [e.code ?? e.name, { visited: tr('已到访'), bought: tr('已购入'), soldout: tr('已售罄'), skipped: tr('已跳过') }[status]]), { label: tr('撤销'), run: () => { void updateEntry(id, { status: before.status }).then(() => { setPosition(before.position); if (navigating) startStop(id); }); } });
}

// ───────────── 动态重新规划 ─────────────

/** 距离路线超过这个值算偏航（米） */
const OFF_ROUTE = 22;

/** 按现在的时间与位置推演剩余顺序，返回会迟到的站点 */
export function forecast(s: State): { late: string[]; eta: Map<string, number>; delay: number } {
  const eta = new Map<string, number>(), late: string[] = [];
  if (!s.plan) return { late, eta, delay: 0 };
  const now = defaultDepart(s.event!, s.plan.day);
  const left = s.plan.result.stops.filter((x) => s.entries.find((e) => e.id === x.id)?.status === 'todo');
  let t = now.live ? Math.max(now.sec, 0) : s.plan.departAt, first = true;
  for (const st of left) {
    const e = s.entries.find((x) => x.id === st.id)!;
    const travel = first && s.nav?.target.kind === 'stop' && s.nav.target.id === st.id && s.nav.path ? s.nav.path.seconds : st.travelSec;
    first = false;
    const own = stopTimes(s, e, s.plan.day), at = t + travel, fit = own.windows && fitWindow({ id: st.id, index: 0, priority: e.priority, ...own }, at);
    t = fit ? fit.start : Math.max(at, st.startAt > st.arriveAt ? st.startAt : 0);
    eta.set(st.id, t);
    if ((e.deadline && at > toSec(e.deadline)) || fit === null) late.push(st.id);
    t = fit ? fit.leave : t + own.staySec;
  }
  const last = left[left.length - 1];
  return { late, eta, delay: last ? (eta.get(last.id) ?? 0) - last.startAt : 0 };
}

let lastAuto = 0;
export async function replanIfNeeded(why: 'position' | 'status' | 'tick' | 'conditions'): Promise<void> {
  const s = get();
  if (!s.plan || !s.nav || s.nav.target.kind !== 'stop' || s.planning) return;
  if (why === 'position' || why === 'conditions') {
    const p = s.nav.path && s.position && progressOnPath(s.nav.path, s.position.level, s.position.at);
    if (why === 'conditions' || !p || p.off > OFF_ROUTE) {
      const plan = await computePlan({ silent: true });
      const next = nextStop();
      if (plan && next) { const changed = s.nav.target.id !== next; startStop(next); toast(!changed ? tr('已重新规划路线') : why === 'position' ? tr('已按新位置重新规划，下一站改为 {0}', [get().nav!.label]) : tr('已按新通行条件重新规划，下一站改为 {0}', [get().nav!.label])); }
    }
    return;
  }
  const f = forecast(s);
  const behind = f.delay > 8 * 60;
  if (!f.late.length && !behind) return;
  if (Date.now() - lastAuto < 5 * 60_000 && !f.late.length) return;
  if (Date.now() - lastAuto < 60_000) return;
  lastAuto = Date.now();
  const before = s.plan.result.stops.map((x) => x.id).join();
  const plan = await computePlan({ keepNext: why === 'tick', silent: true });
  const next = nextStop();
  if (!plan || !next) return;
  const cur = get().nav?.target;
  if (cur?.kind !== 'stop' || cur.id !== next) startStop(next);
  if (plan.result.stops.map((x) => x.id).join() !== before) toast(f.late.length ? tr('有 {0} 站可能赶不上截止时间，已调整顺序', [f.late.length]) : tr('比计划晚 {0}，已调整后续顺序', [fmtMin(f.delay)]));
}

/** 用户更新位置：在路线上只刷新剩余路程，偏离则重新规划 */
export function relocate(p: UserPosition): void {
  setPosition(p);
  const s = get();
  if (!s.nav) return;
  if (s.nav.target.kind === 'stop') {
    if (s.settings.autoReplan && s.plan) {
      const off = s.nav.path ? progressOnPath(s.nav.path, p.level, p.at).off : Infinity;
      if (off > OFF_ROUTE) { void replanIfNeeded('position'); return; }
    }
    const e = s.entries.find((x) => x.id === (s.nav!.target as { id: string }).id), q = e && placeOf(s, e);
    if (q) set({ nav: { ...s.nav, path: navPath(s, { level: q.level, at: q.access }) } });
  } else {
    const { from: _from, ...target } = s.nav.target;
    set({ nav: { ...s.nav, target, path: navPath(s, target) } });
    if (_from) persistNav();
  }
}

/** 通行条件、步速、封路变化后，重算正在显示的路线 */
export async function onRoutingChanged(): Promise<void> {
  const s = get();
  if (!s.plan && !s.nav) return;
  if (s.plan) {
    const next = s.nav?.target.kind === 'stop';
    await computePlan({ silent: true });
    if (next) { const n = nextStop(); if (n) startStop(n); }
  } else if (s.nav?.target.kind === 'place') set({ nav: { ...s.nav, path: navPath(s, s.nav.target) } });
}

export function guidanceFor(s: State): GuidanceStep[] {
  if (!s.nav?.path || !s.venue) return [];
  return buildGuidance(s.nav.path, {
    levelName: (id) => levelName(s, id), levelOrdinal: (id) => s.venue!.levels.find((l) => l.id === id)?.ordinal ?? 0, destination: tn(s.nav.label),
    landmark: (level, p) => {
      const b = s.index?.nearest(level, p, 1, 7)[0]?.booth;
      if (b) return b.block ? `${b.area}${b.block.name}-${String(b.no).padStart(2, '0')} ` : `${b.key} `;
      const poi = allPois(s).filter((x) => x.level === level).map((x) => ({ x, d: dist(x.at, p) })).sort((m, n) => m.d - n.d)[0];
      return poi && poi.d < 12 ? tn(poi.x.name) : null;
    },
  });
}
export const legSummary = (l: Leg): string => {
  const names = [...new Set(l.path.segments.filter((x) => x.level !== x.toLevel).map((x) => x.name && tn(x.name)).filter(Boolean))];
  return names.join(' → ');
};
export { hhmmToMinutes, spaceName, stopLabel, toHHMM };

/** 适合步行前往会场的车站，以及离某个入口 15 分钟以内的巴士站、码头（同名站台只留最近的） */
export function origins(s: State, list: Gate[] = gates(s)): { poi: Poi; paths: (Path | null)[] }[] {
  const seen = new Set<string>(), best = (o: { paths: (Path | null)[] }) => Math.min(...o.paths.map((p) => p?.seconds ?? Infinity));
  return allPois(s).filter((p) => p.kind === 'station' || (p.kind === 'bus' && p.lines?.length)).map((poi) => ({ poi, paths: list.map((g) => walk(s, { label: poi.name, level: poi.level, at: poi.at }, g)) }))
    .sort((a, b) => best(a) - best(b)).filter((o) => o.poi.kind === 'station' || (best(o) < 15 * 60 && !seen.has(o.poi.name) && seen.add(o.poi.name)));
}
/** 影响步行路线的全部设置，变了才重算 */
export const routingKey = (s: State): unknown[] => [s.graph, s.event, s.blocks, s.settings.pace, s.settings.crowd, s.settings.stepFree, s.settings.conditions];
