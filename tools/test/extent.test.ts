import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inExtent, judgeGps, GeoFrame, pointInPolygon, polygonArea, type Vec2, type VenuePackage } from '@cmmap/core';
import { clampView, MPP0, type Screen } from '../../apps/navi/src/map/extent.ts';
import { clipLine, clipPolygon, join, keyhole, landFrom } from '../coast.ts';
import { ROOT } from '../paths.ts';

const venue = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/venues/tokyo-big-sight/tokyo-big-sight.venue.json'), 'utf8')) as VenuePackage;
const { center, radius, surround } = venue.extent!, away = (p: Vec2) => Math.hypot(p[0] - center[0], p[1] - center[1]);
const c = { center: [0, 0] as Vec2, radius: 100 };

describe('圆形范围的裁剪', () => {
  it('多边形与折线裁到圆内', () => {
    const sq = clipPolygon([[-500, -500], [500, -500], [500, 500], [-500, 500]], c);
    expect(Math.abs(polygonArea(sq))).toBeCloseTo(Math.PI * 1e4, -2.5);
    expect(clipPolygon([[1, 1], [2, 1], [2, 2]], c)).toEqual([[1, 1], [2, 1], [2, 2]]);
    expect(clipPolygon([[200, 200], [300, 200], [300, 300]], c)).toEqual([]);
    expect(clipLine([[-200, 0], [200, 0]], c)).toEqual([[[-100, 0], [100, 0]]]);
    expect(clipLine([[-200, 0], [0, 0], [0, 200], [200, 200], [200, 50], [0, 50]], c)).toHaveLength(2);
  });
  it('路径首尾相接；洞接到外环上', () => {
    expect(join([[3, 4], [1, 2, 3], [4, 1]])[0]).toHaveLength(5);
    expect(join([[1, 2], [3, 2]], true)).toHaveLength(2);
    const ring = keyhole([[0, 0], [10, 0], [10, 10], [0, 10]], [[[4, 4], [6, 4], [6, 6], [4, 6]]]);
    expect(Math.abs(polygonArea(ring))).toBeCloseTo(96);
  });
  it('海岸线左侧是陆地', () => {
    const area = (chains: Vec2[][], closed: boolean[]) => landFrom(chains, closed, c).reduce((a, p) => a + Math.abs(polygonArea(p)), 0);
    // 自西向东穿过圆心：北半边是陆地；反方向则是南半边
    const north = landFrom([[[-200, 0], [200, 0]]], [false], c), south = landFrom([[[200, 0], [-200, 0]]], [false], c);
    expect(north).toHaveLength(1); expect(pointInPolygon([0, 50], north[0]!)).toBe(true); expect(pointInPolygon([0, -50], north[0]!)).toBe(false);
    expect(pointInPolygon([0, -50], south[0]!)).toBe(true);
    // 两条反向的海岸线夹出一条陆地
    expect(area([[[-200, -20], [200, -20]], [[200, 20], [-200, 20]]], [false, false])).toBeGreaterThan(7500);
    expect(area([[[-200, -20], [200, -20]], [[200, 20], [-200, 20]]], [false, false])).toBeLessThan(8000);
    // 岛是逆时针的闭合环
    expect(area([[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]], [true])).toBeCloseTo(100);
    expect(() => landFrom([[[0, 0], [200, 0]]], [false], c)).toThrow('中断');
  });
});

describe('可观察范围', () => {
  const stops = venue.pois.filter((p) => p.kind === 'station' || p.kind === 'bus');
  it('以会议塔为中心，半径 2 公里，最远的交通站点靠近圆周；所有地点与道路都在圆内', () => {
    expect(radius).toBe(2000);
    expect(Math.max(...stops.map((p) => away(p.at)))).toBeGreaterThan(radius - 50);
    for (const p of [...venue.pois, ...venue.parking!]) expect(inExtent(venue, p.at), p.name).toBe(true);
    for (const [x, y] of venue.network.nodes) expect(away([x!, y!])).toBeLessThanOrEqual(radius + 0.1);
    for (const b of venue.basemap) if (!/^(land|water|building)$/.test(b.kind)) for (const p of b.points) expect(away(p), b.kind).toBeLessThanOrEqual(radius + 0.2);
  });
  it('远景外圈完整：圆的外接方框以外也有数据', () => {
    // 方框是按经纬度取的，超出它的部分曾经整块缺失
    const geo = new GeoFrame(venue.georef), at = venue.far!.map((b) => geo.toLngLat(b.points[0]!)), c = geo.toLngLat(venue.extent!.center);
    const lat = 111_000, half = radius * (Math.abs(Math.cos(venue.georef.bearing * Math.PI / 180)) + Math.abs(Math.sin(venue.georef.bearing * Math.PI / 180)));
    expect(at.filter((p) => (p[1] - c[1]) * lat > half + 50).length).toBeGreaterThan(5);
  });
  it('远景在圆外，精度较低，数量适合手机', () => {
    const far = venue.far!, blocks = far.filter((b) => b.kind === 'building');
    expect(blocks.length).toBeGreaterThan(200);
    expect(far.length).toBeLessThan(700);
    for (const b of blocks) { const x = b.points.reduce((a, p) => a + away(p), 0) / b.points.length; expect(x).toBeGreaterThan(radius - 60); expect(x).toBeLessThan(radius + surround + 200); }
    expect(blocks.reduce((a, b) => a + b.points.length, 0) / blocks.length).toBeLessThan(12);
  });
  it('车站、巴士站与停车场都在陆地上', () => {
    const on = (kind: string, p: Vec2) => venue.basemap.some((b) => b.kind === kind && pointInPolygon(p, b.points));
    for (const p of [...stops, ...venue.parking!]) { if (/水上バス/.test(p.name)) continue; expect(on('land', p.at) && !on('water', p.at), p.name).toBe(true); }
  });
  it('GPS 在圆外时判为不在场馆范围', () => {
    const f = new GeoFrame(venue.georef), at = (d: number) => judgeGps(f.toLngLat([center[0], center[1] - d]), 5, venue, f, '1F');
    expect(at(radius - 20).usable).toBe(true);
    expect(at(radius + 20)).toMatchObject({ usable: false, reason: 'outside' });
  });
});

describe('视野限制', () => {
  const e = venue.extent!, phone: Screen = { width: 390, height: 780, pad: { top: 130, right: 70, bottom: 100, left: 24 }, turn: 0, pitch: 0 };
  const seen = (s: Screen, at: Vec2, z: number) => Math.hypot(at[0] - e.center[0], at[1] - e.center[1]) - (Math.min(s.width, s.height) / 2) * (MPP0 / 2 ** z);
  it('缩到最小时整个圆放进屏幕短边并居中', () => {
    const v = clampView(e, phone, [9000, -9000], 3);
    expect((2 * e.radius) / (MPP0 / 2 ** v.zoom)).toBeCloseTo(390 / 1.03, 0);
    expect(Math.abs(v.at[0] - e.center[0])).toBeLessThan(60);
  });
  it('任意缩放、朝向、俯仰与面板高度下，中心都离不开圆，圆始终占据画面', () => {
    for (const z of [12, 13, 14.5, 16, 18, 21]) for (const turn of [0, 37, 180, 271]) for (const pitch of [0, 55]) for (const bottom of [100, 420]) for (let a = 0; a < 360; a += 30) {
      const s = { ...phone, turn, pitch, pad: { ...phone.pad, bottom } }, v = clampView(e, s, [Math.cos(a) * 1e5, Math.sin(a) * 1e5], z);
      // 再限制一次不会继续移动
      const again = clampView(e, s, v.at, v.zoom);
      expect(Math.hypot(again.at[0] - v.at[0], again.at[1] - v.at[1])).toBeLessThan(1e-6);
      if (bottom === 100 && !pitch) expect(seen(s, v.at, v.zoom)).toBeLessThan(e.radius);
    }
  });
  it('范围内的位置不受影响，圆周上的车站能移到露出的区域', () => {
    expect(clampView(e, phone, [-240, 90], 15.6)).toEqual({ at: [-240, 90], zoom: 15.6 });
    const far = stopsFarthest(), s: Screen = { ...phone, pad: { ...phone.pad, bottom: 420 } }, z = 17.6, mpp = MPP0 / 2 ** z;
    const want: Vec2 = [far[0] - ((24 - 70) / 2) * mpp, far[1] + ((130 - 420) / 2) * mpp], v = clampView(e, s, want, z);
    const px = [(far[0] - v.at[0]) / mpp + 195, (v.at[1] - far[1]) / mpp + 390] as const;
    expect(px[0]).toBeGreaterThan(24); expect(px[0]).toBeLessThan(330); expect(px[1]).toBeGreaterThan(110); expect(px[1]).toBeLessThan(370);
  });
  function stopsFarthest(): Vec2 { return venue.pois.filter((p) => p.kind === 'bus').sort((a, b) => away(b.at) - away(a.at))[0]!.at; }
});
