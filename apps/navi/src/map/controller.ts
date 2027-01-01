import { AttributionControl, LngLat, Map as MapLibre, setWorkerUrl, type FilterSpecification, type GeoJSONSource, type MapGeoJSONFeature, type PointLike } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { tr, bbox, extentOf, inExtent, tn, type LevelId, type Vec2 } from '@cmmap/core';
import { infoSpots } from '../info.ts';
import { gates, origins, routingKey } from '../plan.ts';
import { allPois, get, placeOf, set, subscribe, toast, type Selection, type State } from '../store.ts';
import { clampView, MPP0 } from './extent.ts';
import { accessData, entryData, fc, infoData, makeGeo, routeData, routeLegs, shownEntries, staticData, type Data } from './data.ts';
import { arrowImage, INFO_PIN, infoImage, labelBoard, noEntryImage, PIXEL_RATIO, pinBoard, pinImage, poiImage, POI_STYLE, transferImage } from './icons.ts';
import { buildMarks, buildMeshes, buildRoute, type Mat } from './mesh.ts';
import { SceneLayer, type Billboard } from './scene.ts';
import { ABOVE_SCENE, ALWAYS, buildStyle, LEVELED, levelIs, PLAN } from './style.ts';
import { DARK, DONE_COLOR, LIGHT, PRIORITY_COLOR } from './theme.ts';

setWorkerUrl(workerUrl);

/** 各显示方式的俯仰角。所有镜头动作都带上它，避免相继的动画互相打断后停在半途 */
const PITCH: Record<State['view'], number> = { '2d': 0, '3d': 55, stack: 58 };

/** 把应用状态同步到 MapLibre。React 只负责挂载，地图内容由这里按需增量更新。 */
export class MapController {
  readonly map: MapLibre;
  private prev: Partial<State> = {};
  private dark: boolean;
  private ready = false;
  private access: unknown[] | null = null;
  private filters = new Map<string, unknown>();
  private scene!: SceneLayer;
  /** 数据包变了，立体模型等用到时再生成 */
  private sceneStale = true;
  private readonly off: () => void;
  private insets = { top: 90, right: 64, bottom: 90, left: 16 };
  /** 面板遮住的区域，移动视野时避开 */
  get padding() { return this.insets; }
  set padding(p) { this.insets = p; if (!this.map.isMoving()) this.settle(); }

  constructor(el: HTMLElement, dark: boolean) {
    this.dark = dark;
    const s = get(), v = s.venue!;
    this.map = new MapLibre({
      container: el, style: buildStyle(dark ? DARK : LIGHT, dark), center: s.geo!.toLngLat(v.view.center), zoom: v.view.zoom, bearing: v.view.bearing, minZoom: 11, maxZoom: 22, maxPitch: 70,
      transformConstrain: (at, zoom) => this.constrain(at, zoom), renderWorldCopies: false, attributionControl: false, pitchWithRotate: true, dragRotate: true, fadeDuration: 120, canvasContextAttributes: { antialias: true },
      locale: { 'AttributionControl.ToggleAttribution': tr('显示版权信息') }, cancelPendingTileRequestsWhileZooming: false,
    });
    // 署名始终展开并链接到许可页：ODbL 要求看得到来源，收起的图标不够
    this.map.addControl(new AttributionControl({ compact: false, customAttribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>' }), 'bottom-left');
    this.map.touchZoomRotate.enableRotation();
    this.map.on('load', () => this.onLoad());
    this.overview(0);
    this.map.on('click', (ev) => this.onClick(ev.point, [ev.lngLat.lng, ev.lngLat.lat]));
    this.map.on('contextmenu', (ev) => this.select({ type: 'spot', level: this.pickLevel(), at: get().geo!.toLocal([ev.lngLat.lng, ev.lngLat.lat]) }));
    this.longPress();
    // 显存回收后引擎会还原自己的图层，自定义图层与图标要重新加
    this.map.on('webglcontextrestored', () => { this.ready = false; const again = () => { if (this.map.getLayer(ABOVE_SCENE)) this.onLoad(); else this.map.once('styledata', again); }; again(); });
    this.map.on('error', (ev) => console.warn('地图', ev.error));
    const turned = () => { const t = this.turn(); for (const f of turnListeners) f(t); };
    this.map.on('rotate', turned);
    turned();
    this.off = subscribe(() => this.sync());
  }

  destroy(): void { this.off(); this.map.remove(); }

  /** 触摸长按 = 右键：在任意位置放点 */
  private longPress(): void {
    let timer = 0, from = { x: 0, y: 0 };
    const cancel = () => clearTimeout(timer);
    this.map.on('touchstart', (e) => {
      cancel();
      if (e.points.length !== 1) return;
      from = e.point;
      timer = window.setTimeout(() => { navigator.vibrate?.(15); this.select({ type: 'spot', level: this.pickLevel(), at: get().geo!.toLocal([e.lngLat.lng, e.lngLat.lat]) }); }, 550);
    });
    // 惯性滑动中再次拖动不会重发 movestart，要直接看手指位移
    this.map.on('touchmove', (e) => { if (Math.hypot(e.point.x - from.x, e.point.y - from.y) > 8) cancel(); });
    for (const ev of ['touchend', 'touchcancel', 'movestart', 'dragstart', 'zoomstart'] as const) this.map.on(ev, cancel);
  }

  private images(): void {
    const put = (id: string, d: ImageData) => { if (this.map.hasImage(id)) this.map.removeImage(id); this.map.addImage(id, d, { pixelRatio: PIXEL_RATIO }); };
    for (const k of Object.keys(POI_STYLE) as (keyof typeof POI_STYLE)[]) put(`poi-${k}`, poiImage(k, get().event!.timezone === 'Asia/Tokyo'));
    for (const p of [1, 2, 3, 4] as const) put(`pin-${p}`, pinImage(PRIORITY_COLOR[p], false));
    put('pin-done', pinImage(DONE_COLOR, true));
    put('pin-here', pinImage((this.dark ? DARK : LIGHT).route, false, true));
    for (const k of Object.keys(INFO_PIN) as (keyof typeof INFO_PIN)[]) put(`info-${k}`, infoImage(k));
    put('arrow', arrowImage('#ffffff'));
    put('no-entry', noEntryImage());
    for (const l of get().venue!.levels) for (const dir of ['up', 'down'] as const) put(`xfer-${dir}-${l.id}`, transferImage(dir === 'up', l.name, this.dark ? DARK : LIGHT));
  }

  private onLoad(): void {
    this.images();
    this.scene = new SceneLayer(get().geo!, this.dark ? DARK : LIGHT, extentOf(get().venue!));
    this.sceneStale = true;
    if (this.map.getLayer(this.scene.id)) this.map.removeLayer(this.scene.id);
    this.map.addLayer(this.scene, ABOVE_SCENE);
    this.ready = true;
    this.prev = {};
    this.access = null;
    this.sync();
  }

  setDark(dark: boolean): void {
    if (dark === this.dark) return;
    this.dark = dark;
    this.ready = false;
    this.filters.clear();
    this.map.setStyle(buildStyle(dark ? DARK : LIGHT, dark), { diff: false });
    this.map.once('styledata', () => this.onLoad());
  }

  private data(id: string, d: Data): void { (this.map.getSource(id) as GeoJSONSource | undefined)?.setData(d); }

  private sync(): void {
    if (!this.ready) return;
    const s = get(), p = this.prev;
    this.prev = s;
    if (!s.venue || !s.event) return;
    if (s.event !== p.event || s.venue !== p.venue) this.sceneStale = true;
    if (s.event !== p.event || s.venue !== p.venue) for (const [id, d] of Object.entries(staticData(s))) this.data(id, d);
    // 每条路线都要寻路，只在打开时、且影响路线的设置变了才算
    const access = s.settings.access ? routingKey(s) : [];
    if (!this.access || access.length !== this.access.length || access.some((x, i) => x !== this.access![i])) { this.access = access; for (const [id, d] of Object.entries(accessData(s))) this.data(id, d); }
    if (s.level !== p.level || s.view !== p.view) this.applyMode(s, p.view);
    if (s.entries !== p.entries || s.day !== p.day || s.plan !== p.plan || s.event !== p.event) { const d = entryData(s); this.data('marks', d.marks); this.data('pins', d.pins); }
    if (s.plan !== p.plan || s.nav !== p.nav || s.entries !== p.entries) { const d = routeData(s); this.data('route', d.route); this.data('transfers', d.transfers); }
    if (s.info !== p.info || s.day !== p.day || s.event !== p.event || s.settings.infoPins !== p.settings?.infoPins || s.lang !== p.lang) this.data('infoPins', infoData(s));
    if (s.view !== '2d') this.syncScene(s, p);
    if (s.position !== p.position) {
      const g = makeGeo(s);
      this.data('me', fc(s.position ? [g.point(s.position.at, { level: s.position.level, accuracy: s.position.accuracy })] : []));
    }
    if (s.blocks !== p.blocks) { const g = makeGeo(s); this.data('blocks', fc(s.blocks.map((b) => g.point(b.at, { level: b.level })))); }
    if (s.selection !== p.selection || s.entries !== p.entries) this.drawSelection(s);
  }

  private elevation = (level: string): number => get().venue!.levels.find((l) => l.id === level)?.elevation ?? 0;

  private syncScene(s: State, p: Partial<State>): void {
    const entered = p.view === undefined || p.view === '2d';
    if (this.sceneStale) { this.scene.setMeshes(buildMeshes(s.venue!, s.event!, s.index!)); this.sceneStale = false; }
    if (entered || s.plan !== p.plan || s.nav !== p.nav || s.entries !== p.entries) this.scene.setMeshes({ route: buildRoute(routeLegs(s), this.elevation) });
    if (entered || s.entries !== p.entries || s.day !== p.day || s.plan !== p.plan || s.event !== p.event) {
      const shown = shownEntries(s), theme = this.dark ? DARK : LIGHT;
      this.scene.setMeshes({ marks: buildMarks(shown.flatMap(({ entry, place, done, polygon }) => (polygon ? [{ polygon, z: this.elevation(place.level), mat: (done ? 'done' : `p${entry.priority}`) as Mat }] : []))) });
      const names: Billboard[] = s.venue!.spaces.filter((x) => x.kind === 'hall').map((x) => { const [a, b, c, d] = bbox(x.polygon); return { at: [(a + c) / 2, (b + d) / 2], z: this.elevation(x.level) + (x.height ?? 10) + 4, image: labelBoard(tn(x.name), theme), ratio: PIXEL_RATIO, anchor: [0.5, 0.5], pin: false }; });
      const pins: Billboard[] = shown.sort((a, b) => Number(b.done) - Number(a.done) || b.entry.priority - a.entry.priority)
        .map(({ entry, place, done, label }) => ({ id: entry.id, at: place.at, z: this.elevation(place.level) + 1, image: pinBoard(done ? DONE_COLOR : PRIORITY_COLOR[entry.priority], done, label), ratio: PIXEL_RATIO, anchor: [0.5, 0.93], pin: true }));
      this.scene.setBillboards([...names, ...pins]);
    }
  }

  private applyMode(s: State, before: State['view'] | undefined): void {
    const full = s.view === 'stack', three = s.view !== '2d';
    for (const l of this.map.getStyle().layers) {
      if (l.id === this.scene.id) continue;
      // 完整外观里只留车站，其余设施都在楼内
      const station = l.id === 'pois' && full;
      this.map.setLayoutProperty(l.id, 'visibility', (full ? ALWAYS.has(l.id) || station : three ? !PLAN.has(l.id) : true) ? 'visible' : 'none');
      if (LEVELED.has(l.id)) {
        if (!this.filters.has(l.id)) this.filters.set(l.id, ('filter' in l && l.filter) || null);
        const own = this.filters.get(l.id), at = station ? ['==', ['get', 'kind'], 'station'] : levelIs(s.level);
        this.map.setFilter(l.id, (own ? ['all', own, at] : at) as FilterSpecification);
      }
    }
    this.scene.show(full ? 'full' : three ? 'floor' : 'off', this.elevation(s.level));
    // 楼上视图把地面淡化，避免与街道混淆
    this.map.setPaintProperty('veil', 'fill-opacity', s.level === s.venue!.levels[0]!.id ? 0 : 0.62);
    if (before !== undefined && before !== s.view) this.map.easeTo({ pitch: PITCH[s.view], duration: 500 });
    if (full && before !== undefined && before !== 'stack') this.map.once('moveend', () => this.overview());
  }

  private drawSelection(s: State): void {
    const g = makeGeo(s), sel = s.selection, out: Data['features'] = [];
    /** 只知道在哪个馆：标出整个馆 */
    const hall = (id: string) => { const a = s.venue!.spaces.find((x) => x.id === id); if (a) out.push(g.poly(a.polygon, { level: a.level })); };
    if (sel?.type === 'booth') { const r = s.index!.get(sel.code); if (r?.booth.approx) { hall(r.booth.space); out.push(g.point(r.at, { level: r.booth.level, pin: true })); } else if (r) out.push(g.poly(s.index!.splitPolygon(r.booth, r.split), { level: r.booth.level }), g.point(r.at, { level: r.booth.level, pin: true })); }
    if (sel?.type === 'entry') {
      const e = s.entries.find((x) => x.id === sel.id), r = e?.code ? s.index!.get(e.code) : null;
      if (r?.booth.approx) hall(r.booth.space); else if (r) out.push(g.poly(s.index!.splitPolygon(r.booth, r.split), { level: r.booth.level })); else if (e?.spot) out.push(g.point(e.spot.at, { level: e.spot.level }));
    }
    if (sel?.type === 'info') { const x = infoSpots(s).find((y) => y.key === sel.key), a = x && [...s.venue!.spaces, ...s.event!.zones].find((y) => y.id === x.space); if (a) out.push(g.poly(a.polygon, { level: a.level })); if (x) out.push(g.point(x.at, { level: x.level })); }
    if (sel?.type === 'spot') out.push(g.point(sel.at, { level: sel.level, pin: true }));
    if (sel?.type === 'poi') { const p = allPois(s).find((x) => x.id === sel.id); if (p) out.push(g.point(p.at, { level: p.level })); }
    this.data('selected', fc(out));
  }

  private pickLevel(): LevelId { return get().level; }
  private select(selection: Selection): void {
    const s = get();
    if (selection.type === 'spot' && !inExtent(s.venue!, selection.at)) { if (s.picking) toast(tr('这里在地图范围之外')); return; }
    if (s.picking) { if (selection.type === 'spot') this.finishPick(selection.at); return; }
    set({ selection, tab: 'map' });
  }
  private finishPick(at: Vec2): void { const p = get().picking; if (!p) return; set({ picking: null }); p.done(this.pickLevel(), at); }

  private onClick(pt: { x: number; y: number }, ll: Vec2): void {
    const s = get();
    if (s.picking) { this.select({ type: 'spot', level: this.pickLevel(), at: s.geo!.toLocal(ll) }); return; }
    const box = (r: number): [PointLike, PointLike] => [[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]];
    const hit = (layers: string[], r = 0): MapGeoJSONFeature | undefined => this.map.queryRenderedFeatures(r ? box(r) : [pt.x, pt.y], { layers: layers.filter((l) => this.map.getLayoutProperty(l, 'visibility') !== 'none') })[0];
    if (s.view === 'stack') {
      const id = this.scene.pick(pt);
      if (id) return this.select({ type: 'entry', id });
      const station = hit(['access-pois', 'pois'], 4);
      if (station) this.select({ type: 'poi', id: String(station.properties.id) });
      return;
    }
    const pin = hit(['pins'], 4);
    if (pin) return this.select({ type: 'entry', id: String(pin.properties.id) });
    const info = hit(['info-pins'], 3);
    if (info) return this.select(info.properties.code ? { type: 'booth', code: String(info.properties.code) } : { type: 'info', key: String(info.properties.id) });
    const local = s.geo!.toLocal(ll);
    // 摊位直接用坐标判断，比渲染查询可靠；放大不足时允许就近吸附
    const reach = Math.max(0.3, 9 * (MPP0 / 2 ** this.map.getZoom()));
    const near = s.index!.nearest(s.level, local, 6, 45).map(({ booth }) => { const [a, b, c, d] = bbox(booth.polygon); return { booth, d: Math.hypot(Math.max(a - local[0], 0, local[0] - c), Math.max(b - local[1], 0, local[1] - d)) }; }).sort((a, b) => a.d - b.d)[0];
    const poi = hit(['access-pois', 'pois'], 3);
    if (poi && (!near || near.d > 0.2)) return this.select({ type: 'poi', id: String(poi.properties.id) });
    if (near && near.d <= Math.min(reach, 4) && this.map.getZoom() >= 16) {
      const { booth } = near;
      let split = '';
      if (booth.kind === 'circle' && !booth.blocked && s.index!.splits) {
        const da = dist2(s.index!.splitCenter(booth, 'a'), local), db = dist2(s.index!.splitCenter(booth, 'b'), local);
        split = da < db ? 'a' : 'b';
      }
      return this.select({ type: 'booth', code: booth.key + split });
    }
    if (poi) return this.select({ type: 'poi', id: String(poi.properties.id) });
    if (s.selection) set({ selection: null });
  }

  // ───── 视野 ─────
  private constrain(at: LngLat, zoom: number): { center: LngLat; zoom: number } {
    const s = get(), el = this.map?.getContainer(), geo = s.geo;
    if (!el || !geo || !s.venue || !el.clientWidth || !el.clientHeight) return { center: at, zoom };
    const p = geo.toLocal([at.lng, at.lat]);
    const v = clampView(extentOf(s.venue), { width: el.clientWidth, height: el.clientHeight, pad: this.pad(), turn: this.map.getBearing() - geo.ref.bearing, pitch: this.map.getPitch() }, p, Math.min(zoom, this.map.getMaxZoom()));
    return v.at === p ? { center: at, zoom: v.zoom } : { center: new LngLat(...geo.toLngLat(v.at)), zoom: v.zoom };
  }
  /** 遮挡区域变了，视野可能不再符合限制，平滑移回 */
  private settle(): void {
    const at = this.map.getCenter(), to = this.constrain(at, this.map.getZoom()), a = this.map.project(at), b = this.map.project(to.center);
    if (Math.hypot(a.x - b.x, a.y - b.y) > 1) this.map.easeTo({ center: to.center, duration: 250 });
  }
  private pad() { const h = this.map.getContainer().clientHeight, w = this.map.getContainer().clientWidth, p = this.padding; const k = Math.min(1, (h - 120) / Math.max(1, p.top + p.bottom)); const q = Math.min(1, (w - 120) / Math.max(1, p.left + p.right)); return { top: p.top * k, bottom: p.bottom * k, left: p.left * q, right: p.right * q }; }
  flyTo(level: LevelId, at: Vec2, zoom = 18.6): void {
    const s = get();
    set({ level, ...(s.view === 'stack' ? { view: '3d' as const } : {}) });
    const p = this.pad();
    this.map.easeTo({ center: s.geo!.toLngLat(at), zoom: Math.max(zoom, Math.min(this.map.getZoom(), 20)), pitch: PITCH[get().view], offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2], duration: 700 });
  }
  fit(points: Vec2[], maxZoom = 18.8, duration = 700): void {
    if (!points.length) return;
    const s = get();
    // 在屏幕朝向的坐标系里取框，比经纬度外接框紧凑
    const v = s.venue!, t = ((this.map.getBearing() - v.view.bearing) * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
    const b = bbox(points.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos] as Vec2));
    const el = this.map.getContainer(), p = this.pad();
    const mpp = Math.max((b[2] - b[0] + 6) / Math.max(80, el.clientWidth - p.left - p.right), (b[3] - b[1] + 6) / Math.max(80, el.clientHeight - p.top - p.bottom) * Math.cos((PITCH[s.view] * Math.PI) / 180));
    const zoom = Math.min(maxZoom, Math.log2(MPP0 / mpp));
    const [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    const cam = { pitch: PITCH[s.view], center: s.geo!.toLngLat([cx * cos + cy * sin, -cx * sin + cy * cos]), zoom, offset: [(p.left - p.right) / 2, (p.top - p.bottom) / 2] as [number, number] };
    this.map.easeTo({ ...cam, duration });
  }
  /** 整个会场 */
  overview(duration = 700): void {
    const s = get();
    this.fit(s.venue!.spaces.filter((x) => x.kind === 'hall').flatMap((x) => x.polygon), 18.8, duration);
  }
  /** 会场与步行可达的各个车站 */
  showAccess(): void {
    const s = get(), near = origins(s).filter((o) => o.paths.some((p) => p && p.seconds < 20 * 60)).flatMap((o) => o.paths.flatMap((p) => p?.segments.map((x) => x.from) ?? []));
    this.fit([...near, ...gates(s).map((g) => g.at)], 17);
  }
  /** 当前朝向：north 是正北在屏幕上的角度，off 是偏离配置图朝向的角度 */
  turn(): Turn {
    const b = this.map.getBearing();
    return { north: -b, off: Math.abs((((b - get().venue!.view.bearing) % 360) + 540) % 360 - 180) };
  }
  /** 转到正北朝上，或配置图的朝向 */
  face(north: boolean): void { this.map.easeTo({ bearing: north ? 0 : get().venue!.view.bearing, duration: 500 }); }
  focusSelection(sel: Selection): void {
    const s = get();
    if (sel.type === 'spot') return this.flyTo(sel.level, sel.at);
    if (sel.type === 'booth') { const r = s.index!.get(sel.code); if (r) this.flyTo(r.booth.level, r.at, r.booth.approx ? 17.4 : undefined); return; }
    if (sel.type === 'poi') { const p = allPois(s).find((x) => x.id === sel.id); if (p) this.flyTo(p.level, p.at, 17.6); return; }
    if (sel.type === 'info') { const x = infoSpots(s).find((y) => y.key === sel.key); if (x) this.flyTo(x.level, x.at, 17.4); return; }
    const e = s.entries.find((x) => x.id === sel.id), p = e && placeOf(s, e);
    if (p) this.flyTo(p.level, p.at, e.code && s.index!.get(e.code)?.booth.approx ? 17.4 : undefined);
  }
}
const dist2 = (a: Vec2, b: Vec2) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** 供面板调用的当前地图实例 */
let current: MapController | null = null;
export interface Turn { north: number; off: number }
/** 地图转动时通知指南针；不经过 store，免得每一帧重画整个界面 */
export const turnListeners = new Set<(t: Turn) => void>();
export const setMap = (m: MapController | null): void => { current = m; if (import.meta.env.DEV) Object.assign(globalThis, { __map: m }); };
export const mapRef = (): MapController | null => current;
