/** 五十音表与罗马字，供没有日语输入法的人选择和搜索块名 */
const ROWS: [string, string][] = [
  ['あいうえお', 'a i u e o'], ['かきくけこ', 'ka ki ku ke ko'], ['さしすせそ', 'sa shi su se so'], ['たちつてと', 'ta chi tsu te to'], ['なにぬねの', 'na ni nu ne no'],
  ['はひふへほ', 'ha hi fu he ho'], ['まみむめも', 'ma mi mu me mo'], ['や　ゆ　よ', 'ya - yu - yo'], ['らりるれろ', 'ra ri ru re ro'], ['わ　　　を', 'wa - - - wo'],
];
const ROMAJI = new Map<string, string>(ROWS.flatMap(([k, r]) => { const rs = r.split(' '); return [...k].flatMap((c, i) => (c === '　' ? [] : [[c, rs[i]!] as [string, string]])); }));
ROMAJI.set('ん', 'n');
/** 训令式等其他拼法 */
const ALIAS: Record<string, string> = { si: 'shi', ti: 'chi', tu: 'tsu', hu: 'fu' };

const toHira = (c: string): string => (/[ァ-ヶ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 0x60) : c);
/** 单个假名的罗马字；不是五十音里的假名时返回 null */
export const romaji = (c: string): string | null => ROMAJI.get(toHira(c)) ?? null;
/** 清音五十音的行列位置，用于按五十音表排列 */
export function kanaCell(c: string): { row: number; col: number } | null {
  const h = toHira(c), row = ROWS.findIndex(([k]) => k.includes(h));
  return row < 0 ? null : { row, col: [...ROWS[row]![0]].indexOf(h) };
}

const AREAS: Record<string, string> = { east: '東', higashi: '東', 東: '東', 东: '東', west: '西', nishi: '西', 西: '西', south: '南', minami: '南', 南: '南' };
export interface RomajiBooth { area: string | undefined; block: string; no: string; split: '' | 'a' | 'b' | 'ab' }
/** 「shi45b」「east shi 45」「西 ka」：块名用罗马字书写的编号，不要求完整 */
export function parseRomajiBooth(s: string): RomajiBooth | null {
  const m = /^(?:(east|west|south|higashi|nishi|minami|[東东西南])[\s-]*)?([a-z]{1,3})[\s-]*(\d{1,3})?\s*(ab|a|b)?$/i.exec(s.trim());
  if (!m || (m[4] && !m[3])) return null;
  const block = m[2]!.toLowerCase();
  return { area: m[1] && AREAS[m[1].toLowerCase()], block: ALIAS[block] ?? block, no: m[3] ?? '', split: (m[4]?.toLowerCase() ?? '') as RomajiBooth['split'] };
}
