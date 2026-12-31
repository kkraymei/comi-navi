import type { Vec2 } from '@cmmap/core';

export interface ControlPoint { page: Vec2; venue: Vec2 }

/** [a, b, c, d, e, f]：X = a·x + c·y + e，Y = b·x + d·y + f */
export type Affine = [number, number, number, number, number, number];

export const applyAffine = (m: Affine, p: Vec2): Vec2 => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

export function invertAffine(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) throw new Error('配准矩阵不可逆');
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/**
 * 由控制点求页面 → 场馆的变换。
 * 2 点：各轴独立缩放（假定图面与场馆轴平行）；≥3 点：最小二乘仿射。返回每点残差（米）。
 */
export function fitAffine(points: readonly ControlPoint[]): { matrix: Affine; residuals: number[]; rms: number } {
  if (points.length < 2) throw new Error('至少需要 2 个控制点');
  let matrix: Affine;
  if (points.length === 2) {
    const [p, q] = points as [ControlPoint, ControlPoint];
    const dx = q.page[0] - p.page[0], dy = q.page[1] - p.page[1];
    if (Math.abs(dx) < 1e-6 || Math.abs(dy) < 1e-6) throw new Error('两个控制点需在两个方向上都拉开距离');
    const sx = (q.venue[0] - p.venue[0]) / dx, sy = (q.venue[1] - p.venue[1]) / dy;
    matrix = [sx, 0, 0, sy, p.venue[0] - sx * p.page[0], p.venue[1] - sy * p.page[1]];
  } else {
    // 去中心化后解 2×2 正规方程，数值更稳
    const n = points.length;
    const m = [0, 0, 0, 0] as number[];
    for (const c of points) { m[0]! += c.page[0] / n; m[1]! += c.page[1] / n; m[2]! += c.venue[0] / n; m[3]! += c.venue[1] / n; }
    let xx = 0, xy = 0, yy = 0, xX = 0, yX = 0, xY = 0, yY = 0;
    for (const c of points) {
      const x = c.page[0] - m[0]!, y = c.page[1] - m[1]!, X = c.venue[0] - m[2]!, Y = c.venue[1] - m[3]!;
      xx += x * x; xy += x * y; yy += y * y; xX += x * X; yX += y * X; xY += x * Y; yY += y * Y;
    }
    const det = xx * yy - xy * xy;
    if (Math.abs(det) < 1e-9) throw new Error('控制点共线，无法求解');
    const a = (xX * yy - yX * xy) / det, c = (yX * xx - xX * xy) / det;
    const b = (xY * yy - yY * xy) / det, d = (yY * xx - xY * xy) / det;
    matrix = [a, b, c, d, m[2]! - a * m[0]! - c * m[1]!, m[3]! - b * m[0]! - d * m[1]!];
  }
  const residuals = points.map((c) => { const q = applyAffine(matrix, c.page); return Math.hypot(q[0] - c.venue[0], q[1] - c.venue[1]); });
  return { matrix, residuals, rms: Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length) };
}
