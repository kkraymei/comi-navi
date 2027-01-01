import { tr, compareVersions, newerPacks, packName, parsePackIndex, parseRelease, type PackListing, type ReleaseInfo, type VenuePackage } from '@cmmap/core';
import { getKv, setKv } from './db.ts';
import { importPack } from './packs.ts';
import { get, openEvent, refreshPacks, set, toast } from './store.ts';

export const APP_VERSION = __APP_VERSION__;
/** 更名后仓库地址没有变：0.2.1 及更早的版本只认这个地址。以后若把仓库改名，GitHub 会重定向，两个名字都要能认 */
export const REPO = 'kkraymei/comi-navi';
const REPOS = [REPO, 'kkraymei/cmmap'];
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const PACKS_BASE = `https://raw.githubusercontent.com/${REPO}/main/packs/`;
const DAY = 24 * 3600_000;

export interface UpdateState {
  status: 'idle' | 'checking' | 'done' | 'failed';
  message?: string;
  at?: number;
  /** 比当前版本新的发布 */
  release?: ReleaseInfo | null;
  packs?: (PackListing & { installed: string | null })[];
  /** 正在下载的数据包 */
  busy?: string;
}

class UpdateError extends Error {}
/** 只取公开文件：不带 Cookie、来源页或任何用户信息 */
async function fetchPublic(url: string, ms = 10_000): Promise<Response | null> {
  let r: Response;
  try { r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache', signal: AbortSignal.timeout(ms) }); }
  catch { throw new UpdateError(navigator.onLine ? tr('连接不上 GitHub，请稍后再试') : tr('当前没有网络，离线功能不受影响')); }
  if (r.status === 404) return null;
  if (r.status === 403 || r.status === 429) throw new UpdateError(tr('GitHub 暂时限制了查询次数，请稍后再试'));
  if (!r.ok) throw new UpdateError(tr('GitHub 返回 {0}，请稍后再试', [r.status]));
  return r;
}

let swRegistration: ServiceWorkerRegistration | null = null;
export const setServiceWorker = (r: ServiceWorkerRegistration): void => { swRegistration = r; };

export async function checkUpdate(): Promise<UpdateState> {
  if (get().update.status === 'checking') return get().update;
  set({ update: { ...get().update, status: 'checking' } });
  try {
    // 网页版先问自己的服务器有没有新版；有的话 main.tsx 会给出「更新」提示
    if (swRegistration) void swRegistration.update().catch(() => undefined);
    const [rel, idx] = await Promise.all([
      fetchPublic(RELEASE_API).then(async (r) => (r ? parseRelease(await r.json(), REPOS) : null)),
      fetchPublic(`${PACKS_BASE}index.json`).then(async (r) => (r ? parsePackIndex(await r.json(), APP_VERSION) : [])),
    ]);
    // 有布局规则的展会一律在本机由官方图生成：即使目录里还留着旧的成品地图，也不下载
    const local = new Set([...idx, ...get().packs].filter((p) => p.type === 'recipe').map((p) => p.id)), offered = idx.filter((p) => p.type !== 'event' || !local.has(p.id));
    set({ update: { status: 'done', at: Date.now(), release: rel && compareVersions(rel.version, APP_VERSION) > 0 ? rel : null, packs: newerPacks(offered, get().packs) } });
    await setKv('updateCheckedAt', Date.now()).catch(() => undefined);
  } catch (e) {
    set({ update: { status: 'failed', message: e instanceof UpdateError ? e.message : tr('GitHub 返回了无法识别的内容') } });
  }
  return get().update;
}

/** 启动后的自动检查：每天最多一次，失败或没有新版本时不打扰 */
export async function autoCheck(): Promise<void> {
  if (!get().settings.autoUpdate || !navigator.onLine) return;
  if (Date.now() - ((await getKv<number>('updateCheckedAt')) ?? 0) < DAY) return;
  const u = await checkUpdate();
  const what = u.release ? `CMMap ${u.release.version}` : u.packs?.[0] && packName(u.packs[0]);
  if (!what || (await getKv<string>('updateNotified')) === what) return;
  await setKv('updateNotified', what);
  toast(tr('有更新：{0}', [what]), { label: tr('查看'), run: () => set({ tab: 'more', selection: null }) });
}

/** 下载并安装数据包；校验指纹与内容，任何一步失败都保留现有数据 */
export async function installPack(p: PackListing): Promise<void> {
  // 展会包可能要求更新的场馆包，先装场馆包
  const dep = p.type === 'event' && get().update.packs?.find((x) => x.type === 'venue' && x.id === p.venue);
  if (dep) { await installPack(dep); if (get().update.packs?.includes(dep)) return; }
  const key = `${p.type}:${p.id}`;
  set({ update: { ...get().update, busy: key } });
  try {
    const r = await fetchPublic(PACKS_BASE + p.file, 60_000);
    if (!r) throw new UpdateError(tr('仓库里没有这个文件'));
    const buf = await r.arrayBuffer();
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (sha !== p.sha256) throw new UpdateError(tr('下载的文件不完整，请重试'));
    const venues = (await Promise.all(get().packs.filter((x) => x.type === 'venue').map((x) => x.load()))) as VenuePackage[];
    const res = await importPack(new TextDecoder().decode(buf), venues, 'repo');
    if (!res.ok) throw new UpdateError(tr('数据包无法使用：{0}', [res.issues.find((i) => i.level === 'error')!.message]));
    await refreshPacks();
    // 正在使用的地图有更新时立即换上；清单与地图分开存放，不受影响
    const cur = get().event;
    if (cur && (p.type === 'event' ? cur.id === p.id : cur.venue.id === p.id)) await openEvent(cur.id);
    set({ update: { ...get().update, packs: (get().update.packs ?? []).filter((x) => x.type !== p.type || x.id !== p.id) } });
    toast(p.type === 'event' && cur?.id !== p.id ? tr('已下载 {0}', [packName(p)]) : tr('{0} 已更新', [packName(p)]), p.type === 'event' && cur?.id !== p.id ? { label: tr('切换'), run: () => void openEvent(p.id).catch((e: Error) => toast(e.message)) } : undefined);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  } finally {
    const { busy: _b, ...rest } = get().update;
    set({ update: rest });
  }
}
