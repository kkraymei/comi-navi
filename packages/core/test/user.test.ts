import { describe, expect, it } from 'vitest';
import { applyMerge, createEntry, decodeBundle, decodeShare, emptyFilter, encodeBundle, encodeShare, entriesToCsv, filterEntries, importEntries, parseItem, plannedCost, previewMerge, sanitizeList, sortEntries, spentCost, type Entry, type ListFile } from '../src/index.ts';
import { demo, index } from './fixtures.ts';

const entry = (p: Partial<Entry>): Entry => createEntry('demo', p, 1000);
const list = (entries: Entry[]): ListFile => ({ format: 'cmmap.list', schema: 1, eventId: 'demo', exportedAt: '2026-12-31T00:00:00Z', entries });

describe('批量导入', () => {
  it('自由文字：编号、日期、金额、星级、标签、时间、链接各归其位', () => {
    const r = importEntries('1日目\n東シ45b 某社团 ¥1500 ★★★ #新刊 https://example.com/a\n2日目 西ぬ03a 13:00前\n企業1111 立牌\n随便写的一行', index);
    expect(r.format).toBe('text');
    expect(r.rows.map((x) => [x.code, x.day])).toEqual([['東シ-45b', 1], ['西ぬ-03a', 2], ['企業-1111', 1]]);
    expect(r.rows[0]!.draft).toMatchObject({ name: '某社团', budget: 1500, priority: 1, tags: ['新刊'], links: [{ url: 'https://example.com/a' }] });
    expect(r.rows[1]!.draft.deadline).toBe('13:00');
    expect(r.ignored).toEqual([{ line: 5, raw: '随便写的一行' }]);
  });
  it('一行多个编号拆成多条，无效编号保留并说明原因', () => {
    const r = importEntries('東シ45b、東シ-99 合同', index, 1);
    expect(r.rows.map((x) => x.code)).toEqual(['東シ-45b', null]);
    expect(r.rows[1]!.issue?.type).toBe('unknown-number');
  });
  it('带表头的 CSV：引号、逗号、换行', () => {
    const r = importEntries('摊位,名称,预算,优先级,备注\n東シ45b,"A, B",1200,必去,"第一行\n第二行"\n', index, 2);
    expect(r.format).toBe('csv');
    expect(r.rows[0]).toMatchObject({ code: '東シ-45b', day: 2, draft: { name: 'A, B', budget: 1200, priority: 1, note: '第一行\n第二行' } });
  });
  it('导出的 CSV 能原样导回', () => {
    const e = [entry({ code: '東シ-45b', day: 1, name: '某,社"团', priority: 1, budget: 3000, tags: ['新刊', '画集'], note: '备注', deadline: '13:00' }), entry({ code: '企業-1111', day: 2, name: '企业' })];
    const r = importEntries(entriesToCsv(e, demo), index);
    expect(r.rows.map((x) => [x.code, x.day, x.draft.name, x.draft.priority])).toEqual([['東シ-45b', 1, '某,社"团', 1], ['企業-1111', 2, '企业', 2]]);
    expect(r.rows[0]!.draft).toMatchObject({ budget: 3000, tags: ['新刊', '画集'], note: '备注', deadline: '13:00' });
  });
  it('コミケ Web カタログ 清单', () => {
    const cols = Array<string>(24).fill('');
    cols[0] = 'Circle'; cols[2] = '1'; cols[5] = '土'; cols[6] = '東'; cols[7] = 'シ'; cols[8] = '45'; cols[10] = 'サークル'; cols[21] = '1';
    const r = importEntries(`Header,ComicMarketCD-ROMCatalog,ComicMarket109,UTF-8,Test\n${cols.join(',')}`, index);
    expect(r.format).toBe('webcatalog');
    expect(r.rows[0]).toMatchObject({ code: '東シ-45b', day: 1, draft: { name: 'サークル', priority: 1 } });
  });
  it('商品写法', () => {
    expect(parseItem('新刊A ¥1,000 x2', 'i')).toMatchObject({ name: '新刊A', price: 1000, qty: 2 });
    expect(parseItem('立牌 1500円', 'i')).toMatchObject({ name: '立牌', price: 1500, qty: 1 });
  });
});

describe('分享与备份', () => {
  const full = entry({ code: '東シ-45b', day: 1, name: '某社团 🎨', author: '作者', budget: 3000, priority: 1, tags: ['新刊'], links: [{ url: 'https://example.com' }], items: [{ id: 'i', name: '新刊', price: 1000, qty: 2, status: 'bought' }], images: ['img1'], note: '私人备注', status: 'bought', deadline: '13:00', stayMin: 10 });
  it('分享码往返；不泄露访问状态、图片，备注默认不带', () => {
    const [e] = decodeShare(encodeShare(list([full]))).entries;
    expect(e).toMatchObject({ code: '東シ-45b', day: 1, name: '某社团 🎨', author: '作者', budget: 3000, tags: ['新刊'], deadline: '13:00', stayMin: 10, status: 'todo', images: [] });
    expect(e!.items[0]).toMatchObject({ name: '新刊', price: 1000, qty: 2, status: 'todo' });
    expect(e!.note).toBeUndefined();
    expect(decodeShare(encodeShare(list([full]), { notes: true })).entries[0]!.note).toBe('私人备注');
  });
  it('自定义标记保留位置', () => {
    const [e] = decodeShare(encodeShare(list([entry({ name: '集合点', spot: { level: '2F', at: [12.34, -5.67] } })]))).entries;
    expect(e!.spot).toEqual({ level: '2F', at: [12.3, -5.7] });
  });
  it.each(['', 'x', '1', '1abc', '9' + 'a'.repeat(50)])('损坏的分享码「%s」报错而不是崩溃', (c) => expect(() => decodeShare(c)).toThrow());
  it('备份文件往返，含图片', () => {
    const img = new Uint8Array([1, 2, 3, 250]), b = decodeBundle(encodeBundle({ list: list([full]), images: new Map([['img1', { type: 'image/webp', data: img }]]) }));
    expect(b.list.entries[0]).toEqual({ ...full, spot: null, openFrom: null });
    expect(b.images.get('img1')).toEqual({ type: 'image/webp', data: img });
  });
  it('清洗不可信内容', () => {
    const l = sanitizeList({ format: 'cmmap.list', schema: 1, eventId: 'demo', entries: [{ name: 'x'.repeat(999), priority: 9, status: '<b>', links: [{ url: 'javascript:alert(1)' }, { url: 'https://ok.example' }], budget: -5, images: ['../etc'], deadline: '99:99', spot: { level: '1F', at: [NaN, 1] } }, null] });
    expect(l.entries[0]).toMatchObject({ priority: 2, status: 'todo', links: [{ url: 'https://ok.example' }], budget: null, images: [], deadline: null, spot: null });
    expect(l.entries[0]!.name).toHaveLength(200);
    expect(l.entries).toHaveLength(2);
    expect(() => sanitizeList({ format: 'cmmap.list', schema: 2, entries: [] })).toThrow(/不受支持/);
  });
  it('合并：同日同编号算冲突，覆盖时保留本机的访问状态', () => {
    const mine = [entry({ id: 'm', code: '東シ-45b', day: 1, name: '旧', status: 'bought' })];
    const theirs = [entry({ id: 't1', code: '東シ-45b', day: 1, name: '新' }), entry({ id: 'm', code: '東シ-46a', day: 1, name: '另一家' })];
    const p = previewMerge(mine, theirs), ids = new Set(['m']);
    expect([p.added.length, p.conflicts.length]).toEqual([1, 1]);
    expect(applyMerge(p, 'overwrite', ids).find((e) => e.id === 'm')).toMatchObject({ name: '新', status: 'bought' });
    expect(applyMerge(p, 'keep', ids)).toHaveLength(1);
    expect(applyMerge(p, 'keep', ids)[0]!.id).not.toBe('m');
    expect(applyMerge(p, 'both', ids)).toHaveLength(2);
  });
  it('自定义标记经分享链接往返后仍算同一处，坐标在 .5 附近也一样', () => {
    for (const v of [12.46, 12.5, 12.449, -0.04, -7.54]) {
      const mine = [entry({ id: 'm', name: '集合点', spot: { level: '1F', at: [v, -v] } })];
      const theirs = decodeShare(encodeShare({ format: 'cmmap.list', schema: 1, eventId: 'demo', exportedAt: '', entries: mine })).entries;
      expect(previewMerge(mine, theirs).conflicts, String(v)).toHaveLength(1);
    }
  });
});

describe('筛选与预算', () => {
  const all = [
    entry({ id: '1', code: '東シ-45b', day: 1, name: '画集社', priority: 1, budget: 3000, tags: ['新刊'], deadline: '12:00' }),
    entry({ id: '2', code: '企業-1111', day: 2, name: '企业', priority: 3, items: [{ id: 'a', name: '立牌', price: 1500, qty: 2, status: 'bought' }, { id: 'b', name: '徽章', price: 500, qty: 1, status: 'todo' }] }),
    entry({ id: '3', name: '集合', spot: { level: '1F', at: [0, 0] } }),
  ];
  const ids = (f: Partial<ReturnType<typeof emptyFilter>>) => filterEntries(all, { ...emptyFilter(), ...f }, index).map((e) => e.id);
  it('多条件同时生效', () => {
    expect(ids({ days: [1] })).toEqual(['1', '3']);
    expect(ids({ spaces: ['e1'], priorities: [1] })).toEqual(['1']);
    expect(ids({ spaces: ['custom'] })).toEqual(['3']);
    expect(ids({ text: '立牌' })).toEqual(['2']);
    expect(ids({ budgetMin: 3200 })).toEqual(['2']);
    expect(ids({ onlyDeadline: true, tags: ['新刊'] })).toEqual(['1']);
  });
  it('预算与已花费', () => {
    expect(plannedCost(all[0]!)).toBe(3000);
    expect(plannedCost(all[1]!)).toBe(3500);
    expect(spentCost(all[1]!)).toBe(3000);
  });
  it('按优先级排序稳定', () => expect(sortEntries(all, 'priority').map((e) => e.priority)).toEqual([1, 2, 3]));
});
