import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Priority, VisitStatus } from '@cmmap/core';
import { PRIORITY_LABEL, STATUS_LABEL, tr } from '@cmmap/core';
import { getImage } from './db.ts';
import { set, useApp } from './store.ts';

const PATHS = {
  walk: 'M13.200 4.400h.01M11.500 21l1.800-5.500-2.800-2.700 1.200-5 3 1.800 1.300 2.400 2.500.8M8.500 21l2-4.500M11.700 7.800 8.500 9.500 7.800 13',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4.2-4.2', map: 'M9 4 3.5 6.2v13.6L9 17.6l6 2.4 5.5-2.2V4.2L15 6.4zM9 4v13.6M15 6.4V20', list: 'M8.5 6h12M8.5 12h12M8.5 18h12M4 6h.01M4 12h.01M4 18h.01',
  route: 'M6 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8.5 17H15a3.5 3.5 0 0 0 0-7H9.5a3.5 3.5 0 0 1 0-7H15', more: 'M5.5 12h.01M12 12h.01M18.5 12h.01', close: 'M6 6l12 12M18 6 6 18', plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5',
  locate: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 6.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM12 11.5v1', compass: 'M12 3l4 9-4 9-4-9zM8 12h8', back: 'M15 5l-7 7 7 7', edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4', trash: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7M10.5 11v5M13.5 11v5',
  share: 'M12 15V4M8 7.5 12 3.5l4 4M5 12v8h14v-8', import: 'M12 4v11M8 11.5l4 4 4-4M5 17v3h14v-3', nav: 'M12 3.5 19 20l-7-3.5L5 20z', flag: 'M6 21V4h11l-2.5 4L17 12H6', filter: 'M4 6h16M7 12h10M10 18h4', chevron: 'M9 6l6 6-6 6', cube: 'M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7zM12 12l7.5-4.3M12 12v8.5M12 12 4.5 7.7',
  layers: 'M12 4l8.5 4.5L12 13 3.5 8.5zM4 12.5l8 4.2 8-4.2M4 16l8 4.2 8-4.2', image: 'M4 5h16v14H4zM8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4 17l5-4 3.5 2.5L16 12l4 3.5', link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.700l1-1', block: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.5 6.5l11 11', gps: 'M12 21s7-6.300 7-11.500A7 7 0 0 0 5 9.500C5 14.700 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 7.500V12l3 2', refresh: 'M19 12a7 7 0 1 1-2-4.900L19.500 9.500M19.500 4.500v5h-5', skip: 'M6 5l8 7-8 7zM17 5v14', copy: 'M9 9h10v11H9zM5 15V4h10', camera: 'M4 8h3.500L9 5.500h6L16.500 8H20v11H4zM12 16.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z', drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  left: 'M9 5 4 10l5 5M4 10h10a5 5 0 0 1 5 5v4', right: 'M15 5l5 5-5 5M20 10H10a5 5 0 0 0-5 5v4', 'slight-left': 'M7 5v6M7 5h6M7 5l6 6v8', 'slight-right': 'M17 5v6M17 5h-6M17 5l-6 6v8', back2: 'M8 9 4 13l4 4M4 13h11a4.500 4.500 0 0 0 0-9H12', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', start: 'M12 19V5M7 10l5-5 5 5', erase: 'M9 5h11v14H9l-6-7zM12 9.500l5 5M17 9.500l-5 5', kana: 'M4 7h11M9 3.500c0 7-.3 12 1.500 15M13.500 10c-1 5-3.500 9-7 9-2.500 0-3-2-2-4 1.500-3 5-4.500 9-4.500 4 0 6.500 1.800 6.500 4.700 0 3-2.500 4.600-5.500 5', globe: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM3.500 12h17M12 3.500c2.500 2.400 3.600 5.200 3.600 8.500s-1.100 6.100-3.600 8.500c-2.500-2.400-3.600-5.200-3.600-8.500S9.500 5.900 12 3.500', crossing: 'M5 5v14M9.700 5v14M14.300 5v14M19 5v14', arrive: 'M6 21V4h11l-2.500 4L17 12H6',
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 22, fill = false }: { name: IconName; size?: number; fill?: boolean }) {
  const dots = name === 'list' || name === 'drag', heavy = name === 'more';
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={heavy ? 3.6 : dots ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

export function IconButton({ icon, label, onClick, active, className = '' }: { icon: IconName; label: string; onClick: () => void; active?: boolean; className?: string }) {
  return <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} aria-pressed={active} onClick={onClick}><Icon name={icon} size={className === 'round' ? 17 : 22} /></button>;
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}
export function Chip({ on, onClick, children, color }: { on: boolean; onClick: () => void; children: ReactNode; color?: string }) {
  return <button type="button" className="chip" aria-pressed={on} onClick={onClick} style={color && on ? { background: color, borderColor: color, color: 'var(--on-badge)' } : undefined}>{children}</button>;
}
export function Switch({ checked, onChange, label, note }: { checked: boolean; onChange: (v: boolean) => void; label: string; note?: string | undefined }) {
  return (
    <label className="switch-row">
      <span><b>{label}</b>{note ? <small>{note}</small> : null}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
export function Field({ label, children, hint, error }: { label: string; children: ReactNode; hint?: ReactNode; error?: string | null | undefined }) {
  return <label className="field"><span>{label}</span>{children}{error ? <em className="error">{error}</em> : hint ? <em>{hint}</em> : null}</label>;
}

/** 圆角分组：一组相关的行，标题在上，说明在下 */
export function Group({ title, note, children, className = '' }: { title?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`group ${className}`}>{title ? <h2>{title}</h2> : null}<div className="group-body">{children}</div>{note ? <p className="group-note">{note}</p> : null}</section>;
}

export const PRIORITY_VAR: Record<Priority, string> = { 1: 'var(--p1)', 2: 'var(--p2)', 3: 'var(--p3)', 4: 'var(--p4)' };
export function PriorityBadge({ p, done }: { p: Priority; done?: boolean }) {
  return <span className="p-badge" style={{ background: done ? 'var(--done)' : PRIORITY_VAR[p] }} title={tr(PRIORITY_LABEL[p])}>{done ? <Icon name="check" size={14} /> : p}</span>;
}
export const StatusText = ({ s }: { s: VisitStatus }) => <span className={`status s-${s}`}>{tr(STATUS_LABEL[s])}</span>;

/** 全屏（手机）或居中（桌面）的对话框；Esc 与返回键都能关闭 */
/**
 * 让系统返回键关闭弹窗：只要有弹窗开着，历史里就多一条记录。
 * 所有弹窗共用这一条，因此从一个弹窗切到另一个时不会前进又后退；
 * history.back() 是异步的，pending 用来认出由它引起的 popstate。
 */
const openModals: { current: () => void }[] = [];
let entry = false, pending = false;
const syncHistory = () => setTimeout(() => {
  if (pending) return;
  if (openModals.length && !entry) { entry = true; history.pushState({ modal: true }, ''); }
  else if (!openModals.length && entry) { entry = false; pending = true; history.back(); }
});
if (typeof window !== 'undefined') addEventListener('popstate', () => {
  if (pending) pending = false;
  else if (entry) { entry = false; openModals.at(-1)?.current(); }
  syncHistory();
});

/** 有弹窗时由弹窗渲染，否则由主界面渲染：<dialog> 位于浏览器顶层，画在外面的提示会被它盖住 */
export function Toasts() {
  const toast = useApp((s) => s.toast), update = useApp((s) => s.updateReady);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {update ? <div className="toast"><span className="grow">{tr('有新版本可用')}</span><button type="button" onClick={update}>{tr('更新')}</button></div> : null}
      {toast ? <div className="toast" key={toast.id}><span className="grow">{toast.text}</span>{toast.action ? <button type="button" onClick={() => { const a = toast.action!; set({ toast: null }); a.run(); }}>{toast.action.label}</button> : null}</div> : null}
    </div>
  );
}
/** 关闭最上层弹窗（安卓返回键用），走弹窗自己的关闭流程 */
export function closeTopModal(): boolean { const m = openModals.at(-1); m?.current(); return !!m; }

/** cancel 与 confirm 是导航栏两侧的按钮；没有 cancel 时显示关闭按钮 */
export function Modal({ title, onClose, children, footer, wide, cancel, confirm }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; cancel?: ReactNode; confirm?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    openModals.push(close);
    syncHistory();
    return () => { openModals.splice(openModals.indexOf(close), 1); syncHistory(); };
  }, []);
  return (
    <dialog ref={ref} className={`modal${wide ? ' wide' : ''}`} onCancel={(e) => { if (e.target !== e.currentTarget) return; /* 文件选择器取消时的同名事件也会冒泡上来 */ e.preventDefault(); onClose(); }} aria-label={title}>
      <header><div>{cancel}</div><h2>{title}</h2><div>{confirm ?? (cancel ? null : <button type="button" className="icon-btn round" aria-label={tr('关闭')} onClick={onClose}><Icon name="close" size={17} /></button>)}</div></header>
      <div className="modal-body">{children}</div>
      {footer ? <footer>{footer}</footer> : null}
      <Toasts />
    </dialog>
  );
}

const urls = new Map<string, Promise<string | null>>();
/** 图片 blob → 对象 URL，按 id 缓存 */
export const imageUrl = (id: string): Promise<string | null> => {
  let p = urls.get(id);
  if (!p) { p = getImage(id).then((r) => (r ? URL.createObjectURL(r.blob) : null)); urls.set(id, p); p.then((u) => { if (!u) urls.delete(id); }, () => urls.delete(id)); }
  return p;
};
export function Thumb({ id, onClick, alt }: { id: string; onClick?: () => void; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let on = true; void imageUrl(id).then((u) => { if (on) setSrc(u); }); return () => { on = false; }; }, [id]);
  return <button type="button" className="thumb" onClick={onClick} aria-label={tr('查看图片：{0}', [alt])}>{src ? <img src={src} alt={alt} /> : <Icon name="image" />}</button>;
}
