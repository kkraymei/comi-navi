import { dist, pointInPolygon, projectToSegment, type Vec2 } from '@cmmap/core';
import { gridCells, type Box, type BuiltDesk, type BuiltFrame, type Frame, type FrameEdits, type GridSpec } from '@cmmap/mapkit';

/** 对图幅的编辑操作。全部是纯函数，返回新的校正记录。 */
export const inBox = (p: Vec2, b: Box): boolean => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
export const center = (b: Box): Vec2 => [r2((b[0] + b[2]) / 2), r2((b[1] + b[3]) / 2)];
export const boxOf = (a: Vec2, b: Vec2): Box => [r2(Math.min(a[0], b[0])), r2(Math.min(a[1], b[1])), r2(Math.max(a[0], b[0])), r2(Math.max(a[1], b[1]))];
export const r2 = (v: number): number => Math.round(v * 100) / 100;
const rp = (p: Vec2): Vec2 => [r2(p[0]), r2(p[1])];

export function setDesk(e: FrameEdits, d: BuiltDesk, patch: { block?: string; no?: number; blocked?: boolean }): FrameEdits {
  const c = center(d.page);
  if (e.addCells?.some((a) => inBox(c, a.box))) return { ...e, addCells: e.addCells.map((a) => (inBox(c, a.box) ? { ...a, ...patch } : a)) };
  const old = e.setCells?.find((s) => inBox(s.at, d.page));
  return { ...e, setCells: [...(e.setCells ?? []).filter((s) => s !== old), { ...old, at: c, ...patch }] };
}
export function removeDesk(e: FrameEdits, d: BuiltDesk): FrameEdits {
  const c = center(d.page);
  if (e.addCells?.some((a) => inBox(c, a.box))) return { ...e, addCells: e.addCells.filter((a) => !inBox(c, a.box)) };
  return { ...e, removeCells: [...(e.removeCells ?? []), c], setCells: (e.setCells ?? []).filter((s) => !inBox(s.at, d.page)) };
}
export function addGrid(e: FrameEdits, block: string, spec: GridSpec, rects: Box[]): FrameEdits {
  return { ...e, addCells: [...(e.addCells ?? []), ...gridCells(spec, rects).map((c) => ({ block, no: c.no, box: c.box.map(r2) as Box }))] };
}
export function removeWall(f: Frame, at: Vec2): Frame {
  const i = f.extraWalls?.findIndex((w) => pointInPolygon(at, w)) ?? -1;
  if (i >= 0) return { ...f, extraWalls: f.extraWalls!.filter((_, k) => k !== i) };
  return { ...f, edits: { ...f.edits, removeWalls: [...(f.edits?.removeWalls ?? []), rp(at)] } };
}

type Net = NonNullable<FrameEdits['network']>;
/** 当前路网的页面坐标副本；第一次手工修改时由自动结果转来 */
export function netOf(b: BuiltFrame, toPage: (p: Vec2) => Vec2): Net {
  if (b.frame.edits?.network) return b.frame.edits.network;
  return { nodes: b.network.nodes.map((n) => rp(toPage(n))), edges: b.network.edges.map(([x, y, k, o]) => [x, y, k, o]), gates: { ...b.network.gates } };
}
export function nearNode(n: Net, p: Vec2, r: number): number | null {
  let best: number | null = null, d = r;
  n.nodes.forEach((q, i) => { const x = dist(p, q); if (x < d) { d = x; best = i; } });
  return best;
}
export function nearEdge(n: Net, p: Vec2, r: number): number | null {
  let best: number | null = null, d = r;
  n.edges.forEach(([a, b], i) => { const x = projectToSegment(p, n.nodes[a]!, n.nodes[b]!).dist; if (x < d) { d = x; best = i; } });
  return best;
}
export const moveNode = (n: Net, i: number, at: Vec2): Net => ({ ...n, nodes: n.nodes.map((q, k) => (k === i ? rp(at) : q)) });
export const setEdge = (n: Net, i: number, kind: string, oneway: boolean, flip = false): Net => ({ ...n, edges: n.edges.map((e, k) => (k === i ? (flip ? [e[1], e[0], kind, oneway] : [e[0], e[1], kind, oneway]) : e)) });
export const deleteEdge = (n: Net, i: number): Net => prune({ ...n, edges: n.edges.filter((_, k) => k !== i) });
export function deleteNode(n: Net, i: number): Net {
  const gates = Object.fromEntries(Object.entries(n.gates).filter(([, v]) => v !== i));
  return prune({ ...n, gates, edges: n.edges.filter(([a, b]) => a !== i && b !== i) }, i);
}
/** 去掉没有连边的节点（馆口除外）并重排序号 */
function prune(n: Net, drop = -1): Net {
  const used = new Set([...n.edges.flatMap(([a, b]) => [a, b]), ...Object.values(n.gates)]);
  const map = new Map<number, number>(), nodes: Vec2[] = [];
  n.nodes.forEach((q, i) => { if (i !== drop && used.has(i)) { map.set(i, nodes.length); nodes.push(q); } });
  return { nodes, edges: n.edges.map(([a, b, k, o]) => [map.get(a)!, map.get(b)!, k, o]), gates: Object.fromEntries(Object.entries(n.gates).map(([k, v]) => [k, map.get(v)!])) };
}
/** 取得 p 处的节点：命中已有节点 → 用它；命中边 → 把边断开；否则新建 */
export function nodeAt(n: Net, p: Vec2, r: number): { net: Net; i: number } {
  const hit = nearNode(n, p, r);
  if (hit !== null) return { net: n, i: hit };
  const i = n.nodes.length, e = nearEdge(n, p, r);
  if (e === null) return { net: { ...n, nodes: [...n.nodes, rp(p)] }, i };
  const [a, b, k, o] = n.edges[e]!;
  const q = projectToSegment(p, n.nodes[a]!, n.nodes[b]!).point;
  return { net: { ...n, nodes: [...n.nodes, rp(q)], edges: [...n.edges.filter((_, x) => x !== e), [a, i, k, o], [i, b, k, o]] }, i };
}
export function connect(n: Net, a: number, b: number): Net {
  if (a === b || n.edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) return n;
  return { ...n, edges: [...n.edges, [a, b, 'aisle', false]] };
}
/** 自动路网中移动馆口位置；手工路网中把馆口绑定到最近节点 */
export function placeGate(f: Frame, id: string, at: Vec2, r: number): Frame {
  const gates = [...f.gates.filter((g) => g.id !== id), { id, at: rp(at) }];
  if (!f.edits?.network) return { ...f, gates };
  const { net, i } = nodeAt(f.edits.network, at, r);
  return { ...f, gates, edits: { ...f.edits, network: { ...net, gates: { ...net.gates, [id]: i } } } };
}
export function removeGate(f: Frame, id: string): Frame {
  const gates = f.gates.filter((g) => g.id !== id);
  if (!f.edits?.network) return { ...f, gates };
  const { [id]: _drop, ...rest } = f.edits.network.gates;
  return { ...f, gates, edits: { ...f.edits, network: { ...f.edits.network, gates: rest } } };
}
