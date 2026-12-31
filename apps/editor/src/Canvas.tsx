import { useCallback, useEffect, useRef, type PointerEvent as RPE } from 'react';
import type { Vec2 } from '@cmmap/core';

export interface View { x: number; y: number; k: number }
export interface Hit { at: Vec2; k: number; shift: boolean }
export interface CanvasTool {
  cursor?: string;
  /** 返回 true 表示由工具接管这次拖动，否则平移画布 */
  down?: (h: Hit) => boolean;
  drag?: (h: Hit) => void;
  up?: (h: Hit, moved: boolean) => void;
  click?: (h: Hit) => void;
  hover?: (h: Hit) => void;
  double?: (h: Hit) => void;
}

const IDLE: CanvasTool = { cursor: 'progress' };

/** 可平移缩放的画布。内容还在载入（busy）时比例未定，工具不响应，以免画到错误的位置。坐标以内容坐标回传；内容由 draw 绘制，已套好变换。 */
export function Canvas({ width, height, origin = [0, 0], draw, tool: ready, fitKey, focus, label, busy = false }: { busy?: boolean; width: number; height: number; origin?: Vec2; draw: (g: CanvasRenderingContext2D, v: View) => void; tool: CanvasTool; fitKey: string; focus?: { at: Vec2; id: number } | null; label: string }) {
  const tool = busy ? IDLE : ready;
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const raf = useRef(0);
  const live = useRef({ draw, tool });
  live.current = { draw, tool };
  const pts = useRef(new Map<number, Vec2>());
  const act = useRef<{ mode: 'tool' | 'pan'; start: Vec2; last: Vec2; moved: boolean } | null>(null);
  const pinch = useRef<{ d: number; c: Vec2 } | null>(null);
  const space = useRef(false);

  const paint = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = ref.current;
      if (!c) return;
      const dpr = devicePixelRatio, w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext('2d')!, v = view.current;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      g.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);
      live.current.draw(g, v);
    });
  }, []);
  useEffect(paint);

  const fit = useCallback(() => {
    const c = ref.current!, k = Math.min((c.clientWidth - 32) / width, (c.clientHeight - 32) / height);
    if (k > 0) view.current = { k, x: (c.clientWidth - width * k) / 2 - origin[0] * k, y: (c.clientHeight - height * k) / 2 - origin[1] * k };
    paint();
  }, [width, height, origin[0], origin[1]]);
  useEffect(fit, [fitKey, width, height]);
  useEffect(() => {
    if (!focus) return;
    const c = ref.current!, k = Math.max(view.current.k, 3.2);
    view.current = { k, x: c.clientWidth / 2 - focus.at[0] * k, y: c.clientHeight / 2 - focus.at[1] * k };
    paint();
  }, [focus?.id]);
  useEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(paint);
    ro.observe(c);
    const zoom = (x: number, y: number, f: number) => { const v = view.current, k = Math.min(60, Math.max(0.05, v.k * f)); view.current = { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k }; paint(); };
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = c.getBoundingClientRect(); zoom(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))); };
    c.addEventListener('wheel', wheel, { passive: false });
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? '');
    const kd = (e: KeyboardEvent) => { if (e.code === 'Space' && !typing()) { space.current = true; if (document.activeElement === document.body || document.activeElement === c) e.preventDefault(); } };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false; };
    addEventListener('keydown', kd); addEventListener('keyup', ku);
    return () => { ro.disconnect(); c.removeEventListener('wheel', wheel); removeEventListener('keydown', kd); removeEventListener('keyup', ku); };
  }, []);

  const local = (e: RPE): Vec2 => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hit = (e: RPE): Hit => { const [x, y] = local(e), v = view.current; return { at: [(x - v.x) / v.k, (y - v.y) / v.k], k: v.k, shift: e.shiftKey }; };
  const down = (e: RPE) => {
    ref.current!.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, local(e));
    if (pts.current.size === 2) { const [a, b] = [...pts.current.values()] as [Vec2, Vec2]; pinch.current = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; act.current = null; return; }
    const pan = e.button === 1 || space.current || !live.current.tool.down?.(hit(e));
    act.current = { mode: pan ? 'pan' : 'tool', start: local(e), last: local(e), moved: false };
  };
  const move = (e: RPE) => {
    const p = local(e);
    if (pts.current.has(e.pointerId)) pts.current.set(e.pointerId, p);
    if (pinch.current && pts.current.size === 2) {
      const [a, b] = [...pts.current.values()] as [Vec2, Vec2], d = Math.hypot(a[0] - b[0], a[1] - b[1]), c: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v = view.current, q = pinch.current, k = Math.min(60, Math.max(0.05, (v.k * d) / q.d));
      view.current = { k, x: c[0] - ((q.c[0] - v.x) * k) / v.k, y: c[1] - ((q.c[1] - v.y) * k) / v.k };
      pinch.current = { d, c };
      paint();
      return;
    }
    const a = act.current;
    if (!a) { live.current.tool.hover?.(hit(e)); return; }
    if (!a.moved && Math.hypot(p[0] - a.start[0], p[1] - a.start[1]) < 4) return;
    a.moved = true;
    if (a.mode === 'pan') { const v = view.current; view.current = { ...v, x: v.x + p[0] - a.last[0], y: v.y + p[1] - a.last[1] }; paint(); } else live.current.tool.drag?.(hit(e));
    a.last = p;
  };
  const up = (e: RPE) => {
    pts.current.delete(e.pointerId);
    if (pinch.current) { if (pts.current.size < 2) pinch.current = null; return; }
    const a = act.current;
    act.current = null;
    if (!a) return;
    if (a.mode === 'tool') live.current.tool.up?.(hit(e), a.moved);
    if (!a.moved && e.button === 0) live.current.tool.click?.(hit(e));
  };
  const by = (f: number) => { const c = ref.current!, v = view.current, k = Math.min(60, Math.max(0.05, v.k * f)), x = c.clientWidth / 2, y = c.clientHeight / 2; view.current = { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k }; paint(); };
  return (
    <div className="canvas-wrap">
      <canvas ref={ref} aria-label={label} aria-busy={busy} tabIndex={0} style={{ cursor: tool.cursor ?? 'grab' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={(e) => live.current.tool.double?.(hit(e as unknown as RPE))} onContextMenu={(e) => e.preventDefault()} />
      <div className="zoom"><button type="button" aria-label="放大" onClick={() => by(1.5)}>＋</button><button type="button" aria-label="缩小" onClick={() => by(1 / 1.5)}>－</button><button type="button" aria-label="适合窗口" onClick={fit}>⛶</button></div>
    </div>
  );
}
