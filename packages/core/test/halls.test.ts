import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calibrateByBooths, EventIndex, guessColumns, importEntries, NavGraph, parseDelimited, pointInPolygon, tableToExchange, type EventPackage, type VenuePackage } from '../src/index.ts';

const read = <T>(p: string) => JSON.parse(fs.readFileSync(new URL(`../../../packs/${p}`, import.meta.url), 'utf8')) as T;
const load = (event: string, venue: string) => { const e = read<EventPackage>(`events/${event}/${event}.event.json`), v = read<VenuePackage>(`venues/${venue}/${venue}.venue.json`); return { e, v, x: new EventIndex(e), g: NavGraph.build(v, e) }; };
const bw = load('bw2026', 'necc-shanghai'), ff = load('firefly40', 'poly-pwtc');
const at = (x: EventIndex, code: string) => { const r = x.resolve(code); return r.ok ? `${r.value.code}@${r.value.booth.space}` : null; };

describe('没有摊位地图、编号只标到馆的展会', () => {
  it('几种写法都标到同一个馆，并注明是约略位置', () => {
    for (const c of ['3A24', '３ａ２４', '3H-A24', '3号馆 A24', '3馆A24']) expect(at(bw.x, c), c).toBe('3A24@h3');
    expect(at(bw.x, '4.1H A22')).toBe('4A22@h4');
    for (const c of ['4号馆H02', '4H02', '4 号馆 h02']) expect(at(ff.x, c), c).toBe('4号馆H02@h4');
    const b = bw.x.get('3A24')!.booth;
    expect(b.approx).toBe(true);
    expect(pointInPolygon(b.center, bw.v.spaces.find((s) => s.id === 'h3')!.polygon)).toBe(true);
    // 同一编号总是同一个对象，界面用它判断是不是同一处
    expect(bw.x.get('3A24')!.booth).toBe(b);
  });
  it('没有这个馆、没写馆号、像尺寸或数量的，都不猜', () => {
    for (const c of ['9A11', 'A24', '7x100', '3x10', '2L 500', '7号馆A01']) expect(at(ff.x, c), c).toBeNull();
  });
  it('有摊位地图的展会不受影响', () => {
    const x = new EventIndex(read<EventPackage>('events/demo/demo.event.json')), r = x.resolve('4H02');
    expect(r.ok && r.value.booth.approx).toBeFalsy();
  });
  it('粘贴清单：认人民币、日期和中文的周几，同一行两个摊位分成两条', () => {
    const rows = importEntries('7/11 3A24 虚构社 ¥100\n周日\n2A18、2A25 随便看看 50元', bw.x).rows;
    expect(rows.map((r) => [r.code, r.day, r.draft.budget])).toEqual([['3A24', 2, 100], ['2A18', 3, 50], ['2A25', 3, 50]]);
    expect(importEntries('周六 3A24 虚构社\n周日限定本 2A18', bw.x).rows.map((r) => [r.code, r.day, r.draft.name])).toEqual([['3A24', 2, '虚构社'], ['2A18', null, '周日限定本']]);
  });
  it('普通表格：馆与编号分两列也能定位；只写了馆时标到馆；价格按展会的币种', () => {
    const rows = parseDelimited('类型,日期,企业,企业摊号,馆,活动名称,物料名称,价格\n商品,2026-07-11,虚构社,A24,3H,,虚构徽章,50\n舞台,2026-07-11,虚构组,,5.1H,虚构舞台,,', ',');
    const f = tableToExchange(rows, { event: bw.e, venue: bw.v, index: bw.x }, { columns: guessColumns(rows[0]!), defaultDay: 1, unknownType: null, now: 1 }).file;
    expect(f.places.map((p) => [p.name, p.locator.code ?? null, p.locator.spaceId ?? null])).toEqual([['虚构社', '3A24', null], ['虚构舞台', null, 'h5']]);
    expect(f.materials[0]!.offers[0]!.price).toEqual({ amount: 50, currency: 'CNY' });
  });
  it('按编号校准位置时说明误差大', () => {
    const r = calibrateByBooths('3A24', bw.x, bw.g);
    expect(r.ok && r.position.accuracy).toBeGreaterThanOrEqual(50);
  });
});
