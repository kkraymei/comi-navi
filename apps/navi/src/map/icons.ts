import type { MapTheme } from './theme.ts';
import { getLang, type PoiKind } from '@cmmap/core';

/** 设施图标：沿用官方配置图的方形字块，直接用画布生成，不依赖图片资源 */
export const POI_STYLE: Record<PoiKind, { text: string; color: string; minzoom: number; rank: number }> = {
  station: { text: '駅', color: '#3b4a6b', minzoom: 13, rank: 0 },
  entrance: { text: '入', color: '#0a7d4f', minzoom: 14.5, rank: 1 },
  exit: { text: '出', color: '#0a7d4f', minzoom: 15.5, rank: 2 },
  aid: { text: '✚', color: '#c8202f', minzoom: 16, rank: 2 },
  info: { text: 'i', color: '#1f4fd1', minzoom: 16.8, rank: 3 },
  meet: { text: '★', color: '#8a3fc7', minzoom: 16.2, rank: 3 },
  shipping: { text: '送', color: '#8a5a12', minzoom: 16.8, rank: 5 },
  sales: { text: '販', color: '#1f4fd1', minzoom: 17, rank: 5 },
  escalator: { text: '⇅', color: '#4d5666', minzoom: 16.6, rank: 4 },
  stairs: { text: '階', color: '#4d5666', minzoom: 16.6, rank: 4 },
  elevator: { text: 'EV', color: '#4d5666', minzoom: 16.6, rank: 4 },
  toilet: { text: 'WC', color: '#2b3340', minzoom: 16.6, rank: 6 },
  'toilet-m': { text: '男', color: '#1d5fa8', minzoom: 17, rank: 6 },
  'toilet-f': { text: '女', color: '#b8336a', minzoom: 17, rank: 6 },
  store: { text: '店', color: '#0a7d4f', minzoom: 15.8, rank: 7 },
  atm: { text: '¥', color: '#0a7d4f', minzoom: 16.4, rank: 7 },
  parking: { text: 'P', color: '#1d5fa8', minzoom: 15.4, rank: 7 },
  bus: { text: 'BUS', color: '#5c6675', minzoom: 16.6, rank: 8 },
  food: { text: '食', color: '#a8590c', minzoom: 17, rank: 8 },
  locker: { text: 'ロ', color: '#5c6675', minzoom: 17, rank: 8 },
};
/** 英文界面的字块；字母和符号两种语言通用 */
const EN_TEXT: Partial<Record<PoiKind, string>> = { station: 'STN', entrance: 'IN', exit: 'OUT', shipping: 'SHIP', sales: 'SHOP', stairs: 'ST', 'toilet-m': 'M', 'toilet-f': 'W', store: 'CVS', food: 'FOOD', locker: 'BAG' };
/** 中国大陆场馆的字块；日本的场馆保留现场看得到的日文字 */
const CN_TEXT: Partial<Record<PoiKind, string>> = { station: '站', shipping: '寄', sales: '售', stairs: '梯', food: '食', locker: '存' };
export const POI_LABEL: Record<PoiKind, string> = {
  station: '车站', entrance: '入口', exit: '出口', aid: '救护室', info: '咨询・窗口', meet: '集合点', shipping: '快递发送', sales: '贩售', escalator: '扶梯', stairs: '楼梯', elevator: '电梯',
  toilet: '厕所', 'toilet-m': '男厕', 'toilet-f': '女厕', store: '便利店', atm: 'ATM', bus: '巴士站', parking: '停车场', food: '餐饮', locker: '寄存',
};

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, g: c.getContext('2d', { willReadFrequently: true })! }; };
const R = 3;

export function poiImage(kind: PoiKind, japan = true): ImageData {
  const { color } = POI_STYLE[kind], text = (getLang() === 'en' ? EN_TEXT[kind] : japan ? undefined : CN_TEXT[kind]) ?? POI_STYLE[kind].text;
  const w = text.length >= 4 ? 36 : text.length >= 3 ? 30 : 22, h = 22;
  const { g } = canvas((w + 4) * R, (h + 4) * R);
  g.scale(R, R); g.translate(2, 2);
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(-1.5, -1.5, w + 3, h + 3, 6.5); g.fill();
  g.fillStyle = color; g.beginPath(); g.roundRect(0, 0, w, h, 5); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${text.length >= 2 ? 11 : 14}px "Yu Gothic UI","Hiragino Sans","Noto Sans CJK JP",sans-serif`;
  g.fillText(text, w / 2, h / 2 + 1);
  return g.getImageData(0, 0, (w + 4) * R, (h + 4) * R);
}
/** 活动资料：圆形标记，与清单的水滴形、设施的方形字块区分开 */
export const INFO_PIN = { coser: '#b8336a', activity: '#7a3fb5', material: '#a8590c', place: '#4d5666' } as const;
const INFO_MARK: Record<keyof typeof INFO_PIN, string> = { coser: 'M5.500 9.500h2.700l1.300-2h5l1.300 2h2.700v8.500h-13zM12 11.200a2.400 2.400 0 1 0 0 4.800 2.400 2.400 0 0 0 0-4.800z', activity: 'M7.500 7h9v10.500h-9zM7.500 10.200h9M10 5.800v2.200M14 5.800v2.200', material: 'M6.500 9.500h11v8h-11zM6.500 12.300h11M12 9.500v8M12 9.500c-3.500 0-3.500-3.200-1.600-3.200 1.200 0 1.600 1.800 1.600 3.200 0-1.400.4-3.200 1.600-3.200 1.900 0 1.900 3.200-1.600 3.200', place: 'M7 17.500V10l5-3.500 5 3.500v7.500zM10.500 17.500v-4h3v4' };
export function infoImage(kind: keyof typeof INFO_PIN): ImageData {
  const { g } = canvas(28 * R, 28 * R);
  g.scale(R, R); g.translate(2, 2);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(12, 12, 13, 0, 7); g.fill();
  g.fillStyle = INFO_PIN[kind]; g.beginPath(); g.arc(12, 12, 11.300, 0, 7); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 1.500; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(new Path2D(INFO_MARK[kind]));
  return g.getImageData(0, 0, 28 * R, 28 * R);
}
/** 摊位标记：水滴形，尖端指向摊位 */
export function pinImage(color: string, done: boolean, dot = false): ImageData {
  const { g } = canvas(30 * R, 38 * R);
  g.scale(R, R);
  const path = () => { g.beginPath(); g.arc(15, 14, 11.5, Math.PI * 0.82, Math.PI * 0.18); g.lineTo(15, 35); g.closePath(); };
  g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = '#fff'; path(); g.stroke();
  g.fillStyle = color; path(); g.fill();
  if (done) { g.strokeStyle = '#fff'; g.lineWidth = 2.6; g.lineCap = 'round'; g.beginPath(); g.moveTo(10, 14.5); g.lineTo(13.8, 18); g.lineTo(20.4, 10.4); g.stroke(); }
  if (dot) { g.fillStyle = '#fff'; g.beginPath(); g.arc(15, 14, 4.2, 0, 7); g.fill(); }
  return g.getImageData(0, 0, 30 * R, 38 * R);
}
const toCanvas = (d: ImageData) => { const { c, g } = canvas(d.width, d.height); g.putImageData(d, 0, 0); return { c, g }; };
/** 完整外观里的用户标记，序号直接画进图里 */
export function pinBoard(color: string, done: boolean, label: string): HTMLCanvasElement {
  const { c, g } = toCanvas(pinImage(color, done));
  if (label) { g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 ${(label.length > 2 ? 10 : 13) * R}px system-ui,sans-serif`; g.fillText(label, 15 * R, 14.5 * R); }
  return c;
}
/** 完整外观里的馆名 */
export function labelBoard(text: string, t: MapTheme): HTMLCanvasElement {
  const font = `600 ${13 * R}px system-ui,"Yu Gothic UI","Hiragino Sans","Noto Sans CJK JP",sans-serif`, probe = canvas(1, 1).g;
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width) + 8 * R, h = 20 * R, { c, g } = canvas(w, h);
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.lineWidth = 3.5 * R; g.strokeStyle = t.halo; g.strokeText(text, w / 2, h / 2); g.fillStyle = t.text; g.fillText(text, w / 2, h / 2);
  return c;
}
export function arrowImage(color: string): ImageData {
  const { g } = canvas(12 * R, 12 * R);
  g.scale(R, R); g.strokeStyle = color; g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(4, 2.5); g.lineTo(8, 6); g.lineTo(4, 9.5); g.stroke();
  return g.getImageData(0, 0, 12 * R, 12 * R);
}
export const PIXEL_RATIO = R;
export function noEntryImage(): ImageData {
  const { g } = canvas(26 * R, 26 * R);
  g.scale(R, R);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(13, 13, 12.5, 0, 7); g.fill();
  g.fillStyle = '#d92d3a'; g.beginPath(); g.arc(13, 13, 11, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.fillRect(6.5, 10.8, 13, 4.4);
  return g.getImageData(0, 0, 26 * R, 26 * R);
}
/** 换层处的标牌：箭头 + 目标楼层 */
export function transferImage(up: boolean, name: string, t: Pick<MapTheme, 'route' | 'routeCase'>): ImageData {
  const w = 44, h = 24, tail = 6;
  const { g } = canvas((w + 6) * R, (h + tail + 6) * R);
  g.scale(R, R); g.translate(3, 3);
  const path = () => { g.beginPath(); g.roundRect(0, 0, w, h, 7); g.moveTo(w / 2 - 6, h); g.lineTo(w / 2, h + tail); g.lineTo(w / 2 + 6, h); };
  g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = t.routeCase; path(); g.stroke();
  g.fillStyle = t.route; path(); g.fill();
  g.strokeStyle = g.fillStyle = t.routeCase; g.lineWidth = 2.2; g.lineCap = 'round';
  g.beginPath(); g.moveTo(11, 6.5); g.lineTo(11, 17.5);
  if (up) { g.moveTo(6.8, 10.7); g.lineTo(11, 6.5); g.lineTo(15.2, 10.7); } else { g.moveTo(6.8, 13.3); g.lineTo(11, 17.5); g.lineTo(15.2, 13.3); }
  g.stroke();
  g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = '700 14px "Noto Sans SC","Yu Gothic UI",system-ui,sans-serif';
  g.fillText(name, 20, h / 2 + 1);
  return g.getImageData(0, 0, (w + 6) * R, (h + tail + 6) * R);
}
