import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { auditEvent, EventIndex, NavGraph, defaultRouteOptions, validateEvent, type Vec2, type VenuePackage } from '@cmmap/core';
import { samplePicture } from '../../../tools/sample-picture.ts';
import { buildEvent, imageSize, pictureScale, readPicture, type Bitmap, applyAffine, buildFrame, detectBlocks, detectCells, detectCorporate, detectWalls, fitAffine, generateNetwork, gridCells, groupIslands, invertAffine, mergePages, rectsIn, suggestBlocks, type Box, type Frame, type PageModel } from '../src/index.ts';

/** 用代码画一页「配置图」：可放桌格、文字、墙 */
class Page {
  readonly model: PageModel = { width: 600, height: 400, glyphs: [], shapes: [] };
  text(s: string, x: number, y: number, size = 6): this { [...s].forEach((ch, i) => { const cx = x + (i - (s.length - 1) / 2) * size * 0.55; this.model.glyphs.push({ ch, x: cx, y, x0: cx - size * 0.25, y0: y + size * 0.35, w: size * 0.5, size }); }); return this; }
  rect(b: Box, fill = false): this { this.model.shapes.push({ paint: fill ? 'fill' : 'stroke', curved: false, bbox: b, fill: fill ? '#000000' : null, stroke: fill ? null : '#000000', subpaths: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]] }); return this; }
  /** 双排岛：右列自下而上，左列自上而下（整块环绕编号，因此左列起始号另给） */
  island(x: number, y: number, rows: number, startRight: number, startLeft: number): this {
    for (let i = 0; i < rows * 2; i++) { const right = i < rows, no = right ? startRight + i : startLeft + i - rows, r = right ? rows - 1 - i : i - rows, bx = x + (right ? 10 : 0); this.rect([bx, y + r * 10, bx + 10, y + r * 10 + 10]).text(String(no).padStart(2, '0'), bx + 5, y + r * 10 + 5); }
    return this;
  }
}
/** 两块四岛的小馆，四周有墙，下方开口 */
const hall = () => new Page()
  .rect([20, 20, 380, 26], true).rect([20, 20, 26, 330], true).rect([374, 20, 380, 330], true).rect([20, 324, 180, 330], true).rect([220, 324, 380, 330], true)
  .island(90, 60, 8, 9, 17).island(90, 190, 8, 1, 25).text('ア', 100, 165, 9)
  .island(280, 60, 8, 9, 17).island(280, 190, 8, 1, 25).text('イ', 290, 165, 9);

describe('PDF 图面识别', () => {
  it('编号来自格内字形，不依赖文字顺序', () => {
    const p = hall(); p.model.glyphs.reverse();
    const cells = detectCells(p.model, { region: [0, 0, 600, 400] });
    expect(cells).toHaveLength(64);
    expect(groupIslands(cells)).toHaveLength(4);
  });
  it('岛归属到最近的块标', () => {
    const r = detectBlocks(hall().model, { region: [0, 0, 600, 400], blocks: ['ア', 'イ'], wallBlock: '' });
    expect(r.unassigned).toHaveLength(0);
    expect(r.blocks.map((b) => [b.name, b.cells.length])).toEqual([['ア', 32], ['イ', 32]]);
  });
  it('推荐块名：排除横排与竖排的普通文字', () => {
    const p = hall().text('トイレ', 200, 300, 8); [...'トイレ'].forEach((c, i) => p.text(c, 350, 280 + i * 9, 8));
    expect(suggestBlocks(p.model, [0, 0, 600, 400])).toEqual(['イ', 'ア']);
  });
  it('企业编号被范围框线切过时，要么完整读出，要么不要', () => {
    const p = new Page(); p.model.shapes.push({ ...new Page().rect([100, 100, 160, 140], true).model.shapes[0]!, fill: '#66aadd' }); p.text('3211', 130, 120, 8);
    const at = (x1: number) => detectCorporate(p.model, [0, 0, x1, 400]).booths.map((b) => b.no);
    expect([at(400), at(134), at(126)]).toEqual([['3211'], ['3211'], []]);
  });
  it('识别墙，不把桌格当墙', () => expect(detectWalls(hall().model, [0, 0, 600, 400])).toHaveLength(5));
  it('跨页拼合时右页整体平移', () => {
    const a = new Page().text('A', 10, 10).model, m = mergePages([{ model: a, dx: 0, dy: 0 }, { model: a, dx: 600, dy: 0 }]);
    expect(m.glyphs.map((g) => g.x)).toEqual([10, 610]);
  });
});

describe('网格编号工具', () => {
  const nos = (o: Parameters<typeof gridCells>[0]) => { const c = gridCells(o); return Array.from({ length: o.rows }, (_, r) => Array.from({ length: o.cols }, (_, k) => c.find((x) => Math.round(x.box[0] / 10) === k && Math.round(x.box[1] / 10) === r)!.no)); };
  const box: Box = [0, 0, 20, 30];
  it('三种编号顺序与翻转', () => {
    expect(nos({ box, cols: 2, rows: 3, start: 1, order: 'loop' })).toEqual([[4, 3], [5, 2], [6, 1]]);
    expect(nos({ box, cols: 2, rows: 3, start: 1, order: 'columns' })).toEqual([[3, 6], [2, 5], [1, 4]]);
    expect(nos({ box, cols: 2, rows: 3, start: 1, order: 'rows' })).toEqual([[1, 2], [3, 4], [5, 6]]);
    expect(nos({ box, cols: 2, rows: 3, start: 1, order: 'loop', flipX: true })).toEqual([[3, 4], [2, 5], [1, 6]]);
  });
  it('贴合图上已有的桌格', () => {
    const rects = rectsIn(hall().model, [85, 55, 115, 145]);
    expect(rects).toHaveLength(16);
    const c = gridCells({ box: [90, 60, 110, 140], cols: 2, rows: 8, start: 9, order: 'loop' }, rects);
    expect(c[0]).toEqual({ no: 9, box: [100, 130, 110, 140] });
  });
});

describe('配准', () => {
  it('三点以上按最小二乘拟合，翻转与缩放都能还原', () => {
    const f = (p: Vec2): Vec2 => [p[0] * 0.3 - 40, -p[1] * 0.3 + 90], pts = ([[0, 0], [100, 0], [0, 100], [80, 60]] as Vec2[]).map((page) => ({ page, venue: f(page) }));
    const { matrix, rms } = fitAffine(pts), q = applyAffine(matrix, [33, 44]);
    expect(rms).toBeLessThan(1e-9);
    expect(q[0]).toBeCloseTo(f([33, 44])[0], 9); expect(q[1]).toBeCloseTo(f([33, 44])[1], 9);
    const back = applyAffine(invertAffine(matrix), q);
    expect(back[0]).toBeCloseTo(33, 9); expect(back[1]).toBeCloseTo(44, 9);
  });
  it('两点即可对齐（图面无旋转时）', () => expect(fitAffine([{ page: [0, 0], venue: [0, 100] }, { page: [100, 200], venue: [50, 0] }]).matrix.map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([0.5, 0, 0, -0.5, 0, 100]));
});

describe('通行网络生成', () => {
  const box = (a: number, b: number, c: number, d: number): Vec2[] => [[a, b], [c, b], [c, d], [a, d]];
  it('障碍四周成环，馆口接入，任意两点连通', () => {
    const n = generateNetwork({ region: [box(0, 0, 30, 20)], obstacles: [box(8, 6, 22, 14)], gates: [{ id: 'g', at: [15, 0.5] }] });
    expect(n.issues).toEqual([]);
    expect(n.edges.length).toBeGreaterThanOrEqual(n.nodes.length);
    const seen = new Set([n.gates.g!]); let grew = true;
    while (grew) { grew = false; for (const [a, b] of n.edges) if (seen.has(a) !== seen.has(b)) { seen.add(a); seen.add(b); grew = true; } }
    expect(seen.size).toBe(n.nodes.length);
    for (const [a, b] of n.edges) for (let t = 0; t <= 1; t += 0.1) { const x = n.nodes[a]![0] * (1 - t) + n.nodes[b]![0] * t, y = n.nodes[a]![1] * (1 - t) + n.nodes[b]![1] * t; expect(x > 8.05 && x < 21.95 && y > 6.05 && y < 13.95, `边穿过障碍 ${x},${y}`).toBe(false); }
  });
  it('窄于行人宽度的缝不算通道', () => {
    const n = generateNetwork({ region: [box(0, 0, 30, 10)], obstacles: [box(14, 0, 16, 4.8), box(14, 5.2, 16, 10)], gates: [{ id: 'a', at: [2, 1] }, { id: 'b', at: [28, 1] }] });
    expect(n.issues).toEqual([]);
    const seen = new Set([n.gates.a]); let grew = true;
    while (grew) { grew = false; for (const [a, b] of n.edges) if (seen.has(a) !== seen.has(b)) { seen.add(a); seen.add(b); grew = true; } }
    expect(seen.has(n.gates.b)).toBe(false);
  });
});

describe('图幅构建', () => {
  const frame: Frame = {
    id: 'f', title: '测试馆', source: 's', pages: [{ page: 1 }], region: [0, 0, 600, 400], kind: 'circle', level: '1F', area: '東', blocks: ['ア', 'イ'], spaces: [{ space: 'h' }],
    control: [{ page: [0, 0], venue: [0, 40] }, { page: [400, 400], venue: [40, 0] }], nav: { region: [[[23, 23], [377, 23], [377, 345], [23, 345]]], ignoreSmall: 0.4 }, gates: [{ id: 'gate', at: [200, 345] }],
  };
  it('桌位、朝向、到访点与路网一次生成', () => {
    const b = buildFrame(frame, hall().model);
    expect(b.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(b.desks).toHaveLength(64);
    const g = NavGraph.build({ levels: [{ id: '1F', name: '1F', ordinal: 0, elevation: 0 }], conditions: [], network: { levels: ['1F'], nodes: b.network.nodes.map((p) => [p[0], p[1], 0]), edges: b.network.edges.map(([x, y]) => [x, y, 0, 0]), portals: {} } } as unknown as VenuePackage);
    const door = g.snap('1F', b.network.nodes[b.network.gates.gate!]!)!;
    for (const d of b.desks) expect(g.route(door, g.snap('1F', d.access!)!, defaultRouteOptions()), `${d.block}${d.no}`).not.toBeNull();
  });
  it('人工校正：改号、停用、删除、补桌都会保留', () => {
    const at = (no: number, block: string) => { const d = buildFrame(frame, hall().model).desks.find((x) => x.no === no && x.block === block)!.page; return [(d[0] + d[2]) / 2, (d[1] + d[3]) / 2] as Vec2; };
    const b = buildFrame({ ...frame, edits: { setCells: [{ at: at(1, 'ア'), no: 99 }, { at: at(2, 'ア'), blocked: true }], removeCells: [at(3, 'ア')], addCells: [{ box: [200, 250, 210, 260], no: 50, block: 'イ' }] } }, hall().model);
    const has = (block: string, no: number) => b.desks.find((d) => d.block === block && d.no === no);
    expect(has('ア', 99)).toBeTruthy();
    expect(has('ア', 1)).toBeUndefined();
    expect(has('ア', 2)!.blocked).toBe(true);
    expect(has('ア', 3)).toBeUndefined();
    expect(has('イ', 50)).toBeTruthy();
  });
});

describe('图片识别', () => {
  const venue = JSON.parse(fs.readFileSync(new URL('../../../packs/venues/necc-shanghai/necc-shanghai.venue.json', import.meta.url), 'utf8')) as VenuePackage;
  const s = samplePicture(venue), f = s.project.frames[0]!, noise = (b: Bitmap, amp: number): Bitmap => { let r = 7; return { ...b, data: b.data.map((v, i) => (i % 4 === 3 ? v : v + (((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1) * amp)) }; };
  const nos = (b: Bitmap, spec = f.picture!, blocks = f.blocks!) => { const r = readPicture(spec, blocks, b), m: Record<string, number[]> = {}; for (const c of r.cells) (m[c.block] ??= []).push(c.no); for (const k in m) m[k]!.sort((x, y) => x - y); return { r, m }; };
  const all = { A: range(40), B: range(40), H: range(32) };
  function range(n: number): number[] { return Array.from({ length: n }, (_, i) => i + 1); }
  it('格子、没写出来的编号、排号、星标盖住的格子、企业展台与柱子', () => {
    const { r, m } = nos(s.bitmap);
    expect(m).toEqual(all);
    expect(r.issues).toEqual([]);
    expect(r.cells.filter((c) => c.marked).map((c) => c.block + c.no)).toEqual(['B33']);
    expect(r.cells.find((c) => c.block === 'A' && c.no === 1)).toMatchObject({ side: 'left' });
    expect(r.booths.map((b) => b.no).sort()).toEqual(['CPA32', 'CPA45', 'CPS26']);
    expect(r.pillars).toHaveLength(1);
    expect(r.backs).toHaveLength(3);
  });
  it('有杂色时结果不变', () => expect(nos(noise(s.bitmap, 24)).m).toEqual(all));
  it('排号看不清时按编号范围推断；没有范围就宁可不认', () => {
    // 抹掉 H 的排号
    const b = { ...s.bitmap, data: s.bitmap.data.slice() };
    for (let y = 470; y < 540; y++) b.data.fill(255, (y * b.width + 1087) * 4, (y * b.width + 1113) * 4);
    expect(nos(b).m).toEqual(all);
    const { numbers: _n, ...rest } = f.picture!;
    expect(nos(b, { ...rest, rows: [1020, 350, 1200, 850] }).m).toEqual({});
  });
  it('生成的地图每个摊位都走得到，编号与企业编号能查到', () => {
    const e = buildEvent(s.project, [buildFrame(f, s.bitmap)], venue), a = auditEvent(venue, e), x = new EventIndex(e);
    expect(validateEvent(e, venue)).toEqual([]);
    expect([a.total, a.reachable, a.stepFree]).toEqual([115, 115, 115]);
    for (const q of ['壹A01', '1.1B-40', '一馆 H32', 'cps26']) expect(x.resolve(q).ok, q).toBe(true);
    expect(x.splits).toBe(false);
  });
  it('按长宽比认出是不是同一张图；尺寸从文件头读出', () => {
    const spec = f.picture!;
    expect(pictureScale(spec, 3300, 1432)).toBe(1);
    expect(pictureScale(spec, 1650, 716)).toBe(2);
    expect(pictureScale(spec, 3300, 1500)).toBeNull();
    expect(imageSize(s.png())).toEqual({ width: 3300, height: 1432 });
    expect(imageSize(new TextEncoder().encode('%PDF-1.7 这不是图片，只是一段够长的文字'))).toBeNull();
    const jpg = new Uint8Array(40); jpg.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, 0x3a, 0x97, 0x12, 0xa8]);
    expect(imageSize(jpg)).toEqual({ width: 4776, height: 14999 });
  });
});
