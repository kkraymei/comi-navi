/**
 * 生成内置的示例展会：展会、编号、摊位布局全部由本文件虚构，不对应任何真实展会。
 *   node tools/build-demo.ts
 * 先画出一份「配置图」PDF 和对应的地图工程，再由 build-event.ts 走与正式展会相同的解析流程，
 * 因此它同时是 PDF 导入、编辑器与全部自动测试的素材，用不到任何第三方图面。
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { LevelId, Vec2 } from '@cmmap/core';
import type { Box, Frame, MapProject } from '@cmmap/mapkit';
import { EVENT_DIR, ROOT } from './paths.ts';

// ───────── 最小的 PDF 画布：矢量图形 + 不内嵌的日文标准字体 ─────────
const r2 = (v: number) => String(Math.round(v * 100) / 100);
class Sheet {
  readonly width: number;
  readonly height: number;
  private readonly ops: string[] = ['0.5 w'];
  constructor(width: number, height: number) { this.width = width; this.height = height; }
  private color(hex: string, stroke = false): void { this.ops.push(`${[1, 3, 5].map((i) => r2(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ')} ${stroke ? 'RG' : 'rg'}`); }
  /** 坐标均为左上原点 */
  rect([x0, y0, x1, y1]: Box, o: { fill?: string; stroke?: string }): void { this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], o); }
  poly(p: Vec2[], o: { fill?: string; stroke?: string }): void {
    if (o.fill) this.color(o.fill);
    if (o.stroke) this.color(o.stroke, true);
    this.ops.push(`${p.map(([x, y], i) => `${r2(x)} ${r2(this.height - y)} ${i ? 'l' : 'm'}`).join(' ')} h ${o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S'}`);
  }
  /** 居中文字；数字与拉丁字母半角宽 */
  text(s: string, x: number, y: number, size: number, fill = '#1b2029'): void {
    const w = [...s].reduce((a, c) => a + (c.charCodeAt(0) < 0x80 ? 0.5 : 1), 0) * size, hex = [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
    this.color(fill);
    this.ops.push(`BT /F ${r2(size)} Tf ${r2(x - w / 2)} ${r2(this.height - y - size * 0.36)} Td <${hex}> Tj ET`);
  }
  content(): Buffer { return zlib.deflateSync(this.ops.join('\n'), { level: 9 }); }
}
function writePdf(pages: Sheet[], title: string): Buffer {
  const objs: (string | Buffer)[] = [], add = (b: string | Buffer) => objs.push(b);
  const kids = pages.map((_, i) => `${7 + i * 2} 0 R`).join(' ');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  add('<< /Type /Font /Subtype /Type0 /BaseFont /KozGoPr6N-Medium-UniJIS-UTF16-H /Encoding /UniJIS-UTF16-H /DescendantFonts [4 0 R] >>');
  add('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /KozGoPr6N-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> /DW 1000 /W [1 230 500] /FontDescriptor 5 0 R >>');
  add('<< /Type /FontDescriptor /FontName /KozGoPr6N-Medium /Flags 4 /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 740 /StemV 80 >>');
  add(`<< /Title <feff${[...title].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}> /Producer (CMMap tools/build-demo.ts) >>`);
  for (const [i, p] of pages.entries()) {
    const c = p.content();
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${r2(p.width)} ${r2(p.height)}] /Resources << /Font << /F 3 0 R >> >> /Contents ${8 + i * 2} 0 R >>`);
    add(Buffer.concat([Buffer.from(`<< /Length ${c.length} /Filter /FlateDecode >>\nstream\n`), c, Buffer.from('\nendstream')]));
  }
  const out: Buffer[] = [Buffer.from('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n', 'latin1')], at: number[] = [];
  let n = out[0]!.length;
  objs.forEach((o, i) => { const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from('\nendobj\n')]); at.push(n); out.push(b); n += b.length; });
  out.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${n}\n%%EOF\n`));
  return Buffer.concat(out);
}

// ───────── 虚构的布局 ─────────
/** 每米多少 pt；四周留白 */
const K = 4.5, PAD = 40, TOP = 60;
/** 桌位：沿岛 2 m，进深 1.5 m（含椅子） */
const DW = 2, DH = 1.5;
/** 一间馆的画法：先给出场馆坐标的范围，再把布局画上去。每块占一条横带，两座背靠背的岛左右排开，编号绕块一圈 */
class Hall {
  readonly sheet: Sheet;
  readonly page: number;
  private readonly x0: number;
  private readonly y1: number;
  readonly blocks: string[] = [];
  readonly spaces: Frame['spaces'] = [];
  constructor(page: number, title: string, [x0, y0, x1, y1]: Box) {
    this.page = page; this.x0 = x0; this.y1 = y1;
    this.sheet = new Sheet(Math.ceil((x1 - x0) * K + PAD * 2), Math.ceil((y1 - y0) * K + TOP + PAD));
    this.sheet.text(`${title}　架空サンプル（実在のイベントとは無関係）`, this.sheet.width / 2, 24, 10);
  }
  /** 场馆坐标 → 页面坐标 */
  at = ([x, y]: Vec2): Vec2 => [Math.round(((x - this.x0) * K + PAD) * 100) / 100, Math.round(((this.y1 - y) * K + TOP) * 100) / 100];
  box = (a: Vec2, b: Vec2): Box => { const p = this.at(a), q = this.at(b); return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]; };
  /** 外墙：沿轮廓一圈黑色细条，门的位置断开 */
  walls(ring: Vec2[], doors: Vec2[], half = 3): void {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: Vec2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const cuts = doors.map((d) => ({ t: (d[0] - a[0]) * u[0] + (d[1] - a[1]) * u[1], off: Math.abs((d[0] - a[0]) * u[1] - (d[1] - a[1]) * u[0]) })).filter((d) => d.off < 1 && d.t > 0 && d.t < L).sort((p, q) => p.t - q.t);
      let from = 0;
      for (const to of [...cuts.map((c) => c.t - half), L]) {
        const n: Vec2 = [-u[1] * 0.35, u[0] * 0.35], P = (t: number, k: number): Vec2 => this.at([a[0] + u[0] * t + n[0] * k, a[1] + u[1] * t + n[1] * k]);
        if (to - from > 1) this.sheet.poly([P(from, -1), P(to, -1), P(to, 1), P(from, 1)], { fill: '#111111' });
        from = to + half * 2;
      }
    });
  }
  desk(x: number, y: number, no: number, blocked = false): void {
    const b = this.box([x, y], [x + DW, y + DH]);
    if (blocked) this.sheet.rect(b, { fill: '#8a8a8a' });
    this.sheet.rect(b, { stroke: '#4a5160' });
    this.sheet.text(String(no).padStart(2, '0'), (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 5);
  }
  /** 一块：islands 座岛，每座 cols 列两排；块标写在岛与岛之间（只有一座时写在左端） */
  block(name: string, x: number, y: number, cols: number, islands = 2, o: { blocked?: number[]; gap?: number } = {}): void {
    const gap = o.gap ?? 6, total = cols * islands;
    for (let i = 0; i < total; i++) {
      const dx = x + i * DW + Math.floor(i / cols) * gap;
      this.desk(dx, y, i + 1, o.blocked?.includes(i + 1)); this.desk(dx, y + DH, total * 2 - i, o.blocked?.includes(total * 2 - i));
    }
    const l = this.at([islands > 1 ? x + cols * DW + gap / 2 : x - 3.2, y + DH]);
    this.sheet.text(name, l[0], l[1], 9, '#0a4bd6');
    this.blocks.push(name);
  }
  /** 靠墙的一排，编号从左到右 */
  wall(name: string, x: number, y: number, count: number, start: number): void {
    for (let i = 0; i < count; i++) this.desk(x + i * DW, y, start + i);
    const l = this.at([x - 3.2, y + DH / 2]);
    this.sheet.text(name, l[0], l[1], 9, '#0a4bd6');
    if (!this.blocks.includes(name)) this.blocks.push(name);
  }
  pillar(x: number, y: number): void { this.sheet.rect(this.box([x - 0.5, y - 0.5], [x + 0.5, y + 0.5]), { fill: '#111111' }); }
  frame(o: { id: string; title: string; level: LevelId; area?: string; wallBlock?: string; region: Vec2[][]; gates: [string, Vec2][]; kind?: Frame['kind'] } & Partial<Pick<Frame, 'absent' | 'pois' | 'zones'>>): Frame {
    const { sheet: s } = this, a: Vec2 = [this.x0, this.y1], b: Vec2 = [this.x0 + (s.width - PAD * 2) / K, this.y1 - (s.height - TOP - PAD) / K];
    const round = (v: Vec2): Vec2 => [Math.round(v[0] * 100) / 100, Math.round(v[1] * 100) / 100];
    return {
      id: o.id, title: o.title, source: 'demo', pages: [{ page: this.page }], region: [10, 40, s.width - 10, s.height - 10], kind: o.kind ?? 'circle', level: o.level,
      control: [{ page: this.at(a), venue: round(a) }, { page: this.at(b), venue: round(b) }],
      ...(o.area ? { area: o.area, blocks: this.blocks, wallBlock: o.wallBlock ?? '' } : {}), spaces: this.spaces, ...(o.absent ? { absent: o.absent } : {}),
      nav: { region: o.region.map((r) => r.map(this.at)), ignoreSmall: 1.2 }, gates: o.gates.map(([id, at]) => ({ id, at: this.at(at) })),
      ...(o.zones ? { zones: o.zones.map((z) => ({ ...z, polygon: z.polygon.map(this.at) })) } : {}), ...(o.pois ? { pois: o.pois.map((p) => ({ ...p, at: this.at(p.at) })) } : {}),
    };
  }
}
const inset = ([x0, y0, x1, y1]: Box, d = 0.4): Vec2[] => [[x0 + d, y1 - d], [x1 - d, y1 - d], [x1 - d, y0 + d], [x0 + d, y0 + d]];
const ring = ([x0, y0, x1, y1]: Box): Vec2[] => [[x0, y1], [x1, y1], [x1, y0], [x0, y0]];
const kana = (from: string, to: string) => { const all = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワ'; return [...all.slice(all.indexOf(from), all.indexOf(to) + 1)]; };
const hira = (s: string) => String.fromCharCode(s.charCodeAt(0) - 0x60);
const frames: Frame[] = [], sheets: Sheet[] = [];

// 东 1–2 馆：11 条横带，左右两馆各一列；「ア」沿北墙
{
  const area: Box = [-368, 21.2, -187, 117], h = new Hall(1, '東1・2ホール', area);
  const doors: Vec2[] = [[-244.6, 21.2], [-224.4, 21.2], [-333.3, 21.2], [-313.1, 21.2]];
  h.walls(ring(area), doors);
  kana('イ', 'シ').forEach((b, i) => h.block(b, -266, 28 + i * 7.6, 15, 2, b === 'エ' ? { blocked: [22, 39] } : {}));
  kana('ス', 'ヌ').forEach((b, i) => h.block(b, -354, 28 + i * 7.6, 15, 2, b === 'タ' ? { blocked: [8, 53] } : {}));
  for (const [x, n, s] of [[-259, 12, 1], [-229, 12, 13], [-350, 12, 25], [-320, 12, 37]] as const) h.wall('ア', x, 113, n, s);
  for (const x of [-277.5, -194]) for (const y of [45, 68, 91]) h.pillar(x, y);
  h.spaces.push({ space: 'e1', blocks: ['ア'], range: [1, 24] }, { space: 'e2', blocks: ['ア'], range: [25, 48] }, { space: 'e1', blocks: kana('イ', 'シ') }, { space: 'e2', blocks: kana('ス', 'ヌ') });
  sheets.push(h.sheet);
  frames.push(h.frame({
    id: 'east12', title: '东 1–2 馆', level: '1F', area: '東', wallBlock: 'ア', absent: { イ: [3] }, region: [inset(area)], gates: [['e1.s1', doors[0]!], ['e1.s2', doors[1]!], ['e2.s1', doors[2]!], ['e2.s2', doors[3]!]],
    pois: [{ kind: 'info', name: '示例咨询台', at: [-277.5, 25] }, { kind: 'shipping', name: '示例快递发送点', at: [-363, 26] }, { kind: 'toilet', name: '厕所（示例位置）', at: [-191, 25] }],
  }));
}
// 东 7 馆：梯形，拉丁大写字母块
{
  const shape: Vec2[] = [[-524.8, -15.2], [-592, -15.2], [-666, -134.4], [-524.8, -134.4]], h = new Hall(2, '東7ホール', [-667, -135, -524, -15]);
  const doors: Vec2[] = [[-534, -15.2], [-548.8, -15.2], [-559.8, -15.2]];
  h.walls(shape, doors, 2.4);
  [...'ABCDEFGHIJ'].forEach((b, i) => h.block(b, -590, -128 + i * 9.8, 12));
  h.spaces.push({ space: 'e7' });
  sheets.push(h.sheet);
  frames.push(h.frame({ id: 'east7', title: '东 7 馆', level: '1F', area: '東', region: [[[-525.3, -15.6], [-591.6, -15.6], [-665, -134], [-525.3, -134]]], gates: [['e7.g1', doors[0]!], ['e7.g2', doors[1]!], ['e7.g3', doors[2]!]], pois: [{ kind: 'aid', name: '示例救护点', at: [-530, -128] }] }));
}
// 西 1–2 馆：平假名；两馆各是「竖条 + 横条」，中间隔着中庭
{
  const h = new Hall(3, '西1・2ホール', [-36.5, 60, 139, 206]);
  const w1: Vec2[] = [[-35.8, 205], [50.6, 205], [50.6, 153.4], [4.2, 153.4], [4.2, 60.6], [-35.8, 60.6]], w2: Vec2[] = [[51.2, 205], [138, 205], [138, 65], [92, 65], [92, 153.4], [51.2, 153.4]];
  const d1: Vec2[] = [[26.3, 153.4], [4.2, 132.9], [4.2, 89.7], [-35.8, 132.9]], d2: Vec2[] = [[75.9, 153.4], [92, 132.9], [92, 89.7], [75.7, 205], [111.3, 205]];
  h.walls(w1, d1); h.walls(w2, d2);
  kana('ア', 'コ').map(hira).forEach((b, i) => h.block(b, -28, 65 + i * 8.6, 14, 1));
  kana('サ', 'ソ').map(hira).forEach((b, i) => h.block(b, -29, 159 + i * 8.6, 17));
  kana('タ', 'ノ').map(hira).forEach((b, i) => h.block(b, 102, 70 + i * 8.6, 14, 1));
  kana('マ', 'モ').map(hira).forEach((b, i) => h.block(b, 59, 159 + i * 8.6, 17));
  h.spaces.push({ space: 'w1', blocks: kana('ア', 'ソ').map(hira) }, { space: 'w2' });
  sheets.push(h.sheet);
  const trim = (r: Vec2[]) => { const c: Vec2 = [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length]; return r.map(([x, y]): Vec2 => [x + Math.sign(c[0] - x) * 0.35, y + Math.sign(c[1] - y) * 0.35]); };
  frames.push(h.frame({
    id: 'west12', title: '西 1–2 馆', level: '1F', area: '西', region: [trim(w1), trim(w2)], gates: [['w1.a', d1[0]!], ['w1.b', d1[1]!], ['w1.c', d1[2]!], ['w1.w', d1[3]!], ['w2.a', d2[0]!], ['w2.b', d2[1]!], ['w2.c', d2[2]!], ['w2.n1', d2[3]!], ['w2.n2', d2[4]!]],
    zones: [{ id: 'demo-queue', name: '示例排队区', kind: 'notice', polygon: [[125, 196], [137, 196], [137, 157], [125, 157]] }], pois: [{ kind: 'sales', name: '示例贩售处', at: [98, 200] }],
  }));
}
// 南 1 馆：拉丁小写字母块
{
  const area: Box = [60.4, 234.4, 143.6, 307.6], h = new Hall(4, '南1ホール', area), doors: Vec2[] = [[76.6, 234.4], [110.5, 234.4], [143.6, 291]];
  h.walls(ring(area), doors);
  [...'abcdefgh'].forEach((b, i) => h.block(b, 69, 240 + i * 8, 14));
  h.spaces.push({ space: 's1' });
  sheets.push(h.sheet);
  frames.push(h.frame({ id: 'south1', title: '南 1 馆', level: '1F', area: '南', region: [inset(area)], gates: [['s1.a', doors[0]!], ['s1.b', doors[1]!], ['s1.lift', doors[2]!]], pois: [{ kind: 'info', name: '示例咨询台', at: [94, 304.5] }] }));
}
// 西 4、南 3 馆：企业摊位，色块内写编号
{
  const COLORS = ['#9cc9f0', '#f3c99b', '#b7dfb0', '#d9bfe8', '#f2b8c0'];
  const corp = (h: Hall, area: Box, first: number, rows: { y: number; h: number; w: number[]; x: number }[]) => {
    let no = first;
    h.sheet.poly(ring(area).map(h.at), { stroke: '#4a5160' });
    for (const r of rows) { let x = r.x; for (const w of r.w) { const b = h.box([x, r.y], [x + w, r.y + r.h]); h.sheet.rect(b, { fill: COLORS[no % COLORS.length]! }); h.sheet.text(String(no), (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 8); no++; x += w + 5; } }
  };
  const w4: Box = [-35.6, 153.8, 91.6, 204.8], a = new Hall(5, '西4ホール（企業）', w4);
  corp(a, w4, 1111, [{ x: -30, y: 160, h: 8, w: [10, 16, 10, 12, 16, 10, 12] }, { x: -30, y: 174, h: 9, w: [18, 12, 12, 20, 12, 16] }, { x: -30, y: 189, h: 8, w: [12, 10, 18, 10, 12, 18, 10] }]);
  a.spaces.push({ space: 'w4' }); sheets.push(a.sheet);
  frames.push(a.frame({ id: 'corp-west4', title: '西 4 馆', level: '4F', kind: 'corporate', region: [inset(w4)], gates: [['w4.n1', [-11.1, 204.4]], ['w4.n2', [28, 204.4]], ['w4.n3', [67.4, 204.4]], ['w4.s1', [28.4, 154.2]], ['w4.s2', [67.4, 154.2]]], pois: [{ kind: 'locker', name: '示例寄存处', at: [86, 200] }] }));
  const s3: Box = [60.4, 234.4, 143.6, 307.6], b = new Hall(6, '南3ホール（企業）', s3);
  corp(b, s3, 2111, [{ x: 67, y: 243, h: 9, w: [14, 10, 18, 10] }, { x: 67, y: 259, h: 9, w: [10, 18, 14, 10] }, { x: 67, y: 275, h: 9, w: [18, 10, 10, 14] }, { x: 67, y: 291, h: 9, w: [12, 16, 12, 12] }]);
  b.spaces.push({ space: 's3' }); sheets.push(b.sheet);
  frames.push(b.frame({ id: 'corp-south3', title: '南 3 馆', level: '4F', kind: 'corporate', region: [inset(s3)], gates: [['s3.s', [110, 234.8]], ['s3.lift', [143.2, 291]]] }));
}

const TITLE = '架空サンプル展 配置図（CMMap 自作・実在のイベントとは無関係）';
const dir = path.join(EVENT_DIR, 'demo'), pdf = writePdf(sheets, TITLE);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'demo.pdf'), pdf);
const day = (id: number, date: string, weekday: string, close: string) => ({ id, date, label: `${id}日目`, weekday, hours: { circle: ['10:30', '16:00'] as [string, string], corporate: ['10:30', close] as [string, string] } });
const closed = (space: string) => ({ space, use: 'closed' as const, note: '示例展会不使用' });
const project: MapProject = {
  format: 'cmmap.project', schema: 1,
  event: {
    id: 'demo', version: '2026.12.31', name: { ja: '架空サンプル展', zh: '示例展会（虚构）', en: 'Sample Event (fictional)' }, sample: true, venue: { id: 'tokyo-big-sight', minVersion: '2026.12.31.4' }, timezone: 'Asia/Tokyo',
    days: [day(1, '2027-05-01', '土', '17:00'), day(2, '2027-05-02', '日', '17:00'), day(3, '2027-05-03', '月', '16:00')],
    numbering: { pad: 2, splits: ['a', 'b'], corporate: { prefix: '企業', digits: [3, 4] } },
    usage: [...['e1', 'e2', 'e7', 'w1', 'w2', 's1'].map((space) => ({ space, use: 'circle' as const })), ...['w4', 's3'].map((space) => ({ space, use: 'corporate' as const })), { space: 'e8', use: 'cosplay', note: 'Cosplay 区' }, ...['e3', 'e4', 'e5', 'e6', 's2', 'w3', 's4'].map(closed)],
    closedPortals: [], conditions: [],
    access: {
      entrances: [{ poi: 'v4', name: '西南入口', note: '示例规定：全天可以入场。' }, { name: '东入口', level: '1F', at: [-668, -158], note: '示例规定：仅限午前入场，午后入场不能走这里。' }],
      recommended: 'v6', note: '入场口与规定是为演示而虚构的。参加真实展会时，请以主办方公告为准。', car: '示例规定：主办方谢绝驾车前来。',
    },
    i18n: {
      zh: { '1日目': '第 1 天', '2日目': '第 2 天', '3日目': '第 3 天', '架空サンプル展 配置図（CMMap 自作・実在のイベントとは無関係）': '虚构示例展会配置图（CMMap 自制，与任何真实展会无关）' },
      en: {
        '1日目': 'Day 1', '2日目': 'Day 2', '3日目': 'Day 3', '示例展会（虚构）': 'Sample Event (fictional)', '架空サンプル展 配置図（CMMap 自作・実在のイベントとは無関係）': 'Floor plan of a fictional sample event (made by CMMap, unrelated to any real event)',
        西南入口: 'Southwest Entrance', 东入口: 'East Entrance', '示例规定：全天可以入场。': 'Sample rule: open all day.', '示例规定：仅限午前入场，午后入场不能走这里。': 'Sample rule: morning entry only. Afternoon entry isn’t possible here.',
        '入场口与规定是为演示而虚构的。参加真实展会时，请以主办方公告为准。': 'These entrances and rules are made up for demonstration. For a real event, follow the organizer’s announcements.', '示例规定：主办方谢绝驾车前来。': 'Sample rule: the organizer asks visitors not to come by car.',
        示例展会不使用: 'Not used by the sample event', 示例咨询台: 'Sample information desk', 示例快递发送点: 'Sample shipping counter', '厕所（示例位置）': 'Toilet (sample position)', 示例救护点: 'Sample first aid', 示例排队区: 'Sample queue area', 示例贩售处: 'Sample shop', 示例寄存处: 'Sample cloakroom',
      },
    },
    notes: ['这是用来演示功能的虚构展会：编号、摊位、入场口和规定都不是真的，请不要按它安排行程。', '真实展会的地图由你在本机导入官方 PDF 生成，见「更多 → 从官方 PDF 生成地图」。'],
  },
  sources: [{ id: 'demo', file: 'demo.pdf', title: TITLE, license: 'CC0 1.0', sha256: crypto.createHash('sha256').update(pdf).digest('hex') }],
  frames,
};
const file = path.join(dir, 'demo.project.json');
fs.writeFileSync(file, `${JSON.stringify(project, null, 1)}\n`);
console.log(`${path.relative(ROOT, dir)}：${sheets.length} 页，PDF ${(pdf.length / 1024).toFixed(0)} KB`);
execFileSync(process.execPath, [path.join(ROOT, 'tools/build-event.ts'), file], { stdio: 'inherit' });
