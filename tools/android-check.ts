/**
 * 在已连接的 Android 设备或模拟器上验收安装包的原生部分（网页部分由 e2e.ts 覆盖）。
 *   npm run apk -- --debug && npm run android-check -- <设备序列号>  [--shots <目录>] [--only <步骤名的正则>]
 * 使用调试包，应用 id 带 .debug 后缀，不会动到已安装的正式版。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { _android, type AndroidDevice, type Page } from 'playwright-core';
import type { MapProject } from '@cmmap/mapkit';
import { createEntry, encodeShare, GeoFrame, type VenuePackage } from '../packages/core/src/index.ts';
import { checked, look, pick } from './menu.ts';
import { ROOT } from './paths.ts';
import { findSource } from './picture.ts';
import { samplePicture } from './sample-picture.ts';

const args = process.argv.slice(2), si = args.indexOf('--shots'), shots = si < 0 ? null : args.splice(si, 2)[1]!;
const oi = args.indexOf('--only'), only = oi < 0 ? null : new RegExp(args.splice(oi, 2)[1]!);
const serial = args.find((a) => !a.startsWith('--'));
const PKG = 'io.github.kkraymei.cominavi.debug', ACT = `${PKG}/io.github.kkraymei.cominavi.MainActivity`;
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
const apk = path.join(ROOT, 'release', `CMMap-${version}-debug.apk`);
const devices = await _android.devices();
const d = (serial ? devices.find((x) => x.serial() === serial) : devices[0]) as AndroidDevice;
if (!d) { console.error(`找不到设备。已连接：${devices.map((x) => x.serial()).join('、') || '无'}`); process.exit(1); }
if (!fs.existsSync(apk)) { console.error('没有调试包，请先运行 npm run apk -- --debug'); process.exit(1); }
if (shots) fs.mkdirSync(shots, { recursive: true });

const sh = async (c: string) => (await d.shell(c)).toString().trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const front = () => sh('dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"');
const key = (k: string) => sh(`input keyevent ${k}`);
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }
async function until(f: () => Promise<boolean>, m: string, ms = 8000): Promise<void> { for (const t = Date.now(); Date.now() - t < ms; await sleep(150)) if (await f().catch(() => false)) return; throw new Error(m); }
const page = async (): Promise<Page> => { const p = await (await d.webView({ pkg: PKG }, { timeout: 10_000 })).page(); p.setDefaultTimeout(6000); await p.locator('canvas').waitFor(); return p; };
const shot = async (n: string) => { if (shots) fs.writeFileSync(path.join(shots, `apk-${n}.png`), await d.screenshot()); };
let bad = 0, n = 0, p!: Page;
async function step(name: string, f: () => Promise<string | void>): Promise<void> {
  // 后面的步骤都要用到前两步的状态
  if (only && n >= 2 && !only.test(name)) return;
  const t = Date.now(); n++;
  try { const note = await f(); console.log(`  ✓ ${name}  ${Date.now() - t} ms${note ? `  ${note}` : ''}`); }
  catch (e) { bad++; console.log(`  ✗ ${name}\n      ${(e as Error).message.split('\n')[0]}`); await shot(`fail-${n}`); }
}
const tab = (name: string) => p.getByRole('navigation').getByRole('button', { name }).click();
const mine = async () => (await front()).includes(PKG);
const modal = (title: string) => p.locator('dialog[open]', { hasText: title });

console.log(`${d.serial()}  ${d.model()}  Android ${await sh('getprop ro.build.version.release')}  WebView ${(await sh('dumpsys webviewupdate | grep -m1 "Current WebView package"')).replace(/^.*, |\)$/g, '')}`);
await sh(`pm uninstall ${PKG}; settings put system accelerometer_rotation 0; settings put system user_rotation 0; settings put global hide_error_dialogs 1`);
execFileSync(process.env.ADB ?? 'adb', ['-s', d.serial(), 'install', '-r', apk], { stdio: 'ignore' });

await step('首次启动并显示地图', async () => {
  const t = /TotalTime: (\d+)/.exec(await sh(`am start -W -n ${ACT}`))?.[1];
  p = await page();
  assert(await p.evaluate(() => (globalThis as unknown as { Capacitor: { isNativePlatform(): boolean } }).Capacitor.isNativePlatform()), '没有识别为安装包');
  await sleep(1200); await shot('map');
  return `启动 ${t} ms`;
});
await step('批量导入', async () => {
  await tab('清单'); await pick(p, '批量导入');
  await p.getByLabel('要导入的文字').fill('東シ45b 示例A ¥1500 ★★★\n東ト20 示例B ★★\n西ぬ03a 示例C\n企業1111 示例D');
  await p.getByRole('button', { name: '导入 4' }).click();
  await p.getByText('東シ-45b').first().waitFor();
});
await step('返回键：弹窗 → 地图 → 退到后台，再回来状态不变', async () => {
  await pick(p, '导出与分享'); await modal('导出与分享').waitFor();
  await key('BACK'); await modal('导出与分享').waitFor({ state: 'detached' }); assert(await mine(), '返回键直接退出了');
  await key('BACK'); await until(async () => (await p.locator('.tabs [aria-current]').innerText()).includes('地图'), '没有回到地图');
  await key('BACK'); await until(async () => !(await mine()), '没有退到后台');
  await sh(`am start -n ${ACT}`); await until(mine, '没有回到前台');
});
await step('地图手势：来回拖动不误触，长按放点', async () => {
  const [w, h] = (await sh('wm size')).match(/(\d+)x(\d+)/)!.slice(1).map(Number) as [number, number], at = (x: number, y: number) => `${Math.round(w * x)} ${Math.round(h * y)}`;
  await tab('地图');
  const card = p.locator('.sheet.card');
  await sh(`input swipe ${at(.3, .5)} ${at(.7, .42)} 700; input swipe ${at(.7, .42)} ${at(.3, .5)} 700`); await sleep(700);
  assert(await card.count() === 0, '拖动地图时误弹出卡片');
  await sleep(800); await sh(`input swipe ${at(.5, .45)} ${at(.5, .45)} 900`);
  await card.waitFor(); await key('KEYCODE_BACK'); await card.waitFor({ state: 'detached' });
});
await step('入场路线叠加层与车站到入口的导航', async () => {
  const toggle = () => pick(p, '入场路线与停车场', '地图选项');
  await toggle(); assert(await checked(p, '入场路线与停车场'), '叠加层没有打开');
  await p.getByRole('button', { name: '看全部', exact: true }).click(); await sleep(1500); await shot('access-map');
  await tab('路线'); await p.getByRole('button', { name: '从车站到会场入口' }).click(); await sleep(400); await shot('access');
  await modal('从车站到会场入口').getByRole('button', { name: /国际展示场站/ }).first().click();
  await p.locator('.nav-view').getByRole('heading', { name: '西南入口' }).waitFor(); await sleep(1200); await shot('access-nav');
  await p.getByRole('button', { name: '结束导航' }).click(); await tab('地图'); await toggle();
});
await step('复制分享链接', async () => {
  await tab('清单'); await pick(p, '导出与分享');
  await p.getByRole('button', { name: '复制链接' }).click();
  await p.getByText('链接已复制').waitFor();
});
await step('发送链接与文件：打开系统分享面板', async () => {
  for (const name of ['发送', '发送文件']) {
    await modal('导出与分享').getByRole('button', { name, exact: true }).click();
    await until(async () => /Chooser|Resolver|intentresolver/i.test(await front()), `「${name}」没有打开系统分享面板`);
    await sleep(500); await shot(`share-${name}`);
    await key('BACK'); await until(mine, '分享后没有回到应用');
  }
  await key('BACK');
});
const code = `cmmap://list#s=${encodeShare({ format: 'cmmap.list', schema: 1, eventId: 'demo', exportedAt: '2026-12-31T00:00:00Z', entries: [createEntry('demo', { code: '南c-12a', name: '来自链接' })] })}`;
await step('保存备份到手机存储', async () => {
  // 默认目录因设备而异：下载目录，或模拟器与电脑的共享文件夹
  const find = `find /sdcard/Download /mnt/shared -name 'cmmap-*.zip' 2>/dev/null`, before = (await sh(find)).split('\n');
  await pick(p, '导出与分享'); await modal('导出与分享').getByRole('button', { name: '保存清单文件' }).click();
  await until(async () => /documentsui/i.test(await front()), '没有打开系统的保存对话框'); await sleep(900); await shot('save');
  await sh('uiautomator dump /sdcard/ui.xml');
  const b = /resource-id="android:id\/button1"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(await sh('cat /sdcard/ui.xml; rm /sdcard/ui.xml'));
  assert(b, '找不到「保存」按钮'); await sh(`input tap ${(+b[1]! + +b[3]!) / 2} ${(+b[2]! + +b[4]!) / 2}`);
  await p.getByText('已保存').waitFor();
  const f = (await sh(find)).split('\n').find((x) => x && !before.includes(x)); assert(f, '没有找到保存的文件');
  assert((await sh(`head -c 2 '${f}'`)) === 'PK', '保存的内容不对'); await sh(`rm '${f}'`);
  await key('BACK');
  return path.posix.basename(f);
});
await step('分享链接：运行中打开', async () => {
  await sh(`am start -a android.intent.action.VIEW -d '${code}' ${PKG}`);
  await modal('导入清单').waitFor(); await key('BACK'); await modal('导入清单').waitFor({ state: 'detached' });
});
await step('更名前生成的 cominavi:// 链接仍能打开', async () => {
  await sh(`am start -a android.intent.action.VIEW -d '${code.replace('cmmap://', 'cominavi://')}' ${PKG}`);
  await modal('导入清单').waitFor(); await key('BACK'); await modal('导入清单').waitFor({ state: 'detached' });
});
await step('分享链接：冷启动打开', async () => {
  await sh(`am force-stop ${PKG}`);
  await sh(`am start -W -a android.intent.action.VIEW -d '${code}' ${PKG}`);
  p = await page(); await modal('导入清单').waitFor(); await shot('deeplink'); await key('BACK'); await modal('导入清单').waitFor({ state: 'detached' });
});
await step('由 PDF 在本机生成地图（旧 WebView 也能用）', async () => {
  const dir = path.join(ROOT, 'packs/events/demo'), project = JSON.parse(fs.readFileSync(path.join(dir, 'demo.project.json'), 'utf8')) as { event: Record<string, unknown> };
  Object.assign(project.event, { id: 'mine', name: { ja: '自作サンプル', zh: '自制展会' }, sample: false });
  await tab('更多'); await p.locator('.more').getByRole('button', { name: /^地图数据包/ }).click(); await modal('地图数据包').locator('input[type=file]').setInputFiles({ name: 'mine.project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  const m = modal('从官方图生成地图'); await m.locator('.pdfs li').waitFor();
  await m.locator('input[type=file][accept*=pdf]').setInputFiles({ name: 'demo.pdf', mimeType: 'application/pdf', buffer: fs.readFileSync(path.join(dir, 'demo.pdf')) });
  await m.getByText('已选择，版本一致').waitFor(); await m.getByRole('button', { name: '生成地图', exact: true }).click();
  await m.waitFor({ state: 'detached', timeout: 60_000 }); await tab('更多');
  assert((await p.getByLabel('当前展会').inputValue()) === 'mine', '没有切换到生成的展会');
  await p.getByLabel('当前展会').selectOption('demo'); await tab('地图');
});
await step('由图片在本机认出编号并生成地图（旧 WebView 也能用）', async () => {
  const pic = samplePicture(JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/venues/necc-shanghai/necc-shanghai.venue.json'), 'utf8')) as VenuePackage);
  await tab('更多'); await p.locator('.more').getByRole('button', { name: /^地图数据包/ }).click(); await modal('地图数据包').locator('input[type=file]').setInputFiles({ name: 'p.project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pic.project)) });
  const m = modal('从官方图生成地图'); await m.locator('.pdfs li').waitFor();
  await m.locator('input[type=file][accept*=image]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: pic.png() });
  await m.getByText('已选择').waitFor(); await m.getByRole('button', { name: '生成地图', exact: true }).click();
  await m.waitFor({ state: 'detached', timeout: 60_000 });
  await until(async () => /112 桌，企业 3 个/.test(await p.locator('.toasts').innerText()), '摊位数量不对');
  await p.locator('#search').fill('1.1 b33'); await p.locator('.hits button').first().click(); await p.getByRole('heading', { name: '壹B-33' }).waitFor();
  await tab('更多'); await p.getByLabel('当前展会').selectOption('demo'); await tab('地图');
});
const cp33 = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/recipes/cp33.project.json'), 'utf8')) as MapProject, big = findSource(path.join(ROOT, '.sources'), cp33.sources[0]!.file, cp33.sources[0]!.sha256);
if (big) await step('用本机保存的官方大图生成 CP33：内存够用，数量正确', async () => {
  await tab('更多'); await p.getByLabel('当前展会').selectOption('cp33'); await p.locator('.more').getByRole('button', { name: '从官方图生成地图' }).click();
  const m = modal('从官方图生成地图'); await m.locator('.pdfs li').waitFor();
  await m.locator('input[type=file][accept*=image]').setInputFiles({ name: 'weibo.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(big) });
  await m.getByText('已选择，版本一致').waitFor({ timeout: 20_000 }); const t = Date.now(); await m.getByRole('button', { name: '生成地图', exact: true }).click();
  let peak = 0;
  await until(async () => { peak = Math.max(peak, Number(/TOTAL PSS:\s+(\d+)/.exec(await sh(`dumpsys meminfo ${PKG}`))?.[1] ?? 0)); return !(await m.isVisible()); }, '三分钟内没有生成完', 180_000);
  const took = Date.now() - t;
  await until(async () => /10244 桌，企业 222 个/.test(await p.locator('.toasts').innerText()), `摊位数量不对：${await p.locator('.toasts').innerText()}`);
  await p.locator('#search').fill('捌甲24'); await p.locator('.hits button').first().click(); await p.getByRole('heading', { name: '捌甲-24' }).waitFor(); await sleep(900); await shot('cp33');
  await look(p, '3D'); await sleep(900); await shot('cp33-3d'); await look(p, '2D');
  await tab('更多'); await p.getByLabel('当前展会').selectOption('demo'); await tab('地图');
  return `${(took / 1000).toFixed(0)} 秒，主进程内存峰值 ${Math.round(peak / 1024)} MB`;
});
await step('广州、上海场馆：编号标到馆，切回示例展会', async () => {
  for (const [id, code, hall] of [['firefly40', '4号馆H02', /4号馆 · 2F/], ['bw2026', '3A24', /3H · 0m/]] as const) {
    await tab('更多'); await p.getByLabel('当前展会').selectOption(id); await tab('地图'); await p.locator('.locate-btn').waitFor();
    await p.locator('#search').fill(code); await p.locator('.hits button').first().click();
    await p.locator('.sheet.card').getByText(hall).waitFor(); await sleep(900); await shot(`halls-${id}`);
    await look(p, '全馆'); await sleep(900); await shot(`halls-${id}-stack`); await look(p, '2D');
    await p.locator('#search').fill('');
  }
  await tab('更多'); await p.getByLabel('当前展会').selectOption('demo'); await tab('地图');
});
await step('规划、导航；进程被结束后恢复到原来的导航', async () => {
  await tab('路线'); await p.getByRole('button', { name: /^规划 \d/ }).click();
  await p.getByRole('button', { name: '开始导航' }).click(); await p.getByRole('button', { name: '结束导航' }).waitFor();
  const title = await p.locator('.nav-view h2').innerText(); await sleep(900); await shot('navigate');
  await sh(`am force-stop ${PKG}`); await sh(`am start -W -n ${ACT}`); p = await page();
  await tab('路线'); assert(await p.locator('.nav-view h2').innerText() === title, '没有恢复导航');
  await p.getByRole('button', { name: '结束导航' }).click();
});
await step('全部内容来自安装包：重新载入、搜索、规划不发出任何外部请求', async () => {
  // 不用飞行模式：通过网络连接的设备会一并失去 adb
  const out: string[] = []; p.on('request', (r) => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith('https://localhost/')) out.push(u); });
  await p.reload(); await p.locator('canvas').waitFor();
  await p.getByLabel('搜索摊位、清单或设施').fill('南c12'); await p.locator('.hits button').first().click(); await p.getByRole('heading', { name: '南c-12' }).waitFor();
  await p.getByRole('button', { name: '导航', exact: true }).click(); await p.getByText('南c-12').first().waitFor();
  const other = out.filter((u) => !/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test(u));
  assert(!other.length, `访问了 ${other[0]}`);
});
await step('定位权限：点了 GPS 才弹出系统询问', async () => {
  await tab('地图');
  await p.getByRole('button', { name: '我在哪里' }).click(); await p.getByRole('button', { name: '室外 GPS' }).click();
  await until(async () => /GrantPermissions|permissioncontroller/i.test(await front()), '没有询问定位权限'); await sleep(400); await shot('gps');
  await key('BACK'); await until(mine, '没有回到应用');
  await sh(`pm grant ${PKG} android.permission.ACCESS_COARSE_LOCATION; pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`);
});
await step('室外 GPS：用模拟坐标定位到车站', async () => {
  const venue = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/venues/tokyo-big-sight/tokyo-big-sight.venue.json'), 'utf8')) as VenuePackage;
  const st = venue.pois.find((x) => x.kind === 'station')!, [lng, lat] = new GeoFrame(venue.georef).toLngLat(st.at);
  await sh(`am force-stop ${PKG}`); await sh(`am start -W -n ${ACT}`); p = await page();
  await sh('appops set com.android.shell android:mock_location allow; cmd location set-location-enabled true');
  for (const x of ['gps', 'network', 'fused']) await sh(`cmd location providers add-test-provider ${x}; cmd location providers set-test-provider-enabled ${x} true`);
  try {
    // 上一步的导航会恢复，先离开路线页
    await tab('地图'); await p.getByRole('button', { name: '我在哪里' }).click(); await p.getByRole('button', { name: '室外 GPS' }).click();
    await until(async () => {
      for (const x of ['gps', 'network', 'fused']) await sh(`cmd location providers set-test-provider-location ${x} --location ${lat.toFixed(6)},${lng.toFixed(6)} --accuracy 8`);
      return p.getByText('GPS 位置').first().isVisible();
    }, '没有采用 GPS 位置', 12_000);
    await sleep(900); await shot('gps-fix');
  } finally { for (const x of ['gps', 'network', 'fused']) await sh(`cmd location providers remove-test-provider ${x}`); }
  return st.name;
});
/** 点系统界面里写着这段文字（或以它为说明）的一项 */
const tapText = async (text: string, ms?: number) => {
  let b: RegExpExecArray | null = null;
  await until(async () => { await sh('uiautomator dump /sdcard/ui.xml'); b = new RegExp(`(?:text|content-desc)="(?:${text})"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`).exec(await sh('cat /sdcard/ui.xml; rm /sdcard/ui.xml')); return !!b; }, `系统界面里没有「${text}」`, ms);
  await sh(`input tap ${(+b![1]! + +b![3]!) / 2} ${(+b![2]! + +b![4]!) / 2}`);
};
const view = async (name: string) => { await tab('清单'); await p.locator('.sheet').getByRole('radio', { name, exact: true }).click(); };
const row = (name: string) => p.locator('.sheet .info-list > li', { hasText: name }).first();
await step('活动资料：从系统文件选择器导入，预览后写入', async () => {
  const name = 'cmmap-demo.import.json', to = `/sdcard/Download/${name}`;
  execFileSync(process.env.ADB ?? 'adb', ['-s', d.serial(), 'push', path.join(ROOT, 'docs/IMPORT.demo.json'), to], { stdio: 'ignore' });
  await sh(`content call --uri content://media --method scan_file --arg ${to}`);
  try {
    await view('活动资料'); await p.locator('.sheet').getByRole('button', { name: '导入', exact: true }).click();
    await modal('批量导入').getByRole('button', { name: '选择文件' }).click({ noWaitAfter: true });
    await until(async () => /documentsui/i.test(await front()), '没有打开系统的文件选择器'); await sleep(900); await shot('pick');
    const pick = name.replace(/\./g, '\\.');
    // 直接能看到就点；否则进下载目录：有的设备是文件夹，有的在侧栏
    await tapText(pick, 1500).catch(async () => { await tapText('Download', 1500).catch(async () => { await tapText('显示根目录|Show roots'); await sleep(500); await tapText('下载|下载内容|Downloads?'); }); await sleep(700); await tapText(pick); }); await until(mine, '选择后没有回到应用');
    await modal('导入活动资料').getByText(/新增 22，更新 0/).waitFor(); await shot('info-preview');
    await modal('导入活动资料').getByRole('button', { name: '导入 22 项' }).click(); await modal('导入活动资料').waitFor({ state: 'detached' });
    await p.locator('.info-card', { hasText: '虚构社团' }).locator('> .info-main').click(); await row('限定扇子派发').waitFor(); await shot('info');
  } finally { await sh(`rm -f ${to}`); for (let i = 0; i < 4 && !(await mine()); i++) { await key('BACK'); await sleep(500); } }
});
await step('Coser 行程：识别、保存、加入清单，进程结束后仍在', async () => {
  await view('Coser'); await p.locator('.sheet').getByRole('button', { name: '识别行程', exact: true }).click();
  const m = modal('识别 Coser 行程');
  await m.getByLabel('行程文字').fill('星野ミオ\n1日目 11:00〜13:00 東8 アリス\n2日目 13:00-15:00 屋上 魔女\n\n小夜 | Day1 | 东8 | 12点-下午2点半 | 雪女');
  await m.getByRole('button', { name: '保存 3 条' }).waitFor(); await shot('coser-read'); await m.getByRole('button', { name: '保存 3 条' }).click(); await m.waitFor({ state: 'detached' });
  assert(/11:00–13:00/.test(await row('星野ミオ').innerText()) && /12:00–14:30/.test(await row('小夜').innerText()), '时段不对');
  await row('小夜').getByRole('button', { name: /加入清单/ }).click(); await row('小夜').getByRole('button', { name: /已在清单里/ }).waitFor(); await shot('coser');
  await sh(`am force-stop ${PKG}`); await sh(`am start -W -n ${ACT}`); p = await page();
  await view('Coser'); await row('小夜').waitFor(); await view('我的清单'); await p.locator('.sheet').getByText(/12:00–14:30/).waitFor();
});
await step('按活动时段规划，搜索能找到 Coser', async () => {
  await tab('路线'); const plan = p.getByRole('button', { name: /^(重新)?规划/ }).first(); await plan.waitFor(); await plan.click();
  await p.locator('.stops').getByText(/12:00–14:30/).waitFor(); await shot('info-plan');
  await tab('地图'); await p.getByLabel('搜索摊位、清单或设施').fill('星野'); await p.locator('.hits button').first().click();
  await row('星野ミオ').waitFor(); await sleep(900); await shot('info-map'); await key('BACK');
});
await step('手指拖动面板、卡片和弹窗', async () => {
  // 页面坐标换成屏幕像素：WebView 占满全屏
  const [w] = (await sh('wm size')).match(/(\d+)x(\d+)/)!.slice(1).map(Number) as [number, number], k = w / (await p.evaluate(() => innerWidth));
  const drag = async (sel: string, dy: number, ms: number) => { const b = (await p.locator(sel).boundingBox())!, x = Math.round((b.x + 60) * k), y = Math.round((b.y + b.height / 2) * k); await sh(`input swipe ${x} ${y} ${x} ${Math.round(y + dy * k)} ${ms}`); await sleep(600); };
  const snap = () => p.locator('.sheet').getAttribute('data-snap');
  await tab('更多'); await sleep(500); assert((await snap()) === 'full', '面板没有展开'); await shot('panel-full');
  await drag('.panel-head', 260, 500); assert((await snap()) === 'half', '标题栏拖不动面板');
  await drag('.panel-head', 330, 200); assert(!(await p.locator('.sheet').count()), '面板没有收起');
  await p.locator('.locate-btn').click(); await sleep(600); await drag('.modal > header', 350, 150); assert(!(await p.locator('dialog[open]').count()), '弹窗没有拉走');
  await p.getByRole('button', { name: '地图选项' }).click(); await sleep(400); await shot('options'); await key('BACK'); await p.locator('.menu').waitFor({ state: 'detached' }); assert(await mine(), '返回键直接退出了');
});
await step('横屏：按钮互不遮挡', async () => {
  await sh('settings put system user_rotation 1'); await sleep(1500); await shot('landscape');
  try {
    const box = async (sel: string) => (await p.locator(sel).last().boundingBox())!;
    const [a, b] = [await box('.ctl-right'), await box('.locate-btn')];
    assert(a.y + a.height <= b.y, '楼层按钮与定位按钮重叠');
  } finally { await sh('settings put system user_rotation 0'); await sleep(1000); }
});
await step('外部链接交给系统浏览器', async () => {
  await sh(`am force-stop ${PKG}`); await sh(`am start -W -n ${ACT}`); p = await page();
  await tab('更多'); await p.getByText('项目主页与问题反馈').click({ noWaitAfter: true, timeout: 2500 }).catch(() => undefined);
  await until(async () => !(await mine()), '没有打开浏览器'); const f = await front(); await sh(`am start -n ${ACT}`); await until(mine, '没有回到应用');
  return /u0 ([\w.]+)/.exec(f)?.[1];
});
await step('状态栏跟随 App 内的配色', async () => {
  await sh(`am force-stop ${PKG}`); await sh(`am start -W -n ${ACT}`); p = await page();
  const bar = async () => { const png = await d.screenshot(); return p.evaluate(async (b64) => { const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()); const c = new OffscreenCanvas(1, 1), g = c.getContext('2d')!; g.drawImage(i, i.width / 2, 8, 1, 1, 0, 0, 1, 1); return g.getImageData(0, 0, 1, 1).data[0]!; }, png.toString('base64')); };
  await tab('更多');
  for (const [name, ok] of [['浅色', (v: number) => v > 200], ['深色', (v: number) => v < 60]] as const) { await p.getByRole('radio', { name }).click(); await sleep(700); await shot(`theme-${name}`); assert(ok(await bar()), `${name}时状态栏颜色不对`);
    await sh('settings put system user_rotation 1'); await sleep(1100); const r = await bar(); await sh('settings put system user_rotation 0'); await sleep(900); assert(ok(r), `${name}时旋转后状态栏颜色不对`); }
});
await step('没有崩溃', async () => { const log = await sh(`logcat -d -b crash | grep -c ${PKG} || true`); assert(log === '0', `崩溃日志 ${log} 条`); });
await sh(`pm uninstall ${PKG}; settings delete global hide_error_dialogs`);
await d.close();
console.log(bad ? `\n失败 ${bad} / ${n} 项` : `\n${n} 项全部通过`);
process.exit(bad ? 1 : 0);
