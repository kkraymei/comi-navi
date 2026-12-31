import schemaFile from '../../../docs/IMPORT.schema.json' with { type: 'json' };
import { strFromU8, unzipSync } from 'fflate';
import { tr } from './i18n.ts';
import { parseDelimited } from './importer.ts';

/**
 * 活动资料的导入格式 cmmap.import（规范见 docs/IMPORT_SPEC.md）。
 * 字段、枚举、长度一律按 docs/IMPORT.schema.json 校验，这里只补 JSON Schema 表达不了的规则：
 * 引用、重复编号、时间先后、日期与时区。
 */
export type Confidence = 'confirmed' | 'tentative' | 'unknown';
export type RecordState = 'active' | 'cancelled' | 'withdrawn' | 'unknown';
export type RecordType = 'source' | 'place' | 'activity' | 'material';

export interface InfoSource { id: string; title: string; url?: string; kind: 'official' | 'participant' | 'secondary' | 'user' | 'other'; publishedAt?: string; retrievedAt: string; note?: string }
interface Common { id: string; name: string; aliases?: string[]; confidence: Confidence; state: RecordState; sourceIds: string[]; updatedAt?: string; /** 一两句话的简介，列表收起时显示 */ summary?: string; note?: string; tags?: string[] }
export interface Locator {
  kind: 'circle' | 'corporate' | 'zone' | 'poi' | 'custom' | 'unknown';
  code?: string; spaceId?: string; hallLabel?: string; zoneId?: string; poiId?: string; level?: string; at?: [number, number]; mapVersion?: string; raw?: string;
}
export interface InfoPlace extends Common { locator: Locator; dates: string[]; organizer?: string; works?: string[] }
export interface InfoSession {
  id: string; date: string; kind: 'range' | 'fixed' | 'start_only' | 'unknown'; start?: string; end?: string; arrivalBy?: string; placeId?: string;
  confidence: Confidence; state: RecordState; sourceIds: string[]; note?: string;
}
export interface Participant { name: string; aliases?: string[]; role?: string; kind: 'official_coser' | 'guest_coser' | 'community_coser' | 'performer' | 'speaker' | 'staff' | 'other'; sourceIds: string[]; sessionIds?: string[] }
export type ActivityKind = 'photo' | 'stage' | 'signing' | 'meet' | 'distribution' | 'ticket' | 'task' | 'demo' | 'game' | 'other';
export interface InfoActivity extends Common {
  kind: ActivityKind; /** 主办的企业或社团；不写时取地点的 */ organizer?: string; placeId?: string; participants: Participant[]; sessions: InfoSession[]; visitRule: 'any_one' | 'all_required';
  requirements?: string[]; relatedActivityIds?: string[]; works?: string[];
}
export interface Money { currency: string; amount: number }
export type OfferMethod = 'free' | 'purchase' | 'gift_with_purchase' | 'task' | 'raffle' | 'reservation' | 'ticket' | 'unknown';
export interface InfoOffer {
  id: string; placeId?: string; activityId?: string; sessions?: InfoSession[]; method: OfferMethod; conditions?: string[]; price?: Money; minSpend?: Money; limitPerPerson?: number;
  availability: 'announced' | 'available' | 'sold_out' | 'ended' | 'unknown'; confidence: Confidence; state: RecordState; sourceIds: string[]; note?: string;
}
export type MaterialKind = 'merchandise' | 'freebie' | 'bonus' | 'ticket' | 'digital' | 'other';
export interface InfoMaterial extends Common { kind: MaterialKind; organizer?: string; variant?: string; sku?: string; works?: string[]; offers: InfoOffer[] }

export interface InfoOf { source: InfoSource; place: InfoPlace; activity: InfoActivity; material: InfoMaterial }
export interface ExchangeHeader { format: 'cmmap.import'; schema: 1; eventId: string; timezone: string; datasetId: string; revision: number; generatedAt: string }
export interface ExchangeFile extends ExchangeHeader { sources: InfoSource[]; places: InfoPlace[]; activities: InfoActivity[]; materials: InfoMaterial[] }

export const RECORD_TYPES: readonly RecordType[] = ['source', 'place', 'activity', 'material'];
export const LIST_OF = { source: 'sources', place: 'places', activity: 'activities', material: 'materials' } as const;

export interface ExchangeIssue { level: 'error' | 'warning'; code: string; message: string; type?: RecordType; id?: string }
/** 没有通过校验的一条：保留原始内容，供查看和导出 */
export interface Rejected { type: RecordType | null; id: string; raw: unknown; issues: ExchangeIssue[] }
export interface ExchangeResult { file: ExchangeFile; issues: ExchangeIssue[]; rejected: Rejected[] }
export interface ExchangeContext {
  eventId: string; timezone: string; days: readonly { date: string }[];
  /** 不认识的字段：严格模式下拒绝该条，否则去掉并列出 */
  strict?: boolean;
  /** 同一资料来源里已经保存的编号；只含改动的新版可以引用它们 */
  known?: Partial<Record<RecordType, ReadonlySet<string>>>;
}

// ─────────────── JSON Schema 校验（只实现规范用到的关键字） ───────────────

interface Schema {
  $ref?: string; const?: unknown; enum?: unknown[]; type?: string; pattern?: string; format?: string; minLength?: number; maxLength?: number; minimum?: number;
  minItems?: number; maxItems?: number; uniqueItems?: boolean; items?: Schema; prefixItems?: Schema[]; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean;
  allOf?: Schema[]; anyOf?: Schema[]; not?: Schema; if?: Schema; then?: Schema; $defs?: Record<string, Schema>;
}
const ROOT = schemaFile as unknown as Schema;
const deref = (s: Schema): Schema => (s.$ref ? ROOT.$defs![s.$ref.slice(8)]! : s);
const patterns = new Map<string, RegExp>();
const re = (p: string) => { let r = patterns.get(p); if (!r) patterns.set(p, r = new RegExp(p, 'u')); return r; };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TYPES: Record<string, (v: unknown) => boolean> = {
  object: isObj, array: Array.isArray, string: (v) => typeof v === 'string', integer: Number.isInteger, number: (v) => typeof v === 'number' && Number.isFinite(v),
};
export const isDate = (s: string): boolean => { const d = new Date(`${s}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s); };
const isDateTime = (s: string): boolean => /^\d{4}-\d{2}-\d{2}[Tt]([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/.test(s) && isDate(s.slice(0, 10));

interface Fault { path: string; code: 'unknown-field' | 'schema'; message: string }
/** 逐项核对；遇到不认识的字段记下来并从值里删掉（传入的必须是副本） */
function check(schema: Schema, v: unknown, path: string, out: Fault[], quiet = false): boolean {
  const s = deref(schema), from = out.length;
  const bad = (message: string) => out.push({ path, code: 'schema', message });
  if (s.const !== undefined && v !== s.const) bad(tr('应为 {0}', [JSON.stringify(s.const)]));
  if (s.enum && !s.enum.includes(v)) bad(tr('不是允许的取值：{0}', [String(v).slice(0, 40)]));
  if (s.type && !TYPES[s.type]!(v)) { bad(v === undefined ? tr('缺少内容') : tr('类型不对')); return false; }
  if (typeof v === 'string') {
    if (s.minLength && [...v].length < s.minLength) bad(tr('不能为空'));
    if (s.maxLength && [...v].length > s.maxLength) bad(tr('超过 {0} 个字', [s.maxLength]));
    if ((s.pattern && !re(s.pattern).test(v)) || (s.format === 'date' && !isDate(v)) || (s.format === 'date-time' && !isDateTime(v))) bad(tr('格式不对：{0}', [v.slice(0, 60)]));
  }
  if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) bad(tr('不能小于 {0}', [s.minimum]));
  if (Array.isArray(v)) {
    if (s.minItems && v.length < s.minItems) bad(tr('至少要有 {0} 项', [s.minItems]));
    if (s.maxItems && v.length > s.maxItems) { bad(tr('超过 {0} 项', [s.maxItems])); return false; }
    if (s.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size < v.length) bad(tr('有重复的项'));
    v.forEach((x, i) => { const item = s.prefixItems?.[i] ?? s.items; if (item) check(item, x, `${path}[${i}]`, out, quiet); });
  }
  if (isObj(v)) {
    for (const k of s.required ?? []) if (v[k] === undefined) out.push({ path: path ? `${path}.${k}` : k, code: 'schema', message: tr('缺少内容') });
    for (const k of Object.keys(v)) {
      const own = s.properties && Object.hasOwn(s.properties, k) ? s.properties[k] : undefined;
      if (own) check(own, v[k], path ? `${path}.${k}` : k, out, quiet);
      else if (s.additionalProperties === false) { if (!quiet) out.push({ path: path ? `${path}.${k}` : k, code: 'unknown-field', message: tr('不认识的字段') }); delete v[k]; }
    }
  }
  const test = (x: Schema) => check(x, v, path, [], true);
  for (const x of s.allOf ?? []) check(x, v, path, out, quiet);
  if (s.if && s.then && test(s.if)) check(s.then, v, path, out, quiet);
  if (s.anyOf && !s.anyOf.some(test)) bad(tr('缺少必要的内容（至少要有其中一项）：{0}', [s.anyOf.map((x) => x.required?.join('+')).join(' / ')]));
  if (s.not && test(s.not)) bad(tr('时间类型与填写的时间不一致'));
  return out.slice(from).every((f) => f.code === 'unknown-field');
}

// ─────────────── 语义规则 ───────────────

type Say = (level: ExchangeIssue['level'], code: string, message: string) => void;
type Has = (t: RecordType, id: string) => boolean;

function checkSessions(list: readonly InfoSession[], ctx: ExchangeContext, has: Has, say: Say): void {
  const ids = new Set<string>(), days = new Set(ctx.days.map((d) => d.date));
  for (const x of list) {
    if (ids.has(x.id)) say('error', 'duplicate-id', tr('场次编号重复：{0}', [x.id]));
    ids.add(x.id);
    if (!days.has(x.date)) say('error', 'date', tr('{0} 不是这场展会的日期', [x.date]));
    if (x.start && x.end && x.start >= x.end) say('error', 'time', tr('结束时间不晚于开始时间：{0}–{1}', [x.start, x.end]));
    if (x.arrivalBy && x.kind === 'fixed' && x.arrivalBy > x.start!) say('error', 'time', tr('最晚到达 {0} 晚于开始时间 {1}', [x.arrivalBy, x.start]));
    if (x.arrivalBy && x.kind === 'range' && x.arrivalBy > x.end!) say('error', 'time', tr('最晚到达 {0} 晚于结束时间 {1}', [x.arrivalBy, x.end]));
    if (x.placeId && !has('place', x.placeId)) say('error', 'reference', tr('引用了不存在的地点：{0}', [x.placeId]));
    checkSources(x, has, say);
  }
}
function checkSources(x: { sourceIds: string[]; confidence?: Confidence }, has: Has, say: Say): void {
  for (const id of x.sourceIds) if (!has('source', id)) say('error', 'reference', tr('引用了不存在的来源：{0}', [id]));
  if (x.confidence === 'confirmed' && !x.sourceIds.length) say('error', 'source', tr('标为「已确认」但没有注明来源'));
}
export function checkRecord<T extends RecordType>(type: T, r: InfoOf[T], ctx: ExchangeContext, has: Has, say: Say): void {
  if (type === 'source') return;
  checkSources(r as InfoPlace, has, say);
  if (type === 'place') {
    const p = r as InfoPlace, off = p.dates.filter((d) => !ctx.days.some((x) => x.date === d));
    if (off.length) say('error', 'date', tr('{0} 不是这场展会的日期', [off.join(' ')]));
  }
  if (type === 'activity') {
    const a = r as InfoActivity, own = new Set(a.sessions.map((x) => x.id));
    if (a.placeId && !has('place', a.placeId)) say('error', 'reference', tr('引用了不存在的地点：{0}', [a.placeId]));
    for (const id of a.relatedActivityIds ?? []) if (!has('activity', id)) say('warning', 'reference', tr('相关活动不存在：{0}', [id]));
    for (const p of a.participants) { checkSources(p, has, say); for (const id of p.sessionIds ?? []) if (!own.has(id)) say('error', 'reference', tr('{0} 引用了不存在的场次：{1}', [p.name, id])); }
    checkSessions(a.sessions, ctx, has, say);
  }
  if (type === 'material') {
    const ids = new Set<string>();
    for (const o of (r as InfoMaterial).offers) {
      if (ids.has(o.id)) say('error', 'duplicate-id', tr('领取方式编号重复：{0}', [o.id]));
      ids.add(o.id);
      if (o.placeId && !has('place', o.placeId)) say('error', 'reference', tr('引用了不存在的地点：{0}', [o.placeId]));
      if (o.activityId && !has('activity', o.activityId)) say('error', 'reference', tr('引用了不存在的活动：{0}', [o.activityId]));
      if (o.method === 'free' && o.price && o.price.amount > 0) say('error', 'price', tr('标为免费但写了价格'));
      checkSources(o, has, say);
      checkSessions(o.sessions ?? [], ctx, has, say);
    }
  }
}

/** 校验整个文件。文件头有问题直接抛错；单条有问题的放进 rejected，其余照常返回 */
export function validateExchange(raw: unknown, ctx: ExchangeContext): ExchangeResult {
  if (!isObj(raw) || raw.format !== 'cmmap.import') throw new Error(tr('不是 CMMap 活动资料'));
  if (raw.schema !== 1) throw new Error(tr('资料格式版本 {0} 不受支持，请更新应用', [String(raw.schema).slice(0, 20)]));
  const src = structuredClone(raw), issues: ExchangeIssue[] = [], rejected: Rejected[] = [];
  const lists = Object.values(LIST_OF), head = Object.fromEntries(Object.entries(src).filter(([k]) => !(lists as string[]).includes(k)));
  const faults: Fault[] = [];
  check({ ...ROOT, required: ROOT.required!.filter((k) => !(lists as string[]).includes(k)) }, head, '', faults);
  for (const f of faults) {
    if (f.code === 'schema' || ctx.strict) throw new Error(tr('文件头的 {0} 有问题：{1}', [f.path, f.message]));
    issues.push({ level: 'warning', code: f.code, message: tr('忽略不认识的字段 {0}', [f.path]) });
  }
  if (src.eventId !== ctx.eventId) throw new Error(tr('这份资料属于展会「{0}」，与当前展会不同', [src.eventId]));
  if (src.timezone !== ctx.timezone) throw new Error(tr('时区不一致：资料为 {0}，展会为 {1}', [src.timezone, ctx.timezone]));
  type Item = { type: RecordType; id: string; data: InfoOf[RecordType]; raw: unknown; issues: ExchangeIssue[] };
  let items: Item[] = [];
  const reject = (x: Item) => rejected.push({ type: x.type, id: x.id, raw: x.raw, issues: x.issues });
  for (const type of RECORD_TYPES) {
    const key = LIST_OF[type], list = src[key];
    if (!Array.isArray(list)) throw new Error(tr('文件头的 {0} 有问题：{1}', [key, list === undefined ? tr('缺少内容') : tr('类型不对')]));
    const { items: _items, ...whole } = ROOT.properties![key]!, own: Fault[] = [], seen = new Set<string>();
    check(whole, list, key, own);
    if (own.length) throw new Error(`${key}：${own[0]!.message}`);
    list.forEach((data: unknown, i) => {
      const id = isObj(data) && typeof data.id === 'string' ? data.id : `#${i + 1}`, found: Fault[] = [], x: Item = { type, id, data: data as InfoOf[RecordType], raw: (raw[key] as unknown[])[i], issues: [] };
      const ok = check({ $ref: `#/$defs/${type}` }, data, '', found);
      for (const f of found) x.issues.push({ level: f.code === 'unknown-field' && !ctx.strict ? 'warning' : 'error', code: f.code, message: f.code === 'unknown-field' ? tr('不认识的字段 {0}', [f.path]) : `${f.path || type}：${f.message}`, type, id });
      if (seen.has(id)) x.issues.push({ level: 'error', code: 'duplicate-id', message: tr('编号重复：{0}', [id]), type, id });
      if (!ok || x.issues.some((y) => y.level === 'error')) reject(x); else { seen.add(id); items.push(x); }
    });
  }
  // 一条被拒绝后，引用它的也不成立，反复核对到不再变化
  for (let changed = true; changed;) {
    changed = false;
    const have = new Set(items.map((x) => `${x.type}:${x.id}`)), has: Has = (t, id) => have.has(`${t}:${id}`) || !!ctx.known?.[t]?.has(id);
    items = items.filter((x) => {
      const found: ExchangeIssue[] = [];
      checkRecord(x.type, x.data as never, ctx, has, (level, code, message) => { if (!found.some((y) => y.message === message)) found.push({ level, code, message, type: x.type, id: x.id }); });
      if (!found.some((y) => y.level === 'error')) return true;
      x.issues.push(...found); reject(x); changed = true;
      return false;
    });
    if (!changed) for (const x of items) checkRecord(x.type, x.data as never, ctx, has, (level, code, message) => { x.issues.push({ level, code, message, type: x.type, id: x.id }); });
  }
  issues.push(...items.flatMap((x) => x.issues));
  const pick = <T extends RecordType>(t: T) => items.filter((x) => x.type === t).map((x) => x.data) as InfoOf[T][];
  const { format, schema, eventId, timezone, datasetId, revision, generatedAt } = head as unknown as ExchangeHeader;
  return { file: { format, schema, eventId, timezone, datasetId, revision, generatedAt, sources: pick('source'), places: pick('place'), activities: pick('activity'), materials: pick('material') }, issues, rejected };
}

// ─────────────── 无损 CSV / TSV ───────────────

const HEAD = ['format', 'schema', 'eventId', 'timezone', 'datasetId', 'revision', 'generatedAt', 'recordType', 'id', 'payloadJson'] as const;
export const isLosslessCsv = (text: string): boolean => { const h = text.replace(/^\ufeff/, '').split(/\r?\n/, 1)[0]!.replace(/"/g, '').split(/[,\t]/).map((x) => x.trim()); return HEAD.every((k) => h.includes(k)); };

export function exchangeToCsv(f: ExchangeFile, sep: ',' | '\t' = ','): string {
  const q = (v: string) => (v.includes(sep) || /["\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = RECORD_TYPES.flatMap((t) => (f[LIST_OF[t]] as { id: string }[]).map((x) => [f.format, f.schema, f.eventId, f.timezone, f.datasetId, f.revision, f.generatedAt, t, x.id, JSON.stringify(x)].map((v) => q(String(v))).join(sep)));
  return [HEAD.join(sep), ...rows].join('\r\n') + '\r\n';
}
/** 还原成 JSON 结构（未校验）。各行的文件头必须一致 */
export function csvToExchange(text: string): unknown {
  const body = text.replace(/^\ufeff/, ''), sep = body.split(/\r?\n/, 1)[0]!.includes('\t') ? '\t' : ',';
  const [head, ...rows] = parseDelimited(body, sep, true).filter((r) => r.some((c) => c.trim()));
  const col = Object.fromEntries(HEAD.map((k) => [k, head!.findIndex((h) => h.trim() === k)])) as Record<(typeof HEAD)[number], number>;
  if (!rows.length) throw new Error(tr('CSV 里没有内容'));
  const base = HEAD.slice(0, 7).map((k) => rows[0]![col[k]]);
  const out: Record<string, unknown> = { format: base[0], schema: Number(base[1]), eventId: base[2], timezone: base[3], datasetId: base[4], revision: Number(base[5]), generatedAt: base[6], sources: [], places: [], activities: [], materials: [] };
  rows.forEach((r, i) => {
    if (HEAD.slice(0, 7).some((k, n) => r[col[k]] !== base[n])) throw new Error(tr('第 {0} 行的文件头与第一行不同', [i + 2]));
    const type = r[col.recordType] as RecordType, list = LIST_OF[type];
    if (!list) throw new Error(tr('第 {0} 行的 recordType 不认识：{1}', [i + 2, String(type).slice(0, 30)]));
    let data: unknown;
    try { data = JSON.parse(r[col.payloadJson] ?? ''); } catch { throw new Error(tr('第 {0} 行的 payloadJson 不是有效的 JSON', [i + 2])); }
    if (!isObj(data) || data.id !== r[col.id]) throw new Error(tr('第 {0} 行的 id 与内容不一致', [i + 2]));
    (out[list] as unknown[]).push(data);
  });
  return out;
}

// ─────────────── 读取文件 ───────────────

export const IMPORT_LIMIT = 20 * 1024 * 1024;
/** 文字里是否是活动资料（JSON 或无损 CSV）；是就返回未校验的内容，否则为 null */
export function readExchangeText(text: string): unknown | null {
  const t = text.replace(/^\ufeff/, '').trimStart();
  if (t[0] === '{') {
    if (!/"format"\s*:\s*"cmmap\.import"/.test(t)) return null;
    try { return JSON.parse(t); } catch { throw new Error(tr('文件不是有效的 JSON')); }
  }
  return isLosslessCsv(t) ? csvToExchange(t) : null;
}
/** 压缩包里的活动资料：只认约定的文件名 */
export function readExchangeZip(bytes: Uint8Array): unknown[] {
  let total = 0;
  const files = unzipSync(bytes, { filter: (f) => {
    if (!/^(?:info\/[\w.-]+\.json|(?:[\w.-]+\.)?import\.(?:json|csv|tsv))$/.test(f.name)) return false;
    total += f.originalSize;
    if (total > 3 * IMPORT_LIMIT) throw new Error(tr('文件解压后过大'));
    return true;
  } });
  return Object.values(files).map((b) => readExchangeText(strFromU8(b))).filter((x) => x !== null);
}
