/**
 * 摊位编号的规范化与解析。
 * 规范写法：同人摊位「東ア-14a」「東A-18ab」；企业摊位「企業-1111」。
 * 展会包写明了自己的地区字时，按那一套来认：「壹A-01」「捌甲-24」「CPA01」。
 */
export interface Numbering { pad: number; splits?: string[]; corporate?: { prefix: string; heads?: string[] }; areas?: Record<string, string[]> }

export type BoothSplit = '' | 'a' | 'b' | 'ab';

export interface ParsedBooth {
  kind: 'circle' | 'corporate';
  area?: string;
  hall?: number;
  block?: string;
  no: string;
  split: BoothSplit;
}

const DASH = '[-‐‑‒–—−―ー~〜・:_/\\s]*';
const AREA = '(東|东|西|南|[Ee]ast|[Ww]est|[Ss]outh|EAST|WEST|SOUTH)?';
const CIRCLE = new RegExp(
  `${AREA}\\s*(?:館|地区)?\\s*(?:(\\d)\\s*(?:ホール|馆|館|[hH](?:all)?)?)?${DASH}[「『"'\\[(]?([ァ-ヺぁ-ゖA-Za-z])[」』"'\\])]?\\s*(?:ブロック|块)?${DASH}(\\d{1,3})\\s*([aA][bB]|[aAbB])?(?![0-9A-Za-z])`,
  'g',
);
const CORPORATE = /(?:企業(?:ブース)?|企业(?:摊位|展位)?|[Cc]orp(?:orate)?)[-\s:：#]*(?:No\.?\s*)?(\d{3,4})(?!\d)/g;

const AREA_ALIAS: Record<string, string> = { 东: '東', east: '東', west: '西', south: '南' };

/** 全角转半角、半角假名转全角，去掉零宽字符。保留大小写与平/片假名差异（它们区分不同的块）。 */
export function normalizeText(s: string): string {
  return s.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '');
}

function toArea(s: string | undefined): string | undefined {
  if (!s) return undefined;
  return AREA_ALIAS[s.toLowerCase()] ?? s;
}

export interface BoothMatch extends ParsedBooth {
  index: number;
  length: number;
}

const styles = new WeakMap<object, { re: RegExp; area: Map<string, string> }>();
/** 展会自己的编号写法 → 正则。别名里长的排在前面 */
function styleOf(n: Numbering & { areas: Record<string, string[]> }): { re: RegExp; area: Map<string, string> } {
  let x = styles.get(n.areas);
  if (!x) {
    const area = new Map(Object.entries(n.areas).flatMap(([k, v]) => [k, ...v].map((w) => [w, k] as const))), esc = (w: string) => w.replace(/[.*+?^$()[\]{}|\\]/g, '\\$&');
    const names = [...area.keys()].sort((a, b) => b.length - a.length).map(esc).join('|'), heads = (n.corporate?.heads ?? []).map(esc).join('|');
    x = { area, re: new RegExp(`(?<![A-Za-z0-9.¥\\\\])(?:${heads ? `(${heads})[-\\s]*(\\d{2,3})|` : '()()'}(?:(${names})\\s*(?:号?馆|號?館)?[-\\s_·・:]*)?([A-Za-z]{1,2}|[甲乙丙丁戊己庚辛壬癸])(?:区|區|排)?[-\\s_·・:]*(\\d{1,3}))(?![0-9A-Za-z])`, 'gi') };
    styles.set(n.areas, x);
  }
  return x;
}
/** 企业编号的规范写法 */
export const corporateKey = (n: Numbering, no: string): string => (n.corporate?.heads ? no : `${n.corporate?.prefix ?? '企業'}-${no}`);
/** 同人编号的规范写法；没写地区字时无法确定，返回 null */
export function boothKey(n: Numbering, p: ParsedBooth): string | null {
  return p.kind === 'corporate' ? corporateKey(n, p.no) : p.area && p.block ? formatDesk(p.area, p.block, Number(p.no), n.pad) + p.split : null;
}

/** 从任意文本中找出所有像摊位编号的片段（OCR 结果、社交媒体文字、清单等）。 */
export function findBooths(text: string, opts: { bareCorporate?: boolean; numbering?: Numbering } = {}): BoothMatch[] {
  const s = normalizeText(text);
  const out: BoothMatch[] = [], n = opts.numbering;
  if (n?.areas) {
    const { re, area } = styleOf(n as Numbering & { areas: Record<string, string[]> });
    for (const m of s.matchAll(re)) {
      const [raw, head, cno, a, block, no] = m, at = { index: m.index, length: raw.length, split: '' as const };
      if (head) out.push({ kind: 'corporate', no: head.toUpperCase() + cno!, ...at });
      // 没写馆的单个字母加数字（P3、S1）太常见，至少要两位数字
      else if (a || no!.length > 1) out.push({ kind: 'circle', ...(a ? { area: area.get(a)! } : {}), block: block!.toUpperCase(), no: String(Number(no)), ...at });
    }
    return out;
  }
  for (const m of s.matchAll(CORPORATE)) {
    out.push({ kind: 'corporate', no: m[1]!, split: '', index: m.index, length: m[0].length });
  }
  for (const m of s.matchAll(CIRCLE)) {
    const [, area, hall, block, no, split] = m;
    // 单词里的字母（如 "Vol2"）不是块名：无地区字时要求前一个字符不是字母或数字
    const lead = m[0].length - m[0].trimStart().length;
    const at = m.index + lead;
    const prev = s[at - 1] ?? '';
    if (!area && /[A-Za-z0-9ァ-ヺぁ-ゖー]/.test(prev)) continue;
    if (out.some((o) => at < o.index + o.length && at + m[0].length - lead > o.index)) continue;
    out.push({
      kind: 'circle',
      area: toArea(area),
      hall: hall ? Number(hall) : undefined,
      block: block!,
      no: String(Number(no)),
      split: (split?.toLowerCase() ?? '') as BoothSplit,
      index: at,
      length: m[0].length - lead,
    });
  }
  if (opts.bareCorporate) {
    for (const m of s.matchAll(/(?<![\d¥\\,.])(\d{3,4})(?![\d円¥,.:日月年])/g)) {
      if (out.some((o) => m.index < o.index + o.length && m.index + m[0].length > o.index)) continue;
      out.push({ kind: 'corporate', no: m[1]!, split: '', index: m.index, length: m[0].length });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

/** 解析单个编号。整段输入必须就是一个编号，否则返回 null。 */
export function parseBooth(input: string, numbering?: Numbering): ParsedBooth | null {
  const s = normalizeText(input).trim();
  if (!numbering?.areas && /^\d{3,4}$/.test(s)) return { kind: 'corporate', no: s, split: '' };
  const [m, ...rest] = findBooths(s, numbering ? { numbering } : {});
  if (!m || rest.length || m.index !== 0 || m.length !== s.length) return null;
  const { index: _i, length: _l, ...p } = m;
  return p;
}

export function formatDesk(area: string, block: string, no: number, pad = 2): string {
  return `${area}${block}-${String(no).padStart(pad, '0')}`;
}

/** 拆分规范编号为桌位 key 与 a/b */
export function splitCode(code: string): { desk: string; split: BoothSplit } {
  const m = /^(.*\d)(ab|a|b)?$/.exec(code);
  return m ? { desk: m[1]!, split: (m[2] ?? '') as BoothSplit } : { desk: code, split: '' };
}

const HIRA = /[ぁ-ゖ]/, KATA = /[ァ-ヶ]/;
/** 常见误输入的块字替换：平假名↔片假名、大小写互换 */
export function blockVariants(b: string): string[] {
  if (HIRA.test(b)) return [String.fromCharCode(b.charCodeAt(0) + 0x60)];
  if (KATA.test(b)) return [String.fromCharCode(b.charCodeAt(0) - 0x60)];
  if (/[a-z]/.test(b)) return [b.toUpperCase()];
  if (/[A-Z]/.test(b)) return [b.toLowerCase()];
  return [];
}
