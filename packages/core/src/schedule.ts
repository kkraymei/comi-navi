import { normalizeText } from './booth.ts';
import type { ExchangeFile, InfoActivity, InfoPlace, InfoSession, InfoSource, Locator, Participant } from './exchange.ts';
import { looseCode, hallKeys, textHash, cosplaySpaces, type InfoDataset } from './info.ts';
import { tn, tr } from './i18n.ts';
import type { EventIndex } from './pack.ts';
import type { EventPackage, VenuePackage } from './types.ts';

/**
 * 从公开的行程文字里认出 Coser 的在场时间：谁、哪天、在哪个区域、几点到几点。
 * 日文、中文、英文的常见写法都认；认不准的留空并提示，不猜测结束时间。
 */
export interface PresenceTime { kind: 'range' | 'start_only' | 'unknown'; start?: string; end?: string; /** 「頃、左右」之类的约略时间 */ approx?: boolean; note?: string }
export interface PresenceArea { label: string; locator: Locator }
export interface PresenceRow {
  line: number; raw: string; name: string; role: string; work: string; days: number[]; area: PresenceArea | null; times: PresenceTime[]; links: string[];
  /** 明确写了不来、中止 */
  cancelled: boolean; warnings: string[];
}
export interface ScheduleContext { event: EventPackage; venue: VenuePackage; index: EventIndex; pending?: boolean }

// ─────────────── 时间 ───────────────

const T = '[\\ue000-\\uf0ff]';
const APPROX = '(頃|ごろ|ころ|くらい|ぐらい|前後|前后|左右|ish)';
const SEP = '(?:から|より|[-~〜ー–—―→]+|到|至|to\\b|until\\b|till\\b)';
const END = '(?:まで|迄|前|止|結束|结束|終了|终了|撤収|撤退|離脱|离场|退场|end\\b)';
const START = '(?:から|より|[-~〜–—→]+|起|开始|開始|以降|以后|以後|之后|スタート|start\\b|onwards?\\b)';
const BREAK = '(?:休憩|休息|離席|離脱中|昼食|お昼|午休|吃饭|不在|break|lunch)';
const OTHER = '(?:更衣(?:室)?|着替え?|登録|受付|入場|入场|到着|到达|集合|出発|出发|开场|開場|開会)';
const VAGUE: [RegExp, string][] = [
  [/終日|全天|一日中|一整天|丸一日|ずっと|all\s*day/i, '全天'], [/午前中?|上午|morning/i, '上午'], [/お昼|昼頃|中午|noon/i, '中午'], [/午後|下午|afternoon/i, '下午'], [/夕方|傍晚|evening/i, '傍晚'], [/未定|不定|待定|未公布|TBD|TBA/i, '未定'],
];
export const VAGUE_WORDS = VAGUE.map(([, w]) => w);
const hm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export interface TimesResult { times: PresenceTime[]; rest: string; warnings: string[] }
export function parseTimes(text: string): TimesResult {
  const warnings: string[] = [], clocks: { min: number; half: 'am' | 'pm' | null }[] = [];
  let s = normalizeText(text)
    // 11-13時、11~1pm：只有后一个写了单位
    .replace(/(?<![\d:/.])(\d{1,2})(?=\s*[-~〜ー–—]\s*\d{1,2}\s*(?:時(?!間)|时(?!间)|点|點))/g, '$1時')
    .replace(/(?<![\d:/.])(\d{1,2})(?=\s*[-~〜–—]\s*\d{1,2}(?::\d{2})?\s*[ap]\.?m)/gi, '$1:00')
    .replace(/(?<![\d:/.]|企業\s*|企业\s*|企業ブース\s*)([01]\d|2[0-3])([0-5]\d)(\s*[-~〜–—]\s*)([01]\d|2[0-3])([0-5]\d)(?![\d:])/g, '$1:$2$3$4:$5');
  s = s.replace(/(?:(午前|午後|上午|下午|中午|晚上|[ap]\.?m\.?)\s*)?(?<!\d)(?:(\d{1,2}):([0-5]\d)(?!\d)|(\d{1,2})\s*(?:時(?!間)|时(?!间)|点|點)\s*(?:([0-5]?\d)\s*分|(半)|([0-5]\d)(?!\d))?|(\d{1,2})(?=\s*[ap]\.?m\b))(?:\s*([ap])\.?m\b\.?)?/gi, (all, pre?: string, h1?: string, m1?: string, h2?: string, m2?: string, half?: string, m3?: string, h3?: string, post?: string) => {
    const h = Number(h1 ?? h2 ?? h3), m = half ? 30 : Number(m1 ?? m2 ?? m3 ?? 0), mark = (post ?? pre ?? '').toLowerCase();
    if (h > 24 || m > 59 || h * 60 + m > 1440) return all;
    const part = /^(?:午後|下午|晚上|中午|p)/.test(mark) ? 'pm' : /^(?:午前|上午|a)/.test(mark) ? 'am' : null;
    clocks.push({ min: ((part === 'pm' && h < 11) || (part === 'pm' && h === 11 && mark !== '中午') ? h + 12 : part === 'am' && h === 12 ? 0 : h) * 60 + m, half: part });
    return String.fromCharCode(0xe000 + clocks.length - 1);
  });
  const at = (c: string) => clocks[c.charCodeAt(0) - 0xe000]!, take = (re: RegExp, f: (m: string[]) => void) => { s = s.replace(re, (...a) => { f(a as string[]); return '\n'; }); };
  /** 补全上午、下午。漫展不会在凌晨，1:00–3:00 理解为下午 */
  const span = (a: string, b?: string): { from: number; to: number } => {
    const x = at(a), y = b ? at(b) : null;
    let from = x.min, to = y ? y.min : -1;
    if (y && !x.half && y.half === 'pm' && from < 720 && from + 720 < to) from += 720;
    if (!x.half && from < 420) { from += 720; warnings.push(tr('{0} 按下午理解', [hm(x.min)])); }
    if (y && !y.half && to <= from && to < 720) to += 720;
    return { from, to: Math.min(to, 1439) };
  };
  const breaks: { from: number; to: number }[] = [], ranges: { from: number; to: number; approx: boolean }[] = [], opens: { from: number; approx: boolean }[] = [], ends: { to: number; approx: boolean }[] = [];
  const near = '[^\\ue000-\\uf0ff\\n、,，。;；/|]{0,4}';
  for (const p of [`${BREAK}${near}(${T})\\s*${SEP}\\s*(${T})`, `(${T})\\s*${SEP}\\s*(${T})${near}${BREAK}`]) take(new RegExp(p, 'gi'), (m) => breaks.push(span(m[1]!, m[2])));
  // 更衣、入场之类的时间不是在场时间
  take(new RegExp(`${OTHER}\\s*:?\\s*${T}(?!\\s*${SEP})|(?<!${SEP}\\s*)${T}\\s*${APPROX}?\\s*(?:に|から)?\\s*${OTHER}`, 'gi'), () => undefined);
  take(new RegExp(`(${T})\\s*${APPROX}?\\s*${SEP}\\s*(?:約|约)?\\s*(${T})\\s*${APPROX}?(?:\\s*(?:まで|迄|止))?`, 'gi'), (m) => ranges.push({ ...span(m[1]!, m[3]), approx: !!(m[2] ?? m[4]) }));
  take(new RegExp(`(?:[-~〜–—]|until|till|by|到|${END})\\s*:?\\s*(${T})\\s*${APPROX}?|(${T})\\s*${APPROX}?\\s*${END}`, 'gi'), (m) => ends.push({ to: span((m[1] ?? m[3])!).from, approx: !!(m[2] ?? m[4]) }));
  const about = /約|约|大约|大概|around|about/i.test(s);
  take(new RegExp(`(?:約|约)?\\s*(${T})\\s*${APPROX}?\\s*${START}?`, 'gi'), (m) => opens.push({ from: span(m[1]!).from, approx: !!m[2] || about }));

  // 「11:00〜」后面另写「15:00 撤収」，合成一段
  for (const e of ends) {
    const o = opens.findLastIndex((x) => x.from < e.to);
    if (o >= 0) { const [x] = opens.splice(o, 1); ranges.push({ from: x!.from, to: e.to, approx: x!.approx || e.approx }); }
  }
  const lone = ends.filter((e) => !ranges.some((r) => r.to === e.to));
  let times: PresenceTime[] = [];
  for (const r of ranges.sort((a, b) => a.from - b.from)) {
    if (r.to <= r.from) { warnings.push(tr('结束时间不晚于开始时间，只保留了开始时间')); opens.push(r); continue; }
    // 休息时间从中间扣掉
    let parts = [{ from: r.from, to: r.to }];
    for (const b of breaks) parts = parts.flatMap((p) => (b.to <= p.from || b.from >= p.to ? [p] : [{ from: p.from, to: b.from }, { from: b.to, to: p.to }].filter((x) => x.to > x.from)));
    for (const p of parts) times.push({ kind: 'range', start: hm(p.from), end: hm(p.to), ...(r.approx ? { approx: true } : {}) });
  }
  for (const o of opens) times.push({ kind: 'start_only', start: hm(o.from), ...(o.approx ? { approx: true } : {}) });
  for (const e of lone) times.push({ kind: 'unknown', note: tr('只写了结束时间 {0}', [hm(e.to)]) });
  times = times.filter((x, i) => times.findIndex((y) => y.start === x.start && y.end === x.end && y.note === x.note) === i).sort((a, b) => (a.start ?? '99').localeCompare(b.start ?? '99'));
  if (!times.length) for (const [re, word] of VAGUE) if (re.test(s)) { times.push({ kind: 'unknown', note: tr(word) }); s = s.replace(re, '\n'); break; }
  return { times, rest: s.replace(new RegExp(T, 'g'), ' ').replace(/約|约/g, ' '), warnings };
}

// ─────────────── 日期 ───────────────

export const WEEK: Record<string, string> = { 一: '月', 二: '火', 三: '水', 四: '木', 五: '金', 六: '土', 日: '日', 天: '日' };
export interface DaysResult { days: number[]; rest: string; /** 写了日期，但不在会期内 */ off: string[] }
export function findDays(text: string, e: EventPackage): DaysResult {
  const got = new Set<number>(), off: string[] = [], add = (n: number, raw: string) => { if (e.days.some((d) => d.id === n)) got.add(n); else off.push(raw.trim()); };
  const byDate = (m: number, d: number, raw: string, y?: number) => { const x = e.days.find((q) => Number(q.date.slice(5, 7)) === m && Number(q.date.slice(8)) === d && (!y || Number(q.date.slice(0, 4)) === y)); if (x) got.add(x.id); else off.push(raw.trim()); };
  const digits = (list: string) => { const n = [...list.matchAll(/[1-9]/g)].map((x) => Number(x[0])); return /[~〜-]/.test(list) && n.length === 2 ? Array.from({ length: Math.max(1, n[1]! - n[0]! + 1) }, (_, i) => n[0]! + i) : n; };
  const s = normalizeText(text)
    .replace(/全日程|全日参加|[3三]日間|三天(?:都|全)|每天|毎日|every\s*day/gi, () => { e.days.forEach((d) => got.add(d.id)); return ' '; })
    .replace(/((?:[1-9]\s*[・･,、&+/~〜-]\s*)*[1-9])\s*日目/g, (raw, l: string) => { digits(l).forEach((n) => add(n, raw)); return ' '; })
    .replace(/\bday\s*([1-9](?:\s*[・･,&+/~〜-]\s*(?:day\s*)?[1-9](?![\d:時时点]))*)(?![\d:])/gi, (raw, l: string) => { digits(l).forEach((n) => add(n, raw)); return ' '; })
    .replace(/第\s*([1-9一二三四])\s*[日天]/g, (raw, n: string) => { add('一二三四'.includes(n) ? '一二三四'.indexOf(n) + 1 : Number(n), raw); return ' '; })
    .replace(/(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?!\d)/g, (raw, y: string, m: string, d: string) => { byDate(Number(m), Number(d), raw, Number(y)); return ' '; })
    .replace(/(?<![\d/:.])(1[0-2]|0?[1-9])\s*[/月]\s*(3[01]|[12]\d|0?[1-9])\s*日?(?![\d/:])/g, (raw, m: string, d: string) => { byDate(Number(m), Number(d), raw); return ' '; })
    .replace(/(?<![\d:.])([12]?\d|3[01])\s*[日号](?![目間间馆館])/g, (raw, d: string) => { const x = e.days.find((q) => Number(q.date.slice(8)) === Number(d)); if (!x) return raw; got.add(x.id); return ' '; })
    .replace(/[(（]\s*[月火水木金土日一二三四五六]\s*(?:曜日?)?(?:\s*[・･]?\s*祝)?\s*[)）]/g, ' ')
    .replace(/([月火水木金土日])曜日?|(?:周|星期|礼拜)([一二三四五六日天])/g, (raw, a?: string, b?: string) => { const hit = e.days.filter((d) => d.weekday === (a ?? WEEK[b!])); if (hit.length !== 1) return got.size ? ' ' : raw; got.add(hit[0]!.id); return ' '; });
  return { days: [...got].sort(), rest: s, off };
}

// ─────────────── 地点 ───────────────

/** 本届可选的 Cosplay 区，外加屋顶展场 */
export function presenceAreas(c: Pick<ScheduleContext, 'event' | 'venue'>): PresenceArea[] {
  const zones = c.event.zones.filter((z) => z.kind === 'cosplay').map((z) => ({ label: tn(z.name), locator: { kind: 'zone', zoneId: z.id } as Locator }));
  const ids = [...cosplaySpaces(c.event), ...c.venue.spaces.filter((s) => /屋上/.test(s.name)).map((s) => s.id)];
  return [...ids.flatMap((id) => { const s = c.venue.spaces.find((x) => x.id === id); return s ? [{ label: tn(s.name), locator: { kind: 'zone', spaceId: id } as Locator }] : []; }), ...zones];
}
const GENERIC = /(?:コスプレ|コス|cos(?:play)?|角色扮演)\s*(?:エリア|広場|ひろば|スペース|会場|区域|区|區|area|zone|space)/gi;
export function findArea(text: string, c: ScheduleContext): { area: PresenceArea | null; rest: string; vague: boolean } {
  let s = normalizeText(text), area: PresenceArea | null = null, vague = false;
  const eat = (raw: string, a: PresenceArea) => { area ??= a; s = s.replace(raw, ' \n '); };
  // 单独的 E8、W3 在这里指馆，不是块名
  s = s.replace(/(?<![A-Za-z東东西南企業])([EWS])\s?(\d)(?![\d.:a-z-])/g, (raw, a: string, n: string) => { const name = { E: '東', W: '西', S: '南' }[a]! + n; return c.venue.spaces.some((x) => x.kind === 'hall' && hallKeys(x.name)[0] === name) ? name : raw; });
  for (const h of c.index.scan(s)) if (h.result.ok) { const { code, booth } = h.result.value; eat(h.raw, { label: code, locator: { kind: booth.kind, code } }); }
  if (!area && c.pending) for (const m of s.matchAll(/企業\s*(?:ブース)?\s*\d{4}|[東东西南]\s*\d?\s*[ァ-ヺぁ-ゖA-Za-z]\s*-?\s*\d{2}\s*(?:ab|a|b)?(?![\da-z])/gi)) { const code = looseCode(m[0], c.event); if (code) eat(m[0], { label: code, locator: { kind: code.startsWith('企業') ? 'corporate' : 'circle', code } }); }
  const space = (id: string): PresenceArea => ({ label: tn(c.venue.spaces.find((x) => x.id === id)!.name), locator: { kind: 'zone', spaceId: id } });
  for (const m of s.matchAll(/(?:[東东西南]\s*(?:館|馆|展示棟|展厅)?\s*|\b(?:east|west|south)\s*(?:hall\s*)?)(\d)\s*(?:号馆|号館|ホール|hall|館|馆)?(?![\d:])/gi)) {
    const key = hallKeys(m[0])[0], hit = c.venue.spaces.find((x) => x.kind === 'hall' && hallKeys(x.name)[0] === key);
    if (hit) eat(m[0], space(hit.id));
  }
  // 「3号馆」「4.1H」：馆名里只有数字的场馆
  for (const m of s.matchAll(/(?<![\w.])(\d{1,2}(?:\.\d)?)\s*(?:号馆|號館|号館|馆|館|H(?![a-z]))/gi)) {
    const hit = c.venue.spaces.find((x) => x.kind === 'hall' && /^([\d.]+)\s*(?:号馆|H)$/.exec(x.name)?.[1] === m[1])?.id ?? c.event.numbering.halls?.find((x) => x.hall === m[1])?.space;
    if (hit) eat(m[0], space(hit));
  }
  const roof = c.venue.spaces.find((x) => /屋上/.test(x.name));
  for (const m of s.matchAll(/屋上(?:展示場|庭園|緑化広場|エリア)?|屋顶(?:展场|摄影区)?|天台|roof\s*top/gi)) if (roof) eat(m[0], space(roof.id));
  for (const x of c.venue.spaces) for (const n of [x.name, tn(x.name)]) if (n.length > 3 && s.includes(n)) eat(n, space(x.id));
  if (GENERIC.test(s)) {
    GENERIC.lastIndex = 0;
    const list = [...cosplaySpaces(c.event).map(space), ...c.event.zones.filter((z) => z.kind === 'cosplay').map((z) => ({ label: tn(z.name), locator: { kind: 'zone', zoneId: z.id } as Locator }))];
    if (!area) { if (list.length === 1) area = list[0]!; else vague = true; }
    s = s.replace(GENERIC, ' \n ');
  }
  GENERIC.lastIndex = 0;
  return { area, rest: s, vague };
}

// ─────────────── 名字、角色、作品 ───────────────

const LABEL = {
  name: /(?:CN|コスネーム|コスプレイヤー|レイヤー|cos(?:er|player)|名前|昵称|出演(?:者)?|name)\s*[:：]\s*([^\n,，、|/(（]+)/i,
  role: /(?:キャラ(?:クター)?|角色|衣装|扮演|cos(?:play)?|コス|character|role)\s*[:：]\s*([^\n,，、|/(（]+)/i,
  work: /(?:作品(?:名)?|原作|ジャンル|series|title)\s*[:：]\s*([^\n,，、|/(（]+)/i,
};
const NOISE = /参加|予定|スケジュール|お知らせ|告知|お品書|行程|日程|安排|计划|よろしく|お願い|ぜひ|撮影|声|コスプレ|コミケ|^c\d{2,3}$|comiket|schedule|本日|明日|会場|会场|场照|大家|欢迎|整理|列|時間|时间|場所|地点|エリア|位置|在场|出没|予告|^(?:in|at|cos|coser|コス|と|で|に|は|の|を|まで|います|待ってます)$/i;
const tidy = (s: string) => s.replace(/^[\s\-–—~〜・･:：*●○◎◆◇■□▼▽▶▷★☆※→>#.|]+|[\s\-–—~〜・･:：*●○◎◆◇■□▼▽▶▷★☆※→>|]+$/g, '').replace(/\s+/g, ' ').trim();

interface Who { name: string; role: string; work: string; links: string[]; labeled: boolean }
function findWho(text: string, hasName: boolean): Who {
  const links = [...text.matchAll(/https?:\/\/[^\s、，)）]+/g)].map((m) => m[0]);
  let s = text.replace(/https?:\/\/[^\s、，)）]+/g, ' '), name = '', role = '', work = '', labeled = false;
  for (const k of ['name', 'work', 'role'] as const) { const m = LABEL[k].exec(s); if (m) { const v = tidy(m[1]!); if (k === 'name') { name = v; labeled = true; } else if (k === 'work') work = v; else role = v; s = s.replace(m[0], '\n'); } }
  s = s.replace(/(?:時間|时间|場所|地点|エリア|日時|日期|time|place|date)\s*[:：]/gi, '\n').replace(/#[^\s#]+/g, ' ');
  s = s.replace(/[『「《]([^』」》]+)[』」》]/g, (_, w: string) => { if (!work) work = tidy(w); return '\n'; });
  // 「名字@ID」或「名字@作品」
  s = s.replace(/([^\s@、,，|/(（]*)@([A-Za-z0-9_]{2,20})(?![A-Za-z0-9_])/g, (_, n: string, id: string) => { if (!name) { name = tidy(n) || `@${id}`; labeled = true; } return '\n'; });
  s = s.replace(/([^\s@、,，|/(（]+)@([^\s@、,，|/(（]+)/g, (_, n: string, w: string) => { if (!name) { name = tidy(n); labeled = true; } if (!work) work = tidy(w); return '\n'; });
  s = s.replace(/([^\s、,，|/]+)\s*(?:饰演?|扮演|\bcos(?:play(?:ing)?)?\b|\bas\b)\s*([^\s、,，|/(（]+)/gi, (all, n: string, r: string) => { if (NOISE.test(tidy(n)) || NOISE.test(tidy(r))) return all; if (!name && !hasName) name = tidy(n); role ||= tidy(r); return '\n'; });
  s = s.replace(/\s*[(（]([^)）]+)[)）]/g, (_, x: string) => { const p = x.split(/[/／・]/).map(tidy).filter((y) => y && !NOISE.test(y)); if (p.length > 1) { work ||= p[0]!; role ||= p[1]!; } else if (p[0]) work ||= p[0]; return '\n'; });
  s = s.replace(/(^|\n)\s*(?:cos(?:play(?:ing)?)?|コス|衣装|饰演?|扮演|as)\s+(?=\S)/gi, '$1');
  let rest = s.split(/[\n|/／、,，;；【】[\]]+|\s[-–—]\s|:\s/).map(tidy).filter((x) => x && !NOISE.test(x) && !/^[\d\s.:-]+$/.test(x) && !/[。！？!?]/.test(x) && x.length <= 40);
  // 只有一段、中间有空格：前面是名字，后面是角色。整段都是拉丁字母的当作一个名字
  if (rest.length === 1 && !(name || hasName) && !role && /\s/.test(rest[0]!) && /[^\u0000-\u024f]/.test(rest[0]!)) { const [a, ...b] = rest[0]!.split(' '); rest = [a!, b.join(' ')]; }
  if (!name && !hasName) name = rest.shift() ?? '';
  role ||= rest.shift() ?? '';
  work ||= rest.shift() ?? '';
  return { name, role, work, links, labeled };
}

/** 逐行识别。名字、日期、地点可以写在前面几行，后面的时间沿用 */
export function parsePresence(text: string, c: ScheduleContext): { rows: PresenceRow[]; ignored: { line: number; raw: string }[] } {
  const rows: PresenceRow[] = [], ignored: { line: number; raw: string }[] = [];
  const cx = { days: [] as number[], area: null as PresenceArea | null, name: '', role: '', work: '', links: [] as string[], used: false };
  let gap = false, head: { line: number; raw: string } | null = null;
  /** 当成名字、后面却没有任何行程用到的一行，也要说明没有用到 */
  const drop = () => { if (head && !cx.used) ignored.push(head); head = null; };
  text.replace(/^\ufeff/, '').split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) { gap = true; return; }
    const apart = gap; gap = false;
    const d = findDays(raw, c.event), t = parseTimes(d.rest), a = findArea(t.rest, c), cancelled = /不参加|欠席|お休み|不来了?|去不了|缺席|行けな|行きません|中止|キャンセル|取消|cancell?ed/i.test(raw);
    const rest = a.rest.replace(/不参加|欠席|お休み|不来了?|去不了|缺席|中止|キャンセル|取消|cancell?ed/gi, ' '), who = findWho(rest, !!cx.name && !cx.used);
    if (!t.times.length && !cancelled) {
      // 没有时间的一行：是后面几行共用的名字、日期或地点
      if (d.days.length) cx.days = d.days;
      if (a.area) cx.area = a.area;
      if (who.name || who.role || who.work) {
        if (who.name && (cx.used || who.labeled || !cx.name)) { drop(); head = { line: i + 1, raw }; Object.assign(cx, { name: who.name, role: who.role, work: who.work, links: who.links, used: false }); }
        else { cx.role = who.role || who.name || cx.role; cx.work = who.work || cx.work; cx.links = [...cx.links, ...who.links]; }
      } else if (who.links.length) { const last = rows.at(-1); if (last && (cx.used || !cx.name)) last.links.push(...who.links); else cx.links = [...cx.links, ...who.links]; }
      else if (!d.days.length && !a.area) ignored.push({ line: i + 1, raw });
      return;
    }
    // 隔了空行、自带名字与角色的表格行：不再属于上面那个人
    if (apart && cx.used && raw.split(/[|｜\t]/).length > 2) { const w = findWho(rest, false); if (w.name && w.role) Object.assign(cx, { name: '', role: '', work: '', links: [], used: false }); }
    // 同一人的多行时间：第二行起剩下的文字是角色，除非写明了是谁
    const same = cx.name && cx.used ? findWho(rest, true) : who, own = same.name || cx.name, area = a.area ?? cx.area, days = d.days.length ? d.days : d.off.length ? [] : cx.days;
    const row: PresenceRow = {
      line: i + 1, raw: raw.trim(), name: own, role: same.role || (same.name ? '' : cx.role), work: same.work || (same.name ? '' : cx.work), days, area, times: t.times.length ? t.times : [{ kind: 'unknown' }], links: [...new Set([...(same.name ? [] : cx.links), ...same.links])], cancelled, warnings: [...t.warnings],
    };
    if (d.off.length) row.warnings.push(tr('{0} 不是这场展会的日期', [d.off.join(' ')]));
    if (a.vague) row.warnings.push(tr('本届有多个 Cosplay 区，请选择'));
    if (!same.name && cx.name) cx.used = true;
    if (d.days.length && !cx.name) cx.days = d.days;
    rows.push(row);
  });
  drop(); ignored.sort((a, b) => a.line - b.line);
  // 同一人、同一天、同一地点分几行写的，合成一条
  const out: PresenceRow[] = [];
  for (const r of rows) {
    const o = out.find((x) => x.name && x.name === r.name && x.role === r.role && x.days.join() === r.days.join() && x.area?.label === r.area?.label && x.cancelled === r.cancelled);
    if (o) { o.times = [...o.times, ...r.times]; o.raw += `\n${r.raw}`; o.warnings = [...new Set([...o.warnings, ...r.warnings])]; o.links = [...new Set([...o.links, ...r.links])]; } else out.push(r);
  }
  return { rows: out, ignored };
}
/** 文字看起来像 Coser 行程（用来提示换到专门的识别） */
export const looksLikePresence = (text: string): boolean => /コスプレ|コス|cos(?:er|play)?\b|レイヤー|cosplay\s*区|CN\s*[:：]/i.test(text) && parseTimes(text).times.length > 0;

// ─────────────── 写成活动资料 ───────────────

export const COSER_SET = 'user.coser';
export type PresenceOrigin = 'participant' | 'official' | 'secondary' | 'user';
export interface PresenceOptions {
  origin: PresenceOrigin; url?: string; now?: number;
  /** 已保存的 Coser 资料：沿用编号，改时间不会变成另一个人 */
  existing?: InfoDataset | undefined;
  /** replace：同一天的时间以这次为准；append：再加一场 */
  mode?: 'replace' | 'append';
}
const placeKey = (l: Locator) => l.code ?? l.spaceId ?? l.zoneId ?? l.raw ?? 'none';

/** 需要已有名字、日期；缺的由界面先补上 */
export function presenceToExchange(rows: readonly PresenceRow[], c: ScheduleContext, o: PresenceOptions): ExchangeFile {
  const stamp = new Date(o.now ?? Date.now()).toISOString(), sources = new Map<string, InfoSource>(), places = new Map<string, InfoPlace>(), acts = new Map<string, InfoActivity>(), touched = new Set<string>();
  const title = { participant: tr('本人公开的行程'), official: tr('主办方或企业公告'), secondary: tr('他人转述'), user: tr('自己录入') }[o.origin];
  const source = (url: string | undefined): string => {
    const id = `src-${textHash(`${o.origin}|${url ?? ''}`)}`;
    if (!sources.has(id)) sources.set(id, o.existing?.source.get(id)?.data ?? { id, title, kind: o.origin, retrievedAt: stamp, ...(url ? { url } : {}) });
    return id;
  };
  const nameKey = (s: string) => normalizeText(s).toLowerCase().replace(/\s+/g, '');
  /** 只说这一天不来、没写地点：这个人当天在各处的场次一起取消 */
  const cancelAll = (r: PresenceRow, sourceIds: string[]): boolean => {
    const dates = r.days.map((d) => c.event.days.find((x) => x.id === d)!.date), all = new Map([...(o.existing?.activity ?? [])].map(([id, x]) => [id, x.data] as const));
    for (const [id, a] of acts) all.set(id, a);
    let hit = false;
    for (const [id, a] of all) if (a.participants.some((p) => nameKey(p.name) === nameKey(r.name)) && a.sessions.some((x) => dates.includes(x.date))) {
      hit = true;
      acts.set(id, { ...a, sessions: a.sessions.map((x) => (dates.includes(x.date) ? { ...x, state: 'cancelled', sourceIds } : x)) });
      const p = a.placeId && o.existing?.place.get(a.placeId)?.data;
      if (p && !places.has(p.id)) places.set(p.id, p);
    }
    return hit;
  };
  for (const r of rows) {
    const url = [...r.links, o.url].find((u) => u && /^https?:\/\//.test(u)), src = source(url), sourceIds = [src], dates = r.days.map((d) => c.event.days.find((x) => x.id === d)!.date);
    const sure = o.origin === 'participant' || o.origin === 'official' ? 'confirmed' as const : o.origin === 'secondary' ? 'tentative' as const : 'unknown' as const;
    if (r.cancelled && !r.area && cancelAll(r, sourceIds)) continue;
    const locator: Locator = r.area?.locator ?? { kind: 'unknown' }, pid = `at-${textHash(placeKey(locator) + (locator.code ? dates.join() : ''))}`;
    const oldPlace = places.get(pid) ?? o.existing?.place.get(pid)?.data;
    places.set(pid, { id: pid, name: r.area?.label ?? tr('地点未公布'), confidence: 'unknown', state: 'active', sourceIds: oldPlace?.sourceIds ?? sourceIds, locator, dates: [...new Set([...(oldPlace?.dates ?? []), ...dates])].sort() });
    const id = `cos-${textHash(`${nameKey(r.name)}|${pid}`)}`, old = acts.get(id) ?? o.existing?.activity.get(id)?.data;
    let sessions = [...(old?.sessions ?? [])];
    for (const d of r.days) {
      const date = c.event.days.find((x) => x.id === d)!.date, append = o.mode === 'append' || touched.has(`${id}|${d}`), mine = sessions.filter((x) => x.date === date);
      const make = (t: PresenceTime, sid: string): InfoSession => ({ id: sid, date, kind: t.kind, ...(t.start ? { start: t.start } : {}), ...(t.end ? { end: t.end } : {}), confidence: t.approx && sure === 'confirmed' ? 'tentative' : sure, state: r.cancelled ? 'cancelled' : 'active', sourceIds, ...(t.note || t.approx ? { note: [t.note, t.approx ? tr('约略时间') : ''].filter(Boolean).join('，') } : {}) });
      const alike = (a: InfoSession, t: PresenceTime) => a.start === t.start && a.end === t.end;
      if (r.cancelled) { sessions = mine.length ? sessions.map((x) => (x.date === date ? { ...x, state: 'cancelled', sourceIds } : x)) : [...sessions, make(r.times[0]!, `d${d}-1`)]; }
      else if (append) { let n = Math.max(0, ...mine.map((x) => Number(/-(\d+)$/.exec(x.id)?.[1] ?? 0))); sessions = [...sessions, ...r.times.filter((t) => !mine.some((x) => alike(x, t))).map((t) => make(t, `d${d}-${++n}`))]; }
      else {
        const next = r.times.map((t, i) => make(t, `d${d}-${i + 1}`)).map((x) => { const was = mine.find((y) => y.id === x.id); return was && alike(was, x as PresenceTime) && was.state === x.state ? { ...x, sourceIds: was.sourceIds, confidence: was.confidence } : x; });
        // 这次没有再提到的旧时段标为撤回，不留着误导
        const gone = mine.filter((x) => !next.some((y) => y.id === x.id)).map((x) => ({ ...x, state: 'withdrawn' as const }));
        sessions = [...sessions.filter((x) => x.date !== date), ...next, ...gone];
      }
      touched.add(`${id}|${d}`);
    }
    const role = r.role || old?.participants[0]?.role, work = r.work ? [r.work] : old?.works;
    const who: Participant = { name: r.name, kind: o.origin === 'official' && locator.kind === 'corporate' ? 'official_coser' : 'community_coser', sourceIds: old?.participants[0]?.sourceIds ?? sourceIds, ...(role ? { role } : {}) };
    acts.set(id, {
      id, name: role ? `${r.name}（${role}）`.slice(0, 200) : r.name, kind: 'photo', placeId: pid, confidence: sessions.some((x) => x.confidence === 'confirmed') ? 'confirmed' : sure, state: 'active', sourceIds: old?.sourceIds ?? sourceIds, participants: [who],
      sessions: sessions.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)), visitRule: 'any_one', ...(work?.length ? { works: work } : {}),
    });
  }
  // 沿用的旧场次可能引用以前的来源
  for (const a of acts.values()) for (const id of [...a.sourceIds, ...a.participants.flatMap((p) => p.sourceIds), ...a.sessions.flatMap((x) => x.sourceIds)]) { const s = !sources.has(id) && o.existing?.source.get(id)?.data; if (s) sources.set(id, s); }
  for (const p of places.values()) for (const id of p.sourceIds) { const s = !sources.has(id) && o.existing?.source.get(id)?.data; if (s) sources.set(id, s); }
  return { format: 'cmmap.import', schema: 1, eventId: c.event.id, timezone: c.event.timezone, datasetId: COSER_SET, revision: (o.existing?.revision ?? 0) + 1, generatedAt: stamp, sources: [...sources.values()], places: [...places.values()], activities: [...acts.values()], materials: [] };
}
