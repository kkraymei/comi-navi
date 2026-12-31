import { tr } from './i18n.ts';
import { deflateSync, inflateSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { isFormat, type Format } from './format.ts';
import { createEntry, newId } from './entries.ts';
import type { ExchangeFile } from './exchange.ts';
import type { Entry, InfoRef, Priority } from './types.ts';

export interface ListFile {
  format: Format<'list'>;
  schema: 1;
  eventId: string;
  exportedAt: string;
  title?: string;
  entries: Entry[];
}

export interface ListBundle {
  list: ListFile;
  /** 图片 id → 文件内容 */
  images: Map<string, { type: string; data: Uint8Array }>;
  /** 条目引用的活动资料，放在压缩包的 info/ 里；旧版应用会忽略 */
  info?: ExchangeFile[];
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const MIME: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([k, v]) => [v, k]));

/** 完整导出：zip 内含 list.json 与 images/ */
export function encodeBundle(b: ListBundle): Uint8Array {
  const files: Record<string, Uint8Array> = { 'list.json': strToU8(JSON.stringify(b.list, null, 1)) };
  b.info?.forEach((f, i) => { files[`info/${i + 1}.json`] = strToU8(JSON.stringify(f)); });
  for (const [id, img] of b.images) files[`images/${id}.${EXT[img.type] ?? 'bin'}`] = img.data;
  return zipSync(files, { level: 6 });
}

/** 读取导出文件：zip 或裸 JSON。内容不可信，逐字段清洗。 */
export function decodeBundle(bytes: Uint8Array): ListBundle {
  const images: ListBundle['images'] = new Map();
  let json: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let total = 0;
    const files = unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize;
        if (total > 300 * 1024 * 1024) throw new Error(tr('文件解压后过大'));
        return f.name === 'list.json' || /^images\/[\w-]+\.(jpg|png|webp|gif)$/.test(f.name);
      },
    });
    if (!files['list.json']) throw new Error(tr('压缩包里没有 list.json，不是 CMMap 清单'));
    json = strFromU8(files['list.json']);
    for (const [name, data] of Object.entries(files)) {
      const m = /^images\/([\w-]+)\.(\w+)$/.exec(name);
      if (m) images.set(m[1]!, { type: MIME[m[2]!]!, data });
    }
  } else json = strFromU8(bytes);
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error(tr('文件内容不是有效的清单')); }
  return { list: sanitizeList(raw), images };
}

const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const numOr = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const time = (v: unknown): string | null => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);

export function sanitizeList(raw: unknown): ListFile {
  const r = raw as Partial<ListFile> | null;
  if (!r || !isFormat(r.format, 'list') || !Array.isArray(r.entries)) throw new Error(tr('不是 CMMap 清单文件'));
  if (r.schema !== 1) throw new Error(tr('清单格式版本 {0} 不受支持，请更新应用', [String(r.schema)]));
  const eventId = str(r.eventId, 40);
  return {
    format: 'cmmap.list', schema: 1, eventId, exportedAt: str(r.exportedAt, 40), ...(r.title ? { title: str(r.title, 100) } : {}),
    entries: r.entries.slice(0, 5000).map((e) => sanitizeEntry(e, eventId)),
  };
}

const REF_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
function infoRef(v: unknown): InfoRef | null {
  const r = v as Partial<InfoRef> | null | undefined, id = (x: unknown): x is string => typeof x === 'string' && REF_ID.test(x);
  if (!r || !id(r.dataset) || !id(r.id) || !['place', 'activity', 'material'].includes(r.type as string)) return null;
  return { dataset: r.dataset, type: r.type!, id: r.id, ...(Array.isArray(r.sessions) ? { sessions: r.sessions.filter(id).slice(0, 100) } : {}), ...(id(r.offer) ? { offer: r.offer } : {}), ...(r.anytime === true ? { anytime: true } : {}) };
}

export function sanitizeEntry(v: unknown, eventId: string): Entry {
  const e = (v ?? {}) as Record<string, unknown>;
  const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x.slice(0, 200) : []);
  const spot = e.spot as { level?: unknown; at?: unknown } | null | undefined;
  const at = Array.isArray(spot?.at) && spot.at.length === 2 && spot.at.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (spot.at as [number, number]) : null;
  const ref = infoRef(e.ref);
  const status = ['todo', 'visited', 'bought', 'soldout', 'skipped'].includes(e.status as string) ? (e.status as Entry['status']) : 'todo';
  return createEntry(eventId, {
    id: str(e.id, 64) || newId(),
    day: typeof e.day === 'number' && e.day >= 1 && e.day <= 9 ? Math.floor(e.day) : null,
    code: str(e.code, 24) || null,
    spot: at && typeof spot?.level === 'string' ? { level: spot.level.slice(0, 8), at } : null,
    name: str(e.name, 200),
    ...(e.author ? { author: str(e.author, 200) } : {}),
    // 只保留 http(s) 链接，避免 javascript: 等协议随清单传播
    links: arr(e.links).map((l) => l as { url?: unknown; label?: unknown }).filter((l) => typeof l?.url === 'string' && /^https?:\/\//i.test(l.url)).map((l) => ({ url: str(l.url, 1000), ...(l.label ? { label: str(l.label, 100) } : {}) })),
    items: arr(e.items).map((x) => x as Record<string, unknown>).filter(Boolean).map((i) => {
      const price = numOr(i.price);
      return {
        id: str(i.id, 64) || newId(), name: str(i.name, 200), qty: Math.max(1, Math.min(99, Number(i.qty) || 1)),
        status: (['todo', 'bought', 'soldout'].includes(i.status as string) ? i.status : 'todo') as 'todo', ...(price != null ? { price } : {}),
      };
    }),
    images: arr(e.images).filter((x): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)),
    budget: numOr(e.budget),
    priority: ([1, 2, 3, 4].includes(e.priority as number) ? e.priority : 2) as Priority,
    status,
    tags: arr(e.tags).map((t) => str(t, 40)).filter(Boolean),
    ...(e.note ? { note: str(e.note, 4000) } : {}),
    ...(ref ? { ref } : {}),
    openFrom: time(e.openFrom), deadline: time(e.deadline), stayMin: numOr(e.stayMin),
    createdAt: numOr(e.createdAt) ?? Date.now(), updatedAt: numOr(e.updatedAt) ?? Date.now(),
  });
}

// ─────────────── 分享码：不含图片，适合链接与二维码 ───────────────

const b64 = {
  enc(u: Uint8Array): string {
    let s = '';
    for (const c of u) s += String.fromCharCode(c);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(s: string): Uint8Array {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  },
};

/** 每条目一个位置数组，尾部空值截断；默认不带访问状态与私人备注 */
export function encodeShare(list: ListFile, opts: { notes?: boolean } = {}): string {
  const rows = list.entries.map((e) => {
    const r: unknown[] = [
      e.code ?? 0, e.day ?? 0, e.priority, e.name, e.author ?? 0, e.budget ?? 0, e.tags.length ? e.tags : 0, e.links.length ? e.links.map((l) => l.url) : 0,
      e.items.length ? e.items.map((i) => [i.name, i.price ?? 0, i.qty]) : 0, e.deadline ?? 0, e.stayMin ?? 0,
      !e.code && e.spot ? [e.spot.level, share10(e.spot.at[0]), share10(e.spot.at[1])] : 0, opts.notes ? (e.note ?? 0) : 0,
    ];
    while (r.length > 3 && r[r.length - 1] === 0) r.pop();
    return r;
  });
  return '1' + b64.enc(deflateSync(strToU8(JSON.stringify([list.eventId, list.title ?? 0, rows])), { level: 9 }));
}

export function decodeShare(code: string): ListFile {
  if (code[0] !== '1') throw new Error(tr('分享码版本不受支持'));
  let raw: [string, string | 0, unknown[][]];
  try {
    raw = JSON.parse(strFromU8(inflateSync(b64.dec(code.slice(1)))));
    if (!Array.isArray(raw?.[2])) throw new Error();
  } catch { throw new Error(tr('分享码不完整或已损坏')); }
  const [eventId, title, rows] = raw;
  return sanitizeList({
    format: 'cmmap.list', schema: 1, eventId, exportedAt: '', ...(title ? { title } : {}),
    entries: rows.map((r) => ({
      id: newId(), code: r[0] || null, day: r[1] || null, priority: r[2], name: r[3], author: r[4] || undefined, budget: r[5] || null, tags: r[6] || [],
      links: ((r[7] || []) as string[]).map((url) => ({ url })),
      items: ((r[8] || []) as [string, number, number][]).map(([name, price, qty]) => ({ id: newId(), name, qty, status: 'todo', ...(price ? { price } : {}) })),
      deadline: r[9] || null, stayMin: r[10] || null, spot: r[11] ? { level: (r[11] as unknown[])[0], at: (r[11] as unknown[]).slice(1) } : null, note: r[12] || undefined,
    })),
  } as unknown);
}

// ─────────────── 合并 ───────────────

export type MergeMode = 'keep' | 'overwrite' | 'both';

/** 分享链接里的坐标精确到 0.1 米；查重先取到同样的精度，否则 12.46 与 12.5 会落到不同的整米 */
const share10 = (n: number) => Math.round(n * 10) / 10;
const keyOf = (e: Entry) => (e.ref ? `ref|${e.day ?? 0}|${e.ref.dataset}|${e.ref.type}|${e.ref.id}|${e.ref.sessions?.join() ?? ''}|${e.ref.offer ?? ''}` : e.code ? `${e.day ?? 0}|${e.code}` : e.spot ? `${e.day ?? 0}|${e.spot.level}|${e.spot.at.map((n) => Math.round(share10(n))).join()}|${e.name}` : `id|${e.id}`);

export interface MergePreview { added: Entry[]; conflicts: { mine: Entry; theirs: Entry }[] }

export function previewMerge(mine: readonly Entry[], theirs: readonly Entry[]): MergePreview {
  const map = new Map(mine.map((e) => [keyOf(e), e]));
  const added: Entry[] = [], conflicts: MergePreview['conflicts'] = [];
  for (const t of theirs) {
    const m = map.get(keyOf(t));
    if (m) conflicts.push({ mine: m, theirs: t }); else added.push(t);
  }
  return { added, conflicts };
}

/** 返回需要写入的条目。覆盖时保留本机的访问状态。 */
export function applyMerge(p: MergePreview, mode: MergeMode, existingIds: ReadonlySet<string>, now = Date.now()): Entry[] {
  const fresh = (e: Entry): Entry => ({ ...e, id: existingIds.has(e.id) ? newId() : e.id, updatedAt: now });
  const out = p.added.map(fresh);
  for (const { mine, theirs } of p.conflicts) {
    if (mode === 'overwrite') out.push({ ...theirs, id: mine.id, status: mine.status === 'todo' ? theirs.status : mine.status, createdAt: mine.createdAt, updatedAt: now });
    else if (mode === 'both') out.push({ ...theirs, id: newId(), updatedAt: now });
  }
  return out;
}

export function entriesToCsv(list: readonly Entry[], event: { days: { id: number; label: string }[] }): string {
  const q = (v: unknown) => {
    let s = v == null ? '' : String(v);
    // 以 = + - @ 开头的单元格会被表格软件当作公式执行
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = [tr('编号'), tr('日期'), tr('名称'), tr('作者'), tr('优先级'), tr('状态'), tr('预算'), tr('商品'), tr('截止'), tr('停留'), tr('标签'), tr('链接'), tr('备注')];
  const P = ['', tr('必去'), tr('想去'), tr('顺路'), tr('备选')];
  const rows = list.map((e) => [
    e.code, event.days.find((d) => d.id === e.day)?.label, e.name, e.author, P[e.priority], e.status, e.budget,
    e.items.map((i) => `${i.name}${i.price != null ? ` ¥${i.price}` : ''}${i.qty > 1 ? ` x${i.qty}` : ''}`).join('; '), e.deadline, e.stayMin, e.tags.join(' '), e.links.map((l) => l.url).join(' '), e.note,
  ].map(q).join(','));
  return '\ufeff' + [head.join(','), ...rows].join('\r\n') + '\r\n';
}
