/**
 * 窄屏与无障碍扫描：在 320 px 宽度下走完全部界面（中文明、暗各一遍，英文一遍），
 * 找出没有名称的控件、过小的点按目标、对比度不足的文字和横向溢出；英文界面里漏译的文字也算问题。
 *   npm run build && npm run ui-scan        加 --shots <目录> 保存截图
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { setLang, tr } from '@cmmap/core';
import '../apps/navi/src/en.ts';
import { pick } from './menu.ts';
import { ROOT } from './paths.ts';
import { serve } from './serve.ts';

const i = process.argv.indexOf('--shots'), shots = i < 0 ? null : process.argv[i + 1]!;
if (shots) fs.mkdirSync(shots, { recursive: true });
const srv = await serve(path.join(ROOT, 'apps/navi/dist'), 4196);
let found = 0;
const b = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await Promise.all(([['zh', 'light'], ['zh', 'dark'], ['en', 'light']] as const).map(async ([lang, colorScheme]) => {
  /** 中文原文 → 这一遍所用语言的文字 */
  const L = (zh: string, args?: readonly unknown[]): string => { setLang(lang); const t = tr(zh, args); setLang('zh'); return t; };
  const ctx = await b.newContext({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Tokyo', locale: lang === 'en' ? 'en-US' : 'zh-CN', colorScheme });
  ctx.setDefaultTimeout(6000);
  // 不连外网：更新提示会随仓库现状变化，影响结果
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  await ctx.clock.setFixedTime(new Date('2027-05-01T09:50:00+09:00'));
  const p = await ctx.newPage();
  await p.goto('http://localhost:4196/'); await p.locator('.locate-btn').waitFor();
  const scan = async (name: string) => {
    await p.waitForTimeout(350);
    const r = await p.evaluate(() => {
      const out: string[] = [], vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      const root = document.querySelector('dialog[open]') ?? document.body;
      const lum = (c: number[]) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0]! + 0.7152 * f[1]! + 0.0722 * f[2]!; };
      const parse = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number);
      const bgOf = (e: Element | null): number[] => { while (e) { const c = parse(getComputedStyle(e).backgroundColor); if (c.length === 3 || (c[3] ?? 0) > 0.95) return c; e = e.parentElement; } return [255, 255, 255]; };
      for (const e of root.querySelectorAll('button, a, input, select, textarea, [role=button]')) {
        if (!vis(e) || e.closest('.maplibregl-map')) continue;
        const el = e as HTMLInputElement, name = e.getAttribute('aria-label') || e.textContent?.trim() || el.labels?.[0]?.textContent?.trim() || e.querySelector('[aria-label]')?.getAttribute('aria-label') || '';
        if (!name) out.push(`无名称 ${e.outerHTML.slice(0, 90)}`);
        const r = e.getBoundingClientRect();
        if ((Math.round(r.height) < 24 || Math.round(r.width) < 24) && !e.closest('label') && !(e.tagName === 'A' && getComputedStyle(e).display === 'inline')) out.push(`太小 ${Math.round(r.width)}×${Math.round(r.height)} ${name.slice(0, 20)} <${e.tagName}>`);
        if (r.right > innerWidth + 1) out.push(`超出右侧 ${name.slice(0, 20)} ${Math.round(r.right)}`);
      }
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), seen = new Set<string>();
      while (w.nextNode()) { const t = w.currentNode.textContent!.trim(), e = w.currentNode.parentElement!; if (!t || !vis(e) || e.closest('.maplibregl-map, option, :disabled, .done, .off')) continue; const cs = getComputedStyle(e), a = lum(parse(cs.color)), c = lum(bgOf(e)), k = (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05), big = parseFloat(cs.fontSize) >= 18.6 && Number(cs.fontWeight) >= 700; if (k < (big ? 3 : 4.5)) { const s = `对比度 ${k.toFixed(2)} ${t.slice(0, 16)} .${e.className}`; if (!seen.has(s)) { seen.add(s); out.push(s); } } }
      for (const e of document.querySelectorAll('.sheet-body, .modal-body')) if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.className} 横向溢出 ${e.scrollWidth}>${e.clientWidth}`);
      return out;
    });
    if (lang === 'en') r.push(...await p.evaluate(() => {
      const root = document.querySelector('dialog[open]') ?? document.body, cjk = /[\u3040-\u30ff\u4e00-\u9fff]/, out = new Set<string>();
      // 编号与假名读音保持日文；设施名下方附注现场标识上的日文原名
      const check = (t: string | null | undefined, e: Element) => { const rest = (t ?? '').replace(/(?:[東西南]|企業)\s?[ぁ-んァ-ヶA-Za-z]?(?=[-\d\s＿_]|$)|[ぁ-んァ-ヶ][-\s]?\d+|[ぁ-んァ-ヶ] = |\d号馆[A-Z]\d+/g, ''); if (cjk.test(rest) && !e.closest('[lang=ja], .maplibregl-map, .picker .segmented, .kana, .title p, pre, textarea') && !/中文|语言|コミ/.test(rest)) out.add(`漏译 ${rest.trim().slice(0, 40)}`); };
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const e = w.currentNode.parentElement!; if (!e.closest('script, style, [lang]:not(html)')) check(w.currentNode.textContent, e); }
      for (const e of root.querySelectorAll('[aria-label], [title], [placeholder]')) for (const a of ['aria-label', 'title', 'placeholder']) if (!(a === 'placeholder' && e.tagName === 'TEXTAREA')) check(e.getAttribute(a), e);
      return [...out];
    }));
    found += r.length;
    if (shots) await p.screenshot({ path: path.join(shots, `n-${lang}-${colorScheme}-${name}.png`) });
    console.log(`[${lang} ${colorScheme}] ${name}:`, r.length ? '\n   ' + r.join('\n   ') : '无问题');
  };
  const tab = (n: string) => p.locator('.tabs button', { hasText: L(n) }).click(), modal = p.getByRole('dialog');
  await scan('1map');
  await p.getByRole('button', { name: L('地图选项') }).click(); await scan('1options'); await p.locator('.menu button', { hasText: L('入场路线与停车场') }).click(); await scan('1overlay'); await p.locator('.toast button').click();
  await tab('路线'); await p.getByRole('button', { name: L('从车站到会场入口') }).click(); await scan('1access'); await p.locator('.modal-body').evaluate((e) => e.scrollTo(0, 9999)); await scan('1access2');
  await modal.getByRole('button', { name: L('关闭'), exact: true }).click(); await tab('地图');
  await p.locator('#search').fill('青海北'); await p.locator('.hits button').first().click(); await scan('1parking');
  await p.locator('#search').fill('国際展示場駅'); await p.locator('.hits button').first().click(); await scan('1station');
  await p.locator('.gates button').nth(1).click(); await scan('1gate'); await p.getByRole('button', { name: L('结束导航') }).click(); await tab('地图'); await p.locator('#search').fill('');
  await p.locator('.search .kana-btn').click(); await scan('1kana'); await p.locator('.kana button').first().click(); await scan('1keypad'); await modal.getByRole('button', { name: L('关闭') }).click();
  await tab('清单'); await scan('2empty');
  await p.getByRole('button', { name: L('更多操作') }).click(); await scan('2menu'); await p.locator('.menu button', { hasText: L('批量导入') }).click();
  await p.locator('#import-text').fill(lang === 'en' ? '東シ45b Aozora ¥1500 ★★★ #new #set\n東ト20 Night Books ★★ by 10:40\n西ぬ03a A circle with a very very long name to test wrapping ¥800\n企業1111 Stand ★\n東め03a wrong' : '東シ45b 青空工房 ¥1500 ★★★ #新刊 #套装\n東ト20 夜行书店 ★★ 10:40前\n西ぬ03a 名字非常非常长的一个社团名称用来测试换行 ¥800\n企業1111 立牌 ★\n東め03a 错');
  await scan('3import'); await modal.getByRole('button', { name: L('导入 {0}', [4]), exact: true }).click();
  await p.getByRole('button', { name: L('筛选'), exact: true }).click(); await scan('4filter'); await modal.getByRole('button', { name: L('完成') }).click();
  await scan('5list'); await pick(p, '选择多个', '更多操作', L); await p.getByRole('button', { name: L('全选'), exact: true }).click(); await scan('5batch'); await p.locator('.batch button').first().click(); await scan('5batch-menu'); await p.keyboard.press('Escape'); await p.locator('.panel-head').getByRole('button', { name: L('完成') }).click();
  await p.locator('.sheet').getByText(lang === 'en' ? 'Aozora' : '青空工房').click(); await scan('6card'); await p.getByRole('button', { name: L('编辑') }).click(); await scan('7edit'); await modal.getByRole('button', { name: L('取消') }).click(); await p.locator('.sheet').getByRole('button', { name: L('关闭') }).click();
  await p.locator('.locate-btn').click(); await scan('8locate'); await modal.getByRole('button', { name: L('关闭') }).click();
  await tab('路线'); await scan('9config'); await p.locator('.sheet .btn.primary').first().click(); await p.locator('.stops').waitFor(); await scan('10plan');
  await p.getByRole('button', { name: L('开始导航') }).click(); await scan('11nav'); await tab('地图'); await scan('12banner'); await tab('更多'); await scan('13more'); await p.locator('.more').getByRole('button', { name: L('地图数据包') }).click(); await scan('13packs'); await modal.getByRole('button', { name: L('关闭'), exact: true }).click();
  await p.getByRole('button', { name: L('从官方 PDF 生成地图') }).click(); await modal.locator('.pdfs li').first().waitFor(); await scan('14build'); await modal.getByRole('button', { name: L('关闭'), exact: true }).click();
  await p.getByRole('button', { name: L('声明、隐私、数据来源与许可') }).click(); await scan('15about'); await p.locator('.modal-body').evaluate((e) => { for (const d of e.querySelectorAll('details[lang]')) (d as HTMLDetailsElement).open = true; }); await scan('15about-all'); await modal.getByRole('button', { name: L('关闭'), exact: true }).click();
  // 活动资料与 Coser：英文一遍把示例里的中文名换掉，只查界面文字
  let n = 0;
  const plain = (v: unknown, k = ''): unknown => (Array.isArray(v) ? v.map((x) => plain(x, k)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([q, x]) => [q, plain(x, q)])) : typeof v === 'string' && !['code', 'hallLabel'].includes(k) && /[\u3040-\u30ff\u4e00-\u9fff]/.test(v) ? `Sample ${++n}` : v);
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/IMPORT.demo.json'), 'utf8'));
  const sheet = p.locator('.sheet'), view = (t: string) => sheet.getByRole('radio', { name: L(t), exact: true }).click(), row = (i: number) => sheet.locator('.info-list > li').nth(i);
  await tab('清单'); await view('活动资料'); await scan('16info-empty'); await view('Coser'); await scan('16coser-empty');
  await sheet.getByRole('button', { name: L('识别行程'), exact: true }).click();
  await p.locator('#coser-text').fill(lang === 'en' ? 'Mio Day1 11:00-12:30 East 8 Alice\nDay1 14:00 onwards rooftop\nThanks for all your support' : '星野ミオ 1日目 11:00〜12:30 東8 アリス\n5/1 14時頃から 屋上\n随便一行说明文字'); await p.waitForTimeout(400); await scan('16coser-read');
  await p.locator('.modal-body').evaluate((e) => e.scrollTo(0, 9999)); await scan('16coser-read2'); await modal.getByRole('button', { name: L('保存 {0} 条', [1]), exact: true }).click(); await modal.waitFor({ state: 'detached' });
  await view('活动资料'); await sheet.getByRole('button', { name: L('导入'), exact: true }).click();
  await modal.locator('input[type=file]').first().setInputFiles({ name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(lang === 'en' ? plain(file) : file)) });
  await modal.locator('.modal-body').getByRole('radio', { name: L('待定位') }).waitFor(); await scan('17preview'); await modal.getByRole('radio', { name: L('待定位') }).click(); await scan('17pending'); await modal.getByRole('button', { name: L('导入 {0} 项', [22]), exact: true }).click(); await modal.waitFor({ state: 'detached' });
  await scan('17info'); for (let i = await sheet.locator('.info-card > .info-main').count() - 1; i >= 0; i--) await sheet.locator('.info-card > .info-main').nth(i).click(); await scan('17info-group'); for (let i = await sheet.locator('.info-list > li').count() - 1; i >= 0; i--) await row(i).locator('.info-main').click();
  await scan('17info-open'); await sheet.locator('.sheet-body').evaluate((e) => e.scrollTo(0, 99999)).catch(() => undefined); await scan('17info-end');
  await view('Coser'); await scan('17coser'); await row(0).locator('.info-main').click(); await scan('17coser-open');
  await row(1).getByRole('button').last().click(); await p.waitForTimeout(200);
  await view('活动资料'); await sheet.getByRole('button', { name: L('导入'), exact: true }).click(); await p.locator('#import-text').fill('date,booth,type,performer,time\n2027-05-01,1112,photo,Test A,15:00-15:30\n2027-05-01,1113,???,Test B,'); await p.waitForTimeout(500); await scan('18table');
  // 没有摊位地图、只标到馆的展会
  for (const [id, code] of [['firefly40', '4号馆H02'], ['bw2026', '3A24']] as const) {
    if (await modal.count()) await modal.getByRole('button', { name: L('关闭'), exact: true }).first().click();
    await tab('更多'); await p.locator('.more select').first().selectOption(id); await scan(`18${id}-more`); await tab('地图'); await p.waitForTimeout(400); await scan(`18${id}-map`);
    await p.locator('#search').fill('H02'); await scan(`18${id}-none`); await p.locator('#search').fill(code); await p.locator('.hits button').first().click(); await scan(`18${id}-card`); await p.locator('#search').fill('');
    await tab('路线'); await p.getByRole('button', { name: L('从车站到会场入口') }).click(); await scan(`18${id}-access`); await modal.getByRole('button', { name: L('关闭'), exact: true }).click();
    await tab('地图'); await p.locator('.locate-btn').click(); await p.locator('#locate-text').fill(code); await scan(`18${id}-locate`); await modal.getByRole('button', { name: L('关闭'), exact: true }).click();
    await tab('清单'); await p.locator('.sheet').getByRole('radio', { name: L('我的清单'), exact: true }).click(); await scan(`18${id}-list`);
    await pick(p, '批量导入', '更多操作', L); await p.locator('#import-text').fill(`${code} ${lang === 'en' ? 'Aozora' : '虚构摊位'} ¥80\nH05 X`); await scan(`18${id}-import`);
    await modal.getByRole('button', { name: L('导入 {0}', [1]), exact: true }).click(); await modal.waitFor({ state: 'detached' });
    await p.locator('.sheet').getByText(lang === 'en' ? 'Aozora' : '虚构摊位').first().click(); await p.getByRole('button', { name: L('编辑') }).first().click(); await scan(`18${id}-edit`); await modal.getByRole('button', { name: L('取消'), exact: true }).click();
  }
}));
// 全面屏：刘海、状态栏、手势条占据的区域里不能有按钮
for (const [name, width, height, i] of [['竖屏', 393, 852, { top: 48, bottom: 24, left: 0, right: 0 }], ['横屏·左', 852, 393, { top: 24, bottom: 16, left: 48, right: 0 }], ['横屏·右', 852, 393, { top: 24, bottom: 16, left: 0, right: 48 }], ['折叠屏', 640, 1114, { top: 24, bottom: 16, left: 0, right: 0 }]] as const) {
  const ctx = await b.newContext({ viewport: { width, height }, locale: 'zh-CN', serviceWorkers: 'block' }), p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  await (await ctx.newCDPSession(p)).send('Emulation.setSafeAreaInsetsOverride', { insets: { ...i } });
  await p.goto('http://127.0.0.1:4196/'); await p.locator('canvas').waitFor(); await p.waitForTimeout(400);
  const look = async (screen: string) => {
    const r = await p.evaluate((s) => [...(document.querySelector('dialog[open]') ?? document).querySelectorAll('button, input, select, a[href]')].flatMap((e) => {
      const q = e.getBoundingClientRect();
      if (!q.width || !e.checkVisibility() || e.closest('.sheet-body, .modal > .form')) return [];
      return q.top < s.top || q.left < s.left || q.right > innerWidth - s.right || q.bottom > innerHeight - s.bottom ? [`被系统区域遮挡 ${(e.getAttribute('aria-label') ?? e.textContent ?? '').slice(0, 14)}`] : [];
    }), i);
    console.log(`[${name}] ${screen}: ${r.length ? `\n   ${r.join('\n   ')}` : '无问题'}`); found += r.length;
    if (shots) await p.screenshot({ path: path.join(shots, `n-${name}-${screen}.png`) });
  };
  await look('地图');
  await p.getByRole('navigation').getByRole('button', { name: '清单' }).click(); await p.waitForTimeout(300); await look('清单');
  await pick(p, '批量导入'); await p.waitForTimeout(300); await look('导入');
  await ctx.close();
}
await b.close(); srv.close();
console.log(found ? `\n共 ${found} 处需要处理` : '\n没有发现问题');
process.exit(found ? 1 : 0);
