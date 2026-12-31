import { normalizeText } from './booth.ts';
import { tr } from './i18n.ts';
import { WEEK } from './schedule.ts';
import type { EventIndex, ResolveIssue } from './pack.ts';
import type { Entry, EventPackage, Priority } from './types.ts';

export interface ImportRow {
  line: number;
  raw: string;
  /** 识别出的规范编号；失败为 null */
  code: string | null;
  day: number | null;
  draft: Partial<Entry>;
  issue?: ResolveIssue;
  warnings: string[];
}

export interface ImportResult {
  format: 'text' | 'csv' | 'webcatalog';
  rows: ImportRow[];
  /** 被忽略的行（空行、表头等不计） */
  ignored: { line: number; raw: string }[];
}

/** RFC 4180 风格的 CSV/TSV 解析，支持引号内换行。strict：引号没有闭合时报错，而不是把后面的行都并进一格 */
export function parseDelimited(text: string, sep: string, strict = false): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted && strict) throw new Error(tr('CSV 的引号没有闭合，从第 {0} 行开始', [rows.length + 1]));
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const HEADERS: Record<string, RegExp> = {
  code: /^(编号|摊位|摊位号|摊位编号|展位|スペース(番号|no)?|配置(番号)?|space|booth|code)$/i,
  day: /^(日期|天|参加日|开催日|開催日|日|day|date)$/i,
  name: /^(名称|摊主|社团|社团名|サークル(名)?|circle( ?name)?|name)$/i,
  author: /^(作者|作家|ペンネーム|執筆者|author|artist)$/i,
  priority: /^(优先级|優先度|priority|rank)$/i,
  budget: /^(预算|予算|金额|budget|price)$/i,
  tags: /^(标签|タグ|tags?)$/i,
  note: /^(备注|メモ|notes?|memo|备考|備考)$/i,
  url: /^(链接|url|links?|リンク|twitter|x)$/i,
  items: /^(商品|新刊|品书|お品書き|items?)$/i,
  deadline: /^(截止|最晚|締切|deadline)$/i,
  stay: /^(停留|停留分钟|滞在|stay)$/i,
};

export function parsePriority(s: string | undefined): Priority | null {
  if (!s) return null;
  const t = normalizeText(s).trim();
  const stars = (t.match(/[★☆⭐]/g) ?? []).filter((c) => c !== '☆').length;
  if (stars) return Math.max(1, 4 - stars) as Priority;
  if (/^(必去|必买|最优先|最優先|高|S|P1|1|must)$/i.test(t)) return 1;
  if (/^(想去|优先|優先|中|A|P2|2|want)$/i.test(t)) return 2;
  if (/^(顺路|順路|低|B|P3|3|if nearby)$/i.test(t)) return 3;
  if (/^(备选|候補|候选|C|P4|4|maybe)$/i.test(t)) return 4;
  return null;
}

export function parseDay(s: string | undefined, event: EventPackage): number | null {
  if (!s) return null;
  const t = normalizeText(s).trim();
  const m = /(?:^|[^\d])([1-9])\s*日目|^(?:day|d)\s*([1-9])$|第\s*([1-9一二三四])\s*[日天]|^([1-9])$/i.exec(t);
  if (m) {
    const v = m[1] ?? m[2] ?? m[3] ?? m[4]!;
    const n = '一二三四'.includes(v) ? '一二三四'.indexOf(v) + 1 : Number(v);
    return event.days.some((d) => d.id === n) ? n : null;
  }
  const md = /(\d{1,2})\s*[/\-.月]\s*(\d{1,2})/.exec(t);
  if (md) return event.days.find((d) => Number(d.date.slice(5, 7)) === Number(md[1]) && Number(d.date.slice(8, 10)) === Number(md[2]))?.id ?? null;
  return event.days.find((d) => t === d.weekday || t === `${d.weekday}曜` || t === `${d.weekday}曜日` || WEEK[/^(?:周|星期|礼拜)(.)$/.exec(t)?.[1] ?? ''] === d.weekday)?.id ?? null;
}

const num = (s: string | undefined): number | null => {
  if (!s) return null;
  const v = Number(normalizeText(s).replace(/[^\d.]/g, ''));
  return Number.isFinite(v) && /\d/.test(s.normalize('NFKC')) ? v : null;
};
const hhmm = (s: string | undefined): string | null => {
  const m = /^(\d{1,2})[:：](\d{2})/.exec(normalizeText(s ?? '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]!.padStart(2, '0')}:${m[2]}` : null;
};
const splitTags = (s: string | undefined) => (s ?? '').split(/[,、;；|\s]+/).map((t) => t.replace(/^#/, '')).filter(Boolean);

/** コミケWebカタログ / CD-ROM カタログ形式的清单 CSV（首列为 Header / Circle / Color …） */
function importWebCatalog(rows: string[][], index: EventIndex): ImportResult {
  const out: ImportRow[] = [];
  const ignored: ImportResult['ignored'] = [];
  rows.forEach((r, i) => {
    const kind = r[0]?.trim();
    if (kind !== 'Circle') { if (kind === 'UnKnown') ignored.push({ line: i + 1, raw: r.join(',') }); return; }
    const color = Number(r[2]);
    const day = parseDay(r[5], index.pack);
    const sub = r[21]?.trim();
    const text = `${r[6] ?? ''}${r[7] ?? ''}-${(r[8] ?? '').trim()}${sub === '0' ? 'a' : sub === '1' ? 'b' : ''}`;
    const res = index.resolve(text, day);
    const url = r[14]?.trim();
    const cms = r[23]?.trim();
    const draft: Partial<Entry> = {
      name: r[10]?.trim() ?? '', links: [url, cms].filter((u): u is string => !!u && /^https?:/.test(u)).map((u) => ({ url: u })),
      priority: (color === 1 ? 1 : color && color <= 3 ? 2 : 3) as Priority,
      tags: color ? [`色${color}`] : [],
    };
    if (r[12]?.trim()) draft.author = r[12].trim();
    if (r[17]?.trim()) draft.note = r[17].trim();
    if (r[13]?.trim()) draft.items = [{ id: `i${i}`, name: r[13].trim(), qty: 1, status: 'todo' }];
    out.push(row(i + 1, r.slice(0, 12).join(','), res, day, draft));
  });
  return { format: 'webcatalog', rows: out, ignored };
}

function row(line: number, raw: string, res: ReturnType<EventIndex['resolve']>, day: number | null, draft: Partial<Entry>): ImportRow {
  return res.ok
    ? { line, raw, code: res.value.code, day, draft, warnings: res.warnings }
    : { line, raw, code: null, day, draft, issue: res.issue, warnings: [] };
}

function importTable(rows: string[][], index: EventIndex, defaultDay: number | null): ImportResult | null {
  const head = rows[0]!.map((h) => normalizeText(h).trim());
  const col: Record<string, number> = {};
  head.forEach((h, i) => { for (const [k, re] of Object.entries(HEADERS)) if (!(k in col) && re.test(h)) col[k] = i; });
  if (!('code' in col)) return null;
  const get = (r: string[], k: string) => (k in col ? r[col[k]!]?.trim() : undefined);
  const out: ImportRow[] = [];
  const ignored: ImportResult['ignored'] = [];
  rows.slice(1).forEach((r, i) => {
    const code = get(r, 'code');
    if (!code) { if (r.some((c) => c.trim())) ignored.push({ line: i + 2, raw: r.join(',') }); return; }
    const day = parseDay(get(r, 'day'), index.pack) ?? defaultDay;
    const draft: Partial<Entry> = { name: get(r, 'name') ?? '', priority: parsePriority(get(r, 'priority')) ?? 2, tags: splitTags(get(r, 'tags')) };
    const budget = num(get(r, 'budget'));
    if (budget != null) draft.budget = budget;
    if (get(r, 'author')) draft.author = get(r, 'author')!;
    if (get(r, 'note')) draft.note = get(r, 'note')!;
    const url = get(r, 'url');
    if (url) draft.links = url.split(/\s+/).filter((u) => /^https?:/.test(u)).map((u) => ({ url: u }));
    const items = get(r, 'items');
    if (items) draft.items = items.split(/[;；\n]+/).filter((x) => x.trim()).map((x, k) => parseItem(x, `i${i}-${k}`));
    const dl = hhmm(get(r, 'deadline'));
    if (dl) draft.deadline = dl;
    const stay = num(get(r, 'stay'));
    if (stay != null) draft.stayMin = stay;
    out.push(row(i + 2, r.join(','), index.resolve(code, day), day, draft));
  });
  return { format: 'csv', rows: out, ignored };
}

/** 「新刊A ¥1000 x2」 */
export function parseItem(s: string, id: string): NonNullable<Entry['items']>[number] {
  const t = normalizeText(s).trim();
  const price = /[¥\\]\s*([\d,]+)|([\d,]+)\s*(?:円|日元|元|yen)/i.exec(t);
  const qty = /[x×*]\s*(\d{1,2})(?!\d)/i.exec(t);
  const name = t.replace(price?.[0] ?? '\0', '').replace(qty?.[0] ?? '\0', '').trim();
  const item: NonNullable<Entry['items']>[number] = { id, name: name || t, qty: qty ? Number(qty[1]) : 1, status: 'todo' };
  const p = price ? Number((price[1] ?? price[2])!.replace(/,/g, '')) : null;
  if (p != null) item.price = p;
  return item;
}

/** 行首的「周六」「土曜」：后面要断开，免得把名字里的字当成日期 */
const LINE_WEEKDAY = /^\s*((?:周|星期|礼拜)[一二三四五六日天]|[月火水木金土日]曜日?)(?=$|[\s:,、,，：])/;

function importText(text: string, index: EventIndex, defaultDay: number | null): ImportResult {
  const out: ImportRow[] = [];
  const ignored: ImportResult['ignored'] = [];
  let day = defaultDay;
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const s = normalizeText(raw);
    const lineDay = parseDay(/([1-9]\s*日目|第\s*[1-9一二三四]\s*[日天]|day\s*[1-9])/i.exec(s)?.[0] ?? /(?<![\d/])\d{1,2}[/月]\d{1,2}(?![\d/])/.exec(s)?.[0] ?? LINE_WEEKDAY.exec(s)?.[1], index.pack);
    const hits = index.scan(s);
    if (!hits.length) {
      const bare = index.resolve(s.trim());
      if (bare.ok) { out.push(row(i + 1, raw, bare, day, { name: '', priority: 2 })); return; }
      // 单独一行的「1日目」作为后续行的默认日期
      if (lineDay != null && s.trim().length <= 14) { day = lineDay; return; }
      ignored.push({ line: i + 1, raw });
      return;
    }
    const d = lineDay ?? day;
    for (const h of hits) {
      const res = index.resolve(h.raw, d);
      const urls = [...s.matchAll(/https?:\/\/[^\s、，)]+/g)].map((x) => x[0]);
      const price = /[¥]\s*([\d,]+)|([\d,]+)\s*(?:円|日元|元|yen)/i.exec(s);
      const time = /(?:~|〜|前|まで|截止|\b(?:by|before|until))\s*(\d{1,2}:\d{2})|(\d{1,2}:\d{2})\s*(?:前|まで|截止)/i.exec(s);
      let name = s.replace(h.raw, ' ');
      for (const o of hits) name = name.replace(o.raw, ' ');
      for (const u of urls) name = name.replace(u, ' ');
      if (price) name = name.replace(price[0], ' ');
      if (time) name = name.replace(time[0], ' ');
      const tags = [...name.matchAll(/#([^\s#]+)/g)].map((x) => x[1]!);
      const stars = /[★⭐]+|(?<![\w])P[1-4](?![\w])|必去|必买|想去|顺路|备选/.exec(name);
      if (lineDay != null) name = name.replace(LINE_WEEKDAY, ' ');
      name = name.replace(/#[^\s#]+/g, ' ').replace(stars?.[0] ?? '\0', ' ').replace(/[1-9]\s*日目|第\s*[1-9一二三四]\s*[日天]|\bday\s*[1-9](?!\d)|\d{1,2}[/月]\d{1,2}日?/gi, ' ')
        .replace(/[（(]\s*[火水木金土日月]\s*[）)]/g, ' ').replace(/^[\s\-–—:：,、|/]+|[\s\-–—:：,、|/]+$/g, '').replace(/\s+/g, ' ');
      const draft: Partial<Entry> = { name, priority: parsePriority(stars?.[0]) ?? 2, tags, links: urls.map((url) => ({ url })) };
      if (price) draft.budget = Number((price[1] ?? price[2])!.replace(/,/g, ''));
      const dl = hhmm(time?.[1] ?? time?.[2]);
      if (dl) draft.deadline = dl;
      out.push(row(i + 1, raw, res, d, draft));
    }
  });
  return { format: 'text', rows: out, ignored };
}

/** 自动判断格式：Web カタログ CSV → 带表头的 CSV/TSV → 自由文本 */
export function importEntries(text: string, index: EventIndex, defaultDay: number | null = null): ImportResult {
  const body = text.replace(/^\ufeff/, '');
  const first = body.split(/\r?\n/, 1)[0] ?? '';
  if (/^"?Header"?,"?ComicMarketCD-ROMCatalog/i.test(first)) return importWebCatalog(parseDelimited(body, ','), index);
  for (const sep of ['\t', ',']) {
    if (!first.includes(sep)) continue;
    const t = importTable(parseDelimited(body, sep), index, defaultDay);
    if (t) return t;
  }
  return importText(body, index, defaultDay);
}
