import { describe, expect, it } from 'vitest';
import { dist, parseBooth, pointInPolygon, polygonDistance, validateEvent, validateVenue, type Vec2 } from '../src/index.ts';
import { demo, index, venue } from './fixtures.ts';

describe('示例展会 数据包', () => {
  it('两个数据包都通过校验', () => {
    expect(validateVenue(venue).filter((i) => i.level === 'error')).toEqual([]);
    expect(validateEvent(demo, venue).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('每个编号都能解析回自己', () => {
    for (const b of index.booths) {
      const r = index.resolve(b.key);
      expect(r.ok && r.value.booth === b, b.key).toBe(true);
    }
  });
  it('桌位不重叠，都在建筑内，且属于标注的馆', () => {
    const halls = new Map(venue.spaces.map((s) => [s.id, s]));
    const indoor = (l: string, p: Vec2) => venue.spaces.some((s) => s.level === l && s.kind === 'hall' && pointInPolygon(p, s.polygon));
    for (const b of index.booths) {
      const hall = halls.get(b.space)!.polygon;
      expect(indoor(b.level, b.center), b.key).toBe(true);
      // 東2 与两侧的分界在官方图上是虚线，比 OSM 的隔墙位置偏一列桌（ス、ハ 两块）
      expect(pointInPolygon(b.center, hall) || polygonDistance(b.center, hall) < 4, b.key).toBe(true);
      for (const n of index.nearest(b.level, b.center, 3, 1.2)) if (n.booth !== b && b.kind === 'circle' && n.booth.kind === 'circle') expect(n.dist, `${b.key} 与 ${n.booth.key}`).toBeGreaterThan(0.75);
    }
  });
  it('同一岛内相邻编号的间距与桌长一致（无错号）', () => {
    let far = 0, total = 0;
    for (const b of index.booths) {
      if (b.kind !== 'circle' || b.block!.wall) continue;
      const next = index.byKey.get(b.key.replace(/\d+$/, String(b.no + 1).padStart(2, '0')));
      if (!next) continue;
      total++;
      if (dist(b.center, next.center) > 7) far++;
    }
    // 岛与岛之间会隔着横向通道，其余都应紧挨着
    expect(total).toBeGreaterThan(3000);
    expect(far / total).toBeLessThan(0.05);
  });
  it('a 靠近前一号，b 靠近后一号', () => {
    const a = index.get('東シ-20a')!, b = index.get('東シ-20b')!, prev = index.get('東シ-19')!, next = index.get('東シ-21')!;
    expect(dist(a.at, prev.at)).toBeLessThan(dist(b.at, prev.at));
    expect(dist(b.at, next.at)).toBeLessThan(dist(a.at, next.at));
  });
});

describe('编号查找', () => {
  it('写错假名时给出建议', () => {
    const r = index.resolve('東め-03a');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issue).toMatchObject({ type: 'unknown-block', suggestions: expect.arrayContaining([expect.stringContaining('西め')]) });
  });
  it('号码超出范围时给出该块范围', () => {
    const r = index.resolve('東シ-99');
    expect(!r.ok && r.issue.type === 'unknown-number' && r.issue.suggestions[0]).toMatch(/01–60/);
  });
  it('省略地区字时，唯一的块可直接定位', () => {
    const r = index.resolve('シ-20');
    expect(r.ok && r.value.code).toBe('東シ-20');
  });
  it('第三天没有「イ」块', () => {
    const b = index.get('東イ-10')!.booth;
    expect([1, 2, 3].map((d) => index.isOpenOn(b, d))).toEqual([true, true, false]);
  });
  it('联想支持块字、部分编号和企业编号前缀', () => {
    expect(index.suggest('東シ4').every((s) => s.code.startsWith('東シ-4') || s.code.startsWith('東シ-04'))).toBe(true);
    expect(index.suggest('东シ4')).toEqual(index.suggest('東シ4'));
    expect(index.suggest('111').every((s) => s.code.startsWith('企業-111'))).toBe(true);
    expect(index.suggest('').length).toBe(0);
  });
  it('扫描文本时逐个给出结果', () => {
    expect(index.scan('東シ45b と 西ぬ-99').map((x) => x.result.ok)).toEqual([true, false]);
    expect(parseBooth('東シ45b')).toMatchObject({ area: '東', block: 'シ', split: 'b' });
  });
});
