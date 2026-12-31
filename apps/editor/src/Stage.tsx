import { useEffect, useMemo, useState } from 'react';
import { dist, pointInPolygon, type Vec2 } from '@cmmap/core';
import type { Box, BuiltFrame, Frame } from '@cmmap/mapkit';
import { Canvas, type CanvasTool, type Hit, type View } from './Canvas.tsx';
import { boxOf, connect, deleteEdge, deleteNode, inBox, moveNode, nearEdge, nearNode, netOf, nodeAt, placeGate, removeWall } from './ops.ts';
import { renderPages } from './pdf.ts';
import { editFrame, frameOf, set, toast, transforms, updateFrame, useEditor } from './store.ts';

type Draft = { type: 'rect'; a: Vec2; b: Vec2 } | { type: 'poly'; pts: Vec2[]; cursor?: Vec2 } | { type: 'node'; i: number; at: Vec2 } | { type: 'chain'; from: number; cursor?: Vec2 } | { type: 'control'; i: number; at: Vec2 } | null;
/** 工具与面板之间的暂存：框选结果、待设的控制点、选定的馆口 */
export interface Pending { rect?: Box; page?: Vec2; gate?: string }

const poly = (g: CanvasRenderingContext2D, pts: readonly Vec2[], close = true) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); if (close) g.closePath(); };
const HUES = ['#2f6fed', '#0f9d76', '#c2571a', '#8b45d6', '#b8387a', '#5b7d12', '#0d8aa8', '#a0621c'];

export function Stage({ pending, setPending }: { pending: Pending; setPending: (p: Pending) => void }) {
  const s = useEditor((x) => x);
  const f = frameOf(s), src = f ? s.docs[f.source] : undefined, b = f ? s.builds[f.id] : undefined;
  const built = b?.result ?? null;
  const [page, setPage] = useState<{ key: string; view: Awaited<ReturnType<typeof renderPages>> | null } | null>(null);
  const [draft, setDraft] = useState<Draft>(null);
  const [dim, setDim] = useState(true);
  const T = useMemo(() => transforms(f), [f?.control]);
  const pagesKey = f && src ? `${src.sha}|${JSON.stringify(f.pages)}` : '';
  // 按页面标识取图：换页后旧图立即失效，不会有一瞬间仍按旧图的比例画线
  const bg = page?.key === pagesKey ? page.view : null, failed = page?.key === pagesKey && !page.view;
  useEffect(() => {
    let off = false;
    setPage(null);
    if (f && src) renderPages(src.doc, f.pages, 3).then((view) => { if (!off) setPage({ key: pagesKey, view }); }, (e) => { if (off) return; setPage({ key: pagesKey, view: null }); toast(`页面无法显示：${e instanceof Error ? e.message : e}`); });
    return () => { off = true; };
  }, [pagesKey]);
  useEffect(() => setDraft(null), [s.tool, s.step, s.frameId]);
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      if (e.key === 'Escape') { setDraft(null); set({ tool: 'select', selection: null }); setPending({}); }
      if (e.key === 'Enter' && draft?.type === 'poly') finish(draft.pts);
    };
    addEventListener('keydown', kd);
    return () => removeEventListener('keydown', kd);
  });

  const net = built && T && f ? netOf({ ...built, frame: f }, T.toPage) : null;
  const saveNet = (n: NonNullable<typeof net>) => editFrame((e) => ({ ...e, network: n }));
  const finish = (pts: Vec2[]) => {
    setDraft(null);
    if (pts.length < 3 || !f) return;
    const r = pts.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as Vec2);
    updateFrame(f.id, (x) => ({ ...x, nav: { ...x.nav, region: [...x.nav.region, r] } }));
    set({ tool: 'select' });
  };

  const draw = (g: CanvasRenderingContext2D, v: View) => {
    const px = 1 / v.k;
    if (bg) { g.fillStyle = '#fff'; g.fillRect(0, 0, bg.width, bg.height); g.globalAlpha = s.step === 'booths' || s.step === 'network' ? (dim ? 0.4 : 1) : 1; g.imageSmoothingEnabled = v.k < bg.scale * 2; g.drawImage(bg.image, 0, 0, bg.width, bg.height); g.globalAlpha = 1; }
    if (!f) return;
    g.lineWidth = 2 * px; g.strokeStyle = '#1a56ff'; g.setLineDash([8 * px, 5 * px]);
    g.strokeRect(f.region[0], f.region[1], f.region[2] - f.region[0], f.region[3] - f.region[1]);
    g.setLineDash([]);
    if (s.step === 'frame' || s.step === 'network') for (const r of f.nav.region) { poly(g, r); g.fillStyle = 'rgb(15 157 118 / .08)'; g.fill(); g.strokeStyle = '#0f9d76'; g.lineWidth = 1.5 * px; g.stroke(); }
    if (s.step === 'control') drawControl(g, px);
    if (built && (s.step === 'booths' || s.step === 'network' || s.step === 'check')) drawBuilt(g, v, built, f);
    if (net && (s.step === 'network' || s.step === 'check')) drawNet(g, v);
    // 草稿
    g.strokeStyle = '#d92d3a'; g.fillStyle = 'rgb(217 45 58 / .12)'; g.lineWidth = 1.6 * px;
    const rect = draft?.type === 'rect' ? boxOf(draft.a, draft.b) : pending.rect;
    if (rect) { g.beginPath(); g.rect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]); g.fill(); g.stroke(); }
    if (draft?.type === 'poly') { poly(g, draft.cursor ? [...draft.pts, draft.cursor] : draft.pts, false); g.stroke(); for (const p of draft.pts) { g.beginPath(); g.arc(p[0], p[1], 3.5 * px, 0, 7); g.fillStyle = '#d92d3a'; g.fill(); } }
    if (pending.page) cross(g, pending.page, px, '#d92d3a');
  };
  const cross = (g: CanvasRenderingContext2D, p: Vec2, px: number, color: string) => { g.strokeStyle = '#fff'; for (const w of [5, 2]) { g.lineWidth = w * px; if (w === 2) g.strokeStyle = color; g.beginPath(); g.moveTo(p[0] - 11 * px, p[1]); g.lineTo(p[0] + 11 * px, p[1]); g.moveTo(p[0], p[1] - 11 * px); g.lineTo(p[0], p[1] + 11 * px); g.stroke(); } };
  const drawControl = (g: CanvasRenderingContext2D, px: number) => {
    if (T && s.venue) for (const sp of s.venue.spaces.filter((x) => x.level === f!.level)) { poly(g, sp.polygon.map(T.toPage)); g.strokeStyle = 'rgb(26 86 255 / .85)'; g.lineWidth = 2 * px; g.stroke(); }
    f!.control.forEach((c, i) => {
      const at = draft?.type === 'control' && draft.i === i ? draft.at : c.page;
      cross(g, at, px, s.selection?.kind === 'control' && s.selection.i === i ? '#d92d3a' : '#0f7a5a');
      g.font = `700 ${13 * px}px system-ui`; g.fillStyle = '#0f7a5a'; g.fillText(String(i + 1), at[0] + 8 * px, at[1] - 8 * px);
    });
  };
  const drawBuilt = (g: CanvasRenderingContext2D, v: View, bf: BuiltFrame, fr: Frame) => {
    const px = 1 / v.k;
    for (const w of bf.walls) { poly(g, w.page); g.fillStyle = 'rgb(30 35 48 / .72)'; g.fill(); }
    const order = fr.blocks ?? [];
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const d of bf.desks) {
      const [x0, y0, x1, y1] = d.page, sel = s.selection?.kind === 'desk' && inBox(s.selection.at, d.page), c = HUES[Math.max(0, order.indexOf(d.block)) % HUES.length]!;
      g.fillStyle = d.blocked ? 'rgb(120 126 140 / .55)' : `${c}40`; g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = sel ? '#d92d3a' : c; g.lineWidth = (sel ? 3 : 0.9) * px; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      const h = Math.min(y1 - y0, x1 - x0);
      if (h * v.k > 13) { g.fillStyle = '#111827'; g.font = `600 ${h * 0.52}px system-ui`; g.fillText(String(d.no).padStart(2, '0'), (x0 + x1) / 2, (y0 + y1) / 2); }
      if (h * v.k > 34) { g.font = `600 ${h * 0.24}px system-ui`; g.fillStyle = c; g.fillText(d.block, x0 + h * 0.2, y0 + h * 0.2); }
    }
    for (const c of bf.corporate) { const [x0, y0, x1, y1] = c.page, sel = s.selection?.kind === 'corp' && s.selection.no === c.no; g.fillStyle = 'rgb(207 154 58 / .28)'; g.fillRect(x0, y0, x1 - x0, y1 - y0); g.strokeStyle = sel ? '#d92d3a' : '#a8741a'; g.lineWidth = (sel ? 3 : 1.4) * px; g.strokeRect(x0, y0, x1 - x0, y1 - y0); const h = Math.min(x1 - x0, y1 - y0, 40); if (h * v.k > 12) { g.fillStyle = '#111827'; g.font = `700 ${Math.min(h * 0.5, (x1 - x0) * 0.36)}px system-ui`; g.fillText(c.no, (x0 + x1) / 2, (y0 + y1) / 2); } }
    if (T) for (const l of bf.labels) { const p = T.toPage(l.at); g.beginPath(); g.arc(p[0], p[1], 11 * px, 0, 7); g.strokeStyle = '#d92d3a'; g.lineWidth = 1.5 * px; g.stroke(); }
    if (T) for (const i of bf.issues) if (i.at) { const p = T.toPage(i.at); g.beginPath(); g.arc(p[0], p[1], 18 * px, 0, 7); g.strokeStyle = '#d92d3a'; g.lineWidth = 3 * px; g.stroke(); }
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  };
  const drawNet = (g: CanvasRenderingContext2D, v: View) => {
    const px = 1 / v.k, n = net!, at = (i: number): Vec2 => (draft?.type === 'node' && draft.i === i ? draft.at : n.nodes[i]!);
    const manual = !!f!.edits?.network;
    n.edges.forEach(([a, b2, kind, one], i) => {
      const p = at(a), q = at(b2), sel = s.selection?.kind === 'edge' && s.selection.i === i;
      g.strokeStyle = sel ? '#d92d3a' : kind === 'door' ? '#0f7a5a' : '#7a3cff'; g.lineWidth = (sel ? 5 : 2.2) * px;
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
      if (one) { const m: Vec2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], L = dist(p, q) || 1, ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L, r = 8 * px; g.fillStyle = '#d92d3a'; g.beginPath(); g.moveTo(m[0] + ux * r, m[1] + uy * r); g.lineTo(m[0] - ux * r - uy * r, m[1] - uy * r + ux * r); g.lineTo(m[0] - ux * r + uy * r, m[1] - uy * r - ux * r); g.fill(); }
    });
    if (v.k > 1.1 || manual) n.nodes.forEach((_, i) => { const p = at(i), sel = s.selection?.kind === 'node' && s.selection.i === i; g.beginPath(); g.arc(p[0], p[1], (sel ? 6 : 3) * px, 0, 7); g.fillStyle = sel ? '#d92d3a' : '#fff'; g.fill(); g.strokeStyle = '#7a3cff'; g.lineWidth = 1.4 * px; g.stroke(); });
    if (draft?.type === 'chain' && draft.cursor) { const p = n.nodes[draft.from]!; g.strokeStyle = '#d92d3a'; g.lineWidth = 2 * px; g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(draft.cursor[0], draft.cursor[1]); g.stroke(); }
    for (const gt of f!.gates) { const p = gt.at, r = 7 * px, sel = pending.gate === gt.id; g.fillStyle = sel ? '#d92d3a' : '#0f7a5a'; g.fillRect(p[0] - r, p[1] - r, r * 2, r * 2); g.font = `700 ${12 * px}px system-ui`; g.lineWidth = 3 * px; g.strokeStyle = '#fff'; g.strokeText(gt.id, p[0] + r * 1.4, p[1] + 4 * px); g.fillText(gt.id, p[0] + r * 1.4, p[1] + 4 * px); }
  };

  // ───── 工具 ─────
  const tool: CanvasTool = (() => {
    const R = (h: Hit) => 9 / h.k;
    const rectTool = (done: (b: Box) => void): CanvasTool => ({
      cursor: 'crosshair', down: (h) => { setDraft({ type: 'rect', a: h.at, b: h.at }); return true; },
      drag: (h) => setDraft((d) => (d?.type === 'rect' ? { ...d, b: h.at } : d)),
      up: (h, moved) => { if (moved && draft?.type === 'rect') done(boxOf(draft.a, h.at)); setDraft(null); },
    });
    if (!f) return {};
    switch (s.tool) {
      case 'region': return rectTool((b2) => { updateFrame(f.id, (x) => ({ ...x, region: b2, nav: { ...x.nav, region: x.nav.region.length ? x.nav.region : [[[b2[0], b2[1]], [b2[2], b2[1]], [b2[2], b2[3]], [b2[0], b2[3]]]] } })); set({ tool: 'select' }); });
      case 'walk': return {
        cursor: 'crosshair', hover: (h) => setDraft((d) => (d?.type === 'poly' ? { ...d, cursor: snapAxis(d.pts.at(-1), h) } : d)),
        click: (h) => { const pts = draft?.type === 'poly' ? draft.pts : []; if (pts.length > 2 && dist(pts[0]!, h.at) < R(h)) return finish(pts); setDraft({ type: 'poly', pts: [...pts, snapAxis(pts.at(-1), h)] }); },
      };
      case 'control': return { cursor: 'crosshair', click: (h) => { setPending({ page: [Math.round(h.at[0] * 100) / 100, Math.round(h.at[1] * 100) / 100] }); set({ tool: 'select' }); } };
      case 'grid': return rectTool((rect) => setPending({ rect }));
      case 'corp-add': return rectTool((rect) => setPending({ rect }));
      case 'wall-add': return rectTool((w) => updateFrame(f.id, (x) => ({ ...x, extraWalls: [...(x.extraWalls ?? []), [[w[0], w[1]], [w[2], w[1]], [w[2], w[3]], [w[0], w[3]]]] })));
      case 'wall-del': return { cursor: 'pointer', click: (h) => { if (built?.walls.some((w) => pointInPolygon(h.at, w.page))) updateFrame(f.id, (x) => removeWall(x, h.at)); } };
      case 'gate': return { cursor: 'crosshair', click: (h) => { if (!pending.gate) { toast('先在右侧选择要放置的馆口'); return; } updateFrame(f.id, (x) => placeGate(x, pending.gate!, h.at, R(h))); set({ tool: 'select' }); setPending({}); } };
      case 'link': return {
        cursor: 'crosshair', hover: (h) => setDraft((d) => (d?.type === 'chain' ? { ...d, cursor: h.at } : d)),
        click: (h) => {
          if (!net) return;
          const { net: n1, i } = nodeAt(net, h.at, R(h));
          const from = draft?.type === 'chain' ? draft.from : null;
          saveNet(from === null ? n1 : connect(n1, from, i));
          setDraft({ type: 'chain', from: i });
        },
        double: () => setDraft(null),
      };
      case 'erase': return { cursor: 'pointer', click: (h) => { if (!net) return; const i = nearNode(net, h.at, R(h)); if (i !== null) return saveNet(deleteNode(net, i)); const e = nearEdge(net, h.at, R(h)); if (e !== null) saveNet(deleteEdge(net, e)); } };
      default: break;
    }
    // 选择工具
    if (s.step === 'control') return {
      cursor: 'default', down: (h) => { const i = f.control.findIndex((c) => dist(c.page, h.at) < R(h) * 1.4); if (i < 0) return false; set({ selection: { kind: 'control', i } }); setDraft({ type: 'control', i, at: h.at }); return true; },
      drag: (h) => setDraft((d) => (d?.type === 'control' ? { ...d, at: h.at } : d)),
      up: (h, moved) => { if (moved && draft?.type === 'control') { const { i } = draft; updateFrame(f.id, (x) => ({ ...x, control: x.control.map((c, k) => (k === i ? { ...c, page: [Math.round(h.at[0] * 100) / 100, Math.round(h.at[1] * 100) / 100] } : c)) })); } setDraft(null); },
    };
    if (s.step === 'booths' || s.step === 'check') return { cursor: 'default', click: (h) => { const d = built?.desks.find((x) => inBox(h.at, x.page)); const c = built?.corporate.find((x) => inBox(h.at, x.page)); set({ selection: d ? { kind: 'desk', at: h.at } : c ? { kind: 'corp', no: c.no } : null }); } };
    if (s.step === 'network') return {
      cursor: 'default', down: (h) => { if (!net) return false; const i = nearNode(net, h.at, R(h)); if (i === null) return false; setDraft({ type: 'node', i, at: net.nodes[i]! }); set({ selection: { kind: 'node', i } }); return true; },
      drag: (h) => setDraft((d) => (d?.type === 'node' ? { ...d, at: h.at } : d)),
      up: (h, moved) => { if (moved && draft?.type === 'node' && net) saveNet(moveNode(net, draft.i, h.at)); setDraft(null); },
      click: (h) => { if (!net) return; if (nearNode(net, h.at, R(h)) !== null) return; const e = nearEdge(net, h.at, R(h)); set({ selection: e === null ? null : { kind: 'edge', i: e } }); },
    };
    return {};
  })();

  if (!f) return <div className="blank"><p>还没有图幅。在右侧「图幅」里新增一个。</p></div>;
  if (!src) return <div className="blank"><p>「{f.title}」引用的 PDF 还没有载入。</p><p className="hint">请在右侧「来源」里选择官方配置图文件。文件只在本机读取。</p></div>;
  return (
    <>
      <Canvas width={bg?.width ?? 800} height={bg?.height ?? 600} draw={draw} tool={tool} busy={!bg} fitKey={pagesKey + (bg ? '1' : '0')} focus={s.focus} label={`${f.title} 配置图`} />
      <div className="stage-status">
        {failed ? <b className="error">这一页无法显示，请检查页码</b> : !bg ? '正在渲染页面…' : b?.status === 'building' ? '正在解析…' : b?.status === 'error' ? <b className="error">{b.message}</b> : built ? `${built.desks.length ? `${built.desks.length} 桌` : ''}${built.corporate.length ? `${built.corporate.length} 个企业摊位` : ''} · 路网 ${built.network.nodes.length} 点 ${built.network.edges.length} 边${b?.ms ? ` · ${Math.round(b.ms)} ms` : ''}` : ''}
        {s.step === 'booths' || s.step === 'network' ? <button type="button" onClick={() => setDim(!dim)}>{dim ? '底图变清晰' : '底图变淡'}</button> : null}
        {draft?.type === 'poly' ? <span>点击首点或按 Enter 完成，Esc 取消</span> : draft?.type === 'chain' ? <span>继续点击连线，双击或 Esc 结束</span> : null}
      </div>
    </>
  );
}
/** 按住 Shift 时沿水平或竖直方向画线 */
function snapAxis(last: Vec2 | undefined, h: Hit): Vec2 { if (!last || !h.shift) return h.at; return Math.abs(h.at[0] - last[0]) > Math.abs(h.at[1] - last[1]) ? [h.at[0], last[1]] : [last[0], h.at[1]]; }
