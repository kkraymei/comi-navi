import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { getLang } from '@cmmap/core';
import { FONT, type MapTheme } from './theme.ts';

const EMPTY = { type: 'FeatureCollection' as const, features: [] };
export const SOURCES = ['base', 'lines', 'names', 'veil', 'outside', 'spaces', 'spaceNames', 'structures', 'zones', 'desks', 'deskNums', 'deskMids', 'corp', 'corpNums', 'blockLabels', 'pois', 'access', 'accessPois',
  'marks', 'infoPins', 'pins', 'route', 'transfers', 'me', 'selected', 'blocks'] as const;

/** 以米为单位的线宽：z=16 时 1 m ≈ 1.03 px（北纬 35.6°，512 px 瓦片） */
const meters = (w: ExpressionSpecification | number): ExpressionSpecification => ['interpolate', ['exponential', 2], ['zoom'], 13, ['*', w, 0.1288], 22, ['*', w, 65.9]] as ExpressionSpecification;
export const levelIs = (level: string): ExpressionSpecification => ['==', ['get', 'level'], level];

/** 只在平面图里显示：立体视图由 scene.ts 画出同样的内容 */
export const PLAN = new Set<string>();
/** 完整外观里也显示；其余图层属于单层视图 */
export const ALWAYS = new Set<string>();
/** 按所选楼层过滤 */
export const LEVELED = new Set<string>();
/** 立体模型插在这个图层下面：路线、文字、标记始终压在模型上 */
export const ABOVE_SCENE = 'access-case';

/** 英文馆名较长，缩小时字号减小，相邻的馆名才放得下 */
const HALL_TEXT = (): number => (getLang() === 'en' ? 9.5 : 13);
export function buildStyle(t: MapTheme, dark: boolean): StyleSpecification {
  const layers: LayerSpecification[] = [];
  type Opt = { leveled?: boolean; plan?: boolean; always?: boolean };
  const add = (l: LayerSpecification, o: Opt = {}) => {
    layers.push(l);
    if (o.leveled) LEVELED.add(l.id);
    if (o.plan) PLAN.add(l.id);
    if (o.always) ALWAYS.add(l.id);
  };
  const plan: Opt = { plan: true }, floor: Opt = { plan: true, leveled: true };
  const text = (size: ExpressionSpecification | number, field: ExpressionSpecification | string = ['get', 'text']) => ({ 'text-field': field, 'text-font': FONT, 'text-size': size, 'text-padding': 1 }) as const;
  const ink = { 'text-color': t.text, 'text-halo-color': t.halo, 'text-halo-width': 1.4 } as const;

  add({ id: 'bg', type: 'background', paint: { 'background-color': t.bg } }, { always: true });
  for (const [kind, color] of [['land', t.land], ['water', t.water], ['park', t.park], ['parking', t.parking], ['plaza', t.plaza]] as const)
    add({ id: `base-${kind}`, type: 'fill', source: 'base', filter: ['==', ['get', 'kind'], kind], paint: { 'fill-color': color } }, plan);
  for (const [kind, color] of [['path', t.path], ['road', t.road], ['rail', t.rail]] as const)
    add({ id: `line-${kind}`, type: 'line', source: 'lines', filter: ['all', ['==', ['get', 'kind'], kind], ['!', ['get', 'underground']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': meters(['get', 'width']) } }, plan);
  add({ id: 'line-subway', type: 'line', source: 'lines', filter: ['get', 'underground'], paint: { 'line-color': t.rail, 'line-width': meters(4), 'line-dasharray': [2.5, 2], 'line-opacity': 0.7 } }, plan);
  add({ id: 'building', type: 'fill', source: 'base', filter: ['==', ['get', 'kind'], 'building'], paint: { 'fill-color': t.building, 'fill-outline-color': t.buildingLine } }, plan);
  add({ id: 'veil', type: 'fill', source: 'veil', paint: { 'fill-color': t.land, 'fill-opacity': 0 } }, plan);
  add({ id: 'outside', type: 'fill', source: 'outside', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': t.outside, 'fill-antialias': false } }, plan);
  add({ id: 'outside-line', type: 'line', source: 'outside', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': t.outsideLine, 'line-width': 1.5 } }, plan);
  add({ id: 'names', type: 'symbol', source: 'names', minzoom: 15.6, layout: { ...text(11), 'text-max-width': 8 }, paint: { 'text-color': t.subtext, 'text-halo-color': t.halo, 'text-halo-width': 1.2 } }, { always: true });

  // 场馆
  add({ id: 'spaces', type: 'fill', source: 'spaces', paint: { 'fill-color': ['match', ['get', 'kind'], 'hall', t.hall, 'closed', t.closed, t.corridor] } }, floor);
  add({ id: 'spaces-line', type: 'line', source: 'spaces', paint: { 'line-color': ['match', ['get', 'kind'], 'hall', t.hallLine, 'closed', t.deskLine, t.corridorLine], 'line-width': ['interpolate', ['linear'], ['zoom'], 15, ['match', ['get', 'kind'], 'hall', 1.2, 0.8], 19, ['match', ['get', 'kind'], 'hall', 3, 1.4]] } }, floor);
  add({ id: 'zones', type: 'fill', source: 'zones', paint: { 'fill-color': ['match', ['get', 'kind'], 'closed', t.closed, 'other', t.corridorLine, '#f7c6dc'], 'fill-opacity': ['match', ['get', 'kind'], 'other', 0.28, 0.55] } }, floor);
  add({ id: 'structures', type: 'fill', source: 'structures', minzoom: 15.5, paint: { 'fill-color': t.wall } }, floor);
  add({ id: 'desks', type: 'fill', source: 'desks', minzoom: 15.4, paint: { 'fill-color': ['case', ['get', 'blocked'], t.deskBlocked, t.desk] } }, floor);
  add({ id: 'desks-line', type: 'line', source: 'desks', minzoom: 16.4, paint: { 'line-color': t.deskLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 16.4, 0.25, 19, 0.9] } }, floor);
  add({ id: 'desks-mid', type: 'line', source: 'deskMids', minzoom: 19.3, paint: { 'line-color': t.deskLine, 'line-width': 0.6, 'line-dasharray': [2, 2] } }, floor);
  add({ id: 'corp', type: 'fill', source: 'corp', paint: { 'fill-color': t.corp } }, floor);
  add({ id: 'corp-line', type: 'line', source: 'corp', paint: { 'line-color': t.corpLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.5, 19, 1.4] } }, floor);
  add({ id: 'marks', type: 'fill', source: 'marks', minzoom: 15.4, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'done'], 0.45, 0.9] } }, floor);

  const line = { 'line-cap': 'round', 'line-join': 'round' } as const;
  // 入场路线：没有打开时数据源是空的。暗色底图上把颜色调亮
  const hue = (dark ? ['interpolate', ['linear'], 0.45, 0, ['to-color', ['get', 'color']], 1, '#ffffff'] : ['to-color', ['get', 'color']]) as ExpressionSpecification;
  const wide = (k: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 13, 2.2 * k, 18, 5.5 * k];
  const offset = ['interpolate', ['linear'], ['zoom'], 13, ['*', ['get', 'side'], 1.3], 18, ['*', ['get', 'side'], 3.4]] as ExpressionSpecification;
  add({ id: 'access-case', type: 'line', source: 'access', layout: line, paint: { 'line-color': t.halo, 'line-width': wide(1.8), 'line-offset': offset, 'line-opacity': 0.9 } }, { always: true });
  add({ id: 'access', type: 'line', source: 'access', layout: line, paint: { 'line-color': hue, 'line-width': wide(1), 'line-offset': offset } }, { always: true });

  // 路线
  add({ id: 'route-case', type: 'line', source: 'route', layout: line, paint: { 'line-color': t.routeCase, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 5, 19, 13] } }, { leveled: true });
  add({ id: 'route-rest', type: 'line', source: 'route', layout: line, filter: ['!', ['get', 'active']], paint: { 'line-color': t.routeRest, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 19, 5] } }, { leveled: true });
  add({ id: 'route', type: 'line', source: 'route', layout: line, filter: ['get', 'active'], paint: { 'line-color': t.route, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 19, 8] } }, { leveled: true });
  add({ id: 'route-arrow', type: 'symbol', source: 'route', minzoom: 15.5, filter: ['get', 'active'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'arrow', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 15.5, 0.6, 19, 1] } }, { leveled: true });

  // 文字
  add({ id: 'corp-num', type: 'symbol', source: 'corpNums', minzoom: 17, layout: { ...text(['interpolate', ['linear'], ['zoom'], 17, ['min', 12, ['max', 7, ['*', ['get', 'size'], 1.2]]], 20, ['min', 20, ['max', 10, ['*', ['get', 'size'], 5]]]]), 'symbol-sort-key': ['-', 0, ['get', 'size']] }, paint: ink }, { leveled: true });
  add({ id: 'desk-num', type: 'symbol', source: 'deskNums', minzoom: 18.5, filter: ['!', ['has', 'tight']], layout: { ...text(['interpolate', ['linear'], ['zoom'], 18.5, 7.5, 21, 18]), 'text-allow-overlap': true, 'text-padding': 0 }, paint: { 'text-color': t.subtext } }, { leveled: true });
  // 桌子比编号还窄时，缩小看只标 10、20、30…，放大后逐渐补齐
  add({ id: 'desk-num-tight', type: 'symbol', source: 'deskNums', minzoom: 18.5, filter: ['has', 'tight'], layout: { ...text(['interpolate', ['linear'], ['zoom'], 18.5, 8, 20.5, 9, 22, 17]), 'symbol-sort-key': ['get', 'rank'], 'text-padding': 0 }, paint: { 'text-color': t.subtext } }, { leveled: true });
  add({ id: 'block-label', type: 'symbol', source: 'blockLabels', minzoom: 16.2, layout: { ...text(['interpolate', ['linear'], ['zoom'], 16.2, 10, 19, 22]) }, paint: { ...ink, 'text-halo-width': 2 } }, { leveled: true });
  add({ id: 'zone-name', type: 'symbol', source: 'zones', minzoom: 16, filter: ['==', ['get', 'kind'], 'other'], layout: { ...text(['interpolate', ['linear'], ['zoom'], 16, 11, 19, 20]) }, paint: { ...ink, 'text-halo-width': 2 } }, { leveled: true });
  add({ id: 'space-name', type: 'symbol', source: 'spaceNames', maxzoom: 18.2, layout: { ...text(['interpolate', ['linear'], ['zoom'], 14.5, ['match', ['get', 'kind'], 'hall', HALL_TEXT(), 9], 17.5, ['match', ['get', 'kind'], 'hall', 24, 13]], ['case', ['==', ['get', 'sub'], ''], ['get', 'text'], ['format', ['get', 'text'], {}, '\n', {}, ['get', 'sub'], { 'font-scale': 0.55 }]]), 'symbol-sort-key': ['match', ['get', 'kind'], 'hall', 0, 1] }, paint: { ...ink, 'text-halo-width': 2, 'text-opacity': ['interpolate', ['linear'], ['zoom'], 17, 1, 18, 0.25] } }, { leveled: true });
  add({ id: 'pois', type: 'symbol', source: 'pois', filter: ['>=', ['zoom'], ['get', 'minzoom']], layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.72, 19, 1], 'symbol-sort-key': ['get', 'rank'], 'icon-padding': 0, 'text-field': ['step', ['zoom'], ['case', ['<=', ['get', 'rank'], 1], ['get', 'text'], ''], 18.4, ['get', 'text']], 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 }, paint: ink }, { leveled: true });
  add({ id: 'access-label', type: 'symbol', source: 'access', minzoom: 14, layout: { ...text(['interpolate', ['linear'], ['zoom'], 14, 10.5, 17, 12.5]), 'symbol-placement': 'line', 'symbol-spacing': 280 }, paint: { 'text-color': hue, 'text-halo-color': t.halo, 'text-halo-width': 2 } }, { always: true });
  add({ id: 'access-pois', type: 'symbol', source: 'accessPois', filter: ['>=', ['zoom'], ['get', 'minzoom']], layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.62, 19, 1], 'symbol-sort-key': ['get', 'rank'], 'icon-padding': 0, 'text-field': ['step', ['zoom'], ['case', ['<=', ['get', 'rank'], 1], ['get', 'text'], ''], 15, ['case', ['==', ['get', 'sub'], ''], ['get', 'text'], ['format', ['get', 'text'], {}, '\n', {}, ['get', 'sub'], { 'font-scale': 0.9 }]]], 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 10 }, paint: ink }, { always: true });
  add({ id: 'blocks', type: 'symbol', source: 'blocks', layout: { 'icon-image': 'no-entry', 'icon-allow-overlap': true } }, { leveled: true });
  add({ id: 'transfers', type: 'symbol', source: 'transfers', layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-offset': [0, -8], 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 14.5, 0.7, 18, 1] } }, { leveled: true });
  add({ id: 'info-pins', type: 'symbol', source: 'infoPins', layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.62, 18, 0.95], 'icon-padding': 0, 'symbol-sort-key': ['get', 'rank'], 'text-field': ['step', ['zoom'], ['case', ['==', ['get', 'code'], ''], ['get', 'text'], ''], 18, ['get', 'text']], 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 11 }, paint: ink }, { leveled: true });
  add({ id: 'pins', type: 'symbol', source: 'pins', layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.62, 18, 1], 'symbol-sort-key': ['-', 0, ['get', 'rank']], 'text-field': ['get', 'text'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9, 18, 13], 'text-offset': ['interpolate', ['linear'], ['zoom'], 14, ['literal', [0, -1.65]], 18, ['literal', [0, -1.85]]], 'text-allow-overlap': true }, paint: { 'text-color': '#ffffff' } }, { leveled: true });
  add({ id: 'selected-fill', type: 'fill', source: 'selected', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': t.route, 'fill-opacity': 0.24 } }, { leveled: true });
  add({ id: 'selected', type: 'line', source: 'selected', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': t.route, 'line-width': ['interpolate', ['linear'], ['zoom'], 17, 1.6, 20, 3] } }, { leveled: true });
  add({ id: 'selected-point', type: 'circle', source: 'selected', filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'pin']]], paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': t.route, 'circle-stroke-width': 3 } }, { leveled: true });
  add({ id: 'selected-pin', type: 'symbol', source: 'selected', filter: ['has', 'pin'], layout: { 'icon-image': 'pin-here', 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, { leveled: true });
  add({ id: 'me-acc', type: 'circle', source: 'me', paint: { 'circle-color': t.me, 'circle-opacity': 0.14, 'circle-radius': meters(['*', 1, ['get', 'accuracy']]), 'circle-pitch-alignment': 'map' } }, { leveled: true });
  add({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 8, 'circle-color': t.me, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } }, { leveled: true });

  return { version: 8, sources: Object.fromEntries(SOURCES.map((s) => [s, { type: 'geojson', data: EMPTY, ...(s === 'desks' || s === 'corp' ? { tolerance: 0.1 } : {}), maxzoom: 18 }])) as StyleSpecification['sources'], layers };
}
