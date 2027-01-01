/**
 * 端到端验收：用本机 Edge（或 Chrome）运行生产构建，逐项走完主要流程。
 *   npm run build && npm run e2e            全部
 *   node tools/e2e.ts --only navi           只测导航 App（touch 手势、菜单与大字号，info 活动资料与 Coser，halls 编号只标到馆的展会，pdf 由 PDF 生成地图，editor 编辑器，blank 从空白工程重建）
 *   加 --shots <目录> 保存截图；加 --slow 4 把 CPU 降速 4 倍，用来找只在慢电脑上出现的问题
 */
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { checked, look, pick } from './menu.ts';
import { samplePicture } from './sample-picture.ts';
import { ROOT } from './paths.ts';
import { serve } from './serve.ts';

const argv = process.argv.slice(2);
const opt = (k: string) => { const i = argv.indexOf(k); return i < 0 ? undefined : argv[i + 1]; };
const only = opt('--only'), shots = opt('--shots'), slow = Number(opt('--slow') ?? 1);
if (shots) fs.mkdirSync(shots, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cmmap-e2e-'));

let passed = 0;
const failures: string[] = [];
function assert(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
async function until(f: () => Promise<unknown>, message: string, ms = 8000): Promise<void> {
  ms *= slow;
  const end = Date.now() + ms;
  while (!(await f().catch(() => false))) { if (Date.now() > end) throw new Error(message); await new Promise((r) => setTimeout(r, 60)); }
}

interface Suite { name: string; page: Page; errors: string[] }
async function step(s: Suite, name: string, f: () => Promise<void>): Promise<void> {
  const t = performance.now();
  s.errors.length = 0;
  try {
    await f();
    assert(!s.errors.length, `控制台报错：${s.errors.join(' | ')}`);
    passed++;
    console.log(`  ✓ [${s.name}] ${name}  ${Math.round(performance.now() - t)} ms`);
  } catch (e) {
    failures.push(`[${s.name}] ${name}`);
    console.log(`  ✗ [${s.name}] ${name}\n      ${(e instanceof Error ? e.message : String(e)).split('\n').slice(0, 6).join('\n      ')}`);
    await s.page.screenshot({ path: path.join(shots ?? tmp, `fail-${s.name}-${failures.length}.png`) }).catch(() => undefined);
  }
}
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(700); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };

function watch(page: Page, errors: string[]): void {
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
}
const throttle = async (page: Page): Promise<void> => { if (slow > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow }); };
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', timezoneId: 'Asia/Tokyo' };

// ───────────────────────── 导航 App ─────────────────────────

async function navi(browser: Browser): Promise<void> {
  // 用副本，便于模拟新版本部署
  const dist = path.join(tmp, 'navi');
  fs.cpSync(path.join(ROOT, 'apps/navi/dist'), dist, { recursive: true });
  const port = 4190, url = `http://localhost:${port}/`;
  let server: http.Server | null = await serve(dist, port);
  const open = async (extra: Parameters<Browser['newContext']>[0] = {}): Promise<{ ctx: BrowserContext; s: Suite }> => {
    const ctx = await browser.newContext({ ...MOBILE, permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], ...extra });
    // 固定在开展首日早上，结果不随运行日期变化
    await ctx.clock.setFixedTime(new Date('2027-05-01T09:50:00+09:00'));
    // 除测试专门模拟的地址外，任何对外请求都算失败
    await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
    // 单步很快；失败时尽早报告，不等 Playwright 默认的 30 秒
    ctx.setDefaultTimeout(6000 * slow);
    const page = await ctx.newPage(), errors: string[] = [];
    watch(page, errors); await throttle(page);
    return { ctx, s: { name: 'navi', page, errors } };
  };
  const { ctx, s } = await open();
  const p = s.page;
  const tab = (n: string) => p.locator('.tabs button', { hasText: n }).click();
  const toast = (re: RegExp) => until(async () => re.test(await p.locator('.toasts').innerText()), `没有出现提示 ${re}`);
  const ready = () => p.locator('.locate-btn').waitFor({ timeout: 20_000 });
  const modal = p.getByRole('dialog');
  const list = () => p.locator('.sheet').innerText();

  await step(s, '首次打开并建立离线缓存', async () => {
    await p.goto(url); await ready();
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await until(() => p.evaluate(async () => (await caches.keys()).length === 1), '没有建立缓存');
    await shot(p, 'map');
  });
  await step(s, '离线缓存不接管同一网站的其它页面', async () => {
    const other = await p.context().newPage(), r = await other.goto(new URL('editor/', p.url()).href);
    assert(r?.status() === 404, `/editor/ 返回了 ${r?.status()}`);
    await other.close();
  });
  await step(s, '服务器关闭后仍能打开、搜索、规划', async () => {
    const keep = server!; server = null;
    keep.closeAllConnections(); await new Promise((r) => keep.close(r));
    await p.reload(); await ready();
    await p.locator('#search').fill('東シ45b');
    await p.locator('.hits button').first().click();
    await p.locator('.sheet.card').getByText('東シ-45b').first().waitFor();
    await shot(p, 'booth');
    await p.getByRole('button', { name: '关闭' }).click();
  });
  await step(s, '各种编号写法都能搜到同一摊位', async () => {
    for (const q of ['东シ45b', 'シ45b', '東シ－４５ｂ', '東1ホール シ-45b', 'ｼ45b']) {
      await p.locator('#search').fill(q);
      await until(async () => /東シ-45b/.test(await p.locator('.hits').innerText()), `搜不到 ${q}`, 2000);
    }
    await p.locator('#search').fill('');
    await p.locator('#search').blur();
  });
  await step(s, '不用日语输入法：罗马字搜索、假名表选号', async () => {
    for (const [q, want] of [['shi45b', '東シ-45b'], ['west nu 03a', '西ぬ-03a']] as const) {
      await p.locator('#search').fill(q);
      await until(async () => (await p.locator('.hits').innerText()).includes(want), `搜不到 ${q}`, 2000);
    }
    await p.locator('#search').fill('');
    await p.locator('.search .kana-btn').click();
    await shot(p, 'kana');
    await modal.getByRole('radio', { name: '西馆' }).click();
    await modal.getByRole('button', { name: 'ぬ nu' }).click();
    assert(await modal.getByRole('button', { name: '9', exact: true }).isDisabled(), '不存在的数字没有禁用');
    for (const d of ['0', '3']) await modal.getByRole('button', { name: d, exact: true }).click();
    await modal.getByRole('radio', { name: 'a', exact: true }).click();
    await modal.getByRole('button', { name: '在地图上查看' }).click();
    await p.locator('.sheet.card').getByRole('heading', { name: '西ぬ-03a' }).waitFor();
    await p.getByRole('button', { name: '关闭' }).click();
    await p.locator('#search').fill(''); await p.locator('#search').blur();
  });
  await step(s, '切换英文：立即生效、重新载入后保留、可切回', async () => {
    await tab('更多');
    await p.getByRole('radio', { name: 'English' }).click();
    await p.getByRole('heading', { name: 'More', exact: true }).waitFor();
    assert((await p.evaluate(() => document.documentElement.lang)) === 'en', 'lang 属性没有更新');
    await shot(p, 'more-en');
    await p.reload(); await ready();
    await p.locator('#search').fill('station');
    await until(async () => /Kokusai-Tenjijo/.test(await p.locator('.hits').innerText()), '英文搜不到车站');
    await p.locator('#search').fill('east shi 45b'); await p.locator('.hits button').first().click(); await shot(p, 'english');
    await p.locator('#search').fill(''); await p.locator('#search').blur();
    await p.locator('.tabs button', { hasText: 'More' }).click();
    await p.getByRole('radio', { name: '中文' }).click();
    await p.getByRole('heading', { name: '更多' }).waitFor();
    await tab('地图');
  });
  await step(s, '批量导入：识别、修正建议、写入清单', async () => {
    await tab('清单');
    await pick(p, '批量导入');
    await p.locator('#import-text').fill('1日目\n東シ45b 青空工房 ¥1500 ★★★ #新刊\n東ト20 夜行书店 ★★ 13:00前\n西ぬ03a 远山社 ¥800\n南c12 小径\n企業1111 立牌\n東A-18a 七号馆\n東め03a 写错的');
    await until(async () => /识别 7 条，1 条需要处理/.test(await modal.innerText()), '识别数量不对');
    await shot(p, 'import');
    await modal.getByRole('button', { name: /^导入 6$/ }).click();
    await toast(/已导入 6 个摊位/);
    const t = await list();
    for (const c of ['東シ-45b', '西ぬ-03a', '企業-1111', '東A-18a']) assert(t.includes(c), `清单里没有 ${c}`);
    await shot(p, 'list');
  });
  await step(s, '编辑摊位：商品、图片、截止时间，重新载入后仍在', async () => {
    await p.locator('.sheet').getByText('青空工房').click();
    await p.getByRole('button', { name: '编辑' }).click();
    // 取消选图不应关掉编辑框
    await modal.locator('input[type=file]').dispatchEvent('cancel', { bubbles: true });
    await modal.getByRole('button', { name: '添加商品' }).click();
    await modal.getByLabel('商品 1 名称').fill('新刊');
    await modal.getByLabel('商品 1 单价').fill('1000');
    const png = await p.evaluate(async () => { const c = new OffscreenCanvas(2400, 1200), g = c.getContext('2d')!; g.fillStyle = '#c33'; g.fillRect(0, 0, 2400, 1200); return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())]; });
    await modal.locator('input[type=file]').setInputFiles({ name: 'menu.png', mimeType: 'image/png', buffer: Buffer.from(png) });
    await modal.locator('.thumb img').waitFor();
    await shot(p, 'edit');
    await modal.getByRole('button', { name: '保存' }).click();
    await modal.waitFor({ state: 'detached' });
    // 弹窗关闭后会撤掉它加的历史记录；等它完成再刷新，否则两次导航互相取消
    await until(() => p.evaluate(() => !history.state?.modal), '历史记录没有复原');
    await p.reload(); await ready();
    await tab('清单');
    await p.locator('.sheet').getByText('青空工房').click();
    await p.locator('.sheet.card .thumb img').first().waitFor();
    const size = await p.evaluate(() => new Promise<number[]>((ok, no) => { const r = indexedDB.open('cominavi'); r.onerror = no; r.onsuccess = () => { const q = r.result.transaction('images').objectStore('images').getAll(); q.onsuccess = () => { r.result.close(); ok([q.result.length, q.result[0].width, q.result[0].height]); }; }; }));
    assert(size.join() === '1,1600,800', `图片没有按 1600 px 压缩：${size}`);
    await p.getByRole('button', { name: '关闭' }).click();
  });
  await step(s, '误关编辑框可以接着编辑，提示显示在弹窗之上', async () => {
    await tab('清单');
    await p.locator('.sheet').getByRole('button', { name: '添加', exact: true }).click();
    await modal.getByRole('button', { name: '保存' }).click();
    await modal.locator('.toast', { hasText: '请填写摊位编号' }).waitFor();
    const hit = await modal.locator('.toast').evaluate((el: HTMLElement) => {
      const r = el.getBoundingClientRect(), top = () => el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      const click = top();
      // 文字提示平时不接收点击；量显示层级时临时恢复
      el.style.pointerEvents = 'auto'; const shown = top(); el.style.pointerEvents = '';
      return { click, shown };
    });
    assert(hit.shown, '提示被弹窗挡住'); assert(!hit.click, '文字提示拦截了下面按钮的点击');
    await modal.getByLabel('名称', { exact: true }).fill('写到一半');
    await p.waitForTimeout(60);
    await p.goBack().catch(() => undefined); await modal.waitFor({ state: 'detached' });
    await p.locator('.toasts').getByRole('button', { name: '继续编辑' }).click();
    assert((await modal.getByLabel('名称', { exact: true }).inputValue()) === '写到一半', '没有恢复未保存的内容');
    await modal.getByRole('button', { name: '取消' }).click();
    await tab('地图');
  });
  await step(s, '返回键关闭弹窗，不离开页面', async () => {
    const at = p.url();
    for (let i = 0; i < 2; i++) {
      await p.locator('.locate-btn').click(); await modal.waitFor();
      await p.waitForTimeout(60);
      await p.goBack().catch(() => undefined); await modal.waitFor({ state: 'detached' });
    }
    assert(p.url() === at && (await p.locator('.locate-btn').isVisible()), '返回键离开了页面');
  });
  await step(s, '入场路线叠加层：打开、停车场卡片、重新载入后保留、关闭', async () => {
    const toggle = { click: () => pick(p, '入场路线与停车场', '地图选项') }, on = () => checked(p, '入场路线与停车场');
    await tab('地图');
    assert(!(await on()), '叠加层应当默认关闭');
    await toggle.click();
    await until(on, '叠加层没有打开');
    await p.getByRole('button', { name: '看全部', exact: true }).click();
    await shot(p, 'access-map');
    await p.reload(); await ready(); await tab('地图');
    assert(await on(), '重新载入后没有保留');
    await p.locator('#search').fill('青海北'); await p.locator('.hits button').first().click();
    const card = p.locator('.sheet.card');
    await card.getByText('主办方谢绝驾车').waitFor();
    assert(/停车场.*366 个车位/.test(await card.innerText()), '停车场卡片没有车位数');
    await shot(p, 'parking');
    await card.getByRole('button', { name: '关闭', exact: true }).click();
    await toggle.click();
    await until(async () => !(await on()), '叠加层没有关闭');
    await p.locator('#search').fill(''); await p.locator('#search').blur();
  });
  await step(s, '从车站走到会场入口：选入口与车站、重新载入后继续、到达', async () => {
    await tab('路线');
    await p.getByRole('button', { name: '从车站到会场入口' }).click();
    await shot(p, 'access');
    assert(/官方推荐/.test(await modal.getByRole('button', { name: /国际展示场站/ }).first().innerText()), '没有标出推荐车站');
    await modal.getByRole('radio', { name: '东入口' }).click();
    await modal.getByText('午后入场不能走这里').waitFor();
    await modal.getByRole('button', { name: /国际展示场站/ }).first().click();
    const nav = p.locator('.nav-view');
    await nav.getByRole('heading', { name: '东入口' }).waitFor();
    await until(async () => /从 临海线 国际展示场站 出发/.test(await nav.innerText()) && /9\d\d 米/.test(await nav.innerText()), '路线不是从车站算起');
    await shot(p, 'access-nav');
    await p.reload(); await ready(); await tab('路线');
    await until(async () => /从 临海线 国际展示场站 出发/.test(await nav.innerText()), '重新载入后没有恢复');
    await nav.getByRole('button', { name: '已到达' }).click();
    await nav.waitFor({ state: 'detached' });
    await until(async () => /东入口/.test(await p.locator('.locate-btn').innerText()), '到达后没有把位置移到入口');
    // 站牌卡片上也能直接出发
    await tab('地图');
    await p.locator('#search').fill('東京ビッグサイト駅'); await p.locator('.hits button').first().click();
    await p.locator('.gates button', { hasText: '西南入口' }).click();
    await nav.getByRole('heading', { name: '西南入口' }).waitFor();
    await p.getByRole('button', { name: '结束导航' }).click();
    // 看着别的楼层时点定位会先回到所在楼层，这里先切回去
    await tab('地图'); await p.getByRole('radio', { name: '1F' }).first().click();
    await p.locator('#search').fill(''); await p.locator('#search').blur();
  });
  await step(s, '编号校准与地标定位', async () => {
    await p.locator('.locate-btn').click();
    await p.locator('#locate-text').fill('東コ-12 ケ05');
    await until(async () => /误差约/.test(await modal.innerText()), '相邻两列的编号被判为矛盾');
    await p.locator('#locate-text').fill('東コ-12 西ぬ03');
    await until(async () => /相距很远/.test(await modal.innerText()), '矛盾的编号没有提示');
    await modal.getByLabel('或选一个地标').selectOption({ index: 1 });
    await modal.waitFor({ state: 'detached' });
  });
  await step(s, '路线规划：全部安排，遵守截止时间', async () => {
    await tab('路线');
    await p.locator('.sheet .btn.primary').first().click();
    await until(async () => /6 站/.test(await list()), '没有排出 6 站');
    const t = await list();
    assert(t.includes('夜行书店'), '路线里没有带截止时间的摊位');
    await shot(p, 'plan');
  });
  await step(s, '导航：文字指引、标记已购后自动前往下一站', async () => {
    await p.locator('.sheet').getByRole('button', { name: /开始导航|开始/ }).first().click();
    await p.locator('.sheet').getByRole('button', { name: '已购' }).waitFor();
    const first = await p.locator('.sheet').innerText();
    await shot(p, 'navigate');
    await p.locator('.sheet').getByRole('button', { name: '已购' }).click();
    await until(async () => { const t = await list(); return t !== first && /已购/.test(t); }, '没有前往下一站');
    await p.reload(); await ready(); await tab('路线');
    await until(async () => /已购/.test(await list()), '重新载入后导航没有恢复');
    await p.getByRole('button', { name: '结束导航' }).click();
  });
  await step(s, '楼层与 2D / 3D / 全馆切换', async () => {
    await tab('地图');
    for (const n of ['3D', '全馆', '2D'] as const) { await look(p, n); await p.waitForTimeout(350); if (n !== '2D') await shot(p, n === '3D' ? 'map-3d' : 'map-stack'); }
    for (const n of ['4F', '2F', '1F']) { await p.getByRole('radio', { name: n }).click(); await p.waitForTimeout(350); }
    assert(await p.evaluate(() => { const c = document.querySelector('canvas'); return !!c && c.width > 0; }), '地图画布丢失');
  });
  await step(s, '可观察范围是圆：缩到最小、拖到边缘都离不开，圆外不能放点', async () => {
    await tab('地图'); await look(p, '2D'); await p.waitForTimeout(600);
    const map = p.locator('.map canvas'), box = (await map.boundingBox())!, mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await p.mouse.move(mid.x, mid.y);
    for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(60); }
    await p.waitForTimeout(700); await shot(p, 'extent-2d');
    const press = async (x: number, y: number) => { await p.mouse.click(x, y, { button: 'right' }); await p.waitForTimeout(350); return p.getByRole('button', { name: '我在这里' }).isVisible(); };
    assert(!await press(box.x + 25, box.y + box.height - 170), '圆外也能放点');
    assert(await press(mid.x, mid.y - 20), '圆内不能放点');
    await p.locator('.sheet').getByRole('button', { name: '关闭', exact: true }).click();
    // 朝一个方向一直拖，画面里始终还有地图
    for (let i = 0; i < 8; i++) { await p.mouse.wheel(0, -500); await p.waitForTimeout(60); }
    for (let i = 0; i < 10; i++) { await p.mouse.move(mid.x - 120, mid.y); await p.mouse.down(); await p.mouse.move(mid.x + 150, mid.y, { steps: 4 }); await p.mouse.up(); }
    await p.waitForTimeout(1200); await shot(p, 'extent-edge');
    assert(await press(mid.x + 20, mid.y - 60), '拖过了圆的边缘');
    await p.locator('.sheet').getByRole('button', { name: '关闭', exact: true }).click();
    await look(p, '全馆'); await p.waitForTimeout(900); await look(p, '2D'); await p.waitForTimeout(600);
  });
  await step(s, '地图点选添加自定义标记', async () => {
    await tab('清单');
    await p.locator('.sheet').getByRole('button', { name: '添加', exact: true }).click();
    await modal.getByRole('button', { name: /在地图上标记位置/ }).click();
    await p.locator('.picking').waitFor();
    await p.locator('.map canvas').click({ position: { x: 60, y: 560 } });
    await modal.getByLabel('名称', { exact: true }).fill('集合点');
    await modal.getByRole('button', { name: '保存' }).click();
    await modal.waitFor({ state: 'detached' });
    await tab('清单');
    assert(/集合点/.test(await list()), '清单里没有自定义标记');
    // 拖动后署名不能收起（ODbL）
    await tab('地图'); await p.mouse.move(150, 500); await p.mouse.down(); await p.mouse.move(220, 460, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(400);
    const credit = p.getByRole('link', { name: '© OpenStreetMap contributors' });
    assert((await credit.isVisible()) && /openstreetmap\.org\/copyright/.test((await credit.getAttribute('href')) ?? ''), '拖动后看不到地图署名');
    await tab('清单');
  });

  let link = '', zip = '';
  await step(s, '分享链接与完整备份', async () => {
    await pick(p, '导出与分享');
    await modal.locator('svg.qr').waitFor();
    await shot(p, 'share');
    await modal.getByRole('button', { name: '复制链接' }).click();
    link = await p.evaluate(() => navigator.clipboard.readText());
    assert(link.startsWith(`${url}#s=1`), `链接不对：${link.slice(0, 60)}`);
    const [d] = await Promise.all([p.waitForEvent('download'), modal.getByRole('button', { name: '保存清单文件' }).click()]);
    zip = path.join(tmp, d.suggestedFilename()); await d.saveAs(zip);
    const [c] = await Promise.all([p.waitForEvent('download'), modal.getByRole('button', { name: '导出 CSV' }).click()]);
    const csv = path.join(tmp, 'list.csv'); await c.saveAs(csv);
    assert(fs.readFileSync(csv, 'utf8').includes('青空工房'), 'CSV 内容不对');
    await modal.getByRole('button', { name: '关闭' }).click();
  });

  if (!server) server = await serve(dist, port);
  const other = await open({ geolocation: { longitude: 139.7946, latitude: 35.6287, accuracy: 9 } }), q = other.s.page;
  const qModal = q.getByRole('dialog');
  await step(other.s, '另一台设备打开分享链接：不含图片、状态，地址栏已清除', async () => {
    assert(link, '前一步没有得到链接');
    await q.goto(link);
    await qModal.getByRole('button', { name: /^导入 7 条$/ }).click({ timeout: 20_000 });
    await until(async () => /青空工房/.test(await q.locator('.sheet').innerText()), '清单没有写入');
    assert(!q.url().includes('#s='), '分享内容留在地址栏');
  });
  await step(other.s, '导入备份文件：合并重复、带回图片', async () => {
    await pick(q, '批量导入');
    await qModal.locator('input[type=file]').setInputFiles(zip);
    await until(async () => /重复 7 条，图片 1 张/.test(await qModal.innerText()), '没有识别出重复条目与图片');
    await qModal.getByRole('radio', { name: '用新的覆盖' }).click();
    await qModal.getByRole('button', { name: /^导入 7 条$/ }).click();
    await qModal.waitFor({ state: 'detached' });
    await q.locator('.sheet').getByText('青空工房').click();
    await q.locator('.sheet.card .thumb img').first().waitFor();
    await q.getByRole('button', { name: '关闭' }).click();
  });
  const gps = async (lng: number, lat: number, acc: number) => { await other.ctx.setGeolocation({ longitude: lng, latitude: lat, accuracy: acc }); };
  await step(other.s, 'GPS：馆内拒绝并引导校准，室外采用', async () => {
    const venue = JSON.parse(fs.readFileSync(path.join(dist, 'packs/tokyo-big-sight.venue.json'), 'utf8'));
    const { GeoFrame } = await import('@cmmap/core');
    const geo = new GeoFrame(venue.georef), at = (v: [number, number]) => geo.toLngLat(v);
    const hall = venue.spaces.find((x: { id: string }) => x.id === 'e2').polygon as [number, number][], mid = at([hall.reduce((a, v) => a + v[0], 0) / hall.length, hall.reduce((a, v) => a + v[1], 0) / hall.length]);
    await gps(mid[0], mid[1], 12);
    await q.locator('.locate-btn').click();
    await qModal.getByRole('button', { name: '室外 GPS' }).click();
    await until(async () => /室内精度不足/.test(await q.locator('.toasts').innerText()), '馆内没有拒绝 GPS');
    const st = at(venue.pois.find((x: { kind: string }) => x.kind === 'station').at);
    await gps(st[0], st[1], 8);
    await until(async () => /GPS/.test(await q.locator('.locate-btn').innerText()), '室外没有采用 GPS');
    await q.getByRole('radio', { name: '2F' }).click();
    await gps(st[0] + 0.0001, st[1], 8); await q.waitForTimeout(300);
    assert((await q.getByRole('radio', { name: '2F' }).getAttribute('aria-checked')) === 'true', 'GPS 更新把楼层切走了');
    await q.getByRole('radio', { name: '1F' }).click();
  });
  await step(other.s, '检查更新：提示新版本，下载并安装新地图', async () => {
    const pack = JSON.parse(fs.readFileSync(path.join(dist, 'packs/demo.event.json'), 'utf8'));
    pack.id = 'c110'; pack.version = '2027.8.1'; pack.name = { ja: '次回サンプル展', zh: '下一届示例展会' };
    const body = JSON.stringify(pack), sha256 = (await import('node:crypto')).createHash('sha256').update(body).digest('hex');
    const cors = { 'access-control-allow-origin': '*' };
    const seen: Record<string, string>[] = [];
    let tamper = true;
    await other.ctx.route(/api\.github\.com|raw\.githubusercontent\.com/, (r) => {
      seen.push(r.request().headers());
      const u = r.request().url();
      if (u.includes('releases/latest')) return r.fulfill({ json: { tag_name: 'v9.9.9', html_url: 'https://github.com/kkraymei/comi-navi/releases/tag/v9.9.9', body: '测试', assets: [] }, headers: cors });
      if (u.endsWith('index.json')) return r.fulfill({ json: { format: 'cmmap.index', schema: 1, packs: [{ type: 'event', id: 'c109', version: '2099.1.1', name: '不应出现的旧地图', venue: 'tokyo-big-sight', file: 'events/c109/c109.event.json', size: 1, sha256 }, { type: 'event', id: 'c110', version: '2027.8.1', name: '下一届示例展会', venue: 'tokyo-big-sight', file: 'events/c110/c110.event.json', size: body.length, sha256 }] }, headers: cors });
      return r.fulfill({ body: tamper ? body.slice(0, -5) : body, headers: cors });
    });
    await q.locator('.tabs button', { hasText: '更多' }).click();
    await q.getByRole('button', { name: '检查更新' }).click();
    await until(async () => /新版本 9\.9\.9/.test(await q.locator('.sheet').innerText()), '没有提示新版本');
    assert(!/不应出现/.test(await q.locator('.sheet').innerText()), '需要在本机生成的地图不应从仓库下载');
    await q.locator('.more').getByRole('button', { name: '下载', exact: true }).click();
    await until(async () => /不完整/.test(await q.locator('.toasts').innerText()), '损坏的下载没有被拒绝');
    tamper = false;
    await q.locator('.more').getByRole('button', { name: '下载', exact: true }).click();
    await until(async () => /已下载 下一届示例展会/.test(await q.locator('.toasts').innerText()), '新地图没有装上');
    await shot(q, 'update');
    await q.locator('.toasts').getByRole('button', { name: '切换' }).click();
    await until(async () => (await q.getByLabel('当前展会').inputValue()) === 'c110', '没有切换到新展会');
    assert(seen.every((h) => !h.cookie && !h.referer && !h.authorization), '检查更新的请求带上了多余信息');
  });
  await step(other.s, '错误的数据包被拒绝，现有数据不受影响', async () => {
    await q.locator('.more').getByRole('button', { name: /^地图数据包/ }).click();
    const packs = q.getByRole('dialog'), before = await packs.locator('.packs li').count();
    assert(before > 0, '数据包页是空的');
    for (const [name, text] of [['a.json', '{'], ['b.json', '{"format":"x"}'], ['c.json', JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(dist, 'packs/demo.event.json'), 'utf8')), desks: null })]] as const) {
      await packs.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
      await until(async () => /无法导入/.test(await q.locator('.toasts').innerText()), `${name} 没有被拒绝`);
      await q.waitForTimeout(150);
    }
    assert((await packs.locator('.packs li').count()) === before, '数据包数量变了');
    await packs.getByRole('button', { name: '关闭', exact: true }).click();
  });
  await step(other.s, '已安装的数据包损坏时退回内置地图', async () => {
    await q.getByLabel('当前展会').selectOption('demo');
    await q.evaluate(() => new Promise<void>((ok, no) => { const r = indexedDB.open('cominavi'); r.onerror = no; r.onsuccess = () => { const t = r.result.transaction('packs', 'readwrite'); t.objectStore('packs').put({ key: 'event:demo', type: 'event', id: 'demo', version: '9999.1.1', from: 'file', addedAt: 0, data: { format: 'cmmap.event', id: 'demo', name: { ja: 'x' }, venue: { id: 'tokyo-big-sight', minVersion: '0' } } }); const k = r.result.transaction('kv', 'readwrite'); k.objectStore('kv').put('demo', 'lastEvent'); k.oncomplete = () => { r.result.close(); ok(); }; }; }));
    await q.reload(); await q.locator('.locate-btn').waitFor({ timeout: 20_000 });
    await until(async () => /已改用内置地图/.test(await q.locator('.toasts').innerText()), '没有说明改用内置地图');
    await q.locator('#search').fill('東シ45b');
    await until(async () => /東シ-45b/.test(await q.locator('.hits').innerText()), '退回后不能搜索');
    other.s.errors.length = 0; // 载入失败会写入控制台，属预期
  });
  await step(s, '网站部署新版本后提示更新，清单保留', async () => {
    const f = path.join(dist, 'sw.js');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/const VERSION = "[^"]+"/, 'const VERSION = "e2e-next"'));
    await p.reload(); await ready();
    await p.locator('.toasts', { hasText: '有新版本可用' }).waitFor({ timeout: 15_000 });
    await Promise.all([p.waitForEvent('load'), p.locator('.toasts').getByRole('button', { name: '更新' }).click()]);
    await ready(); await tab('清单');
    assert(/青空工房/.test(await list()), '更新后清单丢失');
    await until(() => p.evaluate(async () => (await caches.keys()).every((k) => k.endsWith('e2e-next'))), '旧缓存没有清理');
  });
  await other.ctx.close(); await ctx.close();

  // 桌面与深色
  const wide = await open({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, colorScheme: 'dark' });
  await step(wide.s, '桌面宽屏深色主题', async () => {
    await wide.s.page.goto(link || url);
    if (link) await wide.s.page.getByRole('dialog').getByRole('button', { name: /^导入/ }).click({ timeout: 20_000 });
    await wide.s.page.locator('.sheet').waitFor();
    assert(await wide.s.page.evaluate(() => document.documentElement.dataset.theme === 'dark'), '没有使用深色主题');
    await wide.s.page.waitForTimeout(800);
    await shot(wide.s.page, 'desktop-dark');
  });
  await wide.ctx.close();
  server.closeAllConnections(); server.close();
}

// ───────────────────────── 手势、菜单、多选、大字号 ─────────────────────────

async function touch(browser: Browser): Promise<void> {
  const port = 4198, url = `http://localhost:${port}/`, server = await serve(path.join(ROOT, 'apps/navi/dist'), port);
  const ctx = await browser.newContext(MOBILE);
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  ctx.setDefaultTimeout(6000 * slow);
  const p = await ctx.newPage(), errors: string[] = [], s: Suite = { name: 'touch', page: p, errors };
  watch(p, errors); await throttle(p);
  await p.goto(url); await p.locator('.locate-btn').waitFor();
  const cdp = await ctx.newCDPSession(p), sheet = p.locator('.sheet'), modal = p.getByRole('dialog'), body = p.locator('.sheet-body');
  const tab = (n: string) => p.locator('.tabs button', { hasText: n }).click();
  /** 手指竖向滑动：位移、步数与每步间隔决定快慢 */
  const swipe = async (x: number, y: number, dy: number, steps = 6, ms = 12) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / steps }] }); await p.waitForTimeout(ms); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(450);
  };
  const snap = (v: string) => until(async () => (await sheet.getAttribute('data-snap')) === v, `面板没有停在 ${v}`);
  await step(s, '面板：拖柄、标题栏都能拖，最低处继续下拉收起', async () => {
    await tab('更多'); await snap('full');
    await body.evaluate((e) => e.scrollTo(0, 300)); await until(async () => (await sheet.getAttribute('data-scrolled')) !== null, '大标题没有收起'); await shot(p, 'touch-collapsed');
    await tab('更多'); await until(async () => (await body.evaluate((e) => e.scrollTop)) === 0, '再点标签没有回到顶部');
    await swipe(120, 60, 130, 5, 8); await snap('half');
    await p.locator('.handle').click(); await snap('full'); await p.locator('.handle').click(); await snap('half'); await p.waitForTimeout(450);
    await swipe(195, 440, 250, 12, 25); await snap('peek');
    await swipe(195, 700, 70, 4, 8); await sheet.waitFor({ state: 'detached' });
  });
  await step(s, '卡片与弹窗：小幅下拉弹回，拉到底关闭；返回键先关菜单', async () => {
    await p.locator('#search').fill('東シ45b'); await p.locator('.hits button').first().click(); const head = p.locator('.place-card > header'); await head.waitFor(); await p.waitForTimeout(450);
    const y = (await head.boundingBox())!.y + 15;
    await swipe(100, y, 40, 6, 40); assert(await head.count(), '小幅下拉就关掉了卡片');
    await p.getByRole('button', { name: '更多操作' }).click(); await p.locator('.menu').waitFor(); await p.waitForTimeout(60); await p.goBack(); await p.locator('.menu').waitFor({ state: 'detached' }); assert(await head.count(), '返回键把卡片也关了');
    await swipe(100, y, 200, 5, 8); await head.waitFor({ state: 'detached' });
    await p.locator('.locate-btn').click(); await modal.waitFor(); await p.waitForTimeout(450);
    await swipe(80, 40, 60, 6, 40); assert(await modal.count(), '小幅下拉就关掉了弹窗');
    await swipe(80, 40, 400); await modal.waitFor({ state: 'detached' });
  });
  await step(s, '地图选项：正北朝上与指南针', async () => {
    assert(!(await checked(p, '正北朝上')), '一开始不该是正北朝上');
    await pick(p, '正北朝上', '地图选项'); await p.locator('.compass').waitFor(); await p.waitForTimeout(700); assert(await checked(p, '正北朝上'), '没有转到正北'); await shot(p, 'touch-north');
    await p.locator('.compass').click(); await p.locator('.compass').waitFor({ state: 'detached' });
  });
  await step(s, '菜单方向键；多选后批量修改；切换标签保留滚动位置；清除路线可撤销', async () => {
    await tab('清单'); await p.getByRole('button', { name: '更多操作' }).click(); await p.keyboard.press('ArrowDown');
    assert((await p.evaluate(() => document.activeElement?.textContent)) === '导出与分享', '方向键没有移动'); await p.keyboard.press('Escape'); await p.locator('.menu').waitFor({ state: 'detached' });
    await pick(p, '批量导入'); await p.locator('#import-text').fill(Array.from({ length: 14 }, (_, i) => `東シ${i + 10}a 虚构${i} ¥500 ★★`).join('\n')); await modal.getByRole('button', { name: '导入 14' }).click(); await modal.waitFor({ state: 'detached' });
    await pick(p, '选择多个'); for (const i of [0, 2]) await p.locator('.entries label').nth(i).click();
    await p.getByRole('heading', { name: '已选 2 个' }).waitFor();
    const bar = (await p.locator('.batch').boundingBox())!, tabs = (await p.locator('.tabs').boundingBox())!; assert(Math.abs(bar.y + bar.height - tabs.y) < 2, '工具栏没有贴在底部'); await shot(p, 'touch-select');
    await pick(p, '必去', '批量设置优先级'); await until(async () => (await p.locator('.entries .p-badge', { hasText: '1' }).count()) === 2, '没有改优先级');
    await body.evaluate((e) => e.scrollTo(0, 200)); await p.waitForTimeout(100); await tab('路线'); await tab('清单');
    assert(Math.abs((await body.evaluate((e) => e.scrollTop)) - 200) < 3, '滚动位置丢了');
    await tab('路线'); await p.locator('.plan-config .btn.primary').click(); await p.locator('.stops').waitFor();
    await p.getByRole('button', { name: '清除路线' }).click(); await p.locator('.plan-config').waitFor(); await p.locator('.toast button', { hasText: '撤销' }).click(); await p.locator('.stops').waitFor();
  });
  await step(s, '字号放大 35%：各页没有横向溢出', async () => {
    await p.addStyleTag({ content: ':root { font-size: 135% !important }' });
    for (const n of ['清单', '路线', '更多', '地图']) {
      await tab(n); await shot(p, `touch-big-${n}`);
      const over = await p.evaluate(() => [...document.querySelectorAll('.sheet-body, .panel-head, .segmented, .tabs, .top, .group-body')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.className} ${e.textContent?.slice(0, 16)}`));
      assert(!over.length, `${n} 溢出：${over.join('；')}`);
    }
  });
  await ctx.close(); server.closeAllConnections(); server.close();
}

// ───────────────────────── 由 PDF 生成地图 ─────────────────────────

async function pdf(browser: Browser): Promise<void> {
  const port = 4193, url = `http://localhost:${port}/`, server = await serve(path.join(ROOT, 'apps/navi/dist'), port);
  const ctx = await browser.newContext(MOBILE);
  await ctx.clock.setFixedTime(new Date('2027-05-01T09:50:00+09:00'));
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  ctx.setDefaultTimeout(6000 * slow);
  const q = await ctx.newPage(), errors: string[] = [], s: Suite = { name: 'pdf', page: q, errors }, modal = q.getByRole('dialog');
  watch(q, errors); await throttle(q);
  // 去掉旧 WebView 没有的功能，确认不依赖它们（Worker 内的部分由 android-check 覆盖）
  await q.addInitScript(() => { delete (Promise as { withResolvers?: unknown }).withResolvers; delete (ReadableStream.prototype as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator]; });
  await q.goto(url); await q.locator('.locate-btn').waitFor({ timeout: 20_000 });

  await step(s, '示例展会一直标明；还没有地图的展会：清单可见、可添加，不丢数据', async () => {
    await q.locator('.tabs button', { hasText: '地图' }).click();
    await q.locator('.event-notice', { hasText: '内容均为虚构' }).waitFor();
    // 更名前的版本内置了 C109 地图，升级后清单仍在、地图要自己生成
    await q.evaluate(() => new Promise<void>((ok, no) => { const r = indexedDB.open('cominavi'); r.onerror = no; r.onsuccess = () => { const t = r.result.transaction(['entries', 'kv'], 'readwrite'); const base = { eventId: 'c109', day: 1, links: [], items: [], images: [], priority: 1, status: 'todo', tags: [], createdAt: 1, updatedAt: 1 }; t.objectStore('entries').put({ ...base, id: 'old1', code: '東シ-45b', name: '旧版清单' }); t.objectStore('kv').put('c109', 'lastEvent'); t.oncomplete = () => { r.result.close(); ok(); }; }; }));
    await q.reload(); await q.locator('.event-notice', { hasText: 'Comic Market 109：还没有地图' }).waitFor({ timeout: 20_000 });
    await shot(q, 'pending');
    await q.locator('.tabs button', { hasText: '清单' }).click();
    await until(async () => /旧版清单/.test(await q.locator('.sheet').innerText()), '旧清单没有显示');
    assert(!/编号无效/.test(await q.locator('.sheet').innerText()), '只是没有地图，不该说编号无效');
    await q.locator('.sheet').getByRole('button', { name: '添加', exact: true }).click();
    await modal.locator('#f-code').fill('西め03b'); await modal.getByLabel('名称', { exact: true }).fill('先记下');
    await modal.getByRole('button', { name: '保存' }).click(); await modal.waitFor({ state: 'detached' });
    await until(async () => /先记下/.test(await q.locator('.sheet').innerText()), '没有地图时不能添加');
  });
  await step(s, '打开别的展会的分享链接：先切换到那个展会', async () => {
    const { createEntry, encodeShare } = await import('@cmmap/core');
    await q.evaluate((h) => { location.hash = h; }, `#s=${encodeShare({ format: 'cmmap.list', schema: 1, eventId: 'demo', exportedAt: '', entries: [createEntry('demo', { code: '南c-12a', name: '来自链接' })] })}`);
    await modal.getByRole('button', { name: /^导入 1 条$/ }).click();
    await modal.waitFor({ state: 'detached' });
    await q.locator('.tabs button', { hasText: '更多' }).click();
    assert((await q.getByLabel('当前展会').inputValue()) === 'demo', '没有切换展会');
  });
  /** 打开生成对话框并选择 PDF；等到能点「生成地图」 */
  const generate = async (id: string, files: string[]) => {
    await q.locator('.more').getByRole('button', { name: '从官方图生成地图' }).click();
    if (await modal.getByLabel('展会').count()) await modal.getByLabel('展会').selectOption(id);
    await modal.locator('.pdfs li').first().waitFor();
    await modal.locator('input[type=file][accept*=pdf]').setInputFiles(files);
    await until(async () => (await modal.getByText('已选择').count()) === files.length, 'PDF 没有对上', 15_000);
  };
  await step(s, '载入工程与 PDF，在本机生成地图：与命令行结果一致，不联网，选错文件会说明', async () => {
    const sent: string[] = [], log = (r: { url(): string }) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(url) && !/^https:..(api.github|raw.githubusercontent).com./.test(r.url())) sent.push(r.url()); };
    q.on('request', log);
    const dir = path.join(ROOT, 'packs/events/demo'), project = JSON.parse(fs.readFileSync(path.join(dir, 'demo.project.json'), 'utf8'));
    project.event = { ...project.event, id: 'mine', name: { ja: '自作サンプル', zh: '自制展会' }, sample: false };
    await q.locator('.more').getByRole('button', { name: /^地图数据包/ }).click();
    await q.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'mine.project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
    await modal.locator('.pdfs li').waitFor();
    await modal.locator('input[type=file][accept*=pdf]').setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('hello') });
    await until(async () => /不是 PDF 文件/.test(await modal.innerText()), '没有拒绝假的 PDF');
    await modal.locator('input[type=file][accept*=pdf]').setInputFiles(path.join(dir, 'demo.pdf'));
    await modal.getByText('已选择，版本一致').waitFor();
    await shot(q, 'generate');
    await modal.getByRole('button', { name: '生成地图', exact: true }).click();
    await modal.waitFor({ state: 'detached', timeout: 60_000 * slow });
    const hit = await q.evaluate(() => new Promise<string>((ok, no) => { const r = indexedDB.open('cominavi'); r.onerror = no; r.onsuccess = () => { const g = r.result.transaction('packs').objectStore('packs').get('event:mine'); g.onsuccess = () => { r.result.close(); ok(JSON.stringify([g.result.data.blocks, g.result.data.desks, g.result.data.corporate, g.result.data.network])); }; }; }));
    const want = JSON.parse(fs.readFileSync(path.join(dir, 'demo.event.json'), 'utf8'));
    assert(hit === JSON.stringify([want.blocks, want.desks, want.corporate, want.network]), '与命令行生成的地图不同');
    assert(!sent.length, `生成时访问了 ${sent[0]}`); q.off('request', log);
    assert((await q.locator('.event-notice').count()) === 0, '真实地图不应标为示例');
  });
  await step(s, '载入工程与官方图片，在本机认出编号：缩略图与别的图会说明，重新压缩过的也能用', async () => {
    const sent: string[] = [], log = (r: { url(): string; method(): string }) => { if (r.method() !== 'GET') sent.push(r.url()); };
    q.on('request', log);
    const pic = samplePicture(JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/venues/necc-shanghai/necc-shanghai.venue.json'), 'utf8'))), png = (name: string, scale?: number) => ({ name, mimeType: 'image/png', buffer: pic.png(scale) });
    await q.locator('.tabs button', { hasText: '更多' }).click();
    await q.locator('.more').getByRole('button', { name: /^地图数据包/ }).click();
    const install = (p: unknown) => q.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'p.project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) });
    await install({ ...pic.project, minApp: '99.0.0' });
    await until(async () => /需要 CMMap 99\.0\.0/.test(await q.locator('body').innerText()), '没有说明要先更新 App');
    await install(pic.project);
    const file = modal.locator('input[type=file][accept*="image/png"]');
    await modal.locator('.pdfs li').waitFor(); await file.waitFor({ state: 'attached' });
    for (const [f, want] of [[{ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('hello') }, /不是能识别的图片/], [png('small.png', 0.5), /只有 1650×716/], [{ name: 'icon.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'apps/navi/public/icon-192.png')) }, /长宽比不一样/]] as const) {
      await file.setInputFiles(f);
      await until(async () => want.test(await modal.innerText()), `选 ${f.name} 时没有说明`);
    }
    await file.setInputFiles(png('saved (1).png', 0.96));
    await modal.getByText('已选择').waitFor();
    await modal.getByRole('button', { name: '生成地图', exact: true }).click();
    await modal.waitFor({ state: 'detached', timeout: 60_000 * slow });
    await until(async () => /112 桌，企业 3 个/.test(await q.locator('.toasts').innerText()), '摊位数量不对');
    assert(!sent.length, `生成时发出了 ${sent[0]}`); q.off('request', log);
    for (const [word, code] of [['1.1 b33', '壹B-33'], ['cps26', 'CPS26']] as const) {
      await q.locator('#search').fill(word); await q.locator('#search').press('Enter');
      await q.locator('.sheet.card').getByRole('heading', { name: code }).waitFor();
    }
    await shot(q, 'picture');
    // 选号：馆字 → 字母 → 数字；企业先选字头。没有 a/b 半桌
    await q.locator('.kana-btn').first().click();
    await modal.getByRole('button', { name: 'H', exact: true }).click();
    for (const d of '32') await modal.getByRole('button', { name: d, exact: true }).click();
    assert((await modal.getByText('a 半桌').count()) === 0, '没有半桌的展会不该让选 a/b');
    await modal.getByRole('button', { name: '在地图上查看' }).click();
    await q.locator('.sheet.card').getByRole('heading', { name: '壹H-32' }).waitFor();
    await q.locator('.kana-btn').first().click();
    await modal.getByText('企业', { exact: true }).click(); await modal.getByRole('button', { name: 'CPA', exact: true }).click();
    for (const d of '45') await modal.getByRole('button', { name: d, exact: true }).click();
    await modal.getByRole('button', { name: '在地图上查看' }).click();
    await q.locator('.sheet.card').getByRole('heading', { name: 'CPA45' }).waitFor();
  });
  const official = ['C109AppealEnclosure.pdf', 'C109_Kigyou_Booth_Pamphlet.pdf'].map((f) => path.join(ROOT, '.sources', f));
  if (official.every((f) => fs.existsSync(f))) await step(s, '用本机的官方 PDF 生成 C109，旧清单重新显示位置', async () => {
    await q.locator('.tabs button', { hasText: '更多' }).click();
    await generate('c109', official);
    await modal.getByRole('button', { name: '生成地图', exact: true }).click();
    await modal.waitFor({ state: 'detached', timeout: 90_000 * slow });
    await until(async () => /5607 桌，企业 127 个/.test(await q.locator('.toasts').innerText()), '摊位数量不对');
    await q.locator('.tabs button', { hasText: '清单' }).click();
    await q.locator('.sheet').getByText('旧版清单').click();
    await q.locator('.sheet.card').getByRole('heading', { name: '東シ-45b' }).waitFor();
    assert(/東1/.test(await q.locator('.sheet.card').innerText()), '旧条目没有位置');
  }); else console.log('  - 跳过官方 PDF 的步骤（先运行 npm run pack:fetch）');
  await ctx.close(); server.closeAllConnections(); server.close();
}

// ───────────────────────── 地图编辑器 ─────────────────────────

async function editor(browser: Browser): Promise<void> {
  const dist = path.join(ROOT, 'apps/editor/dist'), port = 4191, server = await serve(dist, port);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  ctx.setDefaultTimeout(6000 * slow);
  const p = await ctx.newPage(), errors: string[] = [], s: Suite = { name: 'editor', page: p, errors };
  watch(p, errors); await throttle(p);
  const go = (n: string) => p.locator('.bar nav button', { hasText: n }).click();
  const side = () => p.locator('.side').innerText();

  await step(s, '打开示例工程', async () => {
    await p.goto(`http://localhost:${port}/`);
    await p.getByRole('button', { name: '打开示例工程' }).click();
    await p.locator('.editor').waitFor();
  });
  {
    await step(s, '解析示例配置图的全部图幅，导出与命令行逐字节一致', async () => {
      await until(async () => /已载入，6 页/.test(await side()), 'PDF 没有载入', 15_000);
      await go('检查与导出');
      await until(async () => /3568\/3568/.test(await side()), '没有完成全部图幅', 30_000);
      const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: '导出展会地图包' }).click()]);
      const f = path.join(tmp, 'export.json'); await d.saveAs(f);
      assert(fs.readFileSync(f).equals(fs.readFileSync(path.join(ROOT, 'packs/events/demo/demo.event.json'))), '导出内容与仓库中的数据包不同');
    });
    await step(s, '改号、撤销', async () => {
      await go('桌位');
      await p.waitForTimeout(500);
      const c = (await p.locator('.stage canvas').boundingBox())!;
      // 找到一张桌：沿中线试点
      let hit = false;
      for (let x = 0.2; x < 0.8 && !hit; x += 0.013) { await p.mouse.click(c.x + c.width * x, c.y + c.height * 0.334); hit = await p.locator('#desk-no').isVisible(); }
      assert(hit, '点不到桌位');
      const old = await p.locator('#desk-no').inputValue();
      await p.locator('#desk-no').fill('98'); await p.locator('#desk-no').press('Enter');
      await until(async () => (await p.locator('#desk-no').inputValue()) === '98', '改号没有生效');
      await shot(p, 'editor-booths');
      await p.getByRole('button', { name: '撤销' }).click();
      await until(async () => (await p.locator('#desk-no').inputValue().catch(() => old)) === old, '撤销没有生效');
    });
    await step(s, '路网手工修改与恢复自动', async () => {
      await go('路网');
      await until(async () => /自动生成/.test(await side()), '没有路网');
      await shot(p, 'editor-network');
      await p.locator('.tool', { hasText: '连线' }).click();
      const c = (await p.locator('.stage canvas').boundingBox())!;
      await p.mouse.click(c.x + c.width * 0.42, c.y + c.height * 0.33); await p.mouse.click(c.x + c.width * 0.45, c.y + c.height * 0.33); await p.keyboard.press('Escape');
      await until(async () => /手工/.test(await side()), '没有切到手工路网');
      await p.getByRole('button', { name: '放弃手工修改，重新自动生成' }).click();
      await until(async () => /自动生成/.test(await side()), '没有恢复自动路网');
    });
    await step(s, '以本届为模板新建下一届', async () => {
      await go('来源');
      await p.getByRole('button', { name: '以此为模板新建' }).click();
      const form = p.locator('.side form');
      await form.getByLabel('代号').fill('c110'); await form.getByLabel('名称').fill('次回サンプル展'); await form.getByLabel('日期').fill('2027-08-13 2027-08-14');
      await form.getByRole('button', { name: '建立新工程' }).click();
      await until(async () => (await p.locator('.title').innerText()).includes('次回'), '没有建立新工程');
      await go('检查与导出');
      assert(/PDF 没有载入/.test(await side()), '新工程应等待载入新的 PDF');
    });
    await step(s, '重新载入后从本机恢复工程与 PDF', async () => {
      await p.waitForTimeout(800); await p.reload();
      await p.locator('.rows .grow', { hasText: '架空サンプル展' }).click();
      await until(async () => /已载入，6 页/.test(await side()), 'PDF 没有恢复', 15_000);
    });
  }
  await ctx.close(); server.closeAllConnections(); server.close();
}

/** 从空白工程用鼠标重建一张同人图幅和一张企业图幅，再与正式数据对比：证明新一届只靠编辑器就能做出来 */
async function fromBlank(browser: Browser): Promise<void> {
  const pdf = path.join(ROOT, 'packs/events/demo/demo.pdf');
  const port = 4192, server = await serve(path.join(ROOT, 'apps/editor/dist'), port);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  ctx.setDefaultTimeout(6000 * slow);
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  const p = await ctx.newPage(), errors: string[] = [], s: Suite = { name: 'blank', page: p, errors };
  watch(p, errors); await throttle(p);
  type Pt = [number, number];
  const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/events/demo/demo.project.json'), 'utf8')), official = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/events/demo/demo.event.json'), 'utf8'));
  const venue = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/venues/tokyo-big-sight/tokyo-big-sight.venue.json'), 'utf8'));
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const sizeOf = async (file: string, page: number): Promise<Pt> => { const d = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise, v = (await d.getPage(page)).getViewport({ scale: 1 }); return [v.width, v.height]; };
  const go = (n: string) => p.locator('.bar nav button', { hasText: n }).click();
  const side = () => p.locator('.side').innerText();
  /** 内容坐标 → 屏幕：与 Canvas 的「适合窗口」算法一致 */
  const mapper = async (sel: string, w: number, h: number, ox = 0, oy = 0) => {
    const c = p.locator(`${sel}[aria-busy="false"]`).first(); await c.waitFor();
    if (sel.startsWith('.stage')) await p.locator('.stage').getByRole('button', { name: '适合窗口' }).click();
    const b = (await c.boundingBox())!, k = Math.min((b.width - 32) / w, (b.height - 32) / h);
    return ([x, y]: Pt): Pt => [b.x + (b.width - w * k) / 2 + (x - ox) * k, b.y + (b.height - h * k) / 2 + (y - oy) * k];
  };
  const drag = async (a: Pt, b: Pt) => { await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); await p.mouse.move(...b); await p.mouse.up(); };
  const tool = (n: string) => p.locator('.tool', { hasText: n }).click();
  /** 图幅、配准、馆口：照着示例工程里的位置在画布上点出来 */
  const rebuild = async (id: string, file: string, set: () => Promise<void>) => {
    const f = demo.frames.find((x: { id: string }) => x.id === id), [w, h] = await sizeOf(file, f.pages[0].page);
    await p.getByRole('button', { name: '新增图幅' }).click();
    await p.getByLabel('来源').selectOption({ label: path.basename(file) });
    await p.getByLabel('页码').fill(String(f.pages[0].page)); await p.getByLabel('页码').press('Enter');
    await set();
    // 图面渲染完之前画布比例未定，框选必须不起作用
    if (await p.locator('.stage canvas[aria-busy="true"]').count()) { await tool('框选解析范围'); const b = (await p.locator('.stage canvas').boundingBox())!; await drag([b.x + 200, b.y + 200], [b.x + 260, b.y + 260]); await p.keyboard.press('Escape'); }
    let at = await mapper('.stage canvas', w, h);
    await tool('框选解析范围'); await drag(at([f.region[0], f.region[1]]), at([f.region[2], f.region[3]]));
    for (const sp of f.spaces) { await p.getByRole('button', { name: '添加馆' }).click(); await p.locator('.side .cards select').last().selectOption(sp.space); }
    // 换成按墙线画的可走区域
    if (f.nav.region[0].length < 12) {
      await p.locator('.side li', { hasText: '可走区域 1' }).getByRole('button', { name: '删除' }).click();
      await tool('画可走区域'); at = await mapper('.stage canvas', w, h);
      for (const q of f.nav.region[0] as Pt[]) await p.mouse.click(...at(q));
      await p.keyboard.press('Enter');
      await until(async () => new RegExp(`可走区域 1（${f.nav.region[0].length} 个顶点）`).test(await side()), '可走区域没有画成');
    }
    await go('配准');
    const ids = new Set(f.spaces.map((x: { space: string }) => x.space)), ring = venue.spaces.filter((x: { id: string }) => ids.has(x.id)).flatMap((x: { polygon: Pt[] }) => x.polygon) as Pt[];
    const x0 = Math.min(...ring.map((v) => v[0])), x1 = Math.max(...ring.map((v) => v[0])), y0 = Math.min(...ring.map((v) => v[1])), y1 = Math.max(...ring.map((v) => v[1]));
    for (const c of f.control as { page: Pt; venue: Pt }[]) {
      at = await mapper('.stage canvas', w, h);
      await tool('添加控制点'); await p.mouse.click(...at(c.page));
      const pick = await mapper('.venue-pick canvas', x1 - x0, y1 - y0, x0, -y1);
      await p.mouse.click(...pick([c.venue[0], -c.venue[1]]));
      // 点选会贴到场馆轮廓的顶点；再按已知坐标微调
      await p.locator('.side ol.rows button.grow').last().click();
      await p.getByLabel('X（米）').fill(String(c.venue[0])); await p.getByLabel('X（米）').press('Enter');
      await p.getByLabel('Y（米）').fill(String(c.venue[1])); await p.getByLabel('Y（米）').press('Enter');
    }
    assert(/均方误差/.test(await side()), '没有完成配准');
    await go('路网'); await p.waitForTimeout(400);
    at = await mapper('.stage canvas', w, h);
    for (const g of f.gates as { id: string; at: Pt }[]) { await p.getByLabel('添加或移动馆口').selectOption(g.id); await p.mouse.click(...at(g.at)); }
    await until(async () => (await p.locator('.side .rows li').count()) >= f.gates.length, '馆口没有放齐');
    return { f, w, h };
  };

  await step(s, '建立空白工程并添加 PDF', async () => {
    await p.goto(`http://localhost:${port}/`);
    const form = p.locator('form');
    await form.getByLabel('代号').fill('blank'); await form.getByLabel('名称').fill('演示展会'); await form.getByLabel('日期').fill('2027-08-13 2027-08-14');
    await form.getByRole('button', { name: '建立空白工程' }).click();
    await p.locator('.side input[type=file]').setInputFiles(pdf);
    await until(async () => /已载入，6 页/.test(await side()), 'PDF 没有载入', 15_000);
    await go('图幅');
  });
  await step(s, '同人图幅：框选、识别块名、配准、馆口', async () => {
    const { w, h } = await rebuild('east7', pdf, async () => {
      await p.getByLabel('地区字').fill('東'); await p.getByLabel('地区字').press('Enter');
      await p.getByLabel('标题').fill('东 7 馆'); await p.getByLabel('标题').press('Enter');
    });
    await go('图幅');
    await p.getByRole('button', { name: '从图中识别块名' }).click();
    await until(async () => /找到 10 个块标/.test(await p.locator('.toast').innerText()), '块名没有识别全');
    await go('桌位');
    const want = official.desks.block.filter((b: number) => official.blocks[b].space === 'e7' || official.blocks[b].spaces?.includes?.('e7')).length;
    await until(async () => /\d+ 桌/.test(await p.locator('.stage-status').innerText()), '没有解析出桌位', 10_000);
    const n = Number(/(\d+) 桌/.exec(await p.locator('.stage-status').innerText())![1]);
    assert(n > 400 && (!want || n === want), `桌数 ${n} 与正式数据 ${want} 不同`);
    // 加墙再删掉
    const at = await mapper('.stage canvas', w, h);
    await tool('加墙'); await drag(at([w - 60, h - 70]), at([w - 50, h - 60]));
    await tool('删墙'); await p.mouse.click(...at([w - 55, h - 65]));
    await shot(p, 'editor-blank');
  });
  await step(s, '企业图幅：识别摊位、补画一个再删除', async () => {
    await go('图幅');
    const { w, h } = await rebuild('corp-south3', pdf, async () => {
      await p.getByLabel('类型').selectOption('corporate'); await p.getByLabel('楼层').selectOption('4F');
      await p.getByLabel('标题').fill('南 3 馆'); await p.getByLabel('标题').press('Enter');
    });
    await go('桌位');
    const count = async () => Number(/(\d+) 个企业摊位/.exec(await p.locator('.stage-status').innerText())?.[1] ?? 0);
    await until(async () => (await count()) === 16, '没有识别出企业摊位', 10_000);
    const n = await count(), at = await mapper('.stage canvas', w, h);
    await tool('加企业摊位'); await drag(at([w / 2 - 15, 72]), at([w / 2 + 15, 90]));
    await p.getByLabel('企业编号').fill('9999'); await p.getByRole('button', { name: '添加', exact: true }).click();
    await until(async () => (await count()) === n + 1, '补画的摊位没有出现');
    await p.keyboard.press('Escape');
    await p.mouse.click(...at([w / 2, 81]));
    await p.getByRole('button', { name: '删除这个摊位' }).click();
    await until(async () => (await count()) === n, '补画的摊位没有删掉');
  });
  await step(s, '导出的数据包有效，坐标与正式数据一致，全部可达', async () => {
    await go('检查与导出');
    await until(async () => /从正门可达/.test(await side()), '没有完成检查', 15_000);
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: '导出展会地图包' }).click()]);
    const file = path.join(tmp, 'blank.json'); await d.saveAs(file);
    const { EventIndex, validateEvent, auditEvent } = await import('@cmmap/core');
    const mine = JSON.parse(fs.readFileSync(file, 'utf8')), a = new EventIndex(mine), b = new EventIndex(official);
    assert(!validateEvent(mine, venue).some((i) => i.level === 'error'), '导出的数据包没有通过校验');
    let worst = 0, n = 0;
    for (const x of a.booths) { const y = b.get(x.key)?.booth; assert(y, `多出 ${x.key}`); n++; worst = Math.max(worst, Math.hypot(x.center[0] - y.center[0], x.center[1] - y.center[1])); }
    const all = b.booths.filter((x) => x.space === 'e7' || x.space === 's3' || x.space === 's4').length;
    assert(n === all, `共 ${n} 个摊位，正式数据为 ${all}`);
    assert(worst < 1.5, `与正式数据最大相差 ${worst.toFixed(2)} m`);
    const audit = auditEvent(venue, mine);
    assert(!a.get('企業-9999'), '测试用的 9999 没有删掉');
    assert(audit.reachable === audit.total, `只有 ${audit.reachable}/${audit.total} 可达`);
    console.log(`      ${n} 个摊位，鼠标配准后最大相差 ${worst.toFixed(2)} m`);
  });
  await ctx.close(); server.closeAllConnections(); server.close();
}

// ───────────────────────── 活动资料与 Coser 在场时间 ─────────────────────────

async function info(browser: Browser): Promise<void> {
  const port = 4195, url = `http://localhost:${port}/`, server = await serve(path.join(ROOT, 'apps/navi/dist'), port), demoFile = path.join(ROOT, 'docs/IMPORT.demo.json');
  const open = async (at: string): Promise<{ ctx: BrowserContext; s: Suite }> => {
    const ctx = await browser.newContext({ ...MOBILE, serviceWorkers: 'block' });
    await ctx.clock.setFixedTime(new Date(at));
    await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
    ctx.setDefaultTimeout(6000 * slow);
    const page = await ctx.newPage(), errors: string[] = [];
    watch(page, errors); await throttle(page);
    await page.goto(url);
    await page.locator('.locate-btn').waitFor({ timeout: 20_000 });
    return { ctx, s: { name: 'info', page, errors } };
  };
  // 首日中午：有人在场，有人还没来
  const { ctx, s } = await open('2027-05-01T12:10:00+09:00'), p = s.page, modal = p.getByRole('dialog'), sheet = p.locator('.sheet');
  const tab = (n: string) => p.locator('.tabs button', { hasText: n }).click(), view = (n: string) => sheet.getByRole('radio', { name: n, exact: true }).click();
  const says = (l: typeof modal, re: RegExp, why: string) => until(async () => re.test(await l.innerText()), why);
  const row = (n: string) => sheet.locator('.info-list > li', { hasText: n }).first();
  /** 展开某家企业（或社团）；已经展开的不动 */
  const card = async (n: string) => { const b = sheet.locator('.info-card', { hasText: n }).first().locator('> .info-main'); if (await b.getAttribute('aria-expanded') !== 'true') await b.click(); };
  const file = async (f: string | { name: string; mimeType: string; buffer: Buffer }) => { await modal.locator('input[type=file]').first().setInputFiles(f); };

  await step(s, '导入资料文件：预览、待定位单列，确认后写入', async () => {
    await tab('清单'); await view('活动资料');
    await shot(p, 'info-empty');
    await sheet.getByRole('button', { name: '选择文件' }).click();
    await file(demoFile);
    await says(modal, /新增 22，更新 0，未变 0，待定位 1/, '预览的数量不对');
    await shot(p, 'info-preview');
    await modal.getByRole('radio', { name: '待定位' }).click();
    await says(modal, /资料写的是 南3，地图上在 西4/, '没有列出馆号冲突');
    await modal.getByRole('button', { name: '导入 22 项' }).click();
    await modal.waitFor({ state: 'detached' });
    await says(sheet, /虚构社团/, '资料没有显示');
    await shot(p, 'info-list');
  });
  await step(s, '按企业归类：收起时只有简介和数量，展开后显示全部', async () => {
    const a = sheet.locator('.info-card', { hasText: '示例企业甲' }), b = sheet.locator('.info-card', { hasText: '示例企业乙' });
    assert(await sheet.locator('.info-card').count() === 4 && await sheet.locator('.info-card .info-list').count() === 0, `应当是收起的 4 组：${await sheet.innerText()}`);
    assert(/新作试玩与舞台，每天两场摄影会。\n企業-1111 · 舞台活动 1 · 打卡\/任务\/领取 2 · Coser 2 位 · 其它活动 1 · 物料与特典 2/.test(await a.innerText()), `简介不对：${await a.innerText()}`);
    await card('示例企业甲');
    assert(/舞台活动\n新作舞台[\s\S]*打卡\/任务\/领取[\s\S]*三处打卡换徽章[\s\S]*关注官方账号[\s\S]*Coser 出场[\s\S]*示例出演者甲[\s\S]*物料与特典[\s\S]*单笔消费满 3000 日元/.test(await a.innerText()), `展开后内容不全：${await a.innerText()}`);
    await card('示例企业乙');
    // 同一人的摄影与舞台合成一行；只写在备注里的时间也显示
    assert(await b.locator('.info-list > li', { hasText: '示例出演者丙' }).count() === 2, '应当是舞台一条、Coser 一条');
    assert(/11:00–11:30 摄影、14:00–14:30 摄影、15:00–15:30 舞台/.test(await b.innerText()) && /约 14:00–16:00/.test(await b.innerText()), `Coser 时段不对：${await b.innerText()}`);
    await shot(p, 'info-company');
    await a.locator('> .info-main').click(); await b.locator('> .info-main').click();
    assert(await sheet.locator('.info-card .info-list').count() === 0, '没有收起');
    await sheet.getByRole('button', { name: /^打卡\/任务\/领取/ }).click();
    await says(sheet, /示例企业甲/, '筛选后没有打卡任务'); assert(!(await sheet.innerText()).includes('示例企业乙'), '筛选没有生效');
    await sheet.getByRole('button', { name: /^打卡\/任务\/领取/ }).click();
    await sheet.getByRole('searchbox').fill('纸袋'); await row('企业甲纸袋').waitFor(); assert(await sheet.locator('.info-list > li').count() === 1, '搜索应当只留下符合的'); await sheet.getByRole('searchbox').fill('');
  });
  await step(s, '重复导入没有变化', async () => {
    await sheet.getByRole('button', { name: '导入', exact: true }).click(); await file(demoFile);
    await says(modal, /新增 0，更新 0，未变 22/, '重复导入应当没有变化');
    await modal.getByRole('button', { name: '关闭' }).click();
  });
  await step(s, '馆号冲突要核对后才定位', async () => {
    await sheet.locator('.info-card', { hasText: '馆号写错的示例' }).waitFor(); await card('馆号写错的示例'); await row('馆号写错的示例').locator('.info-main').click();
    assert(!(await row('馆号写错的示例').getByRole('button', { name: '在地图上查看' }).count()), '没有确认就给了位置');
    await row('馆号写错的示例').getByRole('button', { name: /核对过了/ }).click();
    await row('馆号写错的示例').getByRole('button', { name: '在地图上查看' }).waitFor();
  });
  await step(s, 'Coser 在场时间：按区域分组，区分在场、稍后与未公布', async () => {
    await view('Coser');
    await says(sheet, /東8|东8/, '没有 Cosplay 区分组');
    assert(/在场，到 13:00/.test(await row('示例 Coser 甲').innerText()), '应当在场');
    assert(/12:30 起/.test(await row('示例 Coser 乙').innerText()), '应当稍后到');
    assert(/时间未公布/.test(await row('示例 Coser 丙').innerText()), '时间应当是未公布');
    assert(await sheet.locator('.info-list > li', { hasText: '示例出演者丙' }).count() === 1, '同一人应当只有一行');
    assert(/示例企业乙[\s\S]*虚构作品三[\s\S]*示例出演者丁[\s\S]*虚构作品四[\s\S]*示例出演者戊/.test(await sheet.innerText()), '同一企业的 Coser 没有按作品归在一起');
    await shot(p, 'coser');
    await sheet.getByRole('button', { name: /^现在在场/ }).click();
    assert(!(await sheet.innerText()).includes('示例 Coser 乙'), '筛选没有生效');
    await sheet.getByRole('button', { name: /^现在在场/ }).click();
  });
  await step(s, '识别行程文字：多人、多日、约略时间，补全后保存', async () => {
    await sheet.getByRole('button', { name: '识别行程', exact: true }).click();
    await p.locator('#coser-text').fill('星野ミオ@mio_test\n1日目(5/1) 11:00〜12:30 東8 アリス（夢の国）\n2日目(5/2) 13:00-15:00 屋上展示場 魔女\n\n小夜 | 5月1日 | cos区 | 12点-下午2点半 | 雪女\n5/1 东8 14時頃から');
    await says(modal, /识别 4 条，1 条未选或待补/, '识别数量不对');
    await shot(p, 'coser-dialog');
    await modal.locator('.coser-rows li').nth(3).getByPlaceholder('名字').fill('阿澈');
    await modal.getByRole('button', { name: '保存 4 条' }).click();
    await modal.waitFor({ state: 'detached' });
    assert(/在场，到 12:30/.test(await row('星野ミオ').innerText()) && /在场，到 14:30/.test(await row('小夜').innerText()) && /14:00 起/.test(await row('阿澈').innerText()), `在场时间不对：${await sheet.innerText()}`);
    await sheet.getByRole('radio', { name: '第 2 天' }).click();
    assert(/13:00–15:00/.test(await row('星野ミオ').innerText()), '第二天的时间不对');
    await sheet.getByRole('radio', { name: '第 1 天' }).click();
  });
  await step(s, '改时间不会多出一个人；重新载入后仍在', async () => {
    await sheet.getByRole('button', { name: '识别行程', exact: true }).click();
    await p.locator('#coser-text').fill('小夜 5/1 东8 13:00-15:00');
    await modal.getByRole('radio', { name: '改成新的时间' }).waitFor();
    await modal.getByRole('button', { name: '保存 1 条' }).click();
    await modal.waitFor({ state: 'detached' });
    await p.reload(); await p.locator('.locate-btn').waitFor({ timeout: 20_000 });
    await tab('清单'); await view('Coser');
    assert(await sheet.locator('.info-list > li', { hasText: '小夜' }).count() === 1, '多出了重复的人');
    assert(/13:00–15:00/.test(await row('小夜').innerText()), '时间没有更新');
  });
  await step(s, '加入清单：时段进入路线，未公布结束时间的先由用户决定', async () => {
    await row('小夜').getByRole('button', { name: /加入清单/ }).click();
    await row('示例 Coser 乙').getByRole('button', { name: /加入清单/ }).click();
    await view('活动资料');
    await card('示例企业甲'); await card('虚构社团');
    await row('新作舞台').getByRole('button', { name: /加入清单/ }).click();
    await row('首日海报').getByRole('button', { name: /加入清单/ }).click();
    await until(async () => /已售罄/.test(await p.locator('.toasts').innerText()), '售罄的不应加入');
    await view('我的清单');
    await says(sheet, /13:00–15:00/, '清单没有显示时段');
    await tab('路线');
    await sheet.getByRole('button', { name: /规划 3 个未访问摊位/ }).click();
    await says(sheet, /共 2 站/, '应当只排进两站');
    await says(sheet, /结束时间没有公布/, '没有说明未排入的原因');
    await shot(p, 'info-plan');
    const t = await sheet.locator('.stops').innerText();
    assert(/新作舞台[\s\S]*小夜/.test(t), `顺序不对：${t}`);
  });
  await step(s, '地图：区域标记与卡片，屋顶不能导航', async () => {
    await tab('地图');
    await p.locator('#search').fill('示例 Coser 丙');
    await p.locator('.hits button[role]', { hasText: '示例 Coser 丙' }).first().click();
    await says(sheet, /没有可靠的通行数据/, '屋顶没有提示');
    assert(await sheet.getByRole('button', { name: '导航' }).isDisabled(), '屋顶不应能导航');
    await p.locator('#search').fill('示例 Coser 甲');
    // 等新结果出来再点，否则机器忙时会点到上一次的结果
    await p.locator('.hits button[role]', { hasText: '示例 Coser 甲' }).first().click();
    await says(sheet, /东8|東8/, '没有打开 Cosplay 区');
    await shot(p, 'info-map');
  });
  await step(s, '中文编码的普通表格：核对列，类型不明的单列', async () => {
    // 「日期,摊号,类型,出演者,角色,时段」与两行内容的 GB18030 字节
    const gb = Buffer.from('c8d5c6da2cccafbac52cc0e0d0cd2cb3f6d1ddd5df2cbdc7c9ab2ccab1b6ce0a323032372d30352d30312cc6f3d2b531313132 2cc9e3d3b02cb2e2cad4bcd72cbdc7c9ab412c31353a30302d31353a33300a323032372d30352d30312cc6f3d2b5313131332cc3d5d6aeceef2cb2e2cad4d2d22c2c0a'.replace(/ /g, ''), 'hex');
    await tab('清单'); await view('活动资料');
    await sheet.getByRole('button', { name: '导入', exact: true }).click();
    await file({ name: '表格.csv', mimeType: 'text/csv', buffer: gb });
    await says(modal, /地点 1，活动 1，物料 0/, '表格内容不对');
    await says(modal, /不认识的类型「谜之物」/, '没有列出不认识的类型');
    await shot(p, 'info-table');
    await modal.getByRole('button', { name: '下一步' }).click();
    await modal.getByRole('button', { name: '导入 2 项' }).click();
    await modal.waitFor({ state: 'detached' });
    await says(sheet, /测试甲|企業-1112/, '表格没有写入'); await view('Coser'); await says(sheet, /测试甲/, '写着摄影的出演者应当列在 Coser');
    await view('活动资料');
    await sheet.getByRole('button', { name: '撤销最近一次导入' }).click();
    await until(async () => !(await sheet.innerText()).includes('测试甲'), '没有撤销');
  });
  await step(s, '备份带上资料，另一台设备导入后时段还在；链接会说明放不下', async () => {
    await view('我的清单');
    await pick(p, '导出与分享');
    await says(modal, /有 3 条带活动时段/, '没有说明链接放不下时段');
    const [d] = await Promise.all([p.waitForEvent('download'), modal.getByRole('button', { name: '保存清单文件' }).click()]);
    const zip = path.join(tmp, 'info.zip'); await d.saveAs(zip);
    const other = await open('2027-05-01T12:10:00+09:00'), q = other.s.page, m = q.getByRole('dialog');
    await q.locator('.tabs button', { hasText: '清单' }).click();
    await pick(q, '批量导入');
    await m.locator('input[type=file]').first().setInputFiles(zip);
    await until(async () => /附带 2 份活动资料/.test(await m.innerText()), '备份里没有资料');
    await m.getByRole('button', { name: '导入 3 条' }).click();
    await until(async () => /13:00–15:00/.test(await q.locator('.sheet').innerText()), '时段没有带过去');
    assert(!other.s.errors.length, other.s.errors.join());
    await other.ctx.close();
  });
  await ctx.close(); server.closeAllConnections(); server.close();
}

// ───────────────────────── 没有平面图、编号只标到馆的展会 ─────────────────────────

async function halls(browser: Browser): Promise<void> {
  const port = 4197, server = await serve(path.join(ROOT, 'apps/navi/dist'), port);
  // 两个场馆互不相干，同时跑
  await Promise.all([hallsAt(browser, port, 'pwtc'), hallsAt(browser, port, 'necc')]);
  server.closeAllConnections(); server.close();
}
async function hallsAt(browser: Browser, port: number, part: 'pwtc' | 'necc'): Promise<void> {
  const ctx = await browser.newContext({ ...MOBILE, timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
  await ctx.clock.setFixedTime(new Date('2027-01-01T10:00:00+08:00'));
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  ctx.setDefaultTimeout(4000 * slow);
  const p = await ctx.newPage(), errors: string[] = [], s: Suite = { name: `halls ${part}`, page: p, errors };
  watch(p, errors); await throttle(p);
  await p.goto(`http://localhost:${port}/`); await p.locator('.locate-btn').waitFor({ timeout: 20_000 });
  const modal = p.getByRole('dialog'), sheet = p.locator('.sheet'), hits = p.locator('.hits');
  const tab = (n: string) => p.locator('.tabs button', { hasText: n }).click();
  const says = (l: typeof modal, re: RegExp, why: string) => until(async () => re.test(await l.innerText()), why);
  const open = async (id: string) => { await tab('更多'); await p.getByLabel('当前展会').selectOption(id); await until(async () => (await p.getByLabel('当前展会').inputValue()) === id, '没有切换展会'); await tab('地图'); };
  const find = async (q: string, code: string, hall: string) => {
    await p.locator('#search').fill(q);
    await until(async () => (await hits.innerText()).includes(code), `搜不到 ${q}`);
    await hits.locator('button', { hasText: code }).first().click();
    await says(sheet, new RegExp(`${code}[^]*${hall}[^]*没有摊位地图，只标到馆`), `${q} 没有标到 ${hall}`);
  };
  const floor = (n: string) => p.locator('.stack-ctl button', { hasText: n }).first().click();

  if (part === 'pwtc') {
  await step(s, '首次打开仍是示例展会；切到萤火虫后写明只标到馆', async () => {
    await p.locator('.event-notice', { hasText: '示例展会' }).waitFor();
    await open('firefly40');
    await p.locator('.event-notice', { hasText: '编号只标到馆' }).waitFor();
    assert(!(await p.locator('.search .kana-btn').count()), '没有假名编号的展会不应显示假名表');
    await shot(p, 'halls-pwtc-map');
  });
  await step(s, '馆号写法：4号馆H02、4H02 都标到 4 号馆；没写馆号时说明怎么写', async () => {
    await find('4H02', '4号馆H02', '4号馆'); await shot(p, 'halls-pwtc-card');
    await p.getByRole('button', { name: '关闭' }).click();
    await p.locator('#search').fill('H02');
    await says(hits, /要写上馆号，例如 1号馆A01/, '没有说明写法');
    await p.locator('#search').fill(''); await p.locator('#search').blur();
  });
  await step(s, '批量导入：标到馆，价格按人民币，认不出馆号的留待修正', async () => {
    await tab('清单'); await pick(p, '批量导入');
    await says(modal, /标到馆，例如/, '没有说明编号写法');
    await modal.locator('textarea').fill('1号馆A01 虚构摊位甲 80元 ★★★\n1号馆B12 虚构摊位乙 ¥35\n4号馆H02 虚构摊位丙 ★★★\n6号馆C03 虚构摊位丁\nH05 虚构摊位戊');
    await says(modal, /识别 5 条，1 条需要处理/, '识别数量不对');
    await says(modal, /认不出是哪个馆，请写上馆号/, '没有说明怎么修正');
    await shot(p, 'halls-import');
    await modal.getByRole('button', { name: /导入 4/ }).click(); await modal.waitFor({ state: 'detached' });
    await says(sheet, /1号馆[\s\S]*¥80/, '清单没有显示馆名和价格'); await shot(p, 'halls-list');
    await sheet.getByText('虚构摊位甲').first().click();
    await sheet.getByRole('button', { name: '编辑' }).first().click();
    await modal.getByText('预算（人民币）').waitFor(); await shot(p, 'halls-editor');
    await modal.getByRole('button', { name: '取消' }).click();
    await tab('地图'); await shot(p, 'halls-pwtc-pins');
  });
  await step(s, '跨馆规划路线，楼上的馆也走得到', async () => {
    await tab('路线'); await p.getByRole('button', { name: /规划 4 个未访问摊位/ }).click();
    await says(sheet, /虚构摊位丁/, '6 号馆没有排进路线'); await shot(p, 'halls-plan');
  });
  await step(s, '保利世贸各层与立体外观', async () => {
    await tab('地图');
    for (const n of ['B1', '1F', '2F', '3F']) { await floor(n); await shot(p, `halls-pwtc-${n}`); }
    await look(p, '3D'); await floor('1F'); await shot(p, 'halls-pwtc-3d');
    await floor('B1'); await shot(p, 'halls-pwtc-3d-B1');
    await look(p, '全馆'); await shot(p, 'halls-pwtc-stack');
    await look(p, '2D');
  });
  await step(s, '入场路线：琶洲站到入口，停车说明不提东京', async () => {
    await pick(p, '入场路线与停车场', '地图选项');
    await p.locator('.toasts').getByRole('button', { name: '看全部' }).click(); await shot(p, 'halls-pwtc-access');
    await pick(p, '入场路线与停车场', '地图选项');
  });
  } else {
  await step(s, 'BilibiliWorld 2026：3A24、4.1H A22 各标到对应的馆', async () => {
    await open('bw2026'); await shot(p, 'halls-necc-map');
    await find('3A24', '3A24', '3H'); await shot(p, 'halls-necc-card');
    await p.getByRole('button', { name: '关闭' }).click();
    await find('4.1H A22', '4A22', '4\\.1H');
    await p.getByRole('button', { name: '关闭' }).click();
  });
  await step(s, '国展中心各层与立体外观', async () => {
    const names = await p.locator('[aria-label="楼层"] button').allInnerTexts();
    assert(names.length === 3, `楼层按钮是 ${names.join()}`);
    for (const [i, n] of names.entries()) { await p.locator('[aria-label="楼层"] button').nth(i).click(); await shot(p, `halls-necc-${n.trim()}`); }
    await look(p, '3D'); await shot(p, 'halls-necc-3d');
    await look(p, '全馆'); await shot(p, 'halls-necc-stack');
    await look(p, '2D');
    await pick(p, '入场路线与停车场', '地图选项');
    await p.locator('.toasts').getByRole('button', { name: '看全部' }).click(); await shot(p, 'halls-necc-access');
  });
  await step(s, '换展会后清单各归各的，活动资料表格按馆号定位', async () => {
    await tab('清单'); assert(!(await sheet.innerText()).includes('虚构摊位甲'), '清单串到了别的展会');
    await sheet.getByRole('radio', { name: '活动资料', exact: true }).click();
    await sheet.getByRole('button', { name: '选择文件' }).click();
    const csv = '类型,日期,企业,企业摊号,馆,活动名称,出演者,角色,时段\ncoser,2026-07-11,虚构社,3A24,3H,虚构合影,虚构某甲,虚构角色,13:00-14:00\ncoser,2026-07-11,虚构组,A22,4.1H,虚构合影二,虚构某乙,虚构角色,15:00-16:00\n';
    await modal.locator('input[type=file]').first().setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await says(modal, /活动 2/, '表格没有认出两项活动');
    await modal.getByRole('button', { name: '下一步' }).click();
    await says(modal, /3A24 · 7\/11 13:00–14:00[^]*4A22 · 7\/11 15:00–16:00/, '馆号没有定位'); await shot(p, 'halls-info');
    await modal.getByRole('button', { name: /^导入 \d+ 项/ }).click(); await modal.waitFor({ state: 'detached' });
  });
  }
  await ctx.close();
}

const channel = process.env.E2E_CHANNEL ?? 'msedge';
const browser = await chromium.launch({ channel, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
console.log(`浏览器 ${channel} ${browser.version()}`);
const t0 = performance.now();
// 各套流程互不依赖，同时跑
await Promise.all(Object.entries({ navi, touch, info, halls, pdf, editor, blank: fromBlank }).map(([name, run]) => (only && only !== name ? null : run(browser)))).catch((e) => { failures.push(String(e)); console.error(e); });
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项，用时 ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (const f of failures) console.log(`  ✗ ${f}`);
process.exit(failures.length ? 1 : 0);
