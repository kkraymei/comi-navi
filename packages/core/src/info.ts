import { normalizeText, parseBooth } from './booth.ts';
import {
  checkRecord, LIST_OF, RECORD_TYPES,
  type Confidence, type ExchangeContext, type ExchangeFile, type InfoActivity, type InfoMaterial, type InfoOf, type InfoPlace, type InfoSession, type InfoSource, type Participant, type RecordType,
} from './exchange.ts';
import { centroid, pointInPolygon } from './geo.ts';
import type { NavGraph } from './graph.ts';
import { tn, tr } from './i18n.ts';
import type { EventIndex } from './pack.ts';
import type { PlanWindow } from './planner.ts';
import type { EventPackage, InfoRef, LevelId, Vec2, VenuePackage } from './types.ts';

/**
 * 活动资料层：与地图包、与个人清单都分开保存。
 * 刷新资料只改这里；清单条目用 InfoRef 指过来，优先级、备注、访问状态不会被覆盖。
 */
export interface InfoRecord<T> { rev: number; data: T }
export interface InfoDataset {
  datasetId: string; revision: number; generatedAt: string; timezone: string; importedAt: number;
  source: Map<string, InfoRecord<InfoSource>>; place: Map<string, InfoRecord<InfoPlace>>; activity: Map<string, InfoRecord<InfoActivity>>; material: Map<string, InfoRecord<InfoMaterial>>;
}
export interface InfoStore {
  schema: 1; eventId: string; datasets: Map<string, InfoDataset>;
  /** 用户看过提示后确认采用地图位置的地点（见 confirmKey） */
  confirmed: string[];
}
export interface InfoBatch {
  at: number; datasetId: string; revision: number; hash: string; title: string; added: number; updated: number; skipped: number;
  failed: { type: string; id: string; code: string }[];
  /** 导入前的该来源；null 表示之前没有。只有最近一次保留 */
  before?: InfoDataset | null;
}
export const emptyInfo = (eventId: string): InfoStore => ({ schema: 1, eventId, datasets: new Map(), confirmed: [] });
export const refKey = (r: Pick<InfoRef, 'dataset' | 'type' | 'id'>): string => `${r.dataset}|${r.type}|${r.id}`;

/** 键名排序后的 JSON，用来判断内容是否相同 */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join()}]`;
  if (typeof v === 'object' && v !== null) return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join()}}`;
  return JSON.stringify(v) ?? 'null';
}
/** 53 位字符串散列（cyrb53）：用来生成稳定编号和核对内容，不作安全用途 */
export function textHash(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of s) { const c = ch.codePointAt(0)!; a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
}
export const exchangeHash = (f: ExchangeFile): string => textHash(canonical(f));

// ─────────────── 合并 ───────────────

export type MergeStatus = 'new' | 'update' | 'same' | 'older' | 'conflict';
export interface InfoChange { type: RecordType; id: string; status: MergeStatus; data: InfoOf[RecordType]; before?: InfoOf[RecordType]; notes: string[] }

/** 场次、领取方式按编号对应：新版写到的整条替换，没写到的保留 */
function mergeById<T extends { id: string }>(old: readonly T[], next: readonly T[], join: (a: T, b: T) => T): T[] {
  const m = new Map(next.map((x) => [x.id, x]));
  return [...old.map((x) => { const n = m.get(x.id); m.delete(x.id); return n ? join(x, n) : x; }), ...m.values()];
}
/** 时间、类型是一组，必须一起替换，否则会拼出「只有结束时间」这种场次 */
const joinSession = (a: InfoSession, b: InfoSession): InfoSession => ({ ...(a.placeId ? { placeId: a.placeId } : {}), ...(a.note ? { note: a.note } : {}), ...b });
function mergeRecord<T extends RecordType>(type: T, a: InfoOf[T], b: InfoOf[T]): InfoOf[T] {
  const out = { ...a, ...b };
  if (type === 'activity') (out as InfoActivity).sessions = mergeById((a as InfoActivity).sessions, (b as InfoActivity).sessions, joinSession);
  if (type === 'material') (out as InfoMaterial).offers = mergeById((a as InfoMaterial).offers, (b as InfoMaterial).offers, (x, y) => ({ ...x, ...y, ...(x.sessions && y.sessions ? { sessions: mergeById(x.sessions, y.sessions, joinSession) } : {}) }));
  return out;
}

export const knownIds = (d: InfoDataset | undefined): NonNullable<ExchangeContext['known']> => (d ? Object.fromEntries(RECORD_TYPES.map((t) => [t, new Set(d[t].keys())])) : {});

/** 逐条比对，不写入。同版本内容不同的停下，旧版本跳过，新版本没写的字段保留原值 */
export function previewInfo(store: InfoStore, f: ExchangeFile, ctx: ExchangeContext): InfoChange[] {
  const own = store.datasets.get(f.datasetId), out: InfoChange[] = [];
  const has = (t: RecordType, id: string) => !!own?.[t].has(id) || (f[LIST_OF[t]] as { id: string }[]).some((x) => x.id === id);
  for (const type of RECORD_TYPES) for (const data of f[LIST_OF[type]] as InfoOf[RecordType][]) {
    const old = own?.[type].get(data.id) as InfoRecord<InfoOf[RecordType]> | undefined, notes: string[] = [];
    if (!old) { out.push({ type, id: data.id, status: 'new', data, notes }); continue; }
    const base = { type, id: data.id, before: old.data, notes };
    if (canonical(old.data) === canonical(data)) { out.push({ ...base, status: 'same', data }); continue; }
    if (f.revision < old.rev) { out.push({ ...base, status: 'older', data }); continue; }
    if (f.revision === old.rev) { notes.push(tr('版本号没有变，内容却不同，已停止更新这一条')); out.push({ ...base, status: 'conflict', data }); continue; }
    const merged = mergeRecord(type, old.data as never, data as never) as InfoOf[RecordType];
    if (canonical(old.data) === canonical(merged)) { out.push({ ...base, status: 'same', data: merged }); continue; }
    let bad = false;
    checkRecord(type, merged as never, ctx, has, (level, _c, message) => { if (level === 'error') { bad = true; notes.push(message); } });
    if (type === 'activity') { const ids = new Set((data as InfoActivity).sessions.map((x) => x.id)), kept = (old.data as InfoActivity).sessions.filter((x) => !ids.has(x.id)); if (kept.length) notes.push(tr('新版没有提到 {0} 场，保留原来的', [kept.length])); }
    out.push({ ...base, status: bad ? 'conflict' : 'update', data: merged });
  }
  return out;
}

/** 一条资料引用到的其它资料 */
function refsOf(type: RecordType, r: InfoOf[RecordType]): [RecordType, string][] {
  const out: [RecordType, string][] = [], src = (x: { sourceIds: string[] }) => x.sourceIds.forEach((id) => out.push(['source', id])), place = (id?: string) => { if (id) out.push(['place', id]); };
  const sessions = (l: readonly InfoSession[] = []) => l.forEach((x) => { src(x); place(x.placeId); });
  if (type !== 'source') src(r as InfoPlace);
  if (type === 'activity') { const a = r as InfoActivity; place(a.placeId); a.participants.forEach(src); sessions(a.sessions); }
  if (type === 'material') for (const o of (r as InfoMaterial).offers) { src(o); place(o.placeId); if (o.activityId) out.push(['activity', o.activityId]); sessions(o.sessions); }
  return out;
}
/** 写入选中的条目；它们引用的来源、地点、活动一并带上。返回新的资料层，原来的不变 */
export function applyInfo(store: InfoStore, f: ExchangeFile, changes: readonly InfoChange[], picked: ReadonlySet<string>, now = Date.now()): { store: InfoStore; added: number; updated: number; skipped: number } {
  const all = new Map(changes.map((c) => [`${c.type}:${c.id}`, c])), take = new Set<string>(), own = store.datasets.get(f.datasetId);
  const reach = (k: string): void => {
    const c = all.get(k);
    if (!c || take.has(k)) return;
    take.add(k);
    for (const [t, id] of refsOf(c.type, c.data)) reach(`${t}:${id}`);
  };
  for (const k of picked) reach(k);
  const next: InfoDataset = own
    ? { ...own, revision: Math.max(own.revision, f.revision), generatedAt: f.revision >= own.revision ? f.generatedAt : own.generatedAt, importedAt: now, source: new Map(own.source), place: new Map(own.place), activity: new Map(own.activity), material: new Map(own.material) }
    : { datasetId: f.datasetId, revision: f.revision, generatedAt: f.generatedAt, timezone: f.timezone, importedAt: now, source: new Map(), place: new Map(), activity: new Map(), material: new Map() };
  let added = 0, updated = 0, skipped = 0;
  for (const [k, c] of all) {
    const count = c.type !== 'source';
    if (take.has(k) && (c.status === 'new' || c.status === 'update')) {
      (next[c.type] as Map<string, InfoRecord<unknown>>).set(c.id, { rev: f.revision, data: c.data });
      if (count) { if (c.status === 'new') added++; else updated++; }
    } else {
      // 内容没变的也记下新版本号，旧文件再来时才认得出是旧的
      const cur = next[c.type].get(c.id) as InfoRecord<unknown> | undefined;
      if (c.status === 'same' && cur && f.revision > cur.rev) (next[c.type] as Map<string, InfoRecord<unknown>>).set(c.id, { ...cur, rev: f.revision });
      if (count && c.status !== 'same') skipped++;
    }
  }
  return { store: { ...store, datasets: new Map(store.datasets).set(f.datasetId, next) }, added, updated, skipped };
}
export function undoInfo(store: InfoStore, b: InfoBatch): InfoStore {
  const datasets = new Map(store.datasets);
  if (b.before) datasets.set(b.datasetId, b.before); else datasets.delete(b.datasetId);
  return { ...store, datasets };
}
/** 导出一个来源，可以原样再导入 */
export function exportInfo(store: InfoStore, datasetId: string): ExchangeFile {
  const d = store.datasets.get(datasetId)!, list = <T>(m: Map<string, InfoRecord<T>>) => [...m.values()].map((x) => x.data);
  return { format: 'cmmap.import', schema: 1, eventId: store.eventId, timezone: d.timezone, datasetId, revision: d.revision, generatedAt: d.generatedAt, sources: list(d.source), places: list(d.place), activities: list(d.activity), materials: list(d.material) };
}

// ─────────────── 地点 → 地图 ───────────────

export type PlaceProblem = 'pending' | 'unknown-code' | 'ambiguous' | 'hall' | 'map-version' | 'closed' | 'blocked' | 'no-place' | 'no-route';
export interface PlaceFix {
  /** 能放到地图上，且没有未确认的疑问 */
  ok: boolean; level?: LevelId; at?: Vec2; access?: Vec2; code?: string; space?: string; label: string; cosplay: boolean;
  /** 没有摊位地图、只知道在哪个馆时的编号；位置是馆的中央 */
  rough?: string;
  problem?: PlaceProblem; message?: string;
  /** 与地图有出入，需要用户看过后确认才采用 */
  ask?: boolean;
}
export interface PlaceContext { event: EventPackage; venue: VenuePackage; index: EventIndex; graph: NavGraph; pending: boolean; confirmed: readonly string[] }
export const confirmKey = (dataset: string, p: InfoPlace): string => `${dataset}|${p.id}|${canonical(p.locator)}`;

/** 馆名里的「地区 + 馆号」：西3・4 → 西3 西4。认不出时为空，不作比对 */
export function hallKeys(label: string): string[] {
  const m = /([東东西南]|east|west|south)\D{0,6}?((?:\d\s*[・･,、&+/]?\s*)+)/i.exec(normalizeText(label));
  if (!m) return [];
  const area = { 东: '東', east: '東', west: '西', south: '南' }[m[1]!.toLowerCase()] ?? m[1]!;
  return [...m[2]!.matchAll(/\d/g)].map((d) => area + d[0]);
}
/** 本届的 Cosplay 区：展会包注明用途的馆，以及标为 cosplay 的区域 */
export const cosplaySpaces = (e: EventPackage): string[] => e.usage.filter((u) => u.use === 'cosplay').map((u) => u.space);

/** 企业编号列里的 1111.0（表格软件留下的）还原为 1111 */
export const cleanCode = (s: string): string => { const t = normalizeText(s).trim(); return /^\d{3,4}\.0+$/.test(t) ? t.replace(/\..*/, '') : t; };

function areaFix(poly: readonly Vec2[], level: LevelId, c: PlaceContext): Pick<PlaceFix, 'level' | 'at' | 'access'> & { routed: boolean } {
  const mid = centroid(poly), at: Vec2 = pointInPolygon(mid, poly) ? mid : poly[0]!, g = c.graph;
  // 只认区域内部的通道（馆内没有画通道时是门口那一段），不能吸附到墙外别处
  const a = g.snap(level, at, 300, (e) => pointInPolygon(g.nodePoint(g.ea[e]!), poly) || pointInPolygon(g.nodePoint(g.eb[e]!), poly)), ok = !!a && pointInPolygon(a.point, poly);
  return { level, at, access: ok ? a.point : at, routed: ok };
}
export function fixPlace(p: InfoPlace, c: PlaceContext, dataset: string): PlaceFix {
  const l = p.locator, own = c.confirmed.includes(confirmKey(dataset, p)), label = l.code ?? l.raw ?? l.hallLabel ?? '';
  const fail = (problem: PlaceProblem, message: string, more: Partial<PlaceFix> = {}): PlaceFix => ({ ok: false, label, cosplay: false, problem, message, ...more });
  const spaceName = (id: string) => tn(c.venue.spaces.find((x) => x.id === id)?.name ?? id);
  if (l.kind === 'circle' || l.kind === 'corporate') {
    const rough = c.pending ? c.index.resolve(l.code!) : null;
    if (rough?.ok && rough.value.booth.approx) { const { booth, code } = rough.value; return { ok: true, label: code, rough: code, level: booth.level, at: booth.center, access: booth.access, space: booth.space, cosplay: cosplaySpaces(c.event).includes(booth.space) }; }
    if (c.pending) return fail('pending', tr('这场展会还没有地图，生成后会自动定位'));
    const code = cleanCode(l.code!), r = c.index.resolve(l.kind === 'corporate' && /^\d+$/.test(code) ? `企業${code}` : code);
    if (!r.ok) return r.issue.type === 'ambiguous' ? fail('ambiguous', tr('多个地区都有这个块：{0}', [r.issue.suggestions.join(' ')])) : fail('unknown-code', tr('本届地图中没有这个编号'));
    const { booth } = r.value;
    if ((booth.kind === 'corporate') !== (l.kind === 'corporate')) return fail('unknown-code', tr('摊位类型与编号不符'));
    const fix: PlaceFix = { ok: true, label: r.value.code, code: r.value.code, level: booth.level, at: r.value.at, access: booth.access, space: booth.space, cosplay: cosplaySpaces(c.event).includes(booth.space) };
    const days = c.event.days.filter((d) => p.dates.includes(d.date));
    if (booth.blocked) return { ...fix, ok: false, problem: 'blocked', message: tr('配置图上此处为柱位或没有摊位') };
    if (days.length && days.every((d) => !c.index.isOpenOn(booth, d.id))) return { ...fix, ok: false, problem: 'closed', message: tr('这一天该块不设摊') };
    const said = l.hallLabel ? hallKeys(l.hallLabel) : [], real = hallKeys(c.venue.spaces.find((x) => x.id === booth.space)?.name ?? '');
    if (said.length && real.length && !said.includes(real[0]!)) return { ...fix, ok: own, ask: !own, problem: 'hall', message: tr('资料写的是 {0}，地图上在 {1}', [l.hallLabel, spaceName(booth.space)]) };
    return fix;
  }
  if (l.kind === 'zone') {
    const s = l.spaceId && c.venue.spaces.find((x) => x.id === l.spaceId), z = c.event.zones.find((x) => x.id === (l.zoneId ?? l.spaceId)), a = z ?? s;
    if (!a) return fail('no-place', tr('地图上没有这个区域：{0}', [l.spaceId ?? l.zoneId]));
    const { routed, ...at } = areaFix(a.polygon, a.level, c);
    const fix: PlaceFix = { ok: true, label: tn(a.name), ...at, ...(s ? { space: s.id } : {}), cosplay: z ? z.kind === 'cosplay' : cosplaySpaces(c.event).includes(a.id) || a.id === 'rooftop' };
    return routed ? fix : { ...fix, problem: 'no-route', message: tr('这个区域没有可靠的通行数据，只标位置，不能导航') };
  }
  if (l.kind === 'poi') {
    const q = [...c.venue.pois, ...c.event.pois].find((x) => x.id === l.poiId);
    return q ? { ok: true, label: tn(q.name), level: q.level, at: q.at, access: q.at, cosplay: false } : fail('no-place', tr('地图上没有这个设施：{0}', [l.poiId]));
  }
  if (l.kind === 'custom') {
    if (!c.venue.levels.some((x) => x.id === l.level)) return fail('no-place', tr('没有这个楼层：{0}', [l.level]));
    const fix: PlaceFix = { ok: true, label: l.raw ?? p.name, level: l.level!, at: l.at!, access: l.at!, cosplay: false };
    return l.mapVersion === c.event.version || l.mapVersion === c.venue.version ? fix : { ...fix, ok: own, ask: !own, problem: 'map-version', message: tr('坐标来自另一版地图（{0}），位置可能有偏差', [l.mapVersion]) };
  }
  return fail('no-place', l.raw ? tr('只有文字说明：{0}', [l.raw]) : tr('没有写明地点'));
}
/** 没有地图时也把编号写成规范形式，生成地图后才能对上 */
export function looseCode(code: string, e: EventPackage): string | null {
  const p = parseBooth(cleanCode(code));
  return !p ? null : p.kind === 'corporate' ? `${e.numbering.corporate?.prefix ?? '企業'}-${p.no}` : p.area && p.block ? `${p.area}${p.block}-${p.no.padStart(e.numbering.pad, '0')}${p.split}` : null;
}

// ─────────────── 时段 ───────────────

const sec = (t: string): number => Number(t.slice(0, 2)) * 3600 + Number(t.slice(3, 5)) * 60;
export const isLive = (x: { state: string }): boolean => x.state !== 'cancelled' && x.state !== 'withdrawn';
export const isCoser = (p: Participant): boolean => /coser$/.test(p.kind);
/** 确认出演的场次；没有写明具体场次时只知道属于这个活动 */
export const castOf = (a: InfoActivity, session?: string): Participant[] => a.participants.filter((p) => !session || !p.sessionIds || p.sessionIds.includes(session));

export interface SessionPlan { windows: PlanWindow[]; /** 只公布了开始时间 */ open: InfoSession[]; /** 时间未公布 */ vague: InfoSession[] }
/** 某一天可用的时段。只有开始时间、时间不明的不伪造结束时间，交给用户决定 */
export function sessionPlan(sessions: readonly InfoSession[], date: string, only?: readonly string[]): SessionPlan {
  const list = sessions.filter((x) => isLive(x) && x.date === date && (!only?.length || only.includes(x.id)));
  return {
    windows: list.filter((x) => x.kind === 'range' || x.kind === 'fixed').map((x) => ({ id: x.id, from: sec(x.start!), to: sec(x.end!), ...(x.kind === 'fixed' ? { fixed: true } : {}), ...(x.arrivalBy ? { arriveBy: sec(x.arrivalBy) } : {}) })).sort((a, b) => a.from - b.from),
    open: list.filter((x) => x.kind === 'start_only'), vague: list.filter((x) => x.kind === 'unknown'),
  };
}
export const sessionText = (x: InfoSession): string => (x.kind === 'unknown' ? tr('时间未公布') : x.kind === 'start_only' ? tr('{0} 开始', [x.start]) : `${x.start}–${x.end}`);

export type Phase = 'now' | 'later' | 'ended' | 'unknown';
/** 此刻的情况。只公布了开始时间的，开始之后不能断言还在 */
export function phaseOf(x: InfoSession, date: string, now: number): Phase {
  if (x.date !== date) return x.date > date ? 'later' : 'ended';
  if (x.kind === 'unknown') return 'unknown';
  if (now < sec(x.start!)) return 'later';
  return x.kind === 'start_only' ? 'unknown' : now < sec(x.end!) ? 'now' : 'ended';
}

export const CONFIDENCE_LABEL: Record<Confidence, string> = { confirmed: '已确认', tentative: '待确认', unknown: '未核实' };
