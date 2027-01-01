import {
  bbox, centroid, dist, EDGE_KINDS, projectToSegment, pointInPolygon, rectCorners, DESK_BLOCKED,
  type AccessCondition, type CorporateBooth, type Format, type EventBlock, type EventDay, type EventPackage, type EventZone, type LevelId, type LocalizedName,
  type NetworkData, type Poi, type PoiKind, type SourceRef, type Vec2, type VenuePackage,
} from '@cmmap/core';
import { applyAffine, fitAffine, type Affine, type ControlPoint } from './affine.ts';
import { detectBlocks, detectCorporate, detectFloor, detectWalls, groupIslands, partnerOf, type Box, type Cell, type Island } from './detect.ts';
import { accessOnNetwork, generateNetwork, Raster } from './navgen.ts';
import type { PageModel } from './page.ts';
import { readPicture, type PictureSpec } from './picture.ts';
import type { Bitmap, Side } from './rows.ts';

/**
 * 地图工程：编辑器保存的内容，也是命令行构建的输入。
 * 只记录「如何从官方配置图得到地图」以及人工校正，不含官方图本身。坐标单位均为页面 pt（左上原点）；官方只发图片时为像素。
 */
export interface MapProject {
  format: Format<'project'>;
  schema: 1;
  /** 需要这个版本以上的 App 才能生成地图；目录会据此对旧版本隐藏 */
  minApp?: string;
  event: {
    id: string;
    version: string;
    name: LocalizedName;
    sample?: boolean;
    venue: { id: string; minVersion: string };
    timezone: string;
    days: EventDay[];
    numbering: EventPackage['numbering'];
    usage: EventPackage['usage'];
    closedPortals: string[];
    conditions: AccessCondition[];
    /** 入场口。场馆包里已有的地点写 poi，其余写位置，会同时生成地点 */
    currency?: string;
    /** 没有官方图面、只能标到馆的展会引用的公开资料 */
    references?: SourceRef[];
    /** 编号里的馆号 → 馆。写了它又没有图幅时，展会只标到馆 */
    halls?: { hall: string; label: string; space: string }[];
    access?: { entrances: { poi?: string; name: string; note?: string; level?: LevelId; at?: Vec2 }[]; recommended?: string; note?: string; car?: string; source?: SourceRef };
    i18n?: NonNullable<EventPackage['i18n']>;
    notes: string[];
  };
  sources: (SourceRef & { id: string; file: string })[];
  frames: Frame[];
}

export interface Frame {
  id: string;
  title: string;
  source: string;
  /** 页码（从 1 起）；跨页图把第二页按 dx/dy 平移后拼合 */
  pages: { page: number; dx?: number; dy?: number }[];
  region: Box;
  kind: 'circle' | 'corporate';
  level: LevelId;
  control: ControlPoint[];
  /** 编号前缀中的地区字 */
  area?: string;
  blocks?: string[];
  wallBlock?: string;
  /** 块 → 馆；range 用于跨馆的壁位块 */
  spaces: { space: string; blocks?: string[]; range?: [number, number]; region?: Vec2[] }[];
  absent?: Record<string, number[]>;
  /** 官方注明不设摊的编号 */
  excluded?: Record<string, number[]>;
  /** floor：可走区域不写在工程里，而是取用户的 PDF 上包含这一点的底色图形。工程因此不必描出图面轮廓 */
  nav: { region: Vec2[][]; floor?: Vec2; clearance?: number; cell?: number; spur?: number; ignoreSmall?: number; /** 空旷处的网格走道间隔（米） */ open?: number };
  /** 场馆 portal 在图上的位置 */
  gates: { id: string; at: Vec2 }[];
  extraWalls?: Vec2[][];
  zones?: { id: string; name: string; kind: EventZone['kind']; polygon: Vec2[] }[];
  pois?: { kind: PoiKind; name: string; at: Vec2 }[];
  edits?: FrameEdits;
  /** 官方只发图片时：从像素里认摊位。此时 pages 为空 */
  picture?: PictureSpec;
}

/** 人工校正，按中心点就近匹配，重新解析后仍然有效 */
export interface FrameEdits {
  addCells?: { block: string; no: number; box: Box; blocked?: boolean }[];
  removeCells?: Vec2[];
  setCells?: { at: Vec2; block?: string; no?: number; blocked?: boolean }[];
  addCorporate?: { no: string; box: Box }[];
  removeCorporate?: string[];
  removeWalls?: Vec2[];
  /** 一旦提供，直接采用这份人工路网，不再自动生成。节点为页面坐标 */
  network?: { nodes: Vec2[]; edges: [number, number, string?, boolean?][]; gates: Record<string, number> };
}

export interface BuiltDesk {
  block: string;
  no: number;
  space: string;
  page: Box;
  box: Box;
  face: number;
  seq: number;
  access: Vec2 | null;
  blocked: boolean;
}

export interface BuiltFrame {
  frame: Frame;
  /** 实际采用的可走区域（页面坐标） */
  region: Vec2[][];
  matrix: Affine;
  rms: number;
  desks: BuiltDesk[];
  labels: { block: string; at: Vec2 }[];
  corporate: (CorporateBooth & { page: Box })[];
  walls: { page: Vec2[]; venue: Vec2[] }[];
  blanks: Vec2[][];
  network: { nodes: Vec2[]; edges: [number, number, string, boolean][]; gates: Record<string, number> };
  raster: Raster | null;
  issues: { level: 'error' | 'warn'; message: string; at?: Vec2 }[];
}

const cx = (b: Box) => (b[0] + b[2]) / 2;
const cy = (b: Box) => (b[1] + b[3]) / 2;
const rectOf = (b: Box): Vec2[] => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];

/** 把多页拼成一张图 */
export function mergePages(parts: { model: PageModel; dx: number; dy: number }[]): PageModel {
  if (parts.length === 1 && !parts[0]!.dx && !parts[0]!.dy) return parts[0]!.model;
  const out: PageModel = { width: 0, height: 0, glyphs: [], shapes: [] };
  for (const { model, dx, dy } of parts) {
    out.width = Math.max(out.width, model.width + dx);
    out.height = Math.max(out.height, model.height + dy);
    // 出血区外的内容属于相邻页，丢掉以免重复
    const inside = (b: Box) => b[2] > 0 && b[0] < model.width && b[3] > 0 && b[1] < model.height;
    for (const g of model.glyphs) if (g.x >= 0 && g.x < model.width) out.glyphs.push({ ...g, x: g.x + dx, y: g.y + dy, x0: g.x0 + dx, y0: g.y0 + dy });
    for (const s of model.shapes) {
      if (!inside(s.bbox)) continue;
      const b: Box = [Math.max(0, s.bbox[0]) + dx, s.bbox[1] + dy, Math.min(model.width, s.bbox[2]) + dx, s.bbox[3] + dy];
      out.shapes.push({ ...s, bbox: b, subpaths: s.subpaths.map((p) => p.map(([x, y]) => [x + dx, y + dy] as Vec2)) });
    }
  }
  return out;
}

const SIDES: Record<Side, Vec2> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function buildFrame(source: Frame, input: PageModel | Bitmap): BuiltFrame {
  const issues: BuiltFrame['issues'] = [], bitmap = 'data' in input ? input : null, model: PageModel = 'data' in input ? { width: input.width, height: input.height, glyphs: [], shapes: [] } : input;
  if (!source.picture !== !bitmap) throw new Error(`${source.title}：图幅与文件类型不符`);
  const pic = bitmap && readPicture(source.picture!, source.blocks ?? [], bitmap);
  const floor = source.nav.region.length || !source.nav.floor ? null : detectFloor(model, source.nav.floor, source.region);
  if (source.nav.floor && !source.nav.region.length && !floor) issues.push({ level: 'error', message: `${source.title}：图上找不到馆内底色，请手工画出可走区域` });
  const frame: Frame = floor ? { ...source, nav: { ...source.nav, region: [floor] } } : source;
  const { matrix, rms } = fitAffine(frame.control);
  const T = (p: Vec2) => applyAffine(matrix, p);
  const TB = (b: Box): Box => bbox(rectOf(b).map(T));
  const edits = frame.edits ?? {};
  if (rms > 3) issues.push({ level: 'warn', message: `${frame.title}：配准残差 ${rms.toFixed(1)} m 偏大` });

  // ── 桌位 ──
  type Raw = { cell: Cell; block: string; island: Island | null; blocked: boolean; side?: Side };
  const raws: Raw[] = [];
  const labels: BuiltFrame['labels'] = [];
  if (pic) {
    for (const c of pic.cells) raws.push({ cell: { box: c.box, no: c.no, text: String(c.no), shaded: false }, block: c.block, island: null, blocked: false, side: c.side });
    for (const l of pic.labels) labels.push({ block: l.block, at: T([l.x, l.y]) });
    for (const m of pic.issues) issues.push({ level: 'warn', message: `${frame.title}：${m}` });
    for (const n of frame.blocks ?? []) {
      const nos = new Set(pic.cells.filter((c) => c.block === n).map((c) => c.no)), lost: number[] = [];
      if (!nos.size) { issues.push({ level: 'error', message: `${frame.title}：没有认出 ${n} 排` }); continue; }
      for (let k = Math.min(...nos); k <= Math.max(...nos); k++) if (!nos.has(k)) lost.push(k);
      if (lost.length) issues.push({ level: 'warn', message: `${n} 缺少编号 ${lost.join(', ')}` });
    }
  } else if (frame.kind === 'circle') {
    const det = detectBlocks(model, { region: frame.region, blocks: frame.blocks ?? [], wallBlock: frame.wallBlock ?? '' });
    const islandOf = new Map<Cell, Island>();
    for (const is of det.islands) for (const c of is.cells) islandOf.set(c, is);
    for (const b of det.blocks) {
      for (const c of b.cells) raws.push({ cell: c, block: b.name, island: islandOf.get(c) ?? null, blocked: c.shaded });
      for (const l of b.labels) labels.push({ block: b.name, at: T([l.x, l.y]) });
      const known = new Set(frame.excluded?.[b.name] ?? []);
      const missing = b.missing.filter((n) => !known.has(n));
      if (missing.length) issues.push({ level: 'warn', message: `${b.name} 缺少编号 ${missing.join(', ')}` });
      if (b.duplicate.length) issues.push({ level: 'error', message: `${b.name} 编号重复 ${b.duplicate.join(', ')}` });
    }
    for (const u of det.unassigned) issues.push({ level: 'error', message: `有 ${u.cells.length} 张桌没有匹配到块标`, at: T([cx(u.box), cy(u.box)]) });
    for (const n of frame.blocks ?? []) if (!det.blocks.some((b) => b.name === n)) issues.push({ level: 'error', message: `没有找到块 ${n}` });
  }
  const hit = (r: Raw, p: Vec2) => p[0] >= r.cell.box[0] && p[0] <= r.cell.box[2] && p[1] >= r.cell.box[1] && p[1] <= r.cell.box[3];
  for (const p of edits.removeCells ?? []) { const i = raws.findIndex((r) => hit(r, p)); if (i >= 0) raws.splice(i, 1); }
  for (const s of edits.setCells ?? []) {
    const r = raws.find((x) => hit(x, s.at));
    if (!r) { issues.push({ level: 'warn', message: `人工校正点 (${s.at.map((v) => v.toFixed(0)).join(', ')}) 处已没有桌位` }); continue; }
    if (s.block !== undefined) r.block = s.block;
    if (s.no !== undefined) r.cell = { ...r.cell, no: s.no };
    if (s.blocked !== undefined) r.blocked = s.blocked;
  }
  // 手工补的桌位同样按相接关系成岛，才能判断背靠背与壁位
  const extra = (edits.addCells ?? []).map((a): Raw => ({ cell: { box: a.box, no: a.no, text: String(a.no), shaded: false }, block: a.block, island: null, blocked: a.blocked ?? false }));
  for (const is of groupIslands(extra.map((r) => r.cell))) for (const r of extra) if (is.cells.includes(r.cell)) r.island = is;
  raws.push(...extra);
  for (const [b, nos] of Object.entries(frame.excluded ?? {})) for (const r of raws) if (r.block === b && nos.includes(r.cell.no!)) r.blocked = true;

  // ── 企业摊位 ──
  const corp: { no: string; page: Box }[] = [];
  const blanks: Box[] = [];
  if (pic) {
    for (const b of pic.booths) {
      if (corp.some((c) => c.no === b.no)) continue;
      corp.push({ no: b.no, page: b.box });
    }
    blanks.push(...pic.solid);
  } else if (frame.kind === 'corporate') {
    // 同页的名录、说明文字里也有编号，只取可走区域内的
    const within = (x: number, y: number) => frame.nav.region.some((r) => pointInPolygon([x, y], r));
    const det = detectCorporate(model, frame.region, within);
    for (const b of det.booths) corp.push({ no: b.no, page: b.box });
    // 跨页的展台被裁成左右两半，编号只在其中一半上：把紧贴的无编号半块并回来
    for (const { box: b, solid } of det.blanks) {
      const twin = corp.find((c) => Math.abs(c.page[1] - b[1]) < 1.5 && Math.abs(c.page[3] - b[3]) < 1.5 && (Math.abs(c.page[2] - b[0]) < 3 || Math.abs(c.page[0] - b[2]) < 3) && seam(frame, model, c.page, b));
      if (twin) twin.page = [Math.min(twin.page[0], b[0]), Math.min(twin.page[1], b[1]), Math.max(twin.page[2], b[2]), Math.max(twin.page[3], b[3])];
      else if (solid) blanks.push(b);
    }
    for (const o of det.orphans) issues.push({ level: 'warn', message: `企业编号 ${o.no} 没有对应的展台`, at: T([o.x, o.y]) });
  }
  for (const no of edits.removeCorporate ?? []) { const i = corp.findIndex((c) => c.no === no); if (i >= 0) corp.splice(i, 1); }
  for (const a of edits.addCorporate ?? []) corp.push({ no: a.no, page: a.box });

  // ── 障碍 ──
  let walls = pic ? pic.pillars.map(rectOf) : frame.kind === 'circle' ? detectWalls(model, frame.region) : [];
  // 桌格内的黑块是柱子，桌位本身已是障碍
  walls = walls.filter((w) => { const [a, b, c, d] = bbox(w); return !raws.some((r) => (a + c) / 2 > r.cell.box[0] && (a + c) / 2 < r.cell.box[2] && (b + d) / 2 > r.cell.box[1] && (b + d) / 2 < r.cell.box[3]); });
  for (const p of edits.removeWalls ?? []) { const i = walls.findIndex((w) => pointInPolygon(p, w)); if (i >= 0) walls.splice(i, 1); }
  walls.push(...(frame.extraWalls ?? []));

  // ── 路网 ──
  const deskBoxes = raws.map((r) => TB(r.cell.box));
  const corpBoxes = corp.map((c) => TB(c.page));
  const regionM = frame.nav.region.map((r) => r.map(T)), wallsM = walls.map((w) => w.map(T));
  // 页面坐标与场馆坐标是否差 90°
  const o0 = T([0, 0]), o1 = T([1, 0]), turned = Math.abs(o1[0] - o0[0]) < Math.abs(o1[1] - o0[1]);
  // 图片上编号写在格子朝通道的一侧，朝向不用推
  const facing = (s: Side): number => { const [dx, dy] = SIDES[s], p = T([dx, dy]), deg = (Math.atan2(p[1] - o0[1], p[0] - o0[0]) * 180) / Math.PI; return ((Math.round(deg / 90) * 90) + 360) % 360; };
  const back: ({ face: number; strip?: Vec2[] } | null)[] = pic ? raws.map((r) => (r.side ? { face: facing(r.side) } : null)) : wallSides(raws.map((r, i) => ({ box: deskBoxes[i]!, axis: r.island && r.island.kind !== 'island' && r.island.cells.length > 1 ? (turned ? (r.island.axis === 'x' ? 'y' : 'x') : r.island.axis) : null, wall: r.island?.kind !== 'island' })), regionM, wallsM);
  const gen = generateNetwork({
    region: regionM,
    // 壁位与墙之间是摊主的活动区，不算通道
    obstacles: [...deskBoxes.map(rectOf), ...back.flatMap((b) => (b?.strip ? [b.strip] : [])), ...(pic?.backs ?? []).map((b) => rectOf(b).map(T)), ...corpBoxes.map(rectOf), ...blanks.map((b) => rectOf(b).map(T))],
    walls: wallsM,
    gates: frame.gates.map((g) => ({ id: g.id, at: T(g.at) })),
    clearance: frame.nav.clearance ?? 0.3, cell: frame.nav.cell ?? 0.25, spur: frame.nav.spur ?? 3, ignoreSmall: frame.nav.ignoreSmall ?? 0, ...(frame.nav.open ? { open: frame.nav.open } : {}),
  });
  let network: BuiltFrame['network'];
  if (edits.network) {
    network = { nodes: edits.network.nodes.map(T), edges: edits.network.edges.map(([a, b, k, o]) => [a, b, k ?? 'aisle', o ?? false]), gates: edits.network.gates };
  } else {
    for (const m of gen.issues) issues.push({ level: 'error', message: m });
    const gateNodes = new Set(Object.values(gen.gates));
    network = { nodes: gen.nodes, edges: gen.edges.map(([a, b]) => [a, b, gateNodes.has(a) || gateNodes.has(b) ? 'door' : 'aisle', false]), gates: gen.gates };
  }
  const plain = network.edges.map(([a, b]) => [a, b] as [number, number]);

  // ── 朝向、a/b 方向与到访点 ──
  const spaceFor = (block: string, no: number, at: Vec2): string => {
    for (const s of frame.spaces) {
      if (s.region && !pointInPolygon(at, s.region)) continue;
      if (s.blocks && !s.blocks.includes(block)) continue;
      if (s.range && (no < s.range[0] || no > s.range[1])) continue;
      return s.space;
    }
    issues.push({ level: 'error', message: `${block}${no} 没有对应的馆` });
    return frame.spaces[0]!.space;
  };
  const byNo = new Map<string, Vec2>();
  raws.forEach((r, i) => byNo.set(`${r.block}:${r.cell.no}`, [cx(deskBoxes[i]!), cy(deskBoxes[i]!)]));
  const desks: BuiltDesk[] = raws.map((r, i) => {
    const box = deskBoxes[i]!;
    const c: Vec2 = [cx(box), cy(box)];
    const w = box[2] - box[0], h = box[3] - box[1];
    const start = (deg: number): Vec2 => {
      const rad = (deg * Math.PI) / 180;
      return [c[0] + Math.cos(rad) * (w / 2 + 0.45), c[1] + Math.sin(rad) * (h / 2 + 0.45)];
    };
    let face: number | null = back[i]?.face ?? null;
    if (r.island?.kind === 'island') {
      const p = partnerOf(r.cell, r.island.cells, r.island.axis);
      if (p) {
        const q = T([cx(p.box), cy(p.box)]);
        face = Math.abs(q[0] - c[0]) > Math.abs(q[1] - c[1]) ? (q[0] > c[0] ? 180 : 0) : q[1] > c[1] ? 270 : 90;
      }
    }
    let access: Vec2 | null = null;
    if (face !== null) access = accessOnNetwork(start(face), network.nodes, plain, gen.raster)?.point ?? null;
    if (face === null || !access) {
      // 壁位：背后是墙，朝向取离通道最近且无遮挡的一侧；沿排方向作为次选
      const along = r.island && r.island.cells.length > 1 ? r.island.axis : null;
      let best = Infinity;
      for (const deg of face !== null && !pic ? [face] : [0, 90, 180, 270]) {
        const a = accessOnNetwork(start(deg), network.nodes, plain, gen.raster, 16);
        if (!a) continue;
        const cost = a.dist + ((deg % 180 === 0) === (along === 'x') && along ? 8 : 0) + (pic && face !== null && deg !== face ? 6 : 0);
        if (cost < best) { best = cost; access = a.point; if (!pic || face === null) face = deg; }
      }
    }
    if (!access && !r.blocked) issues.push({ level: 'error', message: `${r.block}${r.cell.no} 无法接入通道`, at: c });
    face ??= 0;
    const next = byNo.get(`${r.block}:${r.cell.no! + 1}`), prev = byNo.get(`${r.block}:${r.cell.no! - 1}`);
    const v = [next && dist(next, c) < 6 ? [next[0] - c[0], next[1] - c[1]] : null, prev && dist(prev, c) < 6 ? [c[0] - prev[0], c[1] - prev[1]] : null].find((q) => {
      if (!q) return false;
      return face! % 180 === 0 ? Math.abs(q[1]!) > h * 0.3 : Math.abs(q[0]!) > w * 0.3;
    }) ?? [next, prev].map((q, k) => (q ? (k ? [c[0] - q[0], c[1] - q[1]] : [q[0] - c[0], q[1] - c[1]]) : null)).find(Boolean) ?? null;
    const seq = face % 180 === 0 ? (v && v[1]! < 0 ? 270 : 90) : v && v[0]! < 0 ? 180 : 0;
    return { block: r.block, no: r.cell.no!, space: spaceFor(r.block, r.cell.no!, [cx(r.cell.box), cy(r.cell.box)]), page: r.cell.box, box, face, seq, access, blocked: r.blocked };
  });

  const corporate = corp.map((c, i) => {
    const b = corpBoxes[i]!;
    const mid: Vec2[] = [[b[0] - 0.4, cy(b)], [b[2] + 0.4, cy(b)], [cx(b), b[1] - 0.4], [cx(b), b[3] + 0.4]];
    const cands = mid.map((p) => accessOnNetwork(p, network.nodes, plain, gen.raster, 14)).filter((a): a is { point: Vec2; dist: number } => !!a).sort((x, y) => x.dist - y.dist);
    if (!cands.length) issues.push({ level: 'error', message: `企业 ${c.no} 无法接入通道`, at: [cx(b), cy(b)] });
    const at: Vec2 = [cx(c.page), cy(c.page)];
    const space = frame.spaces.find((s) => !s.region || pointInPolygon(at, s.region))?.space ?? frame.spaces[0]!.space;
    return { no: c.no, space, polygon: rectCorners([cx(b), cy(b)], b[2] - b[0], b[3] - b[1]), access: cands[0]?.point ?? ([cx(b), cy(b)] as Vec2), page: c.page };
  });

  return {
    frame: source, region: frame.nav.region, matrix, rms, desks, labels, corporate, walls: walls.map((w) => ({ page: w, venue: w.map(T) })), blanks: blanks.map((b) => rectOf(b).map(T)), network, raster: gen.raster, issues,
  };
}

/** 两块是否在拼页接缝处相接 */
function seam(frame: Frame, _m: PageModel, a: Box, b: Box): boolean {
  return frame.pages.some((p) => p.dx && ((Math.abs(a[2] - p.dx) < 3 && Math.abs(b[0] - p.dx) < 3) || (Math.abs(b[2] - p.dx) < 3 && Math.abs(a[0] - p.dx) < 3)));
}

/**
 * 判断壁位哪一侧靠墙。返回朝向（背墙方向的反向，度）与桌子到墙之间的活动区。
 * 从桌子两侧向外找墙，取多条平行射线的中位距离，避免被门洞或柱子误导；两侧差别不明显时返回 null。
 */
function wallSides(desks: { box: Box; axis: 'x' | 'y' | null; wall: boolean }[], region: Vec2[][], walls: Vec2[][]): ({ face: number; strip: Vec2[] } | null)[] {
  if (!desks.some((d) => d.wall)) return desks.map(() => null);
  const [x0, y0, x1, y1] = bbox(region.flat()), cell = 0.2;
  const r = new Raster(x0 - 1, y0 - 1, Math.ceil((x1 - x0 + 2) / cell), Math.ceil((y1 - y0 + 2) / cell), cell);
  for (const g of region) r.fill(g, 1);
  // 细柱不算墙
  for (const w of walls) { const [a, b, c, d] = bbox(w); if (Math.max(c - a, d - b) > 2.2) r.fill(w, 0); }
  const FAR = 25;
  const ray = (p: Vec2, dx: number, dy: number): number => { for (let t = 0; t < FAR; t += cell) if (!r.isFree([p[0] + dx * t, p[1] + dy * t])) return t; return FAR; };
  return desks.map(({ box, axis, wall }) => {
    if (!wall) return null;
    const c: Vec2 = [cx(box), cy(box)], w = box[2] - box[0], h = box[3] - box[1];
    const reach = (deg: number): number => {
      const dx = Math.round(Math.cos((deg * Math.PI) / 180)), dy = Math.round(Math.sin((deg * Math.PI) / 180));
      const ds = [-4, -2, 0, 2, 4].map((k) => ray([c[0] + dx * (w / 2) + dy * k, c[1] + dy * (h / 2) + dx * k], dx, dy)).sort((a, b) => a - b);
      return ds[2]!;
    };
    const cands = (axis === 'x' ? [90, 270] : axis === 'y' ? [0, 180] : [0, 90, 180, 270]).map((deg) => ({ deg, d: reach(deg) }));
    const near = cands.reduce((a, b) => (b.d < a.d ? b : a)), far = reach((near.deg + 180) % 360);
    if (near.d > 9 || far - near.d < 2) return null;
    const dx = Math.round(Math.cos((near.deg * Math.PI) / 180)), dy = Math.round(Math.sin((near.deg * Math.PI) / 180)), side = 0.4;
    // 活动区沿桌宽两侧各多出一点，封住相邻壁位之间的窄缝
    const from: Vec2 = [c[0] + dx * (w / 2), c[1] + dy * (h / 2)], hw = (dx ? h : w) / 2 + side, L = near.d + 0.3;
    return { face: (near.deg + 180) % 360, strip: [[from[0] - Math.abs(dy) * hw, from[1] - Math.abs(dx) * hw], [from[0] + Math.abs(dy) * hw, from[1] + Math.abs(dx) * hw], [from[0] + Math.abs(dy) * hw + dx * L, from[1] + Math.abs(dx) * hw + dy * L], [from[0] - Math.abs(dy) * hw + dx * L, from[1] - Math.abs(dx) * hw + dy * L]] };
  });
}

const cm = (v: number) => Math.round(v * 100);
const r2 = (v: number) => Math.round(v * 100) / 100;
const rv = (p: Vec2): Vec2 => [r2(p[0]), r2(p[1])];

/**
 * 没有平面图的展会：每个馆只画一条贯穿的示意通道，各个门接到它上面。
 * 用来估算走到馆里的时间和指路，不代表现场的过道。
 */
function hallSpine(venue: VenuePackage, id: string, network: NetworkData): { at: Vec2; access: Vec2 } {
  const s = venue.spaces.find((x) => x.id === id);
  if (!s) throw new Error(`场馆里没有空间 ${id}`);
  const [x0, y0, x1, y1] = bbox(s.polygon), c = rv(centroid(s.polygon)), li = network.levels.indexOf(s.level), wide = x1 - x0 >= y1 - y0;
  const from: Vec2 = wide ? [x0 + (x1 - x0) * 0.12, c[1]] : [c[0], y0 + (y1 - y0) * 0.12], to: Vec2 = wide ? [x1 - (x1 - x0) * 0.12, c[1]] : [c[0], y1 - (y1 - y0) * 0.12];
  const node = (p: Vec2) => network.nodes.push([r2(p[0]), r2(p[1]), li]) - 1, aisle = EDGE_KINDS.indexOf('aisle');
  const edge = (p: Vec2) => Math.min(...s.polygon.map((a, i) => projectToSegment(p, a, s.polygon[(i + 1) % s.polygon.length]!).dist));
  const doors = Object.entries(venue.network.portals).flatMap(([key, n]) => { const [x, y, l] = venue.network.nodes[n]!; return venue.network.levels[l] === s.level && edge([x, y]) < 1.5 && key.startsWith(`${id}.`) ? [{ key, at: [x, y] as Vec2, on: projectToSegment([x, y], from, to) }] : []; });
  if (!doors.length) throw new Error(`${id} 没有出入口`);
  const line = [{ t: 0, p: from }, { t: projectToSegment(c, from, to).t, p: c }, { t: 1, p: to }, ...doors.map((d) => ({ t: d.on.t, p: d.on.point }))].sort((a, b) => a.t - b.t).map((q) => ({ ...q, n: node(q.p) }));
  for (let i = 1; i < line.length; i++) network.edges.push([line[i - 1]!.n, line[i]!.n, aisle, 0]);
  for (const d of doors) { const n = network.portals[d.key] = node(d.at); network.edges.push([n, line.find((q) => q.p === d.on.point)!.n, aisle, 0]); }
  // 标记放在馆名上方，免得压住字
  return { at: [c[0], r2(c[1] + Math.min(20, (y1 - y0) / 4))], access: c };
}

export function buildEvent(project: MapProject, frames: BuiltFrame[], venue: VenuePackage): EventPackage {
  const ev = project.event;
  const spaces = [...new Set(frames.flatMap((f) => f.frame.spaces.map((s) => s.space)))];
  const spaceLevels = Object.fromEntries(spaces.map((s) => [s, venue.spaces.find((v) => v.id === s)?.level ?? frames.find((f) => f.frame.spaces.some((x) => x.space === s))!.frame.level]));
  const blocks: EventBlock[] = [];
  const blockIdx = new Map<string, number>();
  const desks: EventPackage['desks'] = { block: [], no: [], space: [], x: [], y: [], w: [], h: [], face: [], seq: [], ax: [], ay: [], flags: [] };
  const network: NetworkData = { levels: venue.levels.map((l) => l.id), nodes: [], edges: [], portals: {} };
  const structures: EventPackage['structures'] = [];
  const zones: EventZone[] = [];
  const pois: Poi[] = [];
  const corporate: CorporateBooth[] = [];
  for (const f of frames) {
    const T = (p: Vec2) => rv(applyAffine(f.matrix, p));
    const fr = f.frame;
    for (const d of [...f.desks].sort((a, b) => (fr.blocks!.indexOf(a.block) - fr.blocks!.indexOf(b.block)) || a.no - b.no)) {
      const key = `${fr.area}${d.block}`;
      let bi = blockIdx.get(key);
      if (bi === undefined) {
        bi = blocks.push({
          name: d.block, area: fr.area!, level: fr.level, ...(d.block === fr.wallBlock ? { wall: true } : {}),
          ...(fr.absent?.[d.block] ? { absentDays: fr.absent[d.block]! } : {}), labels: f.labels.filter((l) => l.block === d.block).map((l) => rv(l.at)),
        }) - 1;
        blockIdx.set(key, bi);
      }
      const c: Vec2 = [cx(d.box), cy(d.box)];
      const a = d.access ?? c;
      desks.block.push(bi); desks.no.push(d.no); desks.space.push(spaces.indexOf(d.space));
      desks.x.push(cm(c[0])); desks.y.push(cm(c[1])); desks.w.push(cm(d.box[2] - d.box[0])); desks.h.push(cm(d.box[3] - d.box[1]));
      desks.face.push(d.face); desks.seq.push(d.seq); desks.ax.push(cm(a[0])); desks.ay.push(cm(a[1])); desks.flags.push(d.blocked ? DESK_BLOCKED : 0);
    }
    for (const c of f.corporate) corporate.push({ no: c.no, space: c.space, polygon: c.polygon.map(rv), access: rv(c.access) });
    const off = network.nodes.length, li = network.levels.indexOf(fr.level);
    for (const n of f.network.nodes) network.nodes.push([r2(n[0]), r2(n[1]), li]);
    for (const [a, b, k, o] of f.network.edges) network.edges.push([a + off, b + off, Math.max(0, (EDGE_KINDS as readonly string[]).indexOf(k)), o ? 1 : 0]);
    for (const [id, n] of Object.entries(f.network.gates)) network.portals[id] = n + off;
    const polys = [...f.walls.map((w) => w.venue), ...f.blanks].map((p) => p.map(rv));
    if (polys.length) structures.push({ level: fr.level, polygons: polys });
    for (const z of fr.zones ?? []) zones.push({ id: z.id, name: z.name, kind: z.kind, level: fr.level, polygon: z.polygon.map(T) });
    (fr.pois ?? []).forEach((p, i) => pois.push({ id: `${fr.id}-${p.kind}-${i}`, kind: p.kind, name: p.name, level: fr.level, at: T(p.at) }));
  }
  const halls = frames.length ? undefined : ev.halls?.map((h) => ({ ...h, level: venue.spaces.find((s) => s.id === h.space)?.level ?? '', ...hallSpine(venue, h.space, network) }));
  // 其他馆没有编号，也给一段示意路线，馆内的卫生间才走得到
  if (halls) for (const x of venue.spaces) if (x.kind === 'hall' && !halls.some((h) => h.space === x.id) && Object.keys(venue.network.portals).some((k) => k.startsWith(`${x.id}.`))) hallSpine(venue, x.id, network);
  const access = ev.access && {
    entrances: ev.access.entrances.map(({ poi, name, note, level, at }, i) => {
      if (!poi) pois.push({ id: `gate-${i}`, kind: 'entrance', name, level: level!, at: at! });
      return { poi: poi ?? `gate-${i}`, name, ...(note ? { note } : {}) };
    }),
    ...(ev.access.recommended ? { recommended: ev.access.recommended } : {}), ...(ev.access.note ? { note: ev.access.note } : {}), ...(ev.access.car ? { car: ev.access.car } : {}),
  };
  return {
    format: 'cmmap.event', schema: 1, id: ev.id, version: ev.version, name: ev.name, ...(ev.sample ? { sample: true } : {}), venue: ev.venue, timezone: ev.timezone, days: ev.days, numbering: halls ? { ...ev.numbering, halls } : ev.numbering, ...(ev.currency ? { currency: ev.currency } : {}),
    usage: ev.usage, spaces, spaceLevels, blocks, desks, corporate, structures, zones, pois, network, closedPortals: ev.closedPortals, ...(access ? { access } : {}), ...(ev.i18n ? { i18n: ev.i18n } : {}), conditions: ev.conditions,
    quality: { desks: desks.no.length, corporate: corporate.length, notes: ev.notes },
    sources: [...project.sources.map(({ id: _id, file: _file, ...s }) => s), ...(ev.references ?? []), ...(ev.access?.source ? [ev.access.source] : [])],
  };
}

export const frameCenter = (f: BuiltFrame): Vec2 => centroid(f.region[0]!.map((p) => applyAffine(f.matrix, p)));
