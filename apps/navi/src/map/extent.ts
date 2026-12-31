import type { Extent, Vec2 } from '@cmmap/core';

/** zoom 0 时每像素的米数（北纬 35.6°，512 px 瓦片） */
export const MPP0 = 63617;

export interface Screen {
  width: number; height: number;
  /** 被搜索栏、面板遮住的边 */
  pad: { top: number; right: number; bottom: number; left: number };
  /** 地图朝向减去场馆坐标系朝向，度 */
  turn: number;
  /** 俯仰角，度 */
  pitch: number;
}

/**
 * 把视野限制在可观察范围内。中心用场馆坐标表示。
 *
 * 缩到最小时整个圆正好放进屏幕；放大后，视野中心离圆周至少留屏幕短边的四分之一。
 * 有面板遮挡时以露出来的那块区域的中心为准，这样圆周附近的车站也能移到面板上方。
 */
export function clampView(e: Extent, s: Screen, at: Vec2, zoom: number): { at: Vec2; zoom: number } {
  const half = Math.min(s.width, s.height) / 2, tilt = Math.cos((s.pitch * Math.PI) / 180);
  // 立体视图同时能看到圆外远景，不需要缩得那么小
  const least = Math.log2((half * MPP0) / (e.radius * 1.03)) + (s.pitch > 20 ? 0.5 : 0);
  const z = Math.max(zoom, least), mpp = MPP0 / 2 ** z, span = half * mpp, fill = Math.min(1, span / e.radius);
  // 圆快占满屏幕时左右居中，避免一侧被切掉
  const sx = ((s.pad.left - s.pad.right) / 2) * mpp * (1 - fill), sy = (((s.pad.top - s.pad.bottom) / 2) * mpp) / Math.max(0.4, tilt);
  const t = (s.turn * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
  // 屏幕向右、向下 → 场馆坐标
  const ox = sx * cos - sy * sin, oy = -sx * sin - sy * cos;
  const dx = at[0] + ox - e.center[0], dy = at[1] + oy - e.center[1], d = Math.hypot(dx, dy), limit = Math.max(0, e.radius - span * (0.5 + 0.5 * fill));
  return d <= limit ? { at, zoom: z } : { at: [e.center[0] + (dx / d) * limit - ox, e.center[1] + (dy / d) * limit - oy], zoom: z };
}
