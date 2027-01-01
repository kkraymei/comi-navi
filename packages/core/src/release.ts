/** 检查更新用到的纯函数：版本比较、GitHub Release 解析、数据包目录比较。联网部分在应用里。 */

import { isFormat, type Format } from './format.ts';

/** 按数字逐段比较；v 前缀与 +构建号忽略，预发布版（0.2.0-rc.1）早于正式版 */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => { const [main = '', pre] = v.trim().replace(/^v/i, '').split('+')[0]!.split(/-(.*)/s); return { n: main.split('.').map((x) => Number.parseInt(x, 10) || 0), pre }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.n.length, y.n.length); i++) { const d = (x.n[i] ?? 0) - (y.n[i] ?? 0); if (d) return Math.sign(d); }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return Math.sign(x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}

export interface ReleaseInfo {
  version: string;
  /** 发布页 */
  url: string;
  notes: string;
  publishedAt: string;
  apk: { url: string; name: string; size: number } | null;
}

/** 解析 GitHub `releases/latest` 的回应。链接必须指向预期的仓库，否则视为无效。仓库改名前后的两个名字都可以列出 */
export function parseRelease(json: unknown, repos: string | readonly string[]): ReleaseInfo | null {
  const r = json as { tag_name?: unknown; html_url?: unknown; body?: unknown; published_at?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown } | null;
  const url = typeof r?.html_url === 'string' ? r.html_url : '', base = [repos].flat().map((x) => `https://github.com/${x}/releases/`).find((x) => url.startsWith(x));
  if (!r || !base || r.draft || r.prerelease || typeof r.tag_name !== 'string' || !/^v?\d+\.\d+\.\d+/.test(r.tag_name)) return null;
  const assets = (Array.isArray(r.assets) ? r.assets : []) as { name?: unknown; browser_download_url?: unknown; size?: unknown }[];
  const apk = assets.find((a) => typeof a.name === 'string' && a.name.endsWith('.apk') && typeof a.browser_download_url === 'string' && a.browser_download_url.startsWith(`${base}download/`));
  return {
    version: r.tag_name.replace(/^v/, ''), url,
    notes: typeof r.body === 'string' ? r.body.slice(0, 4000) : '', publishedAt: typeof r.published_at === 'string' ? r.published_at : '',
    apk: apk ? { url: apk.browser_download_url as string, name: apk.name as string, size: Number(apk.size) || 0 } : null,
  };
}

export interface PackListing {
  /** recipe = 布局规则：只含解析参数，地图由用户在本机用官方 PDF 生成 */
  type: 'venue' | 'event' | 'recipe';
  id: string;
  version: string;
  name: string;
  /** 展会包依赖的场馆 */
  venue?: string;
  /** 相对目录文件的路径 */
  file: string;
  /** 英文名；旧目录没有 */
  nameEn?: string;
  size: number;
  sha256: string;
  /** 需要这个版本以上的 App 才用得了 */
  minApp?: string;
}
export interface PackIndex { format: Format<'index'>; schema: 1; packs: PackListing[]; /** 旧版 App 不认得的数据包单独放：0.5.0 及以前只读 packs，不会看到它们 */ gated?: PackListing[] }

/** @param app 当前 App 版本；要求更高版本的数据包不列出 */
export function parsePackIndex(json: unknown, app?: string): PackListing[] {
  const x = json as Partial<PackIndex> | null;
  if (!isFormat(x?.format, 'index') || x.schema !== 1 || !Array.isArray(x.packs)) return [];
  return [...x.packs, ...(Array.isArray(x.gated) ? x.gated : []).filter((p) => app && typeof p?.minApp === 'string' && compareVersions(app, p.minApp) >= 0)].filter((p) => (p?.type === 'venue' || p?.type === 'event' || p?.type === 'recipe') && typeof p.id === 'string' && typeof p.version === 'string' && typeof p.name === 'string'
    && typeof p.sha256 === 'string' && /^[0-9a-f]{64}$/.test(p.sha256) && typeof p.file === 'string' && /^(?!.*\.\.)[\w./-]+\.json$/.test(p.file) && !p.file.startsWith('/'));
}

/** 本机没有或版本较旧的数据包；场馆排在展会前，便于依次安装 */
export function newerPacks(remote: readonly PackListing[], local: readonly { type: string; id: string; version: string }[]): (PackListing & { installed: string | null })[] {
  return remote.map((r) => ({ ...r, installed: local.find((l) => l.type === r.type && l.id === r.id)?.version ?? null }))
    .filter((r) => !r.installed || compareVersions(r.version, r.installed) > 0)
    .sort((a, b) => Number(a.type !== 'venue') - Number(b.type !== 'venue'));
}
