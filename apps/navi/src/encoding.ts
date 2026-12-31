/** 表格文件的文字编码：日文 Excel 多为 Shift_JIS，中文 Excel 多为 GB18030，两者只能按内容判断，因此允许用户改 */
export const ENCODINGS = { 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS（日文）', gb18030: 'GB18030（中文）', 'utf-16le': 'UTF-16' } as const;
export type Encoding = keyof typeof ENCODINGS;
export const decode = (b: Uint8Array, e: Encoding): string => new TextDecoder(e).decode(b);

/** 解错编码时会出现替换符和成片的半角片假名、生僻字 */
const noise = (s: string): number => {
  let n = 0;
  for (const ch of s.slice(0, 20_000)) { const c = ch.codePointAt(0)!; if (c === 0xfffd) n += 10; else if (c >= 0xff61 && c <= 0xff9f) n += 1.5; else if (c >= 0xe000 && c <= 0xf8ff) n += 5; else if (c < 32 && c !== 9 && c !== 10 && c !== 13) n += 5; else if (c >= 0x3040 && c <= 0x30ff) n -= 0.5; }
  return n;
};
export function guessEncoding(b: Uint8Array): Encoding {
  if (b[0] === 0xff && b[1] === 0xfe) return 'utf-16le';
  try { new TextDecoder('utf-8', { fatal: true }).decode(b); return 'utf-8'; } catch { /* 不是 UTF-8 */ }
  const head = new TextDecoder('latin1').decode(b.slice(0, 200));
  if (/^Header,ComicMarketCD-ROMCatalog[^\n]*Shift_JIS/i.test(head)) return 'shift_jis';
  return noise(decode(b, 'gb18030')) < noise(decode(b, 'shift_jis')) ? 'gb18030' : 'shift_jis';
}
