import { normalizeText } from './booth.ts';
import type { Confidence, InfoActivity, InfoMaterial, InfoPlace, InfoSession, InfoOffer, Participant } from './exchange.ts';
import { cleanCode, isCoser, isLive, type PlaceFix } from './info.ts';

/**
 * 活动资料的归类：哪些是 Coser 出场、哪些是舞台或打卡任务，以及它们属于哪家企业。
 * 只影响显示，不改动导入的资料；写法不规范的旧资料也能归到正确的地方。
 */
export type InfoSection = 'stage' | 'task' | 'coser' | 'event' | 'goods' | 'place';
export const SECTIONS: readonly InfoSection[] = ['stage', 'task', 'coser', 'event', 'goods', 'place'];
export const COS_WORD = /coser|cosplay|コスプレ|レイヤー|角色扮演|(?<![a-z])cos(?![a-z])/i;
export const TASK_WORD = /打卡|集章|盖章|スタンプ|ミッション|任务|任務|クエスト|check-?\s?in\b|\bmission|\bstamp/i;
const STAGE_WORD = /舞台|ステージ|\bstage\b/i;
/** 与 Coser 无关的活动类型：名称里写着 cos 也不当成 Coser 出场 */
const NOT_CAST = new Set(['task', 'ticket', 'distribution', 'demo', 'game']);
/** 需要去打卡、领取或参加的项目 */
const TODO = new Set(['task', 'ticket', 'distribution', 'game']);

/** 活动里的 Coser。资料把 Coser 写成一般演出者时，按活动类型、名称与角色判断；主持、工作人员不算 */
export function coserCast(a: InfoActivity): Participant[] {
  const said = !NOT_CAST.has(a.kind) && (a.kind === 'photo' || COS_WORD.test([a.name, ...(a.aliases ?? []), ...(a.tags ?? [])].join(' ')));
  return a.participants.filter((p) => isCoser(p) || ((p.kind === 'performer' || p.kind === 'other') && (said || COS_WORD.test(`${p.name} ${p.role ?? ''}`))));
}
/** 整个活动就是 Coser 出场（摄影会、见面会等），而不是有 Coser 参加的舞台或签名会 */
export const isAppearance = (a: InfoActivity): boolean => (a.kind === 'photo' || a.kind === 'meet' || a.kind === 'other') && !(a.kind === 'other' && (STAGE_WORD.test(a.name) || TASK_WORD.test(a.name))) && (coserCast(a).length > 0 || (!a.participants.length && COS_WORD.test(a.name)));

export interface GroupItem {
  type: 'place' | 'activity' | 'material'; name: string; data: InfoPlace | InfoActivity | InfoMaterial; offer?: InfoOffer; place: InfoPlace | null; fix: Pick<PlaceFix, 'code' | 'label'> | null; sessions: InfoSession[]; /** 已取消、售罄等 */ off?: string | null;
}
export function sectionOf(x: GroupItem): InfoSection {
  if (x.type === 'place') return 'place';
  if (x.type === 'material') return x.offer?.method === 'task' || (x.data as InfoMaterial).kind === 'ticket' ? 'task' : 'goods';
  const a = x.data as InfoActivity;
  if (TODO.has(a.kind) || (a.kind === 'other' && !coserCast(a).length && TASK_WORD.test([a.name, ...(a.tags ?? [])].join(' ')))) return 'task';
  if (isAppearance(a)) return 'coser';
  return a.kind === 'stage' || (a.kind === 'other' && STAGE_WORD.test(a.name)) ? 'stage' : 'event';
}

const flat = (s: string): string => normalizeText(s).toLowerCase().replaceAll('东', '東').replace(/\s+/g, '');
/** 企业名的比较形式：去掉空格与「株式会社」之类 */
const firm = (s: string): string => flat(s).replace(/株式会社|有限会社|有限公司|\(株\)|co\.,?ltd\.?|,?inc\.?$/g, '') || flat(s);

export interface InfoGroup<T> { key: string; name: string; /** 企业；其余是社团或区域 */ company: boolean; codes: string[]; works: string[]; summary: string | null; items: T[]; sections: Partial<Record<InfoSection, T[]>> }
/** 按企业归类：同一家的多个摊位、同一摊位的多条地点记录都并到一起 */
export function groupInfo<T extends GroupItem>(items: readonly T[], unnamed: string): InfoGroup<T>[] {
  const corp = (x: T) => x.place?.locator.kind === 'corporate', codeOf = (x: T) => x.fix?.code ?? (x.place?.locator.code ? cleanCode(x.place.locator.code) : '');
  const own = (x: T) => (x.type !== 'place' ? (x.data as InfoActivity).organizer : undefined) ?? (corp(x) ? x.place!.organizer : undefined);
  // 同一摊位号写过的企业名、地点名
  const orgs = new Map<string, Map<string, string>>(), names = new Map<string, string>();
  for (const x of items) if (corp(x)) {
    const code = codeOf(x), o = own(x), n = x.place!.name;
    if (o) orgs.set(code, (orgs.get(code) ?? new Map<string, string>()).set(firm(o), orgs.get(code)?.get(firm(o)) ?? o));
    if (/[^\d\s-]/.test(flat(n).replace(/^(?:企業|企业)/, ''))) { const old = names.get(code); if (!old || n.length < old.length) names.set(code, n); }
  }
  const out = new Map<string, InfoGroup<T>>();
  for (const x of items) {
    const code = codeOf(x), said = orgs.get(code), works = (x.data as InfoPlace).works ?? x.place?.works ?? [];
    const had = own(x);
    let name = had ?? unnamed, company = !!had, key: string;
    if (!had && corp(x)) { company = true; name = (said?.size === 1 ? [...said.values()][0] : said?.get(firm(x.place!.name))) ?? (said ? x.place!.name : names.get(code)) ?? code; }
    if (company) key = `c:${firm(name)}`;
    else if (x.place?.locator.kind === 'circle') { name = x.place.name; key = `p:${code}|${flat(name)}`; }
    else if (x.place) { name = x.fix?.label || x.place.name; key = `z:${flat(name)}`; }
    else { name = works[0] ?? unnamed; key = `w:${works[0] ? flat(name) : ''}`; }
    let g = out.get(key);
    if (!g) out.set(key, g = { key, name, company, codes: [], works: [], summary: null, items: [], sections: {} });
    g.items.push(x); (g.sections[sectionOf(x)] ??= []).push(x);
    if (code && !g.codes.includes(code)) g.codes.push(code);
    for (const w of works) if (!g.works.includes(w)) g.works.push(w);
    g.summary ??= x.place?.summary ?? null;
  }
  const order = (g: InfoGroup<T>) => (g.codes[0] ?? '~').replace(/^企業-?/, '');
  const busy = (g: InfoGroup<T>) => Number(!(g.sections.stage || g.sections.task || g.sections.coser || g.sections.event));
  return [...out.values()].sort((a, b) => Number(b.company) - Number(a.company) || busy(a) - busy(b) || order(a).localeCompare(order(b)) || a.name.localeCompare(b.name, 'ja'));
}

export interface CastSlot<T> { item: T; sessions: InfoSession[]; /** 只在这个活动的部分场次出场 */ only: string[] | null }
export interface CastRow<T> {
  key: string; name: string; role: string; works: string[]; slots: CastSlot<T>[]; sessions: InfoSession[]; confidence: Confidence;
  /** 活动有多场、多人，但没有写明这个人在哪几场 */
  vague: boolean;
  /** 全部取消时的说明 */
  off: string | null;
  /** 时间没公布时资料里的原话，例如「约 14:00–16:00」 */
  notes: string[];
}
const LEVEL: Record<Confidence, number> = { confirmed: 0, tentative: 1, unknown: 2 };
/** 同一家企业（或区域）某一天的 Coser：一人一行，分散在几个活动里的时段合在一起 */
export function castRows<T extends GroupItem>(items: readonly T[], date: string): CastRow<T>[] {
  const rows: CastRow<T>[] = [];
  for (const x of items) {
    if (x.type !== 'activity') continue;
    const a = x.data as InfoActivity, cast = coserCast(a), today = x.sessions.filter((y) => y.date === date);
    if (!cast.length && !isAppearance(a)) continue;
    for (const p of cast.length ? cast : [null]) {
      const mine = p?.sessionIds ? today.filter((y) => p.sessionIds!.includes(y.id)) : today;
      if (p?.sessionIds && !mine.length) continue;
      const name = p?.name ?? x.name, role = p?.role ?? '', at = rows.find((r) => flat(r.name) === flat(name) && (flat(r.role) === flat(role) || !r.role || !role));
      const slot: CastSlot<T> = { item: x, sessions: mine, only: p?.sessionIds && mine.length < today.length ? mine.map((y) => y.id) : null }, vague = !!p && !p.sessionIds && cast.length > 1 && today.filter(isLive).length > 1;
      if (at) { at.role ||= role; at.slots.push(slot); at.vague ||= vague; at.works = [...new Set([...at.works, ...(a.works ?? [])])]; if (LEVEL[a.confidence] > LEVEL[at.confidence]) at.confidence = a.confidence; }
      else rows.push({ key: `${flat(name)}|${flat(role)}`, name, role, works: [...(a.works ?? [])], slots: [slot], sessions: [], confidence: a.confidence, vague, off: null, notes: [] });
    }
  }
  for (const r of rows) {
    const live = r.slots.filter((y) => !y.item.off);
    r.off = live.length ? null : r.slots[0]!.item.off ?? null;
    const all = (live.length ? live : r.slots).flatMap((y) => y.sessions).sort((a, b) => (a.start ?? '99').localeCompare(b.start ?? '99')), seen = new Set<string>();
    // 一处写了时间、另一处写「未公布」时，以写了时间的为准
    const timed = all.some((y) => y.start && isLive(y));
    r.sessions = all.filter((y) => { const k = `${y.start}|${y.end}|${isLive(y)}`; return (y.start || !timed) && !seen.has(k) && !!seen.add(k); });
    r.notes = [...new Set(r.sessions.filter((y) => y.kind === 'unknown' && y.note && !/^(?:个人)?(?:时间|時間|时段)?(?:未公布|未定|未公開)$/.test(y.note.trim())).map((y) => y.note!.trim()))];
  }
  const first = (r: CastRow<T>) => r.sessions.find((y) => y.start && isLive(y))?.start ?? '99';
  return rows.sort((a, b) => first(a).localeCompare(first(b)) || a.name.localeCompare(b.name, 'ja'));
}

/** 归到企业下面以后，名称里重复的企业名可以省去：「甲｜示例企业」→「甲」 */
export function shortName(name: string, g: Pick<InfoGroup<unknown>, 'name' | 'works' | 'company'>): string {
  if (!g.company || g.works.length > 1) return name;
  const own = [g.name, ...g.works].map(flat), rest = name.split(/\s*[｜|]\s*/).filter((x) => { const t = flat(x); return t && !own.some((o) => o.includes(t) || t === o); });
  return rest.length ? rest.join('｜') : name;
}
