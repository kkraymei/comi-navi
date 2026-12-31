import type { Page } from 'playwright-core';
import { tr } from '@cmmap/core';

/** 打开下拉菜单并点其中一项；文字按当前语言（tr）查找 */
export async function pick(p: Page, item: string, button = '更多操作', t: (zh: string) => string = tr): Promise<void> {
  await p.getByRole('button', { name: t(button), exact: true }).click();
  await p.locator('.menu button', { hasText: t(item) }).click();
}
/** 地图选项里某一项现在有没有打勾；看完收起菜单 */
export async function checked(p: Page, item: string): Promise<boolean> {
  await p.getByRole('button', { name: '地图选项', exact: true }).click();
  const on = (await p.locator('.menu button', { hasText: item }).getAttribute('aria-checked')) === 'true';
  await p.keyboard.press('Escape'); await p.locator('.menu').waitFor({ state: 'detached' });
  return on;
}
/** 视角：2D、3D、全馆 */
export const look = (p: Page, mode: '2D' | '3D' | '全馆'): Promise<void> => pick(p, mode === '全馆' ? '全馆立体外观' : mode === '2D' ? '平面（2D）' : '立体（3D）', '地图选项');
