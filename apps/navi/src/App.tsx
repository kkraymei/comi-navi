import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPE } from 'react';
import { AccessDialog } from './dialogs/AccessDialog.tsx';
import { EntryEditor } from './dialogs/EntryEditor.tsx';
import { CoserDialog } from './dialogs/CoserDialog.tsx';
import { ImportDialog, MergeDialog } from './dialogs/ImportDialog.tsx';
import { InfoImportDialog, TableDialog } from './dialogs/InfoDialogs.tsx';
import { LocateDialog } from './dialogs/LocateDialog.tsx';
import { BuildDialog } from './dialogs/BuildDialog.tsx';
import { ShareDialog } from './dialogs/ShareDialog.tsx';
import { localName, tn, tr } from '@cmmap/core';
import { MapController, mapRef, setMap } from './map/controller.ts';
import { syncBars } from './native.ts';
import { ListPanel } from './panels/ListPanel.tsx';
import { AboutDialog, MorePanel } from './panels/MorePanel.tsx';
import { PlaceCard } from './panels/PlaceCard.tsx';
import { PlanPanel } from './panels/PlanPanel.tsx';
import { isPending } from './packs.ts';
import { guidanceFor, replanIfNeeded } from './plan.ts';
import { SearchBox } from './SearchBox.tsx';
import { get, saveSettings, set, toast, useApp, type Tab, type ViewMode } from './store.ts';
import { fmtMeters } from './time.ts';
import { Icon, IconButton, imageUrl, Modal, Toasts, type IconName } from './ui.tsx';

function useDark(): boolean {
  const theme = useApp((s) => s.settings.theme);
  const [sys, setSys] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'), f = () => setSys(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const dark = theme === 'auto' ? sys : theme === 'dark';
  useLayoutEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; void syncBars(dark); }, [dark]);
  return dark;
}
function useWide(): boolean {
  const [w, setW] = useState(() => matchMedia('(min-width: 860px), (min-width: 640px) and (max-height: 500px)').matches);
  useEffect(() => { const m = matchMedia('(min-width: 860px), (min-width: 640px) and (max-height: 500px)'), f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return w;
}

function MapView({ dark }: { dark: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const event = useApp((s) => s.event);
  const [error, setError] = useState('');
  useEffect(() => {
    try { const m = new MapController(el.current!, dark); setMap(m); return () => { setMap(null); m.destroy(); }; }
    catch (e) { console.error(e); setError(tr('这台设备的浏览器没有启用 WebGL，无法显示地图。清单与路线文字指引仍可使用。')); return undefined; }
    // 切换展会时重建；明暗切换由下面的 effect 处理
  }, [event?.id]);
  useEffect(() => mapRef()?.setDark(dark), [dark]);
  return <><div ref={el} className="map" aria-label={tr('场馆地图')} />{error ? <p className="map-error">{error}</p> : null}</>;
}

function MapControls() {
  const s = useApp((x) => x);
  const levels = [...s.venue!.levels].sort((a, b) => b.ordinal - a.ordinal);
  const modes: { value: ViewMode; label: string; title: string }[] = [{ value: '2d', label: '2D', title: tr('平面') }, { value: '3d', label: '3D', title: tr('立体') }, { value: 'stack', label: tr('全馆'), title: tr('全馆立体外观') }];
  const used = (id: string) => s.entries.some((e) => e.status === 'todo' && (e.day == null || e.day === s.day) && (e.code ? s.index!.get(e.code)?.booth.level === id : e.spot?.level === id));
  return (
    <>
      <div className="ctl-right">
        <div className="stack-ctl" role="radiogroup" aria-label={tr('楼层')}>
          {levels.map((l) => <button key={l.id} type="button" role="radio" aria-checked={s.level === l.id && s.view !== 'stack'} onClick={() => set({ level: l.id, ...(s.view === 'stack' ? { view: '3d' } : {}) })}>{l.name}{used(l.id) ? <i className="has" aria-label={tr('有清单摊位')} /> : null}</button>)}
        </div>
        <div className="stack-ctl" role="radiogroup" aria-label={tr('显示方式')}>
          {modes.map((m) => <button key={m.value} type="button" role="radio" aria-checked={s.view === m.value} title={m.title} onClick={() => set({ view: m.value })}>{m.label}</button>)}
        </div>
        <div className="ctl-pair">
          <IconButton icon="walk" label={tr('入场路线与停车场')} className="float" active={s.settings.access} onClick={() => {
            const on = !s.settings.access;
            saveSettings({ access: on });
            if (on) toast(tr('已显示附近车站到入口的步行路线'), { label: tr('看全部'), run: () => mapRef()?.showAccess() });
          }} />
          <IconButton icon="compass" label={tr('切换朝向：官方配置图 / 正北')} className="float" onClick={() => mapRef()?.toggleNorth()} />
        </div>
      </div>
      <button type="button" className="locate-btn" aria-label={tr('我在哪里')} onClick={() => { const p = get().position; if (p && s.level !== p.level) { mapRef()?.flyTo(p.level, p.at); return; } set({ dialog: { type: 'locate' } }); }}><Icon name="locate" /><span>{s.position ? (s.position.label ? tn(s.position.label) : tr('已定位')).replace(/（.*/, '').slice(0, 10) : tr('定位')}</span></button>
    </>
  );
}

function NavBanner() {
  const s = useApp((x) => x);
  if (!s.nav || s.tab === 'plan') return null;
  const st = guidanceFor(s)[0];
  return (
    <button type="button" className="nav-banner" onClick={() => set({ tab: 'plan', selection: null })}>
      <Icon name={((st?.kind === 'back' ? 'back2' : st?.kind) ?? 'nav') as IconName} />
      <span className="grow"><b>{tn(s.nav.label)}</b><small>{st?.text ?? tr('找不到路线')}</small></span>
      {s.nav.path ? <span className="num">{fmtMeters(s.nav.path.meters)}</span> : null}
    </button>
  );
}

/** 示例展会，或还没有生成地图的展会：一直标明，免得被当成真实地图 */
function EventNotice() {
  const e = useApp((s) => s.event!), nav = useApp((s) => !!s.nav && s.tab !== 'plan');
  if (nav || !(e.sample || isPending(e))) return null;
  return (
    <button type="button" className="event-notice" onClick={() => set({ dialog: { type: 'build', ...(e.sample ? {} : { id: e.id }) } })}>
      <span>{e.sample ? tr('示例展会，内容均为虚构') : tr('{0}：还没有地图', [localName(e.name)])}</span><b>{tr('导入官方 PDF')}</b>
    </button>
  );
}

type Snap = 'peek' | 'half' | 'full';
function Sheet({ tab, wide }: { tab: Tab; wide: boolean }) {
  const [snap, setSnap] = useState<Snap>('half');
  const ref = useRef<HTMLElement>(null);
  const nav = useApp((s) => !!s.nav), selection = useApp((s) => s.selection), picking = useApp((s) => s.picking);
  useEffect(() => { setSnap(tab === 'plan' ? 'half' : 'full'); }, [tab, nav]);
  const card = tab === 'map' && !!selection;
  const visible = !picking && (wide || tab !== 'map' || card);
  // 让地图知道哪一块被面板挡住
  useEffect(() => {
    const m = mapRef();
    if (!m) return;
    const measure = () => { const r = ref.current?.getBoundingClientRect(); m.padding = wide ? { top: 80, right: 80, bottom: 50, left: 30 } : { top: 130, right: 70, left: 24, bottom: visible && r ? Math.max(90, innerHeight - r.top + 24) : 100 }; };
    measure();
    const t = setTimeout(measure, 260);
    return () => clearTimeout(t);
  }, [wide, visible, snap, tab, selection]);
  const drag = useRef<{ y: number; h: number } | null>(null);
  const down = (e: RPE) => { drag.current = { y: e.clientY, h: ref.current!.offsetHeight }; (e.target as Element).setPointerCapture(e.pointerId); ref.current!.style.transition = 'none'; };
  const move = (e: RPE) => { if (drag.current) ref.current!.style.height = `${Math.max(110, drag.current.h + drag.current.y - e.clientY)}px`; };
  const up = (e: RPE) => {
    const d = drag.current; drag.current = null;
    const el = ref.current!; el.style.transition = ''; el.style.height = '';
    if (!d) return;
    const dy = d.y - e.clientY, order: Snap[] = ['peek', 'half', 'full'], i = order.indexOf(snap);
    if (Math.abs(dy) < 8) { setSnap(snap === 'full' ? 'half' : 'full'); return; }
    const target = (d.h + dy) / innerHeight;
    setSnap(target > 0.68 ? 'full' : target > 0.3 ? 'half' : dy < 0 && i === 0 ? 'peek' : 'peek');
  };
  if (!visible) return null;
  return (
    <aside ref={ref} className={`sheet${card ? ' card' : ''}`} data-snap={snap}>
      {!wide && !card ? <div className="handle" role="button" tabIndex={0} aria-label={tr('调整面板高度')} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSnap(snap === 'full' ? 'half' : 'full'); }}><i /></div> : null}
      <div className="sheet-body">
        {card ? <PlaceCard /> : tab === 'list' || (tab === 'map' && wide) ? <ListPanel /> : tab === 'plan' ? <PlanPanel /> : <MorePanel />}
      </div>
    </aside>
  );
}

const TABS: { id: Tab; label: string; icon: IconName }[] = [{ id: 'map', label: '地图', icon: 'map' }, { id: 'list', label: '清单', icon: 'list' }, { id: 'plan', label: '路线', icon: 'route' }, { id: 'more', label: '更多', icon: 'more' }];
function TabBar({ wide }: { wide: boolean }) {
  const tab = useApp((s) => s.tab), n = useApp((s) => s.entries.filter((e) => e.status === 'todo' && (e.day == null || e.day === s.day)).length);
  return (
    <nav className="tabs" aria-label={tr('主导航')}>
      {TABS.filter((t) => !wide || t.id !== 'map').map((t) => <button key={t.id} type="button" aria-current={tab === t.id || (wide && tab === 'map' && t.id === 'list') ? 'page' : undefined} onClick={() => set({ tab: t.id, ...(t.id === 'map' ? {} : { selection: null }) })}><Icon name={t.icon} /><span>{tr(t.label)}</span>{t.id === 'list' && n ? <i className="badge">{n > 99 ? '99+' : n}</i> : null}</button>)}
    </nav>
  );
}

function ImageViewer({ id }: { id: string }) {
  const [src, setSrc] = useState<string | null>(null), [big, setBig] = useState(false);
  useEffect(() => { void imageUrl(id).then(setSrc); }, [id]);
  return <Modal title={tr('图片')} wide onClose={() => set({ dialog: null })}>{src ? <button type="button" className={`full-image${big ? ' big' : ''}`} aria-label={big ? tr('缩小到适合屏幕') : tr('放大到原始大小')} onClick={() => setBig(!big)}><img src={src} alt={tr('摊位图片')} /></button> : <p className="hint">{tr('图片不在这台设备上。')}</p>}</Modal>;
}

function Dialogs() {
  const d = useApp((s) => s.dialog);
  if (!d) return null;
  switch (d.type) {
    case 'entry': return <EntryEditor key={d.id ?? 'new'} id={d.id} draft={d.draft} />;
    case 'import': return <ImportDialog initial={d.text} initialBytes={d.bytes} />;
    case 'info': return <InfoImportDialog raw={d.raw} title={d.title} />;
    case 'table': return <TableDialog text={d.text} bytes={d.bytes} title={d.title} />;
    case 'coser': return <CoserDialog initial={d.text} />;
    case 'merge': return <MergeDialog title={d.title} entries={d.entries} images={d.images} info={d.info} />;
    case 'share': return <ShareDialog ids={d.ids} all={d.all} />;
    case 'access': return <AccessDialog />;
    case 'locate': return <LocateDialog />;
    case 'image': return <ImageViewer key={d.id} id={d.id} />;
    case 'build': return <BuildDialog id={d.id} />;
    case 'about': return <AboutDialog />;
  }
}

function useNavigationTick(): void {
  const on = useApp((s) => !!s.nav && s.settings.autoReplan), awake = useApp((s) => !!s.nav && s.settings.keepAwake);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => { if (!document.hidden) void replanIfNeeded('tick'); }, 60_000);
    return () => clearInterval(t);
  }, [on]);
  useEffect(() => {
    if (!awake || !('wakeLock' in navigator)) return undefined;
    let lock: WakeLockSentinel | null = null, stop = false;
    const take = () => { if (!document.hidden && !stop) navigator.wakeLock.request('screen').then((l) => { if (stop) void l.release(); else lock = l; }, () => undefined); };
    take();
    document.addEventListener('visibilitychange', take);
    return () => { stop = true; document.removeEventListener('visibilitychange', take); void lock?.release(); };
  }, [awake]);
}

/** 换语言时整个界面重建，不必让每个组件各自订阅 */
export function Root() {
  const lang = useApp((s) => s.lang);
  useLayoutEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'; document.title = lang === 'zh' ? tr('CMMap 漫展地图') : 'CMMap – Convention Map & Route Planner'; }, [lang]);
  return <App key={lang} />;
}

function App() {
  const phase = useApp((s) => s.phase), error = useApp((s) => s.error), tab = useApp((s) => s.tab), dialog = useApp((s) => !!s.dialog), picking = useApp((s) => s.picking);
  const dark = useDark(), wide = useWide();
  useNavigationTick();
  if (phase === 'loading') return <p className="boot">{tr('正在载入地图…')}</p>;
  if (phase === 'error') return <div className="boot"><h1>{tr('无法启动')}</h1><p>{error}</p><button type="button" className="btn primary" onClick={() => location.reload()}>{tr('重试')}</button></div>;
  return (
    <div className={`app${wide ? ' wide' : ''}`} data-tab={tab}>
      <main className="stage"><MapView dark={dark} />
        <div className="top">{picking ? <div className="picking"><Icon name="gps" /><b className="grow">{picking.label}</b><button type="button" className="btn" onClick={() => set({ picking: null })}>{tr('取消')}</button></div> : <><SearchBox /><NavBanner /><EventNotice /></>}</div>
        <MapControls />
      </main>
      <Sheet tab={tab} wide={wide} />
      <TabBar wide={wide} />
      <Dialogs />
      {dialog ? null : <Toasts />}
    </div>
  );
}
