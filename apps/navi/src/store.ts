import { useRef, useSyncExternalStore } from 'react';
import { tr,
  compareVersions, createEntry, emptyFilter, emptyInfo, EventIndex, detectLang, GeoFrame, NavGraph, localName, pointInPolygon as inside, setLang, setNames, tn,
  type AccessCondition, type Anchor, type Entry, type Lang, type EntryFilter, type EntrySort, type EventPackage, type InfoBatch, type InfoStore, type LevelId, type Path, type PlanMode, type PlanResult,
  type Poi, type Priority, type RouteOptions, type UserPosition, type Vec2, type VenuePackage,
} from '@cmmap/core';
import * as db from './db.ts';
import { itemOf, loadInfo } from './info.ts';
import type { MapProject } from '@cmmap/mapkit';
import { availablePacks, eventChoices, pendingEvent, type PackInfo } from './packs.ts';
import { todayDay } from './time.ts';
import type { UpdateState } from './update.ts';

export type Tab = 'map' | 'list' | 'plan' | 'more';
export type ViewMode = '2d' | '3d' | 'stack';
export type Selection =
  | { type: 'booth'; code: string }
  | { type: 'entry'; id: string }
  | { type: 'poi'; id: string }
  /** 不在摊位上的活动资料（区域、自定位置） */
  | { type: 'info'; key: string }
  | { type: 'spot'; level: LevelId; at: Vec2 };
export type ListView = 'list' | 'coser' | 'info';

export interface Settings {
  lang: 'auto' | Lang;
  theme: 'auto' | 'light' | 'dark';
  pace: number;
  crowd: number;
  stepFree: boolean;
  conditions: Record<string, boolean>;
  defaultStay: number;
  autoReplan: boolean;
  keepAwake: boolean;
  autoUpdate: boolean;
  /** 在地图上叠加从附近车站到入场口的步行路线与停车场 */
  access: boolean;
  /** 在地图上显示活动资料 */
  infoPins: boolean;
}
export const defaultSettings: Settings = { lang: 'auto', theme: 'auto', pace: 1, crowd: 1.3, stepFree: false, conditions: {}, defaultStay: 4, autoReplan: true, keepAwake: true, autoUpdate: true, access: false, infoPins: true };

export type PlaceRef = { type: 'position' } | { type: 'poi'; id: string } | { type: 'spot'; level: LevelId; at: Vec2; label: string };
export interface PlanConfig {
  mode: PlanMode;
  start: PlaceRef;
  end: PlaceRef | null;
  /** null = 按当前时间（会期外按开场时间） */
  departAt: string | null;
  finishBy: string | null;
  priorities: Priority[];
}
export const defaultPlanConfig: PlanConfig = { mode: 'balanced', start: { type: 'position' }, end: null, departAt: null, finishBy: null, priorities: [1, 2, 3, 4] };

export interface Leg { fromLabel: string; toId: string | null; toLabel: string; path: Path }
export interface PlanState {
  day: number;
  result: PlanResult;
  legs: Leg[];
  startLabel: string;
  /** 编号无效或当天不设摊，没有参与规划 */
  excluded: { id: string; reason: string }[];
  computedAt: number;
  departAt: number;
}
export interface NavState {
  /** 目标：计划中的一站，或单独指定的地点 */
  target: { kind: 'stop'; id: string } | { kind: 'place'; label: string; level: LevelId; at: Vec2; /** 指定了出发地；更新位置后改从当前位置算起 */ from?: { label: string; level: LevelId; at: Vec2 } };
  path: Path | null;
  label: string;
}
export interface Toast { id: number; text: string; action?: { label: string; run: () => void } }
export type Dialog =
  | { type: 'entry'; id: string | null; draft?: Partial<Entry> }
  | { type: 'import'; text?: string; bytes?: Uint8Array }
  | { type: 'share'; ids?: string[]; all?: boolean }
  | { type: 'merge'; title: string; entries: Entry[]; images: Map<string, { type: string; data: Uint8Array }>; /** 备份里附带的活动资料 */ info?: unknown[] }
  | { type: 'info'; raw: unknown; title: string }
  | { type: 'table'; text: string; bytes?: Uint8Array; title: string }
  | { type: 'coser'; text?: string }
  | { type: 'locate' }
  | { type: 'access' }
  | { type: 'image'; id: string }
  | { type: 'build'; id?: string }
  | { type: 'packs' }
  | { type: 'filter' }
  | { type: 'about' };

export interface State {
  /** 实际使用的界面语言（设置为「跟随系统」时由系统决定） */
  lang: Lang;
  phase: 'loading' | 'ready' | 'error';
  error: string;
  packs: PackInfo[];
  venue: VenuePackage | null;
  event: EventPackage | null;
  index: EventIndex | null;
  graph: NavGraph | null;
  geo: GeoFrame | null;
  entries: Entry[];
  /** 活动资料，与清单分开保存 */
  info: InfoStore;
  infoLog: InfoBatch[];
  listView: ListView;
  day: number;
  level: LevelId;
  view: ViewMode;
  tab: Tab;
  selection: Selection | null;
  position: UserPosition | null;
  filter: EntryFilter;
  sort: EntrySort;
  settings: Settings;
  planConfig: PlanConfig;
  plan: PlanState | null;
  planning: boolean;
  nav: NavState | null;
  /** 用户标记「此处不通」的位置 */
  blocks: { level: LevelId; at: Vec2 }[];
  /** 正在地图上点选 */
  picking: { label: string; done: (level: LevelId, at: Vec2) => void } | null;
  gps: 'off' | 'waiting' | 'on';
  toast: Toast | null;
  dialog: Dialog | null;
  /** 网页版的新版本已下载，调用后重新载入 */
  updateReady: (() => void) | null;
  update: UpdateState;
  offlineReady: boolean;
}

const systemLang = (): Lang => detectLang(navigator.languages);
const applyLang = (s: Settings): Lang => { const l = s.lang === 'auto' ? systemLang() : s.lang; setLang(l); return l; };

let state: State = {
  lang: applyLang(defaultSettings), phase: 'loading', error: '', packs: [], venue: null, event: null, index: null, graph: null, geo: null, entries: [], info: emptyInfo(''), infoLog: [], listView: 'list', day: 1, level: '1F', view: '2d', tab: 'map', selection: null,
  position: null, filter: emptyFilter(), sort: 'priority', settings: defaultSettings, planConfig: defaultPlanConfig, plan: null, planning: false, nav: null, blocks: [], picking: null, gps: 'off',
  toast: null, dialog: null, updateReady: null, update: { status: 'idle' }, offlineReady: false,
};
const listeners = new Set<() => void>();
export const get = (): State => state;
export function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
export const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => listeners.delete(l); };

export function useApp<T>(select: (s: State) => T): T {
  const last = useRef<{ s: State; v: T } | null>(null);
  const read = () => {
    if (last.current?.s === state) return last.current.v;
    const v = select(state);
    const keep = last.current && Object.is(last.current.v, v) ? last.current.v : v;
    last.current = { s: state, v: keep };
    return keep;
  };
  return useSyncExternalStore(subscribe, read);
}

let toastId = 0;
export function toast(text: string, action?: Toast['action'], ms = 4500): void {
  const id = ++toastId;
  set({ toast: { id, text, ...(action ? { action } : {}) } });
  setTimeout(() => { if (state.toast?.id === id) set({ toast: null }); }, action ? Math.max(ms, 7000) : ms);
}

// ───────────── 载入 ─────────────

const saveKv = (k: string, v: unknown) => { db.setKv(k, v).catch((e) => { console.error(e); toast(tr('保存失败：浏览器存储不可用或空间不足')); }); };

export async function boot(): Promise<void> {
  try {
    const [packs, settings, last] = await Promise.all([availablePacks(), db.getKv<Partial<Settings>>('settings'), db.getKv<string>('lastEvent')]);
    const all = { ...defaultSettings, ...settings };
    set({ packs, settings: all, lang: applyLang(all) });
    const events = eventChoices(packs);
    const pick = events.find((e) => e.id === last) ?? events.find((e) => e.id === 'demo') ?? events[0];
    if (!pick) throw new Error(tr('没有可用的展会地图包'));
    try { await openEvent(pick.id); }
    catch (e) {
      // 导入的数据包有问题时退回内置地图，不能让整个应用打不开
      if (packs.every((p) => p.origin === 'builtin')) throw e;
      console.error(e);
      const own = await availablePacks(true), safe = eventChoices(own).find((p) => p.id === pick.id) ?? eventChoices(own)[0];
      if (!safe) throw e;
      set({ packs: own });
      await openEvent(safe.id);
      set({ packs });
      toast(tr('「{0}」无法载入，已改用内置地图。可在「更多」里移除它', [tn(pick.name)]), undefined, 9000);
    }
  } catch (e) {
    console.error(e);
    set({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

export async function openEvent(id: string): Promise<void> {
  const info = eventChoices(state.packs).find((p) => p.id === id);
  if (!info) throw new Error(tr('找不到展会包 {0}', [id]));
  const vinfo = state.packs.find((p) => p.type === 'venue' && p.id === info.venue);
  if (!vinfo) throw new Error(tr('缺少场馆包 {0}', [info.venue]));
  const venue = (await vinfo.load()) as VenuePackage, data = await info.load();
  const event = info.type === 'recipe' ? await pendingEvent(data as MapProject, venue) : (data as EventPackage);
  if (compareVersions(venue.version, event.venue.minVersion) < 0) throw new Error(tr('场馆包版本过旧：展会地图需要 {0} 或更新，当前为 {1}', [event.venue.minVersion, venue.version]));
  const [entries, position, planConfig, blocks, day, own] = await Promise.all([
    db.listEntries(id), db.getKv<UserPosition>(`position:${id}`), db.getKv<Partial<PlanConfig>>(`planConfig:${id}`), db.getKv<State['blocks']>(`blocks:${id}`), db.getKv<number>(`day:${id}`), loadInfo(id),
  ]);
  const today = todayDay(event);
  setNames(venue.i18n, event.i18n);
  set({
    phase: 'ready', event, venue, index: new EventIndex(event), graph: NavGraph.build(venue, event), geo: new GeoFrame(venue.georef), entries, ...own,
    // 位置超过 3 小时就不再可信
    position: position && Date.now() - position.time < 3 * 3600_000 ? position : null,
    planConfig: { ...defaultPlanConfig, ...planConfig }, blocks: blocks ?? [], day: today?.id ?? (event.days.some((d) => d.id === day) ? day! : event.days[0]!.id),
    level: venue.levels[0]!.id, selection: null, plan: null, nav: null, filter: emptyFilter(),
  });
  saveKv('lastEvent', id);
}

/** 清单属于另一场展会时先切换过去：编号只在自己的展会里有意义。没有那场展会就留在当前展会 */
export async function followEvent(id: string): Promise<void> {
  if (!id || id === state.event?.id || !eventChoices(state.packs).some((p) => p.id === id)) return;
  await openEvent(id);
  toast(tr('已切换到「{0}」', [localName(state.event!.name)]));
}

export async function refreshPacks(): Promise<void> { set({ packs: await availablePacks() }); }

// ───────────── 用户数据 ─────────────


export async function saveEntries(list: Entry[]): Promise<void> {
  const map = new Map(state.entries.map((e) => [e.id, e]));
  for (const e of list) map.set(e.id, e);
  set({ entries: [...map.values()] });
  try { await db.putEntries(list); } catch (e) { console.error(e); toast(tr('保存失败：浏览器存储不可用或空间不足')); }
}
export const updateEntry = (id: string, patch: Partial<Entry>): Promise<void> => {
  const e = state.entries.find((x) => x.id === id);
  return e ? saveEntries([{ ...e, ...patch, updatedAt: Date.now() }]) : Promise.resolve();
};
export async function deleteEntries(ids: string[]): Promise<void> {
  const gone = state.entries.filter((e) => ids.includes(e.id));
  const sel = state.selection;
  set({ entries: state.entries.filter((e) => !ids.includes(e.id)), ...(sel?.type === 'entry' && ids.includes(sel.id) ? { selection: null } : {}) });
  await db.removeEntries(ids);
  toast(gone.length === 1 ? tr('已删除「{0}」', [gone[0]!.name || gone[0]!.code || tr('标记')]) : tr('已删除 {0} 条', [gone.length]), { label: tr('撤销'), run: () => void saveEntries(gone) });
}
export const newEntry = (patch: Partial<Entry>): Entry => createEntry(state.event!.id, { day: state.day, ...patch });

export function saveSettings(patch: Partial<Settings>): void {
  const settings = { ...state.settings, ...patch };
  set({ settings, lang: applyLang(settings) });
  saveKv('settings', settings);
}
export function savePlanConfig(patch: Partial<PlanConfig>): void {
  const planConfig = { ...state.planConfig, ...patch };
  set({ planConfig });
  saveKv(`planConfig:${state.event!.id}`, planConfig);
}
export function setDay(day: number): void { set({ day, plan: null, nav: null }); saveKv(`day:${state.event!.id}`, day); }

export function setPosition(position: UserPosition | null): void {
  // GPS 持续更新，不能每次都把正在看的楼层切回去
  const follow = position && (position.source !== 'gps' || !state.position);
  set({ position, ...(follow ? { level: position.level } : {}) });
  saveKv(`position:${state.event!.id}`, position);
}
export function setBlocks(blocks: State['blocks']): void { set({ blocks }); saveKv(`blocks:${state.event!.id}`, blocks); }

// ───────────── 派生 ─────────────

export function routeOptions(s: State = state): RouteOptions {
  const g = s.graph!;
  const blocked = new Set<number>();
  for (const b of s.blocks) { const a = g.snap(b.level, b.at, 6); if (a) blocked.add(a.edge); }
  return { pace: s.settings.pace, crowd: s.settings.crowd, stepFree: s.settings.stepFree, conditions: { ...s.settings.conditions, ...(s.settings.stepFree ? { elevator: true } : {}) }, blocked };
}
/** 在地图上点一个位置，然后打开「添加标记」 */
export function pickSpot(draft: Partial<Entry> = {}): void {
  set({ dialog: null, tab: 'map', selection: null, picking: { label: tr('点选要标记的位置'), done: (level, at) => set({ dialog: { type: 'entry', id: null, draft: { ...draft, spot: { level, at } } } }) } });
}
export const conditionList = (s: State): AccessCondition[] => s.graph?.conditions ?? [];
export const conditionOn = (s: State, c: AccessCondition): boolean => s.settings.conditions[c.id] ?? c.defaultEnabled;

/** 没有逐个摊位的地图，编号只能标到馆 */
export const hallOnly = (e: EventPackage): boolean => !!e.numbering.halls?.length && !e.desks.no.length && !e.corporate.length;
/** 编号要写在最前面的馆号或馆字；「東西南」那一套返回 null */
export const codeLabels = (e: EventPackage): [string, string] | null => { const l = e.numbering.halls?.map((h) => h.label) ?? Object.keys(e.numbering.areas ?? {}); return l.length ? [l[0]!, l[1] ?? l[0]!] : null; };
export const codeExample = (e: EventPackage): string => { const [a, b] = codeLabels(e)!; return tr('{0}、{1}', [`${a}A01`, `${b}B12`]); };
export const currencyOf = (e: EventPackage): string => e.currency ?? 'JPY';
export const budgetLabel = (e: EventPackage): string => (currencyOf(e) === 'JPY' ? tr('预算（日元）') : currencyOf(e) === 'CNY' ? tr('预算（人民币）') : tr('预算（{0}）', [currencyOf(e)]));
export function levelName(s: State, id: LevelId): string { return s.venue?.levels.find((l) => l.id === id)?.name ?? id; }
export function spaceName(s: State, id: string): string { return tn(s.venue?.spaces.find((x) => x.id === id)?.name ?? id); }
export function allPois(s: State): Poi[] { return [...(s.venue?.pois ?? []), ...(s.event?.pois ?? []), ...(s.venue?.parking ?? []).map(({ capacity: _capacity, ...p }) => ({ ...p, kind: 'parking' as const }))]; }

export interface Placed { level: LevelId; at: Vec2; access: Vec2; space: string | null; /** 只知道位置，没有可走的数据 */ noRoute?: boolean }
/** 条目在地图上的位置；编号在本届地图中不存在时为 null */
export function placeOf(s: State, e: Entry): Placed | null {
  if (e.code) {
    const r = s.index?.get(e.code);
    return r ? { level: r.booth.level, at: r.at, access: r.booth.access, space: r.booth.space } : null;
  }
  // 区域类资料：标在区域中间，走到区域内的通道或门口
  const f = e.ref && itemOf(s, e.ref)?.fix;
  if (e.spot && f?.ok && f.at && f.at[0] === e.spot.at[0] && f.at[1] === e.spot.at[1]) return { level: f.level!, at: f.at, access: f.access!, space: f.space ?? null, ...(f.problem === 'no-route' ? { noRoute: true } : {}) };
  return e.spot ? { level: e.spot.level, at: e.spot.at, access: e.spot.at, space: null } : null;
}
export function anchorFor(s: State, level: LevelId, p: Vec2, maxDist = 80): Anchor | null {
  const g = s.graph, v = s.venue;
  if (!g || !v) return null;
  const hall = v.spaces.find((x) => x.level === level && x.kind === 'hall' && inside(p, x.polygon));
  // 在馆内时只吸附到馆内的通道，避免被墙外的步行道抢走
  const near = hall && g.snap(level, p, 25, (e) => inside(g.nodePoint(g.ea[e]!), hall.polygon) || inside(g.nodePoint(g.eb[e]!), hall.polygon));
  return near || g.snap(level, p, maxDist);
}
