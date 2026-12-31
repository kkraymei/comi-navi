import { describe, expect, it } from 'vitest';
import { calibrateByBooths, dist, GeoFrame, judgeGps, progressOnPath, defaultRouteOptions } from '../src/index.ts';
import { graph, index, venue } from './fixtures.ts';

const geo = new GeoFrame(venue.georef);
describe('编号校准', () => {
  it('单个编号定位到摊位前', () => {
    const r = calibrateByBooths('東シ-20', index, graph);
    expect(r.ok && dist(r.position.at, index.get('東シ-20')!.booth.access)).toBeLessThan(1.5);
  });
  it.each(['東コ-12 ケ05', '東コ-12、東ケ-05', '東シ20 東シ21 東シ22'])('%s 能取到中间位置', (s) => expect(calibrateByBooths(s, index, graph).ok).toBe(true));
  it('混入一个远处编号时剔除它', () => {
    const r = calibrateByBooths('東シ20 東シ22 西ぬ10', index, graph, 'ocr');
    expect(r.ok && [r.used.length, r.ignored.map((x) => x.booth.key), r.position.source]).toEqual([2, ['西ぬ-10'], 'ocr']);
  });
  it('互相矛盾或没有编号时不移动位置', () => {
    expect(calibrateByBooths('東シ20 西ぬ10', index, graph)).toMatchObject({ ok: false, reason: 'conflict' });
    expect(calibrateByBooths('今天天气不错', index, graph)).toMatchObject({ ok: false, reason: 'no-booth' });
  });
  it('隔着一条通道的任意两桌都不算矛盾', () => {
    for (let i = 0; i < index.booths.length; i += 41) {
      const a = index.booths[i]!, near = index.nearest(a.level, a.access, 6, 8).map((n) => n.booth).find((b) => b !== a);
      if (near) expect(calibrateByBooths(`${a.key} ${near.key}`, index, graph).ok, `${a.key} ${near.key}`).toBe(true);
    }
  });
});

describe('坐标与 GPS', () => {
  it('经纬度往返误差小于 1 cm', () => {
    for (const p of [[0, 0], [-300, 250], [120, -90]] as const) expect(dist(geo.toLocal(geo.toLngLat([...p])), [...p])).toBeLessThan(0.01);
  });
  it('与 OpenStreetMap 上的车站位置相符', () => {
    // ゆりかもめ 東京ビッグサイト駅（OSM 站点节点约 139.7910, 35.6301）
    const st = venue.pois.find((p) => p.kind === 'station' && p.name.includes('ゆりかもめ'))!, [lng, lat] = geo.toLngLat(st.at);
    expect(Math.abs(lng - 139.791)).toBeLessThan(0.0015);
    expect(Math.abs(lat - 35.63)).toBeLessThan(0.0012);
  });
  it('室外可用；馆内、误差大、场外都不更新位置', () => {
    const e1 = venue.spaces.find((s) => s.id === 'e1')!, mid = e1.polygon.reduce((a, p) => [a[0] + p[0] / e1.polygon.length, a[1] + p[1] / e1.polygon.length], [0, 0] as [number, number]);
    const st = venue.pois.find((p) => p.kind === 'station')!;
    expect(judgeGps(geo.toLngLat(mid), 8, venue, geo, '1F')).toMatchObject({ usable: false, reason: 'indoor', space: e1.name });
    expect(judgeGps(geo.toLngLat(st.at), 10, venue, geo, '1F').usable).toBe(true);
    expect(judgeGps(geo.toLngLat(st.at), 90, venue, geo, '1F')).toMatchObject({ usable: false, reason: 'inaccurate' });
    expect(judgeGps([139.7, 35.6], 5, venue, geo, '1F')).toMatchObject({ usable: false, reason: 'outside' });
  });
  it('偏离路线的距离与剩余路程', () => {
    const a = index.get('東シ-20')!.booth, b = index.get('東ト-20')!.booth;
    const p = graph.route(graph.snap(a.level, a.access)!, graph.snap(b.level, b.access)!, defaultRouteOptions())!;
    const start = progressOnPath(p, a.level, a.access), end = progressOnPath(p, b.level, b.access);
    expect(start.off).toBeLessThan(2);
    expect(start.remaining).toBeCloseTo(p.meters, -1);
    expect(end.remaining).toBeLessThan(3);
    expect(progressOnPath(p, '4F', a.access).off).toBeGreaterThan(20);
  });
});
