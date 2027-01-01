import { compareVersions, isFormat, tr, validateEvent, validateVenue, type EventPackage, type PackIssue, type PackListing, type VenuePackage } from '@cmmap/core';
import type { MapProject, PictureSpec } from '@cmmap/mapkit';
import { listPacks, putPack } from './db.ts';

/** recipe = 布局规则：没有摊位数据，用户导入官方图后在本机生成同名的展会地图 */
export type PackType = 'venue' | 'event' | 'recipe';
export type PackData = VenuePackage | EventPackage | MapProject;
export interface PackInfo { type: PackType; id: string; version: string; name: string; nameEn?: string; venue?: string; origin: 'builtin' | 'imported' | 'repo' | 'pdf'; load: () => Promise<PackData> }

const url = (f: string) => new URL(`packs/${f}`, document.baseURI).href;

/** 官方只发图片的来源：它的识别参数。来源是 PDF 时为 undefined */
export const pictureOf = (p: MapProject, source: string): PictureSpec | undefined => p.frames.find((f) => f.source === source)?.picture;

/** 内置包 + 用户导入或生成的包；同 id 取版本较新者 */
export async function availablePacks(builtinOnly = false): Promise<PackInfo[]> {
  const out = new Map<string, PackInfo>();
  const put = (p: PackInfo) => { const k = `${p.type}:${p.id}`, old = out.get(k); if (!old || compareVersions(p.version, old.version) >= 0) out.set(k, p); };
  try {
    const res = await fetch(url('index.json'));
    const { packs } = (await res.json()) as { packs: PackListing[] };
    for (const { type, id, version, name, nameEn, venue, file } of packs) put({ type, id, version, name, ...(nameEn ? { nameEn } : {}), ...(venue ? { venue } : {}), origin: 'builtin', load: async () => (await fetch(url(file))).json() });
  } catch (e) { console.warn('读取内置数据包列表失败', e); }
  if (!builtinOnly) for (const r of await listPacks()) {
    const d = r.type === 'recipe' ? (r.data as MapProject).event : (r.data as VenuePackage | EventPackage);
    put({ type: r.type, id: r.id, version: r.version, name: d.name.zh ?? d.name.ja, ...(d.name.en ? { nameEn: d.name.en } : {}), ...('venue' in d ? { venue: d.venue.id } : {}), origin: r.from === 'repo' || r.from === 'pdf' ? r.from : 'imported', load: async () => r.data });
  }
  return [...out.values()];
}

/** 能打开的展会：已有地图的，加上只有布局规则、还没生成地图的 */
export const eventChoices = (packs: readonly PackInfo[]): PackInfo[] => {
  const ready = packs.filter((p) => p.type === 'event');
  return [...ready, ...packs.filter((p) => p.type === 'recipe' && !ready.some((x) => x.id === p.id))];
};
/** 还没有地图的展会：日期、入场口、编号规则都有，只是没有摊位。清单照常可看、可导出 */
export async function pendingEvent(project: MapProject, venue: VenuePackage): Promise<EventPackage> {
  const { buildEvent } = await import('@cmmap/mapkit');
  return buildEvent(project, [], venue);
}
export const isPending = (e: EventPackage): boolean => !e.desks.no.length && !e.corporate.length;

export type PackFrom = 'file' | 'repo' | 'pdf';
export const savePack = (type: PackType, data: PackData, from: PackFrom): Promise<void> => {
  const { id, version } = 'event' in data ? data.event : data;
  return putPack({ key: `${type}:${id}`, type, id, version, data, addedAt: Date.now(), from });
};

/** 安装场馆包、展会包或地图工程（来自文件或仓库）；有错误时拒绝，不影响现有数据 */
export async function importPack(text: string, venues: VenuePackage[], from: 'file' | 'repo' = 'file'): Promise<{ ok: boolean; issues: PackIssue[]; id?: string; type?: PackType; version?: string }> {
  const fail = (code: string, message: string) => ({ ok: false, issues: [{ level: 'error' as const, code, message }] });
  let data: PackData;
  try { data = JSON.parse(text); } catch { return fail('json', tr('文件不是有效的 JSON')); }
  const type = isFormat(data?.format, 'venue') ? 'venue' : isFormat(data?.format, 'event') ? 'event' : isFormat(data?.format, 'project') ? 'recipe' : null;
  if (!type) return fail('format', tr('不是 CMMap 场馆包、展会包或地图工程'));
  const need = type === 'venue' ? null : type === 'event' ? (data as EventPackage).venue?.id : (data as MapProject).event?.venue?.id;
  const venue = venues.find((v) => v.id === need);
  if (type !== 'venue' && !venue) return fail('venue', tr('缺少所需的场馆包「{0}」，请先导入场馆包', [need]));
  let issues: PackIssue[];
  if (type === 'recipe') {
    const p = data as MapProject;
    if (p.minApp && compareVersions(__APP_VERSION__, p.minApp) < 0) return fail('app', tr('这份布局规则需要 CMMap {0} 或更新的版本，请先更新 App', [p.minApp]));
    // 工程里没有地图；用它生成一次空的展会包，元数据有问题会在这里暴露
    try {
      if (p.schema !== 1 || !p.frames.length || !p.sources.length || p.frames.some((f) => !p.sources.some((s) => s.id === f.source)) || [p.event.usage, p.event.closedPortals, p.event.conditions, p.event.notes].some((x) => !Array.isArray(x))) throw new Error('frames');
      issues = validateEvent(await pendingEvent(p, venue!), venue);
    } catch (e) { console.warn(e); return fail('project', tr('地图工程不完整，无法使用')); }
  } else issues = type === 'venue' ? validateVenue(data) : validateEvent(data, venue);
  if (issues.some((i) => i.level === 'error')) return { ok: false, issues };
  await savePack(type, data, from);
  const { id, version } = 'event' in data ? data.event : data;
  return { ok: true, issues, id, type, version };
}
