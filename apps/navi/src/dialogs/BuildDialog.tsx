import { useEffect, useRef, useState } from 'react';
import { compareVersions, getLang, packName, tn, tr, type VenuePackage } from '@cmmap/core';
import type { MapProject } from '@cmmap/mapkit';
import type { Generated, Picked } from '../generate.ts';
import { importPack, pictureOf, savePack, type PackInfo } from '../packs.ts';
import { get, openEvent, refreshPacks, set, toast, useApp } from '../store.ts';
import { Field, Icon, Modal } from '../ui.tsx';

const loadVenues = async (): Promise<VenuePackage[]> => (await Promise.all(get().packs.filter((p) => p.type === 'venue').map((p) => p.load()))) as VenuePackage[];

/** 用自己取得的官方图（PDF 或图片）在本机生成展会地图。文件不上传，也不保存 */
export function BuildDialog({ id }: { id?: string | undefined }) {
  const packs = useApp((s) => s.packs), recipes = packs.filter((p) => p.type === 'recipe');
  const [chosen, setChosen] = useState(id && recipes.some((r) => r.id === id) ? id : recipes[0]?.id ?? '');
  const [project, setProject] = useState<MapProject | null>(null);
  const [picked, setPicked] = useState<Picked>({});
  const [busy, setBusy] = useState(''), [errors, setErrors] = useState<string[]>([]);
  const pdf = useRef<HTMLInputElement>(null), json = useRef<HTMLInputElement>(null), slot = useRef<string | undefined>(undefined), open = useRef(true);
  const recipe: PackInfo | undefined = recipes.find((r) => r.id === chosen), current = packs.find((p) => p.type === 'event' && p.id === chosen);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  useEffect(() => {
    let live = true;
    setProject(null); setPicked({}); setErrors([]);
    void recipe?.load().then((p) => { if (live) setProject(p as MapProject); }, () => { if (live) toast(tr('布局规则无法读取')); });
    return () => { live = false; };
  }, [chosen, recipe?.version]);
  const fail = (e: unknown) => setErrors([e instanceof Error ? e.message : String(e)]);

  const addFiles = async (files: File[]) => {
    if (!files.length || !project) return;
    setErrors([]); setBusy(tr('正在读取文件…'));
    try {
      const { matchFiles } = await import('../generate.ts');
      const r = await matchFiles(project, files, slot.current);
      setPicked((p) => ({ ...p, ...r.picked }));
      if (r.unknown.length) setErrors([tr('「{0}」与所需的文件对不上。确认无误的话，请点对应文件右侧的「选择」', [r.unknown.join('、')])]);
    } catch (e) { fail(e); }
    setBusy('');
  };
  const addProject = async (f: File | undefined) => {
    if (!f) return;
    setErrors([]);
    const r = await importPack(await f.text(), await loadVenues());
    if (!r.ok || r.type !== 'recipe') { setErrors([r.ok ? tr('这是地图数据包，已直接安装，可在「更多」里切换') : r.issues.find((i) => i.level === 'error')!.message]); if (r.ok) await refreshPacks(); return; }
    await refreshPacks();
    setChosen(r.id!);
  };
  const run = async () => {
    if (!project) return;
    setErrors([]); setBusy(tr('正在生成地图…'));
    try {
      const venue = (await loadVenues()).find((v) => v.id === project.event.venue.id);
      if (!venue) throw new Error(tr('缺少场馆包 {0}', [project.event.venue.id]));
      const { generate } = await import('../generate.ts');
      const r: Generated = await generate(project, picked, venue, (n, total, title) => setBusy(tr('正在生成 {0}（{1} / {2}）', [named(title), n + 1, total])));
      if (r.errors.length) { console.warn(r); setErrors([tr('没有生成地图：图面与布局规则对不上，现有数据没有改动。'), ...r.errors.slice(0, 5)]); setBusy(''); return; }
      await savePack('event', r.pack, 'pdf');
      await refreshPacks();
      await openEvent(r.pack.id);
      const done = tr('地图已生成：同人 {0} 桌，企业 {1} 个', [r.pack.desks.no.length, r.pack.corporate.length]);
      if (open.current) set({ dialog: null, tab: 'map' });
      toast(r.missed ? `${done}${tr('；有 {0} 个没有认出来', [r.missed])}` : done);
    } catch (e) { console.error(e); fail(e); }
    setBusy('');
  };

  const sources = project?.sources ?? [], have = sources.filter((s) => picked[s.id]), missing = sources.filter((s) => !picked[s.id]);
  const changed = have.some((s) => !picked[s.id]!.exact);
  // 官方只发图片的展会，说法不同：要原图，也没有固定的下载地址
  const named = (t: string) => (getLang() === 'en' ? project?.event.i18n?.en?.[t] ?? tn(t) : t);
  const image = !!project && sources.some((s) => pictureOf(project, s.id));
  const choose = (source?: string) => { slot.current = source; pdf.current!.click(); };
  return (
    <Modal title={tr('从官方图生成地图')} onClose={() => set({ dialog: null })} footer={<><span className="grow" role="status">{busy}</span><button type="button" className="btn primary" disabled={!!busy || !have.length} onClick={() => void run()}>{tr('生成地图')}</button></>}>
      <div className="form">
        <p>{image ? tr('先打开主办方发布的页面，自己保存场地图的原图，再在这里选择。编号在这台设备上认出，图片不会上传，也不会保存。') : tr('先从主办方网站下载配置图 PDF，再在这里选择。地图在这台设备上生成，PDF 不会上传，也不会保存。')}</p>
        {recipes.length > 1 ? <Field label={tr('展会')}><select value={chosen} disabled={!!busy} onChange={(e) => setChosen(e.target.value)}>{recipes.map((r) => <option key={r.id} value={r.id}>{packName(r)}</option>)}</select></Field> : recipe ? <h3>{packName(recipe)}</h3> : <p className="hint">{tr('还没有布局规则，请先载入地图工程文件。')}</p>}
        <ul className="plain pdfs">
          {sources.map((s) => { const p = picked[s.id]; return (
            <li key={s.id}><span className="grow"><b lang={image ? undefined : 'ja'}>{named(s.title)}</b>
              <small className={p ? (p.exact ? 'ok' : 'warn-inline') : ''}>{p ? (p.exact ? tr('已选择，版本一致') : tr('已选择，但与规则编写时的版本不同')) : project && pictureOf(project, s.id) ? tr('图片，原图 {0}×{1}', [pictureOf(project, s.id)!.width, pictureOf(project, s.id)!.height]) : s.file}</small>
              {s.url ? <a href={s.url} target="_blank" rel="noreferrer noopener">{image ? tr('打开主办方发布的页面') : tr('到官方网站下载')}</a> : null}</span>
              <button type="button" className="btn" disabled={!!busy} aria-label={tr('选择 {0}', [image ? named(s.title) : s.file])} onClick={() => choose(s.id)}>{p ? tr('更换') : tr('选择')}</button></li>
          ); })}
        </ul>
        {sources.length > 1 ? <button type="button" className="btn" disabled={!!busy} onClick={() => choose()}><Icon name="import" size={18} />{tr('一次选择多份 PDF')}</button> : null}
        <input ref={pdf} type="file" hidden multiple accept={image ? 'image/jpeg,image/png,image/webp' : '.pdf,application/pdf'} onChange={(e) => { void addFiles([...e.target.files ?? []]); e.target.value = ''; }} />
        {have.length && missing.length ? <p className="warn">{tr('还缺 {0}。现在也能生成，但缺少的部分不会出现在地图上。', [missing.map((s) => (image ? named(s.title) : s.file)).join('、')])}</p> : null}
        {changed ? <p className="warn">{image ? tr('图片可能压缩过，或主办方更新过图面。生成后请抽查几个摊位的位置与编号。') : tr('主办方可能更新过图面。生成后请抽查几个摊位的位置与编号。')}</p> : null}
        {current && recipe ? <p className="hint">{compareVersions(recipe.version, current.version) > 0 ? tr('这场展会已有地图，但布局规则有更新，重新生成会替换它。') : tr('这场展会已有地图，重新生成会替换它。')}{tr('清单不受影响。')}</p> : null}
        {errors.length ? <div className="warn" role="alert">{errors.map((e, i) => <p key={i}>{e}</p>)}</div> : null}
        <p className="hint">{tr('请只使用你有权使用的官方图，生成的地图仅供个人参考，不要再公开分发。其他展会可以用地图编辑器制作工程文件，再在这里载入。')}</p>
        <button type="button" className="btn" disabled={!!busy} onClick={() => json.current?.click()}>{tr('载入地图工程文件')}</button>
        <input ref={json} type="file" hidden accept=".json,application/json" onChange={(e) => { void addProject(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
    </Modal>
  );
}
