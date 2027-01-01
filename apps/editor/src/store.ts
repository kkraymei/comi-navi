import { useSyncExternalStore } from 'react';
import { isFormat, validateVenue, type EventPackage, type SourceRef, type Vec2, type VenuePackage } from '@cmmap/core';
import { applyAffine, fitAffine, invertAffine, type BuiltFrame, type Frame, type FrameEdits, type MapProject } from '@cmmap/mapkit';
import type { BuildReply, BuildRequest } from './build.worker.ts';
import { getFile, saveFile, saveProject } from './db.ts';
import { frameModel, modelKey, openPdf, sha256, type PdfDoc } from './pdf.ts';

export type Step = 'source' | 'frame' | 'control' | 'booths' | 'network' | 'check';
export type Selection = { kind: 'desk'; at: Vec2 } | { kind: 'node'; i: number } | { kind: 'edge'; i: number } | { kind: 'control'; i: number } | { kind: 'gate'; i: number } | { kind: 'corp'; no: string } | null;
export interface Build { status: 'building' | 'ready' | 'error'; frame: Frame; result?: BuiltFrame; message?: string; ms?: number }

export interface State {
  project: MapProject | null;
  venue: VenuePackage | null;
  venues: { id: string; name: string; file: string }[];
  /** 内置的布局规则：引用官方 PDF，需自行载入 */
  recipes: { id: string; name: string; file: string }[];
  /** 来源 id → 已载入的 PDF */
  docs: Record<string, { doc: PdfDoc; sha: string; name: string }>;
  frameId: string | null;
  step: Step;
  tool: string;
  selection: Selection;
  builds: Record<string, Build>;
  undo: MapProject[];
  redo: MapProject[];
  saved: 'yes' | 'pending' | 'error';
  toast: { text: string; id: number } | null;
  /** 让画布移到某处 */
  focus: { at: Vec2; id: number } | null;
}

let state: State = { project: null, venue: null, venues: [], recipes: [], docs: {}, frameId: null, step: 'source', tool: 'select', selection: null, builds: {}, undo: [], redo: [], saved: 'yes', toast: null, focus: null };
const subs = new Set<() => void>();
export const get = (): State => state;
export function set(p: Partial<State>): void { state = { ...state, ...p }; for (const f of subs) f(); }
export function useEditor<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => sel(state));
}
let n = 0;
export function toast(text: string): void { const id = ++n; set({ toast: { text, id } }); setTimeout(() => { if (state.toast?.id === id) set({ toast: null }); }, 4500); }
export const focusOn = (at: Vec2): void => set({ focus: { at, id: ++n } });
export const frameOf = (s: State): Frame | null => s.project?.frames.find((f) => f.id === s.frameId) ?? null;

// ───── 工程编辑（不可变更新 + 撤销） ─────
let saveTimer = 0;
export function commit(project: MapProject, o: { silent?: boolean } = {}): void {
  const undo = o.silent || !state.project ? state.undo : [...state.undo.slice(-80), state.project];
  set({ project, undo, redo: o.silent ? state.redo : [], saved: 'pending' });
  persist();
  schedule();
}
function persist(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { if (state.project) saveProject(state.project).then(() => set({ saved: 'yes' }), () => set({ saved: 'error' })); }, 500);
}
export const updateEvent = (p: Partial<MapProject['event']>): void => commit({ ...state.project!, event: { ...state.project!.event, ...p } });
export function updateFrame(id: string, f: (x: Frame) => Frame): void { commit({ ...state.project!, frames: state.project!.frames.map((x) => (x.id === id ? f(x) : x)) }); }
export function editFrame(f: (e: FrameEdits, frame: Frame) => FrameEdits): void {
  if (!state.frameId) return;
  updateFrame(state.frameId, (x) => ({ ...x, edits: f(x.edits ?? {}, x) }));
}
export function undo(): void { const p = state.undo.at(-1); if (!p) return; set({ undo: state.undo.slice(0, -1), redo: [state.project!, ...state.redo], project: p, selection: null, saved: 'pending' }); persist(); schedule(); }
export function redo(): void { const p = state.redo[0]; if (!p) return; set({ redo: state.redo.slice(1), undo: [...state.undo, state.project!], project: p, selection: null, saved: 'pending' }); persist(); schedule(); }

// ───── 后台构建 ─────
const worker = new Worker(new URL('./build.worker.ts', import.meta.url), { type: 'module' });
const waiting = new Map<number, (r: BuildReply) => void>();
/** 已送进 Worker 的页面模型。多个图幅会共用一页，必须等同一次传送完成 */
const sent = new Map<string, Promise<void>>();
let seq = 0;
worker.onmessage = (e: MessageEvent<BuildReply>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
const post = (m: BuildRequest) => worker.postMessage(m);

async function build(frame: Frame): Promise<void> {
  const src = state.docs[frame.source];
  if (!src) return;
  const put = (b: Build) => { if (state.project?.frames.includes(frame)) set({ builds: { ...state.builds, [frame.id]: b } }); };
  const prev = state.builds[frame.id];
  put({ ...(prev?.result ? { result: prev.result } : {}), status: 'building', frame });
  try {
    if (frame.control.length < 2) throw new Error('还没有配准：至少需要 2 个控制点');
    if (!frame.spaces.length) throw new Error('还没有指定这张图对应的馆');
    if (!frame.nav.region.length && !frame.nav.floor) throw new Error('还没有画出可走区域');
    const key = modelKey(src.sha, frame);
    let ready = sent.get(key);
    if (!ready) { ready = frameModel(src.doc, frame).then((model) => post({ type: 'model', key, model })); sent.set(key, ready); ready.catch(() => sent.delete(key)); }
    await ready;
    const id = ++seq;
    const r = await new Promise<BuildReply>((ok) => { waiting.set(id, ok); post({ type: 'build', id, key, frame }); });
    if (r.ok) put({ status: 'ready', frame, result: r.result, ms: r.ms }); else put({ status: 'error', frame, message: r.message });
  } catch (e) { put({ status: 'error', frame, message: e instanceof Error ? e.message : String(e) }); }
}
let timer = 0;
/** 只重建内容有变化的图幅；连续操作合并成一次 */
export function schedule(now = false): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const s = state;
    for (const f of s.project?.frames ?? []) if ((f.id === s.frameId || s.step === 'check') && s.builds[f.id]?.frame !== f) void build(f);
  }, now ? 0 : 160);
}
export function go(p: Partial<Pick<State, 'step' | 'frameId'>>): void { set({ ...p, tool: 'select', selection: null }); schedule(true); }
export function builtAll(s: State): BuiltFrame[] | null {
  const out = s.project?.frames.map((f) => { const b = s.builds[f.id]; return b?.status === 'ready' && b.frame === f ? b.result! : null; });
  return out?.length && out.every((x): x is BuiltFrame => !!x) ? out : null;
}

// ───── 打开与载入 ─────
export async function boot(): Promise<void> {
  try {
    const { packs } = await (await fetch('./packs/index.json')).json() as { packs: { type: string; id: string; name: string; file: string }[] };
    set({ venues: packs.filter((p) => p.type === 'venue'), recipes: packs.filter((p) => p.type === 'recipe') });
  } catch { toast('没有找到内置场馆包，请先导入场馆包 JSON'); }
}
export async function loadVenue(id: string): Promise<void> {
  const v = state.venues.find((x) => x.id === id);
  if (!v) throw new Error(`没有场馆包「${id}」，请先导入`);
  setVenue(await (await fetch(`./packs/${v.file}`)).json());
}
export function setVenue(v: unknown): void {
  const bad = validateVenue(v as VenuePackage).find((i) => i.level === 'error');
  if (bad) throw new Error(`场馆包无效：${bad.message}`);
  set({ venue: v as VenuePackage });
}
export async function openProject(p: unknown): Promise<void> {
  const q = p as MapProject;
  if (!isFormat(q?.format, 'project') || q.schema !== 1 || !Array.isArray(q.frames)) throw new Error('这不是 CMMap 地图工程文件');
  if (q.frames.some((f) => f.picture)) throw new Error('这份工程从官方图片识别，编辑器目前只支持 PDF；请在 App 的「从官方图生成地图」里使用');
  if (state.venue?.id !== q.event.venue.id) await loadVenue(q.event.venue.id);
  set({ project: q, docs: {}, builds: {}, undo: [], redo: [], frameId: q.frames[0]?.id ?? null, step: 'source', tool: 'select', selection: null, saved: 'pending' });
  persist();
  for (const s of q.sources) { const f = s.sha256 ? await getFile(s.sha256) : null; if (f) await attach(s.id, f.data, f.name, s.sha256!); }
  schedule(true);
}
/** 示例展会是自制的，工程与配置图都随编辑器提供 */
export async function openSample(): Promise<void> {
  const [project, pdf] = await Promise.all([fetch('./packs/demo.project.json').then((r) => r.json()), fetch('./packs/demo.pdf').then((r) => r.blob())]);
  await openProject(project);
  await addPdf(new File([pdf], 'demo.pdf'));
}
async function attach(source: string, data: ArrayBuffer, name: string, sha: string): Promise<void> {
  const doc = await openPdf(data);
  set({ docs: { ...state.docs, [source]: { doc, sha, name } } });
}
/** 载入 PDF：与已登记来源的指纹或文件名一致时自动对上，否则登记为新来源 */
export async function addPdf(file: File, replace?: string): Promise<void> {
  const data = await file.arrayBuffer(), sha = await sha256(data), p = state.project!;
  const hit = replace ? p.sources.find((s) => s.id === replace) : p.sources.find((s) => s.sha256 === sha) ?? p.sources.find((s) => s.file === file.name);
  let id = hit?.id;
  if (!id) { id = `src${p.sources.length + 1}`; while (p.sources.some((s) => s.id === id)) id += 'x'; }
  await attach(id, data, file.name, sha);
  await saveFile(sha, file.name, data).catch(() => toast('浏览器空间不足，下次需要重新选择这份 PDF'));
  if (hit && hit.sha256 && hit.sha256 !== sha) toast('PDF 内容与工程记录的版本不同，请到「检查」核对各图幅');
  const entry: SourceRef & { id: string; file: string } = { ...(hit ?? { title: file.name.replace(/\.pdf$/i, '') }), id, file: file.name, sha256: sha, retrieved: new Date().toISOString().slice(0, 10) };
  if (hit?.sha256 !== sha || hit.file !== file.name) commit({ ...p, sources: hit ? p.sources.map((s) => (s.id === id ? entry : s)) : [...p.sources, entry] });
  set({ builds: {} });
  schedule(true);
}

export function blankProject(venue: VenuePackage, o: { id: string; name: string; dates: string[] }): MapProject {
  const wd = '日月火水木金土', timezone = venue.timezone ?? 'Asia/Tokyo', cn = timezone === 'Asia/Shanghai';
  return {
    format: 'cmmap.project', schema: 1,
    event: {
      id: o.id, version: new Date().toLocaleDateString('sv').replaceAll('-', '.'), name: { ja: o.name }, venue: { id: venue.id, minVersion: venue.version }, timezone, ...(cn ? { currency: 'CNY' } : {}),
      days: o.dates.map((date, i) => ({ id: i + 1, date, label: cn ? `第 ${i + 1} 天` : `${i + 1}日目`, weekday: wd[new Date(`${date}T00:00:00Z`).getUTCDay()]!, hours: { circle: ['10:30', '16:00'], corporate: ['10:30', '17:00'] } })),
      numbering: { pad: 2, splits: ['a', 'b'], corporate: { prefix: '企業', digits: [3, 4] } }, usage: [], closedPortals: [], conditions: [], notes: [],
    },
    sources: [], frames: [],
  };
}
/** 以现有工程为模板开新一届：保留图幅、配准与馆口，去掉上一届的人工校正 */
export function nextEdition(from: MapProject, o: { id: string; name: string; dates: string[] }): MapProject {
  const blank = blankProject({ id: from.event.venue.id, version: from.event.venue.minVersion } as VenuePackage, o);
  // 入口的位置沿用；入场时间与规定每届不同，须按新的公告重写
  const old = from.event.access, access = old && { entrances: old.entrances.map(({ note: _n, ...x }) => x), ...(old.recommended ? { recommended: old.recommended } : {}) };
  const { sample: _s, ...event } = from.event;
  return {
    ...from,
    event: { ...event, ...(access ? { access } : {}), id: o.id, version: blank.event.version, name: { ja: o.name }, days: blank.event.days.map((d, i) => ({ ...d, hours: from.event.days[Math.min(i, from.event.days.length - 1)]?.hours ?? d.hours })) },
    sources: from.sources.map(({ url: _u, sha256: _s, retrieved: _r, ...s }) => ({ ...s, title: s.title.replace(from.event.name.ja, o.name) })),
    frames: from.frames.map(({ edits: _e, ...f }) => f),
  };
}

export function saveJson(data: unknown, name: string, pretty = false): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([pretty ? JSON.stringify(data, null, 1) : JSON.stringify(data)], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
export type { EventPackage };

/** 页面 ↔ 场馆坐标；未配准时返回 null */
export function transforms(f: Frame | null): { toVenue: (p: Vec2) => Vec2; toPage: (p: Vec2) => Vec2; residuals: number[]; rms: number } | null {
  if (!f || f.control.length < 2) return null;
  try { const { matrix, residuals, rms } = fitAffine(f.control), inv = invertAffine(matrix); return { toVenue: (p) => applyAffine(matrix, p), toPage: (p) => applyAffine(inv, p), residuals, rms }; } catch { return null; }
}
