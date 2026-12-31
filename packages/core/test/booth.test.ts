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
