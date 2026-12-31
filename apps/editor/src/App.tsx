import { useEffect, useRef, useState } from 'react';
import type { VenuePackage } from '@cmmap/core';
import { listProjects, removeProject } from './db.ts';
import { BoothPanel, CheckPanel, ControlPanel, FramePanel, NetworkPanel, NewForm, SourcePanel } from './Panels.tsx';
import { Stage, type Pending } from './Stage.tsx';
import { blankProject, get, go, loadVenue, openProject, openSample, redo, saveJson, set, setVenue, toast, undo, useEditor, type Step } from './store.ts';

const STEPS: { id: Step; label: string }[] = [{ id: 'source', label: '来源' }, { id: 'frame', label: '图幅' }, { id: 'control', label: '配准' }, { id: 'booths', label: '桌位' }, { id: 'network', label: '路网' }, { id: 'check', label: '检查与导出' }];
const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e));

function Home() {
  const venues = useEditor((s) => s.venues), recipes = useEditor((s) => s.recipes), venue = useEditor((s) => s.venue);
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof listProjects>>>([]);
  const [vid, setVid] = useState('');
  const file = useRef<HTMLInputElement>(null), vfile = useRef<HTMLInputElement>(null);
  const refresh = () => void listProjects().then(setRecent, () => undefined);
  useEffect(refresh, []);
  const read = async (f: File | undefined, go2: (x: unknown) => unknown) => { if (!f) return; try { await go2(JSON.parse(await f.text())); } catch (e) { fail(e instanceof SyntaxError ? new Error('文件不是有效的 JSON') : e); } };
  const chosen = vid || (venues.find((v) => v.id === 'tokyo-big-sight') ?? venues[0])?.id || '';
  return (
    <main className="home">
      <h1>CMMap 地图编辑器</h1>
      <p>把配置图 PDF 变成导航 App 可用的展会地图包：读出编号与坐标，生成通道网络，再人工核对。</p>
      <p className="hint">PDF 只在本机读取，不会上传。请只使用你有权使用的图面；要公开发布由它生成的地图包，须先取得权利人同意。</p>
      <div className="home-grid">
        <section className="stack"><h2>打开</h2>
          <button type="button" className="btn primary" onClick={() => void openSample().catch(fail)}>打开示例工程</button>
          {recipes.map((r) => <button key={r.id} type="button" className="btn" onClick={() => void fetch(`./packs/${r.file}`).then((x) => x.json()).then(openProject).catch(fail)}>打开「{r.name}」的布局规则</button>)}
          <button type="button" className="btn" onClick={() => file.current?.click()}>打开工程文件…</button>
          <input ref={file} type="file" hidden accept=".json,application/json" onChange={(e) => { void read(e.target.files?.[0], openProject); e.target.value = ''; }} />
          {recent.length ? <><h3>本机保存的工程</h3><ul className="rows">{recent.map((r) => <li key={r.id}><button type="button" className="grow" onClick={() => void openProject(r.project).catch(fail)}><b>{r.name}</b> <small>{new Date(r.savedAt).toLocaleString()}</small></button><button type="button" className="link" onClick={() => { if (confirm(`从本机删除工程「${r.name}」？此操作不能撤销。`)) void removeProject(r.id).then(refresh); }}>删除</button></li>)}</ul></> : null}
        </section>
        <section className="stack"><h2>新建</h2>
          <label className="field"><span>场馆</span><select value={chosen} onChange={(e) => setVid(e.target.value)}>{venue && !venues.some((v) => v.id === venue.id) ? <option value={venue.id}>{venue.name.zh ?? venue.name.ja}</option> : null}{venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
          <button type="button" className="btn" onClick={() => vfile.current?.click()}>导入其它场馆包…</button>
          <input ref={vfile} type="file" hidden accept=".json,application/json" onChange={(e) => { void read(e.target.files?.[0], (x) => { setVenue(x); setVid((x as VenuePackage).id); }); e.target.value = ''; }} />
          <NewForm initial={{ id: '', name: '', dates: '' }} label="建立空白工程" onSubmit={(o) => { void (async () => { if (get().venue?.id !== chosen) await loadVenue(chosen); await openProject(blankProject(get().venue!, o)); })().catch(fail); }} />
        </section>
      </div>
    </main>
  );
}

export function App() {
  const s = useEditor((x) => x);
  const [pending, setPending] = useState<Pending>({});
  useEffect(() => setPending({}), [s.step, s.frameId]);
  useEffect(() => { if (s.tool !== 'gate' && pending.gate) setPending({}); if (['region', 'walk', 'link', 'erase', 'wall-add', 'wall-del', 'control'].includes(s.tool)) setPending({}); }, [s.tool]);
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); } else if (k === 'y') { e.preventDefault(); redo(); } else if (k === 's') { e.preventDefault(); const p = get().project; if (p) saveJson(p, `${p.event.id}.project.json`, true); }
    };
    addEventListener('keydown', kd);
    return () => removeEventListener('keydown', kd);
  }, []);
  const toastView = s.toast ? <div className="toast" role="status">{s.toast.text}</div> : null;
  if (!s.project || !s.venue) return <><Home />{toastView}</>;
  const p = s.project, props = { pending, setPending };
  return (
    <div className="editor">
      <header className="bar">
        <button type="button" className="link" onClick={() => set({ project: null, builds: {}, docs: {} })}>全部工程</button>
        <b className="title">{p.event.name.ja}</b>
        <nav aria-label="步骤">{STEPS.map((x, i) => <button key={x.id} type="button" aria-current={s.step === x.id ? 'step' : undefined} onClick={() => go({ step: x.id })}>{i + 1}. {x.label}</button>)}</nav>
        <span className="saved">{s.saved === 'yes' ? '已保存在本机' : s.saved === 'pending' ? '保存中…' : '保存失败，请导出工程文件'}</span>
        <button type="button" className="btn small" disabled={!s.undo.length} onClick={undo}>撤销</button><button type="button" className="btn small" disabled={!s.redo.length} onClick={redo}>重做</button>
      </header>
      <div className="stage"><Stage {...props} />
        {p.frames.length > 1 && s.step !== 'source' && s.step !== 'frame' ? <select className="frame-select" aria-label="图幅" value={s.frameId ?? ''} onChange={(e) => go({ frameId: e.target.value })}>{p.frames.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}</select> : null}
      </div>
      <aside className="side" key={s.step}>
        {s.step === 'source' ? <SourcePanel /> : s.step === 'frame' ? <FramePanel /> : s.step === 'control' ? <ControlPanel {...props} /> : s.step === 'booths' ? <BoothPanel {...props} /> : s.step === 'network' ? <NetworkPanel {...props} /> : <CheckPanel />}
      </aside>
      {toastView}
    </div>
  );
}
