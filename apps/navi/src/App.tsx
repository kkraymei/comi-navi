import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessDialog } from './dialogs/AccessDialog.tsx';
import { EntryEditor } from './dialogs/EntryEditor.tsx';
import { CoserDialog } from './dialogs/CoserDialog.tsx';
import { ImportDialog, MergeDialog } from './dialogs/ImportDialog.tsx';
import { InfoImportDialog, TableDialog } from './dialogs/InfoDialogs.tsx';
import { LocateDialog } from './dialogs/LocateDialog.tsx';
import { BuildDialog } from './dialogs/BuildDialog.tsx';
import { ShareDialog } from './dialogs/ShareDialog.tsx';
import { localName, tn, tr } from '@cmmap/core';
import { glide, useDrag } from './gesture.ts';
import { MapController, mapRef, setMap, turnListeners, type Turn } from './map/controller.ts';
import { Menu } from './Menu.tsx';
import { syncBars } from './native.ts';
import { FilterDialog, ListPanel } from './panels/ListPanel.tsx';
import { AboutDialog, MorePanel, PacksDialog } from './panels/MorePanel.tsx';
import { PlaceCard } from './panels/PlaceCard.tsx';
import { PlanPanel } from './panels/PlanPanel.tsx';
import { isPending } from './packs.ts';
import { guidanceFor, replanIfNeeded } from './plan.ts';
import { SearchBox } from './SearchBox.tsx';
import { get, hallOnly, saveSettings, set, toast, useApp, type Tab, type ViewMode } from './store.ts';
import { fmtMeters } from './time.ts';
import { Icon, imageUrl, Modal, Toasts, type IconName } from './ui.tsx';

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
  const modes: { value: ViewMode; label: string }[] = [{ value: '2d', label: tr('平面（2D）') }, { value: '3d', label: tr('立体（3D）') }, { value: 'stack', label: tr('全馆立体外观') }];
  const access = () => {
    const on = !s.settings.access;
    saveSettings({ access: on });
    if (on) toast(tr('已显示附近车站到入口的步行路线'), { label: tr('看全部'), run: () => mapRef()?.showAccess() });
  };
  const used = (id: string) => s.entries.some((e) => e.status === 'todo' && (e.day == null || e.day === s.day) && (e.code ? s.index!.get(e.code)?.booth.level === id : e.spot?.level === id));
  return (
    <>
      <div className="ctl-right">
        <div className="stack-ctl" role="radiogroup" aria-label={tr('楼层')}>
          {levels.map((l) => <button key={l.id} type="button" role="radio" aria-checked={s.level === l.id && s.view !== 'stack'} onClick={() => set({ level: l.id, ...(s.view === 'stack' ? { view: '3d' } : {}) })}>{l.name}{used(l.id) ? <i className="has" aria-label={tr('有清单摊位')} /> : null}</button>)}
        </div>
        <div className="ctl-pair">
          <Menu label={tr('地图选项')} className="icon-btn float" items={() => {
            const north = Math.abs((((mapRef()?.turn().north ?? 0) % 360) + 540) % 360 - 180) < 2;
            return [
            { title: tr('显示方式') }, ...modes.map((m) => ({ label: m.label, checked: s.view === m.value, run: () => set({ view: m.value }) })),
            { title: tr('显示内容') }, { label: tr('入场路线与停车场'), checked: s.settings.access, run: access },
            s.info.datasets.size > 0 && { label: tr('活动资料'), checked: s.settings.infoPins, run: () => saveSettings({ infoPins: !s.settings.infoPins }) },
            Math.abs(s.venue!.view.bearing) >= 2 && { label: tr('正北朝上'), checked: north, run: () => mapRef()?.face(!north) },
          ]; }}><Icon name="layers" /></Menu>
          <Compass />
        </div>
      </div>
      <button type="button" className="locate-btn" aria-label={tr('我在哪里')} onClick={() => { const p = get().position; if (p && s.level !== p.level) { mapRef()?.flyTo(p.level, p.at); return; } set({ dialog: { type: 'locate' } }); }}><Icon name="locate" /><span>{s.position ? (s.position.label ? tn(s.position.label) : tr('已定位')).replace(/（.*/, '').slice(0, 10) : tr('定位')}</span></button>
    </>
  );
}

/** 只在地图转离配置图朝向后出现，指针指着正北，点一下转回来 */
function Compass() {
  const [t, setT] = useState<Turn | null>(null);
  useEffect(() => { setT(mapRef()?.turn() ?? null); turnListeners.add(setT); return () => { turnListeners.delete(setT); }; }, []);
  if (!t || t.off < 2) return null;
  return (
    <button type="button" className="icon-btn float compass" aria-label={tr('转回配置图的朝向')} title={tr('转回配置图的朝向')} onClick={() => mapRef()?.face(false)}>
      <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" style={{ rotate: `${t.north}deg` }}><path d="M12 2l3.600 10H8.400z" fill="var(--danger)" /><path d="M12 22l3.600-10H8.400z" fill="var(--done)" /></svg>
    </button>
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
  if (hallOnly(e)) return (
    <button type="button" className="event-notice" onClick={() => set({ dialog: { type: 'import' } })}>
      <span>{tr('没有公开的摊位图，编号只标到馆')}</span><b>{tr('导入清单或资料')}</b>
    </button>
  );
  return (
    <button type="button" className="event-notice" onClick={() => set({ dialog: { type: 'build', ...(e.sample ? {} : { id: e.id }) } })}>
      <span>{e.sample ? tr('示例展会，内容均为虚构') : tr('{0}：还没有地图', [localName(e.name)])}</span><b>{tr('导入官方 PDF')}</b>
    </button>
  );
}

type Snap = 'peek' | 'half' | 'full';
/** 收到最低时的高度，与 styles.css 的 .sheet[data-snap="peek"] 一致 */
const PEEK = 132;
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
  // 拖柄与标题栏都能拖；按松手时的速度停到最近的一档，从最低处或卡片上继续往下拉就收起
  const from = useRef(0), live = !wide;
  const drag = useDrag('.handle, .panel-head, .place-card > header, .nav-view > header', {
    start: () => { const el = ref.current!; from.current = el.offsetHeight; if (live) el.style.transition = 'none'; },
    move: (dy) => {
      const el = ref.current!;
      if (!live) return;
      if (card) el.style.transform = `translateY(${Math.max(0, dy)}px)`; else el.style.height = `${Math.max(60, from.current - dy)}px`;
    },
    end: (r) => {
      const el = ref.current!;
      el.style.transition = ''; el.style.height = ''; el.style.transform = '';
      if (!live || !r) return;
      if (card) { if (r.dy > 0 && r.dy + glide(r.v) > Math.max(90, from.current * 0.4)) set({ selection: null }); return; }
      const to = from.current - r.dy - glide(r.v), full = el.parentElement!.offsetHeight, at: [Snap, number][] = [['peek', PEEK], ['half', full * 0.5], ['full', full * 0.9]];
      if (to < PEEK * 0.6) { set({ tab: 'map' }); return; }
      setSnap(at.reduce((a, b) => (Math.abs(b[1] - to) < Math.abs(a[1] - to) ? b : a))[0]);
    },
  });
  const toggle = () => setSnap(snap === 'full' ? 'half' : 'full');
  // 每个标签各自记住滚到哪里，切回来接着看
  const content = card ? 'card' : tab === 'map' ? 'list' : tab, body = useRef<HTMLDivElement>(null), seen = useRef(new Map<string, number>());
  useLayoutEffect(() => { body.current?.scrollTo(0, content === 'card' ? 0 : seen.current.get(content) ?? 0); ref.current?.toggleAttribute('data-scrolled', (body.current?.scrollTop ?? 0) > 6); }, [content, visible]);
  if (!visible) return null;
  return (
    <aside ref={ref} className={`sheet${card ? ' card' : ''}`} data-snap={snap} {...drag}>
      {!wide && !card ? <div className="handle" role="button" tabIndex={0} aria-label={tr('调整面板高度')} onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}><i /></div> : null}
      <div key={content} ref={body} className="sheet-body" onScroll={(e) => { seen.current.set(content, e.currentTarget.scrollTop); ref.current!.toggleAttribute('data-scrolled', e.currentTarget.scrollTop > 6); }}>
        {card ? <PlaceCard /> : content === 'list' ? <ListPanel /> : tab === 'plan' ? <PlanPanel /> : <MorePanel />}
      </div>
    </aside>
  );
}

const TABS: { id: Tab; label: string; icon: IconName }[] = [{ id: 'map', label: '地图', icon: 'map' }, { id: 'list', label: '清单', icon: 'list' }, { id: 'plan', label: '路线', icon: 'route' }, { id: 'more', label: '更多', icon: 'more' }];
function TabBar({ wide }: { wide: boolean }) {
  const tab = useApp((s) => s.tab), on = (id: Tab) => tab === id || (wide && tab === 'map' && id === 'list'), n = useApp((s) => s.entries.filter((e) => e.status === 'todo' && (e.day == null || e.day === s.day)).length);
  return (
    <nav className="tabs" aria-label={tr('主导航')}>
      {TABS.filter((t) => !wide || t.id !== 'map').map((t) => <button key={t.id} type="button" aria-current={on(t.id) ? 'page' : undefined} onClick={() => {
        // 再点一次当前标签：列表回到顶部，地图收起卡片
        if (on(t.id) && !get().selection) document.querySelector('.sheet-body')?.scrollTo({ top: 0, behavior: 'smooth' });
        set({ tab: t.id, ...(t.id !== 'map' || tab === 'map' ? { selection: null } : {}) });
      }}><Icon name={t.icon} /><span>{tr(t.label)}</span>{t.id === 'list' && n ? <i className="badge">{n > 99 ? '99+' : n}</i> : null}</button>)}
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
    case 'packs': return <PacksDialog />;
    case 'filter': return <FilterDialog />;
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
