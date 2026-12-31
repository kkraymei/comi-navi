import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectLang, entriesToCsv, createEntry, getLang, hasEnglish, importEntries, kanaCell, parseRomajiBooth, romaji, setLang, setNames, tn, tr, PRIORITY_LABEL, STATUS_LABEL } from '../src/index.ts';
import '../../../apps/navi/src/en.ts';
import { demo, index, venue } from './fixtures.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const files = ['apps/navi/src', 'packages/core/src'].flatMap((d) => fs.readdirSync(path.join(root, d), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(root, d, f)));
const code = files.filter((f) => !/[\\/](en|i18n)\.ts$/.test(f)).map((f) => ({ f, s: fs.readFileSync(f, 'utf8') }));
const cjk = /[\u3040-\u30ff\u4e00-\u9fff]/;
afterEach(() => { setLang('zh'); setNames(undefined); });

describe('界面语言', () => {
  it('代码里每一句界面文字都有英文', () => {
    const missing = code.flatMap(({ f, s }) => [...s.matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1')).filter((k) => !hasEnglish(k)).map((k) => `${path.basename(f)}: ${k}`));
    expect(missing).toEqual([]);
    for (const t of [...Object.values(PRIORITY_LABEL), ...Object.values(STATUS_LABEL), ...(demo.quality?.notes ?? [])]) expect(hasEnglish(t), t).toBe(true);
  });
  it('界面组件里没有漏接翻译的中文', () => {
    const left = code.filter(({ f }) => f.endsWith('.tsx')).flatMap(({ f, s }) => [...s.replace(/\/\*[\s\S]*?\*\/|(?<![:'"])\/\/.*$/gm, '').matchAll(/>([^<>{}()]*[\u4e00-\u9fff][^<>{}()]*)</g)].map((m) => `${path.basename(f)}: ${m[1]!.trim()}`));
    expect(left).toEqual([]);
  });
  it('译文里的占位符与原文一致', () => {
    const src = fs.readFileSync(path.join(root, 'apps/navi/src/en.ts'), 'utf8');
    setLang('en');
    for (const [, zh] of src.matchAll(/'((?:[^'\\]|\\.)*)': '/g)) {
      const k = zh!.replace(/\\n/g, '\n'), ids = (t: string) => [...new Set([...t.matchAll(/\{(\d)/g)].map((m) => m[1]))].sort().join();
      const args = ['«0»', '«1»', '«2»', '«3»'], out = tr(k, args);
      expect(out, k).not.toMatch(/\{\d/);
      for (const i of ids(k).split(',').filter(Boolean)) expect(out, k).toContain(`«${i}»`);
    }
  });
  it('数量用单复数', () => {
    setLang('en');
    expect([tr('共 {0} 站', [1]), tr('共 {0} 站', [6])]).toEqual(['1 stop', '6 stops']);
    expect(tr('没有登记的句子')).toBe('没有登记的句子');
    setLang('zh');
    expect(tr('共 {0} 站', [6])).toBe('共 6 站');
  });
  it('按系统语言选择', () => {
    expect([['zh-CN', 'en'], ['zh-TW'], ['en-US', 'zh-CN'], ['ja', 'zh-CN'], ['ko', 'en'], ['fr'], []].map(detectLang)).toEqual(['zh', 'zh', 'en', 'zh', 'en', 'en', 'en']);
    expect(getLang()).toBe('zh');
  });
  it('场馆与展会里的名称全部有英文，编号保持日文原样', () => {
    setLang('en'); setNames(venue.i18n, demo.i18n);
    const names = [...venue.spaces, ...venue.pois, ...demo.pois, ...demo.zones].map((x) => x.name).concat([...venue.conditions, ...(demo.conditions ?? [])].flatMap((x) => [x.label, x.note ?? '']), demo.days.map((d) => d.label), (venue.parking ?? []).flatMap((p) => [p.name, p.note ?? '']), demo.access!.entrances.flatMap((x) => [x.name, x.note ?? '']), demo.access!.note ?? '', demo.access!.car ?? '', venue.disclaimer ?? '', venue.basemap.flatMap((b) => b.name ?? []));
    expect([...new Set(names.filter((n) => cjk.test(tn(n))).map((n) => `${n} → ${tn(n)}`))]).toEqual([]);
    expect(tn('サークル窓口（东3）')).toBe('Circle desk (East 3)');
    expect(tn('東シ-45b')).toBe('東シ-45b');
    setLang('zh'); expect(tn('インフォメーション・準備会販売（东2）')).toBe('咨询处・准备会贩售（东2）');
  });
  it('英文界面导出的 CSV、英文写法的清单都能导入', () => {
    setLang('en');
    const e = createEntry('demo', { code: '東シ-45b', day: 1, name: 'Aozora', priority: 1, budget: 3000, tags: ['new'], note: 'cash', deadline: '13:00', links: [{ url: 'https://example.com/a' }] });
    expect(importEntries(entriesToCsv([e], demo), index).rows[0]).toMatchObject({ code: '東シ-45b', day: 1, draft: { name: 'Aozora', priority: 1, budget: 3000, note: 'cash', deadline: '13:00', links: [{ url: 'https://example.com/a' }] } });
    expect(importEntries('Day 2 西ぬ03a Toyama 800 yen by 13:00', index).rows[0]).toMatchObject({ code: '西ぬ-03a', day: 2, draft: { name: 'Toyama', budget: 800, deadline: '13:00' } });
  });
});

describe('假名与罗马字', () => {
  it('读音与五十音表位置', () => {
    expect(['シ', 'つ', 'ん', 'A'].map(romaji)).toEqual(['shi', 'tsu', 'n', null]);
    expect(kanaCell('ア')).toEqual({ row: 0, col: 0 });
    expect(kanaCell('シ')).toEqual({ row: 2, col: 1 });
    expect(kanaCell('a')).toBeNull();
    for (const b of demo.blocks) if (/[\u3040-\u30ff]/.test(b.name)) expect(romaji(b.name) && kanaCell(b.name), b.name).toBeTruthy();
    // 同一地区内读音不重复，否则罗马字会指向两个块
    for (const area of ['東', '西', '南']) { const all = demo.blocks.filter((b) => b.area === area).map((b) => romaji(b.name)).filter(Boolean); expect(new Set(all).size).toBe(all.length); }
  });
  it('用罗马字找到摊位', () => {
    for (const q of ['shi45b', 'SHI-45b', 'east shi 45b']) expect(index.suggest(q, 8).map((x) => x.code), q).toContain('東シ-45b');
    expect(index.suggest('west nu 03a', 8)[0]!.code).toBe('西ぬ-03a');
    expect(parseRomajiBooth('hello world')).toBeNull();
  });
  it('单个字母先给字母块，再给假名块', () => {
    const got = index.suggest('a14', 8).map((x) => x.code);
    expect(got[0]).toMatch(/A-14|a-14/);
    expect(got.some((x) => x.startsWith('東ア-14'))).toBe(true);
  });
});
