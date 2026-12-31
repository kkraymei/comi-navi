import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKE, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { tr } from '@cmmap/core';
import { useBack } from './gesture.ts';
import { Icon, type IconName } from './ui.tsx';

/** checked 有值时是单选或开关项，前面留出打勾的位置 */
export interface MenuAction { label: string; icon?: IconName; run: () => void; checked?: boolean; danger?: boolean }
export type MenuItem = MenuAction | { title: string } | false | null;

/** 下拉菜单：次要操作收在里面，都带文字。点外面、Esc 或返回键关闭，方向键移动。items 写成函数时在打开那一刻才求值 */
export function Menu({ label, items, children, className = 'icon-btn', disabled = false }: { label: string; items: MenuItem[] | (() => MenuItem[]); children: ReactNode; className?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false), btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)}>{children}</button>
      {open ? <MenuList label={label} items={typeof items === 'function' ? items() : items} from={btn.current!} onClose={() => { setOpen(false); btn.current?.focus({ preventScroll: true }); }} /> : null}
    </>
  );
}

function MenuList({ label, items, from, onClose }: { label: string; items: MenuItem[]; from: HTMLElement; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useBack(onClose);
  useLayoutEffect(() => {
    // 从按钮处展开：下方放得下就向下，否则向上；不出屏幕，也让开系统区域
    const layer = getComputedStyle(ref.current!), list = ref.current!.firstElementChild as HTMLElement, b = from.getBoundingClientRect();
    const [top, right, bottom, left] = [layer.paddingTop, layer.paddingRight, layer.paddingBottom, layer.paddingLeft].map((x) => 8 + (parseFloat(x) || 0)) as [number, number, number, number];
    list.style.maxHeight = `${innerHeight - top - bottom}px`;
    const w = list.offsetWidth, h = list.offsetHeight, end = b.left + b.width / 2 > innerWidth / 2, down = b.bottom + 6 + h <= innerHeight - bottom, up = !down && b.top - 6 - h >= top;
    // 上下都放不下时错开到按钮旁边，仍然完整显示
    const beside = end ? b.left - 6 - w : b.right + 6, x = down || up ? (end ? b.right - w : b.left) : beside;
    list.style.left = `${Math.max(left, Math.min(x, innerWidth - w - right))}px`;
    list.style.top = `${down ? b.bottom + 6 : up ? b.top - 6 - h : Math.max(top, Math.min(b.top, innerHeight - bottom - h))}px`;
    list.style.transformOrigin = `${end ? 'right' : 'left'} ${up ? 'bottom' : 'top'}`;
    list.querySelector('button')?.focus({ preventScroll: true });
    // 转屏后位置不对，直接收起
    addEventListener('resize', onClose);
    return () => removeEventListener('resize', onClose);
  }, []);
  const key = (e: RKE) => {
    const all = [...ref.current!.querySelectorAll('button')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined && e.key !== 'Escape' && e.key !== 'Tab') return;
    e.preventDefault();
    if (to === undefined) onClose(); else all.at(to % all.length)?.focus();
  };
  return createPortal(
    <div ref={ref} className="menu-layer" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} onKeyDown={key}>
      <div className="menu" role="menu" aria-label={label}>
        {items.map((x, i) => (!x ? null : 'title' in x ? <p key={i} role="presentation">{x.title}</p> : (
          <button key={i} type="button" role={x.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={x.checked} className={x.danger ? 'danger' : undefined} onClick={() => { onClose(); x.run(); }}>
            {x.checked === undefined ? null : <span className="mark">{x.checked ? <Icon name="check" size={18} /> : null}</span>}
            <span className="grow">{x.label}</span>{x.icon ? <Icon name={x.icon} size={20} /> : null}
          </button>
        )))}
      </div>
    </div>, from.closest('dialog') ?? document.body);
}

/** 不能撤销的操作先问一句：说明后果，按钮写明要做的事 */
export function Confirm({ title, message, action, onDone }: { title: string; message: string; action: string; onDone: (yes: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  useBack(() => onDone(false));
  return (
    <dialog ref={ref} role="alertdialog" className="alert" aria-label={title} aria-describedby="alert-text" onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onDone(false); }}>
      <h2>{title}</h2>
      <p id="alert-text">{message}</p>
      <div><button type="button" autoFocus onClick={() => onDone(false)}>{tr('取消')}</button><button type="button" className="danger" onClick={() => onDone(true)}>{action}</button></div>
    </dialog>
  );
}
