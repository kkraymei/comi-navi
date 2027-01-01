import { describe, expect, it } from 'vitest';
import { blockVariants, findBooths, formatDesk, normalizeText, parseBooth, splitCode } from '../src/index.ts';

const code = (s: string) => { const p = parseBooth(s); return p && (p.kind === 'corporate' ? `企業-${p.no}` : formatDesk(p.area ?? '', p.block!, Number(p.no)) + p.split); };

describe('摊位编号解析', () => {
  it.each([
    ['東ア-14a', '東ア-14a'], ['东ア14a', '東ア-14a'], ['东1馆 ア-14a', '東ア-14a'], ['東ア14a', '東ア-14a'], ['東ア－１４ａ', '東ア-14a'], ['東 ア 14 a', '東ア-14a'],
    ['東地区 ア-14a', '東ア-14a'], ['東1ホール ア-14a', '東ア-14a'], ['東1 ア14a', '東ア-14a'], ['東ｱ-14a', '東ア-14a'],
    ['東ア-14ab', '東ア-14ab'], ['東ア-14A', '東ア-14a'], ['東「ア」ブロック14a', '東ア-14a'], ['東7 A-18ab', '東A-18ab'],
    ['西め03b', '西め-03b'], ['南a-01', '南a-01'], ['ア14', 'ア-14'], ['East A-18', '東A-18'],
    ['企業1111', '企業-1111'], ['企業ブース No.1111', '企業-1111'], ['1111', '企業-1111'], ['企业摊位 1111', '企業-1111'],
  ])('%s → %s', (input, want) => expect(code(input)).toBe(want));

  it.each(['', '你好', 'Vol2', '新刊セット', '東', '2026/12/31', '東ア-', 'ア-14a と イ-3b'])('「%s」不是单个编号', (s) => expect(parseBooth(s)).toBeNull());

  it('平假名与片假名、大写与小写是不同的块', () => {
    expect(code('東あ-01')).not.toBe(code('東ア-01'));
    expect(code('南a-01')).not.toBe(code('南A-01'));
    expect(blockVariants('あ')).toEqual(['ア']);
    expect(blockVariants('ア')).toEqual(['あ']);
    expect(blockVariants('a')).toEqual(['A']);
  });
  it('从一段文字里找出全部编号，不把单词和金额当编号', () => {
    const hits = findBooths('1日目 東シ45b 某社 新刊Vol2 ¥1500、合作先は西め-03aと企業1111です');
    expect(hits.map((h) => h.no)).toEqual(['45', '3', '1111']);
  });
  it('拆分与规范化', () => {
    expect(splitCode('東ア-14ab')).toEqual({ desk: '東ア-14', split: 'ab' });
    expect(splitCode('企業-1111')).toEqual({ desk: '企業-1111', split: '' });
    expect(normalizeText('ｶﾞｲﾄﾞ\u200b１２')).toBe('ガイド12');
  });
});

describe('国内展会的编号', () => {
  const numbering = { pad: 2, splits: [], corporate: { prefix: '企业', heads: ['CPA', 'CPS'] }, areas: { 壹: ['1.1', '1', '一'], 捌: ['8.1', '8', '八'] } };
  const read = (s: string) => { const p = parseBooth(s, numbering); return p && (p.kind === 'corporate' ? p.no : `${p.area ?? '?'}${p.block}-${p.no.padStart(2, '0')}${p.split}`); };
  it.each([['壹A01', '壹A-01'], ['1.1 A01', '壹A-01'], ['一馆A-01', '壹A-01'], ['捌 甲 24', '捌甲-24'], ['8甲24', '捌甲-24'], ['壹ab12', '壹AB-12'], ['A01', '?A-01'], ['cpa33', 'CPA33'], ['CPS 12', 'CPS12']])('%s → %s', (input, want) => expect(read(input)).toBe(want));
  it.each(['', 'Vol2', '你好', '2026/12/26', 'CPA'])('「%s」不是编号', (s) => expect(read(s)).toBeNull());
  it('从文字里找；日本展会的写法不受影响', () => {
    expect(findBooths('先去壹A01和捌甲24，再去CPA33（¥80）', { numbering }).map((h) => `${h.area ?? ''}${h.block ?? ''}${h.no}`)).toEqual(['壹A1', '捌甲24', 'CPA33']);
    expect(parseBooth('東ア14a')).toMatchObject({ area: '東', block: 'ア' });
  });
});
