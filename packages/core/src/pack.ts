import { blockVariants, corporateKey, findBooths, formatDesk, normalizeText, parseBooth, splitCode, type BoothSplit, type ParsedBooth } from './booth.ts';
import { isFormat } from './format.ts';
import { add, bbox, dirVec, dist, rectCorners } from './geo.ts';
import { tr } from './i18n.ts';
import { parseRomajiBooth, romaji } from './kana.ts';
import type { EventBlock, EventPackage, HallCode, LevelId, Vec2, VenuePackage } from './types.ts';
import { DESK_BLOCKED } from './types.ts';

/** 运行期的桌位/企业摊位统一视图 */
export interface Booth {
  /** 桌位 key，不含 a/b：「東ア-14」「企業-1111」 */
  key: string;
  kind: 'circle' | 'corporate';
  area: string;
  block: EventBlock | null;
  blockIndex: number;
  no: number;
  level: LevelId;
  space: string;
  center: Vec2;
  polygon: Vec2[];
  /** 顾客一侧方向角 */
  face: number;
  /** a→b 方向角 */
  seq: number;
  /** a→b 方向上的长度 */
  along: number;
  access: Vec2;
  blocked: boolean;
  /** 没有摊位地图，只由编号知道在哪个馆；位置是馆的中央 */
  approx?: true;
}

export interface ResolvedBooth {
  booth: Booth;
  split: BoothSplit;
  code: string;
  /** a/b 半桌的中心；没有 split 时等于桌位中心 */
  at: Vec2;
}

export type ResolveIssue =
  | { type: 'unparsed' }
  | { type: 'unknown-block'; suggestions: string[] }
  | { type: 'unknown-number'; suggestions: string[] }
  | { type: 'ambiguous'; suggestions: string[] };

export type ResolveResult = { ok: true; value: ResolvedBooth; warnings: string[] } | { ok: false; issue: ResolveIssue };

/** X 不用：「3x10」多半是数量 */
const HALL_CODE = /(?<![\w./¥])(\d{1,2})(?:\.[12])?(?:\s*(?:号馆|號館|号館|馆|館|[Hh](?=[\s-]*[A-Za-z]))[\s-]*)?-?([A-WYZa-wyz])-?(\d{2,3})(?![\w.])/g;

export class EventIndex {
  readonly pack: EventPackage;
  readonly booths: Booth[] = [];
  readonly byKey = new Map<string, Booth>();
  private readonly byBlock = new Map<string, number[]>();
  private readonly grid = new Map<string, Booth[]>();
  private static readonly CELL = 8;

  constructor(pack: EventPackage) {
    this.pack = pack;
    const d = pack.desks;
    pack.blocks.forEach((b, i) => {
      const list = this.byBlock.get(b.name) ?? [];
      list.push(i);
      this.byBlock.set(b.name, list);
    });
    for (let i = 0; i < d.no.length; i++) {
      const blockIndex = d.block[i]!;
      const block = pack.blocks[blockIndex]!;
      const center: Vec2 = [d.x[i]! / 100, d.y[i]! / 100];
      const w = d.w[i]! / 100, h = d.h[i]! / 100;
      const seq = d.seq[i]!;
      this.push({
        key: formatDesk(block.area, block.name, d.no[i]!, pack.numbering.pad),
        kind: 'circle', area: block.area, block, blockIndex, no: d.no[i]!,
        level: block.level, space: pack.spaces[d.space[i]!]!,
        center, polygon: rectCorners(center, w, h), face: d.face[i]!, seq,
        along: Math.abs(Math.cos((seq * Math.PI) / 180)) > 0.7 ? w : h,
        access: [d.ax[i]! / 100, d.ay[i]! / 100],
        blocked: (d.flags[i]! & DESK_BLOCKED) !== 0,
      });
    }
    const prefix = pack.numbering.corporate?.prefix ?? '企業';
    for (const c of pack.corporate) {
      const [x0, y0, x1, y1] = bbox(c.polygon);
      const center: Vec2 = [(x0 + x1) / 2, (y0 + y1) / 2];
      this.push({
        key: corporateKey(pack.numbering, c.no), kind: 'corporate', area: prefix, block: null, blockIndex: -1, no: Number(c.no.replace(/^\D+/, '')),
        level: this.levelOfSpace(c.space), space: c.space, center, polygon: c.polygon,
        face: (Math.atan2(c.access[1] - center[1], c.access[0] - center[0]) * 180) / Math.PI,
        seq: 0, along: x1 - x0, access: c.access, blocked: false,
      });
    }
  }

  private levelOfSpace(space: string): LevelId {
    return this.pack.spaceLevels[space]!;
  }

  private push(b: Booth): void {
    this.booths.push(b);
    this.byKey.set(b.key, b);
    const k = this.cellKey(b.level, b.center);
    const cell = this.grid.get(k);
    if (cell) cell.push(b);
    else this.grid.set(k, [b]);
  }

  private cellKey(level: LevelId, p: Vec2): string {
    return `${level}:${Math.floor(p[0] / EventIndex.CELL)}:${Math.floor(p[1] / EventIndex.CELL)}`;
  }

  /** 一张桌子是否再分 a / b 两半 */
  get splits(): boolean { return this.pack.numbering.splits.length > 0; }

  blockId(i: number): string {
    const b = this.pack.blocks[i]!;
    return b.area + b.name;
  }

  isOpenOn(b: Booth, day: number | null): boolean {
    return day == null || !b.block?.absentDays?.includes(day);
  }

  /** 半桌位置：a 靠近编号减小的一侧，b 靠近编号增大的一侧 */
  splitCenter(b: Booth, split: BoothSplit): Vec2 {
    if (split !== 'a' && split !== 'b') return b.center;
    return add(b.center, dirVec(b.seq), (split === 'a' ? -1 : 1) * (b.along / 4));
  }

  splitPolygon(b: Booth, split: BoothSplit): Vec2[] {
    if (split !== 'a' && split !== 'b') return b.polygon;
    const [x0, y0, x1, y1] = bbox(b.polygon);
    const horizontal = Math.abs(Math.cos((b.seq * Math.PI) / 180)) > 0.7;
    const c = this.splitCenter(b, split);
    return rectCorners(c, horizontal ? (x1 - x0) / 2 : x1 - x0, horizontal ? y1 - y0 : (y1 - y0) / 2);
  }

  private toResolved(b: Booth, split: BoothSplit): ResolvedBooth {
    return { booth: b, split, code: b.key + split, at: this.splitCenter(b, split) };
  }

  /** 「3A24」「3H-A24」「3号馆 A24」→ 所在的馆。只在展会包写明馆号规则时有效 */
  private hallMatches(s: string): { raw: string; value: ResolvedBooth }[] {
    const halls = this.pack.numbering.halls;
    if (!halls?.length || this.booths.length) return [];
    return [...s.matchAll(HALL_CODE)].flatMap((m) => {
      const h = halls.find((x) => x.hall === m[1]);
      return h ? [{ raw: m[0], value: this.hallBooth(h, m[2]!.toUpperCase(), m[3]!) }] : [];
    });
  }
  private readonly hallCache = new Map<string, Booth>();
  private hallBooth(h: HallCode, row: string, no: string): ResolvedBooth {
    const key = `${h.label}${row}${no}`, at = h.at;
    let booth = this.hallCache.get(key);
    if (!booth) this.hallCache.set(key, booth = { key, kind: 'corporate', area: h.label, block: null, blockIndex: -1, no: Number(no), level: h.level, space: h.space, center: at, polygon: rectCorners(at, 3, 3), face: 0, seq: 0, along: 3, access: h.access, blocked: false, approx: true });
    return { booth, split: '', code: key, at };
  }
  private hallCode(input: string): ResolvedBooth | null {
    const s = normalizeText(input).trim(), [m] = this.hallMatches(s);
    return m && m.raw.length === s.length ? m.value : null;
  }

  /** 规范编号直接取值（用于已入库的条目） */
  get(code: string): ResolvedBooth | null {
    const hall = this.hallCode(code);
    if (hall) return hall;
    const { desk, split } = splitCode(code);
    const b = this.byKey.get(desk);
    return b ? this.toResolved(b, split) : null;
  }

  resolveParsed(p: ParsedBooth, day: number | null = null): ResolveResult {
    if (p.kind === 'corporate') {
      const b = this.byKey.get(corporateKey(this.pack.numbering, p.no));
      if (b) return { ok: true, value: this.toResolved(b, ''), warnings: [] };
      const near = this.booths.filter((x) => x.kind === 'corporate' && (this.pack.numbering.corporate?.heads ? x.key : String(x.no)).startsWith(p.no.slice(0, -1))).map((x) => x.key);
      return { ok: false, issue: { type: 'unknown-number', suggestions: near.slice(0, 6) } };
    }
    const candidates = (this.byBlock.get(p.block!) ?? []).filter((i) => !p.area || this.pack.blocks[i]!.area === p.area);
    if (!candidates.length) {
      // 块字输错（平/片假名、大小写）或地区字写错：给出存在的替代项
      const alts = [p.block!, ...blockVariants(p.block!)].flatMap((v) => this.byBlock.get(v) ?? []);
      const suggestions = alts
        .map((i) => this.pack.blocks[i]!)
        .sort((a, b) => Number(b.area === p.area) - Number(a.area === p.area))
        .map((b) => formatDesk(b.area, b.name, Number(p.no), this.pack.numbering.pad) + p.split)
        .filter((c) => this.get(c));
      return { ok: false, issue: { type: 'unknown-block', suggestions: [...new Set(suggestions)] } };
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        issue: { type: 'ambiguous', suggestions: candidates.map((i) => { const b = this.pack.blocks[i]!; return formatDesk(b.area, b.name, Number(p.no), this.pack.numbering.pad) + p.split; }) },
      };
    }
    const block = this.pack.blocks[candidates[0]!]!;
    const key = formatDesk(block.area, block.name, Number(p.no), this.pack.numbering.pad);
    const b = this.byKey.get(key);
    if (!b) {
      const nos = this.booths.filter((x) => x.block === block).map((x) => x.no);
      const max = Math.max(...nos), min = Math.min(...nos);
      return { ok: false, issue: { type: 'unknown-number', suggestions: [`${block.area}${block.name} ${String(min).padStart(2, '0')}–${max}`] } };
    }
    const warnings: string[] = [];
    if (!this.isOpenOn(b, day)) warnings.push(tr('{0}{1} 块在第 {2} 日不设摊', [block.area, block.name, day]));
    if (b.blocked) warnings.push(tr('{0} 在配置图上标为柱位或无摊位', [key]));
    if (!p.split && this.splits) warnings.push(tr('未注明 a / b'));
    return { ok: true, value: this.toResolved(b, p.split), warnings };
  }

  resolve(input: string, day: number | null = null): ResolveResult {
    const hall = this.hallCode(input);
    if (hall) return { ok: true, value: hall, warnings: [] };
    const p = parseBooth(input, this.pack.numbering);
    if (!p) return { ok: false, issue: { type: 'unparsed' } };
    return this.resolveParsed(p, day);
  }

  /** 搜索框联想：支持只输入块字、块字+部分编号、企业编号前缀，以及用罗马字代替假名（shi45b、east shi 45） */
  suggest(input: string, limit = 12): ResolvedBooth[] {
    const direct = this.suggestDirect(input, limit), extra = this.suggestRomaji(input, limit);
    if (!extra.length) return direct;
    // 单个字母既可能是块名本身，也可能是罗马字：两种读法都要出现
    const head = direct.slice(0, Math.max(3, limit - extra.length)), seen = new Set(head.map((x) => x.code));
    return [...head, ...extra.filter((x) => !seen.has(x.code))].slice(0, limit);
  }

  private suggestRomaji(input: string, limit: number): ResolvedBooth[] {
    const p = parseRomajiBooth(normalizeText(input));
    if (!p) return [];
    const blocks = this.pack.blocks.flatMap((b) => { const r = romaji(b.name); return r && (!p.area || b.area === p.area) && (r === p.block || (!p.no && r.startsWith(p.block))) ? [{ b, exact: r === p.block }] : []; }).sort((x, y) => Number(y.exact) - Number(x.exact));
    const per = Math.max(3, Math.floor(limit / Math.max(1, blocks.length)));
    return blocks.flatMap(({ b }) => {
      const exact = p.no ? this.byKey.get(formatDesk(b.area, b.name, Number(p.no), this.pack.numbering.pad)) : undefined;
      if (exact) return p.split ? [this.toResolved(exact, p.split)] : [this.toResolved(exact, ''), this.toResolved(exact, 'a'), this.toResolved(exact, 'b')];
      return this.booths.filter((x) => x.block === b && String(x.no).padStart(this.pack.numbering.pad, '0').startsWith(p.no)).slice(0, per).map((x) => this.toResolved(x, ''));
    }).slice(0, limit);
  }

  private suggestDirect(input: string, limit: number): ResolvedBooth[] {
    const s = normalizeText(input).trim();
    if (!s) return [];
    const exact = this.resolve(s);
    if (exact.ok) {
      const { booth, split } = exact.value;
      if (split || booth.kind === 'corporate' || !this.splits) return [exact.value];
      return [exact.value, this.toResolved(booth, 'a'), this.toResolved(booth, 'b')];
    }
    if (exact.issue.type !== 'unparsed' && 'suggestions' in exact.issue) {
      const alt = exact.issue.suggestions.map((c) => this.get(c)).filter((x): x is ResolvedBooth => !!x);
      if (alt.length) return alt.slice(0, limit);
    }
    if (this.pack.numbering.areas) {
      // 只写了一部分：按「馆字 + 块 + 编号」逐字往下配，馆字可以省
      const plain = (v: string) => v.toUpperCase().replace(/[-\s_·・:]/g, ''), q = plain(s).replace(/號?館|号?馆/, ''), alias = Object.entries(this.pack.numbering.areas).flatMap(([k, v]) => v.filter((w) => q.startsWith(w.toUpperCase())).map((w) => k + q.slice(w.length)));
      if (!q) return [];
      return this.booths.filter((b) => { const k = plain(b.key); return [q, ...alias].some((w) => k.startsWith(w) || (b.block && k.slice(b.area.length).startsWith(w))); }).slice(0, limit).map((b) => this.toResolved(b, ''));
    }
    if (/^\d{1,4}$/.test(s)) {
      return this.booths.filter((b) => b.kind === 'corporate' && String(b.no).startsWith(s)).slice(0, limit).map((b) => this.toResolved(b, ''));
    }
    const m = /^(東|东|西|南)?\d?\s*([ァ-ヺぁ-ゖA-Za-z])?-?(\d{1,2})?$/.exec(s);
    if (!m) return [];
    const [, a, block, num] = m, area = a === '东' ? '東' : a;
    return this.booths
      .filter((b) => b.kind === 'circle' && (!area || b.area === area) && (!block || b.block!.name === block) && (!num || String(b.no).padStart(2, '0').startsWith(num)))
      .slice(0, limit)
      .map((b) => this.toResolved(b, ''));
  }

  /** 距某点最近的若干摊位（同层） */
  nearest(level: LevelId, p: Vec2, count = 8, maxDist = 30): { booth: Booth; dist: number }[] {
    const C = EventIndex.CELL;
    const r = Math.ceil(maxDist / C);
    const cx = Math.floor(p[0] / C), cy = Math.floor(p[1] / C);
    const out: { booth: Booth; dist: number }[] = [];
    for (let x = cx - r; x <= cx + r; x++)
      for (let y = cy - r; y <= cy + r; y++)
        for (const b of this.grid.get(`${level}:${x}:${y}`) ?? []) {
          const d = dist(b.center, p);
          if (d <= maxDist) out.push({ booth: b, dist: d });
        }
    return out.sort((a, b) => a.dist - b.dist).slice(0, count);
  }

  /** 在一段自由文本里找出本届存在的摊位（用于批量导入与 OCR 校准） */
  scan(text: string, day: number | null = null): { raw: string; result: ResolveResult }[] {
    const s = normalizeText(text), halls = this.hallMatches(s);
    if (halls.length) return halls.map(({ raw, value }) => ({ raw, result: { ok: true, value, warnings: [] } }));
    return findBooths(s, { numbering: this.pack.numbering }).map((m) => ({ raw: s.slice(m.index, m.index + m.length), result: this.resolveParsed(m, day) }));
  }
}

// ───────────────────────── 校验 ─────────────────────────

export interface PackIssue {
  level: 'error' | 'warn';
  code: string;
  message: string;
}

const isVec = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

function checkNetwork(net: VenuePackage['network'], where: string, out: PackIssue[]): void {
  const err = (code: string, message: string) => out.push({ level: 'error', code, message: `${where}: ${message}` });
  if (!net || !Array.isArray(net.nodes) || !Array.isArray(net.edges)) { err('network', tr('缺少通行网络')); return; }
  for (const [i, n] of net.nodes.entries()) {
    if (!Array.isArray(n) || n.length !== 3 || !n.every(Number.isFinite) || !net.levels[n[2]]) { err('network-node', tr('节点 {0} 无效', [i])); break; }
  }
  for (const [i, e] of net.edges.entries()) {
    if (!net.nodes[e[0]] || !net.nodes[e[1]] || e[0] === e[1]) { err('network-edge', tr('边 {0} 引用了不存在的节点', [i])); break; }
  }
  for (const [id, n] of Object.entries(net.portals ?? {})) if (!net.nodes[n]) err('network-portal', tr('portal {0} 指向不存在的节点', [id]));
}

export function validateVenue(v: unknown): PackIssue[] {
  const out: PackIssue[] = [];
  const err = (code: string, message: string) => out.push({ level: 'error', code, message });
  const p = v as VenuePackage;
  if (!p || typeof p !== 'object' || !isFormat(p.format, 'venue')) { err('format', tr('不是 CMMap 场馆包')); return out; }
  if (p.schema !== 1) { err('schema', tr('不支持的场馆包格式版本：{0}', [String(p.schema)])); return out; }
  if (!p.id || !p.version) err('id', tr('缺少 id 或 version'));
  if (!isVec(p.georef?.origin) || !Number.isFinite(p.georef?.bearing)) err('georef', tr('缺少地理配准'));
  const levels = new Set((p.levels ?? []).map((l) => l.id));
  if (!levels.size) err('levels', tr('没有定义楼层'));
  for (const s of p.spaces ?? []) {
    if (!levels.has(s.level)) err('space-level', tr('空间 {0} 的楼层 {1} 未定义', [s.id, s.level]));
    if (!Array.isArray(s.polygon) || s.polygon.length < 3 || !s.polygon.every(isVec)) err('space-polygon', tr('空间 {0} 的轮廓无效', [s.id]));
  }
  for (const [i, m] of (p.model ?? []).entries()) {
    if (!levels.has(m.level) || !Array.isArray(m.polygon) || m.polygon.length < 3 || !m.polygon.every(isVec) || !isVec(m.z) || (m.shape === 'taper' && !(m.top?.length === 4 && m.top.every(isVec)))) { err('model', tr('3D 部件 {0} 无效', [i])); break; }
  }
  if (p.extent && !(isVec(p.extent.center) && p.extent.radius > 0 && p.extent.surround >= 0)) err('extent', tr('可观察范围无效'));
  for (const x of p.parking ?? []) if (!x.id || !x.name || !levels.has(x.level) || !isVec(x.at)) err('parking', tr('停车场 {0} 无效', [x.name ?? x.id]));
  checkNetwork(p.network, tr('场馆路网'), out);
  return out;
}

export function validateEvent(v: unknown, venue?: VenuePackage): PackIssue[] {
  const out: PackIssue[] = [];
  const err = (code: string, message: string) => out.push({ level: 'error', code, message });
  const warn = (code: string, message: string) => out.push({ level: 'warn', code, message });
  const p = v as EventPackage;
  if (!p || typeof p !== 'object' || !isFormat(p.format, 'event')) { err('format', tr('不是 CMMap 展会包')); return out; }
  if (p.schema !== 1) { err('schema', tr('不支持的展会包格式版本：{0}', [String(p.schema)])); return out; }
  if (!p.id || !p.version) err('id', tr('缺少 id 或 version'));
  if (!p.days?.length) err('days', tr('没有定义展会日'));
  const d = p.desks;
  if (!d) { err('desks', tr('缺少桌位数据')); return out; }
  const n = d.no.length;
  for (const k of ['block', 'space', 'x', 'y', 'w', 'h', 'face', 'seq', 'ax', 'ay', 'flags'] as const) {
    if (d[k]?.length !== n) err('desks-columns', tr('桌位列 {0} 长度不一致', [k]));
    else if (!d[k].every(Number.isFinite)) err('desks-columns', tr('桌位列 {0} 含无效数值', [k]));
  }
  if (out.length) return out;
  const seen = new Set<string>();
  const perBlock = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const b = p.blocks[d.block[i]!];
    if (!b) { err('desk-block', tr('桌位 {0} 的块不存在', [i])); continue; }
    if (!p.spaces[d.space[i]!]) err('desk-space', tr('桌位 {0} 的馆不存在', [i]));
    const key = formatDesk(b.area, b.name, d.no[i]!, p.numbering.pad);
    if (seen.has(key)) err('desk-duplicate', tr('编号重复：{0}', [key]));
    seen.add(key);
    const list = perBlock.get(d.block[i]!);
    if (list) list.push(d.no[i]!); else perBlock.set(d.block[i]!, [d.no[i]!]);
  }
  for (const [bi, nos] of perBlock) {
    const b = p.blocks[bi]!;
    const set = new Set(nos), max = Math.max(...nos);
    const gaps: number[] = [];
    for (let k = 1; k <= max; k++) if (!set.has(k)) gaps.push(k);
    if (gaps.length) warn('desk-gap', tr('{0}{1} 缺少编号 {2}', [b.area, b.name, gaps.join(', ')]));
  }
  p.blocks.forEach((b, i) => { if (!perBlock.has(i)) warn('block-empty', tr('{0}{1} 没有桌位', [b.area, b.name])); });
  for (const s of p.spaces) if (!p.spaceLevels?.[s]) err('space-level', tr('空间 {0} 没有楼层', [s]));
  for (const c of p.corporate) if (!c.polygon?.every(isVec) || !isVec(c.access)) err('corporate', tr('企业摊位 {0} 数据无效', [c.no]));
  checkNetwork(p.network, tr('展会路网'), out);
  if (venue && p.access) {
    const ids = new Set([...venue.pois, ...p.pois].map((x) => x.id));
    for (const id of [...p.access.entrances.map((x) => x.poi), ...(p.access.recommended ? [p.access.recommended] : [])]) if (!ids.has(id)) err('access-poi', tr('入场口引用的地点「{0}」不存在', [id]));
  }
  if (venue) {
    if (p.venue.id !== venue.id) err('venue-mismatch', tr('需要场馆包 {0}，当前为 {1}', [p.venue.id, venue.id]));
    else if (venue.version < p.venue.minVersion) err('venue-version', tr('场馆包版本过旧：需要 ≥ {0}', [p.venue.minVersion]));
    for (const id of Object.keys(p.network.portals)) if (!(id in venue.network.portals)) err('portal-missing', tr('场馆包中没有 portal「{0}」', [id]));
    const ids = new Set(venue.spaces.map((s) => s.id));
    for (const s of p.spaces) if (!ids.has(s)) err('space-missing', tr('场馆包中没有空间「{0}」', [s]));
  }
  return out;
}
