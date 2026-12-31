import { useEffect, useState } from 'react';
import {
  applyInfo, COSER_SET, canonical, castOf, emptyInfo, exchangeHash, exportInfo, fixPlace, coserCast, isAppearance, isLive, knownIds, looseCode, newId, previewInfo, refKey, sessionPlan, tn, tr, undoInfo, validateExchange, confirmKey, phaseOf,
  type Entry, type ExchangeFile, type ExchangeResult, type InfoActivity, type InfoBatch, type InfoChange, type InfoDataset, type InfoMaterial, type InfoOffer, type InfoPlace, type InfoRef, type InfoSession, type InfoStore, type Phase, type PlaceFix, type SessionPlan,
} from '@cmmap/core';
import * as db from './db.ts';
import { isPending } from './packs.ts';
import { currencyOf, deleteEntries, get, newEntry, saveEntries, set, toast, type Selection, type State } from './store.ts';
import { eventNow } from './time.ts';

/** 界面里的一项资料：一个地点、一个活动（分处多地时每处一项）或一种领取方式 */
export interface InfoItem {
  key: string; dataset: string; type: InfoRef['type']; id: string; name: string; data: InfoPlace | InfoActivity | InfoMaterial; offer?: InfoOffer;
  place: InfoPlace | null; fix: PlaceFix | null; sessions: InfoSession[]; dates: string[]; coser: boolean; /** 已取消、售罄等，不能再安排 */ off: string | null;
}

const once = <T,>(make: (s: State) => T, deps: (s: State) => unknown[]) => {
  let last: { d: unknown[]; v: T } | null = null;
  return (s: State): T => { const d = deps(s); if (!last || d.some((x, i) => x !== last!.d[i])) last = { d, v: make(s) }; return last.v; };
};
const deps = (s: State) => [s.info, s.event, s.venue, s.index, s.graph, s.lang];

const fixes = once(() => new Map<string, PlaceFix>(), deps);
export function fixOf(s: State, dataset: string, p: InfoPlace): PlaceFix {
  const m = fixes(s), k = `${dataset}|${p.id}`;
  let f = m.get(k);
  if (!f) m.set(k, f = fixPlace(p, { event: s.event!, venue: s.venue!, index: s.index!, graph: s.graph!, pending: isPending(s.event!), confirmed: s.info.confirmed }, dataset));
  return f;
}
const OFFER_OFF: Partial<Record<InfoOffer['availability'], string>> = { sold_out: '已售罄', ended: '已结束' };
const offOf = (x: { state: string }): string | null => (x.state === 'cancelled' ? '已取消' : x.state === 'withdrawn' ? '已撤回' : null);

/** 当前展会的全部资料 */
export const infoItems = once((s): InfoItem[] => {
  const out: InfoItem[] = [];
  for (const d of s.info.datasets.values()) {
    const at = (id?: string) => { const p = (id && d.place.get(id)?.data) || null; return { place: p, fix: p && fixOf(s, d.datasetId, p) }; };
    const base = { dataset: d.datasetId };
    for (const { data } of d.place.values()) out.push({ ...base, key: `${d.datasetId}|place|${data.id}`, type: 'place', id: data.id, name: data.name, data, ...at(data.id), sessions: [], dates: data.dates, coser: false, off: offOf(data) });
    for (const { data } of d.activity.values()) {
      const groups = new Map<string, InfoSession[]>();
      for (const x of data.sessions) { const k = x.placeId ?? data.placeId ?? ''; groups.set(k, [...(groups.get(k) ?? []), x]); }
      if (!groups.size) groups.set(data.placeId ?? '', []);
      for (const [pid, sessions] of groups) {
        const p = at(pid), live = sessions.filter((x) => x.state !== 'withdrawn');
        out.push({ ...base, key: `${d.datasetId}|activity|${data.id}|${pid}`, type: 'activity', id: data.id, name: data.name, data, ...p, sessions: live, dates: sessions.length ? [...new Set(live.map((x) => x.date))] : p.place?.dates ?? s.event!.days.map((x) => x.date), coser: coserCast(data).length > 0 || isAppearance(data), off: offOf(data) });
      }
    }
    for (const { data } of d.material.values()) for (const offer of data.offers) {
      const act = offer.activityId ? d.activity.get(offer.activityId)?.data : undefined, p = at(offer.placeId ?? act?.placeId), sessions = (offer.sessions ?? act?.sessions ?? []).filter((x) => x.state !== 'withdrawn');
      out.push({ ...base, key: `${d.datasetId}|material|${data.id}|${offer.id}`, type: 'material', id: data.id, name: data.name, data, offer, ...p, sessions, dates: sessions.length ? [...new Set(sessions.map((x) => x.date))] : p.place?.dates ?? [], coser: false, off: offOf(data) ?? offOf(offer) ?? OFFER_OFF[offer.availability] ?? null });
    }
  }
  return out;
}, deps);
export const dateOf = (s: State, day = s.day): string => s.event!.days.find((d) => d.id === day)?.date ?? '';
/** 所选日期的资料；撤回的不显示，取消的保留并注明 */
/** 识别行程时自动建的地点只用来放人，不单独列出 */
export const dayItems = once((s) => infoItems(s).filter((x) => !(x.type === 'place' && x.dataset === COSER_SET) && x.off !== '已撤回' && x.dates.includes(dateOf(s))), (s) => [infoItems(s), s.day]);

/** 地图上同一位置的资料放在一起 */
export interface InfoSpot { key: string; level: string; at: [number, number]; access: [number, number]; label: string; code: string | null; space?: string; items: InfoItem[]; noRoute: boolean }
export const infoSpots = once((s): InfoSpot[] => {
  const m = new Map<string, InfoSpot>();
  for (const x of dayItems(s)) {
    const f = x.fix;
    if (!f?.ok || !f.at || !f.level) continue;
    const key = f.rough ? `hall|${f.space}` : f.code ?? `${f.level}|${f.at.map((v) => v.toFixed(1)).join()}`, o = m.get(key);
    if (o) o.items.push(x); else m.set(key, { key, level: f.level, at: f.at, access: f.access!, label: f.rough ? tn(s.venue!.spaces.find((y) => y.id === f.space)!.name) : f.label, code: f.code ?? null, ...(f.space ? { space: f.space } : {}), items: [x], noRoute: f.problem === 'no-route' });
  }
  return [...m.values()];
}, (s) => [dayItems(s)]);
/** 选中的地点有哪些资料 */
export function infoAt(s: State, sel: Selection | null): InfoItem[] {
  if (!sel) return [];
  const spots = infoSpots(s), booth = (code: string) => { const r = s.index?.get(code); return !r ? [] : r.booth.approx ? dayItems(s).filter((x) => x.fix?.rough === r.code) : spots.filter((x) => x.code && s.index!.get(x.code)?.booth === r.booth && (x.code === r.code || !r.split || x.code === r.booth.key || x.code.endsWith('ab'))).flatMap((x) => x.items); };
  if (sel.type === 'info') return spots.find((x) => x.key === sel.key)?.items ?? [];
  if (sel.type === 'booth') return booth(sel.code);
  if (sel.type === 'entry') { const e = s.entries.find((x) => x.id === sel.id), r = e?.ref; return e?.code ? booth(e.code) : r ? dayItems(s).filter((x) => x.dataset === r.dataset && x.type === r.type && x.id === r.id && (!r.offer || x.offer?.id === r.offer)) : []; }
  if (sel.type === 'poi') return spots.filter((x) => x.items.some((i) => i.place?.locator.kind === 'poi' && i.place.locator.poiId === sel.id)).flatMap((x) => x.items);
  return [];
}
export const spotSelection = (x: InfoItem): Selection | null => (!x.fix?.at || !x.fix.ok ? null : x.fix.code ? { type: 'booth', code: x.fix.code } : x.fix.rough ? { type: 'info', key: `hall|${x.fix.space}` } : { type: 'info', key: `${x.fix.level}|${x.fix.at.map((v) => v.toFixed(1)).join()}` });

// ─────────────── 清单条目 ↔ 资料 ───────────────

const itemMap = once((s) => { const m = new Map<string, InfoItem[]>(); for (const x of infoItems(s)) { const k = refKey(x); m.set(k, [...(m.get(k) ?? []), x]); } return m; }, (s) => [infoItems(s)]);
export function itemOf(s: State, r: InfoRef | undefined): InfoItem | null {
  const list = r ? itemMap(s).get(refKey(r)) : undefined;
  return !list ? null : list.find((x) => (r!.offer ? x.offer?.id === r!.offer : !r!.sessions?.length || x.sessions.some((y) => r!.sessions!.includes(y.id)))) ?? list[0]!;
}
export interface RefPlan extends SessionPlan { /** 不能排进路线的原因 */ why: string | null }
/** 条目当天能去的时段。资料已被移除的按普通摊位处理 */
export function refPlan(s: State, e: Entry, day = s.day): RefPlan | null {
  const x = itemOf(s, e.ref);
  if (!x) return null;
  const p = sessionPlan(x.sessions, dateOf(s, day), e.ref!.sessions), some = x.sessions.length > 0;
  const loose = p.open.length + p.vague.length > 0, ready = e.ref!.anytime || !!e.deadline;
  const why = x.off ?? (p.windows.length || !some ? null : !loose ? (x.sessions.some((y) => y.state === 'cancelled') ? '当天的场次已取消' : '这一天没有场次') : ready ? null : '结束时间没有公布，请先在条目里确认怎么安排');
  return { ...p, why };
}
/** 当天的场次，用于显示 */
export const daySessions = (s: State, x: InfoItem, only?: readonly string[]): InfoSession[] => x.sessions.filter((y) => y.date === dateOf(s) && (!only?.length || only.includes(y.id))).sort((a, b) => (a.start ?? '99').localeCompare(b.start ?? '99'));
/** only：只看这几场有没有加入；没有选定场次的条目算全部都加了 */
export const inList = (s: State, x: InfoItem, only?: readonly string[] | null): Entry | undefined => s.entries.find((e) => e.ref && refKey(e.ref) === refKey(x) && (!x.offer || e.ref.offer === x.offer.id) && (e.day == null || e.day === s.day) && (!only || !e.ref.sessions?.length || e.ref.sessions.some((y) => only.includes(y))));

function draftOf(s: State, x: InfoItem, sessions: string[]): Entry {
  const f = x.fix, a = x.type === 'activity' ? (x.data as InfoActivity) : null, d = s.info.datasets.get(x.dataset)!, o = x.offer;
  const code = f?.code ?? f?.rough ?? (f?.problem === 'pending' && x.place?.locator.code ? looseCode(x.place.locator.code, s.event!) : null);
  const links = [...new Set([...x.data.sourceIds, ...(o?.sourceIds ?? [])].flatMap((id) => d.source.get(id)?.data.url ?? []))].map((url) => ({ url }));
  const cast = a ? a.participants.map((p) => p.name).join('、') : '', where = !code && !f?.at ? x.place?.locator.raw ?? x.place?.locator.code ?? '' : '';
  return newEntry({
    code: f?.ok || f?.problem === 'pending' ? code : null, spot: f?.ok && !code && f.at ? { level: f.level!, at: f.at } : null, name: x.name, author: cast || (x.type === 'place' ? (x.data as InfoPlace).organizer ?? '' : ''), links,
    note: [...(a?.requirements ?? []), ...(o?.conditions ?? []), x.data.note, where].filter(Boolean).join('\n'),
    ...(o ? { items: [{ id: newId(), name: x.name, qty: 1, status: 'todo' as const, ...(o.price && o.price.currency === currencyOf(s.event!) ? { price: o.price.amount } : {}) }] } : {}),
    ref: { dataset: x.dataset, type: x.type, id: x.id, ...(sessions.length ? { sessions } : {}), ...(o ? { offer: o.id } : {}) },
  });
}
/** 加入清单。要求每场都到的活动，当天每场各记一条 */
export async function addItem(x: InfoItem, picked: string[] = []): Promise<void> {
  const s = get(), a = x.type === 'activity' ? (x.data as InfoActivity) : null, today = daySessions(s, x).filter(isLive), split = new Set(infoItems(s).filter((y) => refKey(y) === refKey(x) && !y.offer).map((y) => y.key)).size > 1;
  const sets = picked.length ? [picked] : a?.visitRule === 'all_required' && today.length > 1 ? today.map((y) => [y.id]) : [split ? today.map((y) => y.id) : []];
  const list = sets.map((ids) => draftOf(s, x, ids));
  await saveEntries(list);
  toast(list.length > 1 ? tr('已加入清单，共 {0} 场', [list.length]) : tr('已加入清单：{0}', [x.name]), { label: tr('撤销'), run: () => void deleteEntries(list.map((e) => e.id)) });
}
/** 活动需要先领的整理券 */
export function ticketsFor(s: State, x: InfoItem): InfoItem[] {
  if (x.type !== 'activity') return [];
  const ids = (x.data as InfoActivity).relatedActivityIds ?? [];
  return dayItems(s).filter((y) => y.dataset === x.dataset && y.type === 'activity' && ids.includes(y.id) && (y.data as InfoActivity).kind === 'ticket' && !y.off);
}
export const prerequisites = (s: State, e: Entry): string[] => { const x = itemOf(s, e.ref); return x ? ticketsFor(s, x).flatMap((t) => { const o = inList(s, t); return o ? [o.id] : []; }) : []; };

// ─────────────── 写入 ───────────────

const store = async (info: InfoStore, log: InfoBatch[]): Promise<void> => {
  set({ info, infoLog: log });
  try { await db.putInfo(info.eventId, info, log); } catch (e) { console.error(e); toast(tr('保存失败：浏览器存储不可用或空间不足')); }
};
export const contextOf = (s: State, datasetId?: string) => ({ eventId: s.event!.id, timezone: s.event!.timezone, days: s.event!.days, ...(datasetId ? { known: knownIds(s.info.datasets.get(datasetId)) } : {}) });
export function checkInfo(s: State, raw: unknown, strict = false): ExchangeResult & { changes: InfoChange[] } {
  const id = (raw as { datasetId?: unknown } | null)?.datasetId, r = validateExchange(raw, { ...contextOf(s, typeof id === 'string' ? id : undefined), strict });
  return { ...r, changes: previewInfo(s.info, r.file, contextOf(s)) };
}

const changedKeys = (id: string, a: InfoDataset | null | undefined, b: InfoDataset | null | undefined): Set<string> => new Set((['place', 'activity', 'material'] as const).flatMap((t) => [...new Set([...(a?.[t].keys() ?? []), ...(b?.[t].keys() ?? [])])].filter((k) => canonical(a?.[t].get(k)?.data) !== canonical(b?.[t].get(k)?.data)).map((k) => `${id}|${t}|${k}`)));
/** 资料更新后，清单条目只跟着改位置；单场改期时改日期。其余都是用户自己的 */
async function followInfo(changed: ReadonlySet<string>): Promise<number> {
  const s = get(), out: Entry[] = [];
  let touched = 0;
  for (const e of s.entries) {
    const x = itemOf(s, e.ref);
    if (!x) continue;
    const hit = changed.has(refKey(x)) || (x.place && changed.has(`${x.dataset}|place|${x.place.id}`));
    // 没变过的不动：用户可能自己改过编号
    if (hit) touched++; else if (e.code || e.spot) continue;
    const f = x.fix, only = e.ref!.sessions?.length === 1 ? x.sessions.find((y) => y.id === e.ref!.sessions![0]) : undefined;
    const day = only ? s.event!.days.find((d) => d.date === only.date)?.id ?? e.day : e.day;
    const at = f?.ok ? { code: f.code ?? null, spot: f.code ? null : { level: f.level!, at: f.at! } } : { code: e.code, spot: e.spot ?? null };
    if (day !== e.day || at.code !== e.code || JSON.stringify(at.spot) !== JSON.stringify(e.spot ?? null)) out.push({ ...e, ...at, day, updatedAt: Date.now() });
  }
  if (out.length) await saveEntries(out);
  return touched;
}
/** 写入选中的条目。返回提示文字 */
export async function commitInfo(f: ExchangeFile, changes: readonly InfoChange[], picked: ReadonlySet<string>, title: string, failed: InfoBatch['failed'] = []): Promise<void> {
  const s = get(), before = s.info.datasets.get(f.datasetId) ?? null, r = applyInfo(s.info, f, changes, picked);
  const batch: InfoBatch = { at: Date.now(), datasetId: f.datasetId, revision: f.revision, hash: exchangeHash(f), title, added: r.added, updated: r.updated, skipped: r.skipped, failed: failed.slice(0, 200), before };
  await store(r.store, [batch, ...s.infoLog.map(({ before: _b, ...x }) => x)].slice(0, 20));
  const changed = new Set(changes.filter((c) => c.status === 'update').map((c) => `${f.datasetId}|${c.type}|${c.id}`)), n = await followInfo(changed);
  toast([tr('新增 {0} 项，更新 {1} 项', [r.added, r.updated]), n ? tr('清单里有 {0} 条的资料变了', [n]) : null].filter(Boolean).join(tr('，')), { label: tr('撤销'), run: () => void undoLast() }, 9000);
}
export async function undoLast(): Promise<void> {
  const s = get(), b = s.infoLog[0];
  if (!b || b.before === undefined) { toast(tr('没有可以撤销的导入')); return; }
  const now = s.info.datasets.get(b.datasetId);
  await store(undoInfo(s.info, b), s.infoLog.slice(1));
  await followInfo(changedKeys(b.datasetId, b.before, now));
  toast(tr('已撤销最近一次导入'));
}
export async function removeDataset(id: string): Promise<void> {
  const s = get(), old = s.info.datasets.get(id), log = s.infoLog, datasets = new Map(s.info.datasets);
  datasets.delete(id);
  await store({ ...s.info, datasets }, log.map(({ before: _b, ...x }) => x));
  toast(tr('已移除这份资料，清单里的条目保留'), { label: tr('撤销'), run: () => { if (old) void store({ ...get().info, datasets: new Map(get().info.datasets).set(id, old) }, log); } });
}
export async function confirmPlace(x: InfoItem): Promise<void> {
  const s = get();
  await store({ ...s.info, confirmed: [...s.info.confirmed, confirmKey(x.dataset, x.place!)].slice(-500) }, s.infoLog);
  await followInfo(new Set([`${x.dataset}|place|${x.place!.id}`]));
}
/** 备份里附带的资料：整份写入，规则与普通导入相同 */
export async function restoreInfo(files: readonly unknown[]): Promise<number> {
  let n = 0;
  for (const raw of files) {
    const s = get();
    try { const r = checkInfo(s, raw), a = applyInfo(s.info, r.file, r.changes, new Set(r.changes.map((c) => `${c.type}:${c.id}`))); await store(a.store, s.infoLog); n += a.added + a.updated; } catch (e) { console.warn(e); }
  }
  return n;
}
/** 备份要带上的资料；只分享部分条目时只带用到的来源 */
export const infoFiles = (s: State, entries?: readonly Entry[]): ExchangeFile[] => [...s.info.datasets.keys()].filter((id) => !entries || entries.some((e) => e.ref?.dataset === id)).map((id) => exportInfo(s.info, id));
export async function loadInfo(eventId: string): Promise<{ info: InfoStore; infoLog: InfoBatch[] }> {
  const [info, log] = await Promise.all([db.getKv<InfoStore>(`info:${eventId}`), db.getKv<InfoBatch[]>(`infoLog:${eventId}`)]);
  return { info: info?.schema === 1 ? info : emptyInfo(eventId), infoLog: log ?? [] };
}
export const datasetSize = (d: InfoDataset): number => d.place.size + d.activity.size + d.material.size;

// ─────────────── 此刻 ───────────────

/** 展会当地的此刻，每半分钟更新 */
export function useNow(): { date: string; sec: number } {
  const [now, put] = useState(() => eventNow(get().event!.timezone));
  useEffect(() => { const t = setInterval(() => put(eventNow(get().event!.timezone)), 30_000); return () => clearInterval(t); }, []);
  return now;
}
const RANK: Record<Phase, number> = { now: 0, later: 1, unknown: 2, ended: 3 };
/** 多场时取最值得看的一个状态 */
export function itemPhase(list: readonly InfoSession[], now: { date: string; sec: number }): Phase {
  const p = list.filter(isLive).map((x) => (now.date < x.date && x.kind === 'unknown' ? 'unknown' : phaseOf(x, now.date, now.sec)));
  return p.sort((a, b) => RANK[a] - RANK[b])[0] ?? 'unknown';
}
export { castOf };
