import type { Priority } from '@cmmap/core';

export interface MapTheme {
  bg: string; /** 平面图里可观察范围以外 */ outside: string; outsideLine: string; land: string; water: string; park: string; plaza: string; parking: string; road: string; path: string; rail: string; building: string; buildingLine: string;
  hall: string; hallLine: string; corridor: string; corridorLine: string; closed: string; desk: string; deskLine: string; deskBlocked: string; wall: string; text: string; subtext: string; halo: string;
  corp: string; corpLine: string; route: string; routeRest: string; routeCase: string; me: string;
  /** 立体模型；ghost 是剖切面以上的不透明度 */
  scene: {
    building: string; wall: string; roof: string; metal: string; glass: string; column: string; deck: string; slab: string; structure: string; desk: string; cosplay: string; subway: string; line: string;
    edge: number; ghost: number; ghostEdge: number; shadow: number; priority: [string, string, string, string]; done: string;
  };
}
/** 优先级配色在明暗底图上都有足够对比，并以数字/形状作第二线索 */
export const PRIORITY_COLOR: Record<Priority, string> = { 1: '#d92d3a', 2: '#e8730c', 3: '#0a8a83', 4: '#6b7585' };
export const DONE_COLOR = '#9aa1ad';
const MARKS = { priority: [PRIORITY_COLOR[1], PRIORITY_COLOR[2], PRIORITY_COLOR[3], PRIORITY_COLOR[4]] as [string, string, string, string], done: DONE_COLOR };
/** 日间沿用官方配置图「白底黑墙、馆内浅青」的观感 */
export const LIGHT: MapTheme = {
  bg: '#c4dcec', outside: '#e2e5ea', outsideLine: '#a9b1be', land: '#f1f0ec', water: '#c4dcec', park: '#d9e8cd', plaza: '#e8e5dd', parking: '#e4e5ea', road: '#ffffff', path: '#e2dccd', rail: '#b9bac8', building: '#dcd9d2', buildingLine: '#c9c5bb',
  hall: '#ffffff', hallLine: '#2a2f3a', corridor: '#d8f1fa', corridorLine: '#8fc9de', closed: '#dcdde1', desk: '#eef1f5', deskLine: '#9aa3b2', deskBlocked: '#b9bec8', wall: '#2a2f3a', text: '#1b2029', subtext: '#4d5666', halo: '#ffffff',
  corp: '#fdeccb', corpLine: '#cf9a3a', route: '#1a56ff', routeRest: '#7ea0f5', routeCase: '#ffffff', me: '#1a56ff',
  scene: { building: '#e9e7e2', wall: '#f4f5f7', roof: '#dfe4ea', metal: '#cfd8e3', glass: '#a9cfe2', column: '#bcc4cf', deck: '#d9dce1', slab: '#c6ccd5', structure: '#8d95a3', desk: '#dfe5ee', cosplay: '#f7c6dc', subway: '#d9d9df', line: '#3b4657', edge: 0.32, ghost: 0.16, ghostEdge: 0.34, shadow: 0.13, ...MARKS },
};
export const DARK: MapTheme = {
  bg: '#0f1c28', outside: '#0a0b0e', outsideLine: '#4a5160', land: '#1a1d23', water: '#0f1c28', park: '#1d2a20', plaza: '#22252c', parking: '#20232b', road: '#2d313a', path: '#2b2c2d', rail: '#3d4050', building: '#262a32', buildingLine: '#353a45',
  hall: '#14171d', hallLine: '#a9b2c4', corridor: '#143440', corridorLine: '#2f6a7f', closed: '#24272e', desk: '#262c37', deskLine: '#566075', deskBlocked: '#3a3f4b', wall: '#8b94a7', text: '#e9edf5', subtext: '#a3adbf', halo: '#14171d',
  corp: '#40331a', corpLine: '#b98a35', route: '#6f9bff', routeRest: '#40599c', routeCase: '#0c0f15', me: '#6f9bff',
  scene: { building: '#30353f', wall: '#4b5363', roof: '#434b5a', metal: '#56627a', glass: '#3f7088', column: '#5a6374', deck: '#3a404c', slab: '#333944', structure: '#6c7587', desk: '#3a4352', cosplay: '#6b3a52', subway: '#292d36', line: '#c4cedf', edge: 0.3, ghost: 0.17, ghostEdge: 0.3, shadow: 0.34, ...MARKS },
};
export const FONT = ['Noto Sans CJK JP', 'Yu Gothic UI', 'Hiragino Sans', 'Microsoft YaHei', 'sans-serif'];
