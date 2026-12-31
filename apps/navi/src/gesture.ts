import { useEffect, useRef, type PointerEvent as RPE } from 'react';

/**
 * 让系统返回键关闭弹窗与菜单：只要有一个开着，历史里就多一条记录。
 * 它们共用这一条，因此从一个弹窗切到另一个时不会前进又后退；
 * history.back() 是异步的，pending 用来认出由它引起的 popstate。
 */
const stack: { current: () => void }[] = [];
let entry = false, pending = false;
const syncHistory = () => setTimeout(() => {
  if (pending) return;
  if (stack.length && !entry) { entry = true; history.pushState({ modal: true }, ''); }
  else if (!stack.length && entry) { entry = false; pending = true; history.back(); }
});
if (typeof window !== 'undefined') addEventListener('popstate', () => {
  if (pending) pending = false;
  else if (entry) { entry = false; stack.at(-1)?.current(); }
  syncHistory();
});
/** 关闭最上层的弹窗或菜单（安卓返回键用），走它自己的关闭流程 */
export function closeTop(): boolean { const m = stack.at(-1); m?.current(); return !!m; }
/** 打开期间登记到返回键 */
export function useBack(onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    stack.push(close);
    syncHistory();
    return () => { stack.splice(stack.indexOf(close), 1); syncHistory(); };
  }, []);
}

/** 松手后按惯性还会滑出多远（px） */
export const glide = (v: number): number => v * 180;
/**
 * 竖向拖动，用于面板与弹窗。只在 area 选中的区域里按下才算；移动超过 6 px 才接管，区域里的按钮照常可点。
 * end 收到总位移与松手时的速度（px/ms），都以向下为正；系统中断拖动时为 null。
 */
export function useDrag(area: string, o: { start: () => void; move: (dy: number) => void; end: (r: { dy: number; v: number } | null) => void }) {
  const d = useRef<{ y: number; id: number; live: boolean; trail: { t: number; y: number }[] } | null>(null);
  const finish = (e: RPE, ok: boolean) => {
    const x = d.current;
    if (!x || e.pointerId !== x.id) return;
    d.current = null;
    if (!x.live) return;
    const from = x.trail.find((p) => e.timeStamp - p.t < 100), dt = from ? e.timeStamp - from.t : 0;
    o.end(ok ? { dy: e.clientY - x.y, v: from && dt > 0 ? (e.clientY - from.y) / dt : 0 } : null);
  };
  return {
    onPointerDown: (e: RPE) => {
      const t = e.target as Element;
      if (!e.isPrimary || e.button !== 0 || !t.closest(area) || t.closest('input, select, textarea')) return;
      d.current = { y: e.clientY, id: e.pointerId, live: false, trail: [{ t: e.timeStamp, y: e.clientY }] };
    },
    onPointerMove: (e: RPE) => {
      const x = d.current;
      if (!x || e.pointerId !== x.id) return;
      const dy = e.clientY - x.y;
      if (!x.live) {
        if (Math.abs(dy) < 6) return;
        x.live = true; e.currentTarget.setPointerCapture(x.id); o.start();
      }
      x.trail = [...x.trail.slice(-12), { t: e.timeStamp, y: e.clientY }];
      o.move(dy);
    },
    onPointerUp: (e: RPE) => finish(e, true),
    onPointerCancel: (e: RPE) => finish(e, false),
  };
}
