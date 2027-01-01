import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { auditEvent, bbox, dist, EDGE_KINDS, validateEvent, type AuditResult, type EventPackage, type PackIssue, type Vec2 } from '@cmmap/core';
import { buildEvent, rectsIn, suggestBlocks, type Frame, type GridOrder, type PageModel } from '@cmmap/mapkit';
import { Canvas } from './Canvas.tsx';
import { addGrid, center, deleteEdge, deleteNode, inBox, netOf, r2, removeDesk, removeGate, setDesk, setEdge } from './ops.ts';
import { frameModel } from './pdf.ts';
import type { Pending } from './Stage.tsx';
import { addPdf, builtAll, commit, editFrame, focusOn, frameOf, go, nextEdition, openProject, saveJson, schedule, set, toast, transforms, updateEvent, updateFrame, useEditor } from './store.ts';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}{hint ? <em>{hint}</em> : null}</label>; }
/** 输入完成（失焦或回车）才提交，避免每个按键都触发重新解析 */
function Text({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input {...rest} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== value) onCommit(v); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}
const Num = ({ value, onCommit, ...rest }: { value: number; onCommit: (v: number) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) => <Text {...rest} inputMode="decimal" value={String(value)} onCommit={(t) => { const n = Number(t); if (Number.isFinite(n)) onCommit(n); }} />;
export function Tool({ id, children }: { id: string; children: ReactNode }) { const t = useEditor((s) => s.tool); return <button type="button" className="tool" aria-pressed={t === id} onClick={() => set({ tool: t === id ? 'select' : id, selection: null })}>{children}</button>; }
const useFrame = () => { const f = useEditor(frameOf); return { f, up: (p: Partial<Frame>) => f && updateFrame(f.id, (x) => ({ ...x, ...p })) }; };
const NoFrame = () => <p className="hint">先选择或新增一个图幅。</p>;

// ───────── 来源 ─────────
export function SourcePanel() {
  const p = useEditor((s) => s.project)!, docs = useEditor((s) => s.docs);
  const input = useRef<HTMLInputElement>(null), target = useRef<string | undefined>(undefined);
  const [next, setNext] = useState(false);
  const pick = (id?: string) => { target.current = id; input.current!.click(); };
  return (
    <>
      <section><h2>配置图 PDF</h2>
        <p className="hint">PDF 只在本机读取，不会写进工程或数据包。工程里只记录文件名、网址与指纹。</p>
        <ul className="cards">{p.sources.map((s) => (
          <li key={s.id}><b>{docs[s.id] ? '✓' : '○'} {s.file}</b>
            <span className="hint">{docs[s.id] ? `已载入，${docs[s.id]!.doc.numPages} 页` : '未载入'}</span>
            <Field label="标题"><Text value={s.title} onCommit={(title) => commit({ ...p, sources: p.sources.map((x) => (x === s ? { ...x, title } : x)) })} /></Field>
            <Field label="官方网址"><Text value={s.url ?? ''} onCommit={(url) => commit({ ...p, sources: p.sources.map((x) => { if (x !== s) return x; const { url: _u, ...r } = x; return url ? { ...r, url } : r; }) })} /></Field>
            <button type="button" className="btn" onClick={() => pick(s.id)}>{docs[s.id] ? '更换文件' : '选择文件'}</button></li>
        ))}</ul>
        <button type="button" className="btn primary" onClick={() => pick()}>添加 PDF</button>
        <input ref={input} type="file" hidden multiple accept="application/pdf,.pdf" onChange={async (e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; for (const f of fs) await addPdf(f, fs.length === 1 ? target.current : undefined).catch((err: Error) => toast(`无法读取 ${f.name}：${err.message}`)); }} />
      </section>
      <section><h2>开始下一届</h2>
        <p className="hint">沿用本工程的图幅、配准和馆口，只换 PDF。版式没有大改时，通常只需核对几处。</p>
        {next ? <NewForm initial={{ id: '', name: '', dates: '' }} label="建立新工程" onSubmit={(o) => { void openProject(nextEdition(p, o)); setNext(false); }} /> : <button type="button" className="btn" onClick={() => setNext(true)}>以此为模板新建</button>}
      </section>
    </>
  );
}
export function NewForm({ initial, label, onSubmit }: { initial: { id: string; name: string; dates: string }; label: string; onSubmit: (o: { id: string; name: string; dates: string[] }) => void }) {
  const [v, setV] = useState(initial);
  const dates = v.dates.split(/[\s,，、]+/).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const ok = /^[a-z0-9-]{2,24}$/.test(v.id) && v.name.trim() && dates.length;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ok) onSubmit({ id: v.id, name: v.name.trim(), dates }); }}>
      <Field label="代号" hint="小写字母、数字、连字符，例如 c110"><input value={v.id} onChange={(e) => setV({ ...v, id: e.target.value.trim() })} /></Field>
      <Field label="名称"><input value={v.name} placeholder="展会名称" onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label="日期" hint="YYYY-MM-DD，多日用空格分隔"><input value={v.dates} onChange={(e) => setV({ ...v, dates: e.target.value })} /></Field>
      <button type="submit" className="btn primary" disabled={!ok}>{label}</button>
    </form>
  );
}

// ───────── 图幅 ─────────
const parseNos = (t: string): number[] => t.split(/[\s,，、]+/).flatMap((x) => { const m = /^(\d+)(?:[-–~](\d+))?$/.exec(x); if (!m) return []; const a = Number(m[1]), b = Number(m[2] ?? m[1]); return b >= a && b - a < 200 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : []; });
const fmtNos = (n: number[]): string => { const s = [...n].sort((a, b) => a - b), out: string[] = []; for (let i = 0; i < s.length;) { let j = i; while (s[j + 1] === s[j]! + 1) j++; out.push(j > i ? `${s[i]}-${s[j]}` : String(s[i])); i = j + 1; } return out.join(', '); };
const splitBlocks = (t: string): string[] => [...new Set(/[\s,，、]/.test(t.trim()) ? t.trim().split(/[\s,，、]+/) : [...t.trim()])].filter(Boolean);

export function FramePanel() {
  const { f, up } = useFrame();
  const p = useEditor((s) => s.project)!, venue = useEditor((s) => s.venue)!, docs = useEditor((s) => s.docs);
  const add = () => {
    if (!p.sources.length) { toast('先在「来源」里添加 PDF'); return; }
    let i = p.frames.length + 1; while (p.frames.some((x) => x.id === `frame${i}`)) i++;
    const nf: Frame = { id: `frame${i}`, title: `图幅 ${i}`, source: p.sources[0]!.id, pages: [{ page: 1 }], region: [0, 0, 0, 0], kind: 'circle', level: venue.levels[0]!.id, control: [], blocks: [], spaces: [], nav: { region: [], ignoreSmall: 1.6 }, gates: [] };
    commit({ ...p, frames: [...p.frames, nf] }); go({ frameId: nf.id, step: 'frame' });
  };
  const halls = venue.spaces.filter((x) => x.kind === 'hall' && (!f || x.level === f.level));
  const guess = async () => {
    const d = docs[f!.source];
    if (!d) return;
    const found = suggestBlocks(await frameModel(d.doc, f!), f!.region);
    if (found.length) { up({ blocks: found }); toast(`找到 ${found.length} 个块标，请核对`); } else toast('没有找到块标。文字可能已转成曲线，请手动填写，并用「网格编号」补桌位');
  };
  return (
    <>
      <section><h2>图幅</h2>
        <ul className="picker">{p.frames.map((x) => <li key={x.id}><button type="button" aria-pressed={x.id === f?.id} onClick={() => go({ frameId: x.id })}>{x.title}<small>{x.kind === 'circle' ? '同人' : '企业'} · {x.level}</small></button></li>)}</ul>
        <button type="button" className="btn" onClick={add}>新增图幅</button>
      </section>
      {!f ? null : (
        <section className="stack"><h2>{f.title}</h2>
          <Field label="标题"><Text value={f.title} onCommit={(title) => up({ title })} /></Field>
          <div className="cols"><Field label="来源"><select value={f.source} onChange={(e) => up({ source: e.target.value })}>{p.sources.map((s) => <option key={s.id} value={s.id}>{s.file}</option>)}</select></Field>
            <Field label="页码"><Num value={f.pages[0]!.page} onCommit={(page) => { const max = docs[f.source]?.doc.numPages ?? 999; up({ pages: [{ ...f.pages[0]!, page: Math.max(1, Math.min(max, Math.round(page))) }, ...f.pages.slice(1)] }); }} /></Field></div>
          {f.pages[1] ? <div className="cols three"><Field label="右页页码"><Num value={f.pages[1].page} onCommit={(page) => up({ pages: [f.pages[0]!, { ...f.pages[1]!, page }] })} /></Field><Field label="横移 pt"><Num value={f.pages[1].dx ?? 0} onCommit={(dx) => up({ pages: [f.pages[0]!, { ...f.pages[1]!, dx }] })} /></Field><button type="button" className="btn end" onClick={() => up({ pages: [f.pages[0]!] })}>取消拼页</button></div>
            : <button type="button" className="btn" onClick={async () => { const w = (await docs[f.source]?.doc.getPage(f.pages[0]!.page))?.getViewport({ scale: 1 }).width; up({ pages: [f.pages[0]!, { page: f.pages[0]!.page + 1, dx: r2(w ?? 595.28) }] }); }}>与下一页拼成跨页</button>}
          <div className="cols"><Field label="类型"><select value={f.kind} onChange={(e) => up({ kind: e.target.value as Frame['kind'] })}><option value="circle">同人摊位</option><option value="corporate">企业摊位</option></select></Field>
            <Field label="楼层"><select value={f.level} onChange={(e) => up({ level: e.target.value, spaces: [] })}>{venue.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field></div>
          <div className="tools"><Tool id="region">框选解析范围</Tool><Tool id="walk">画可走区域</Tool></div>
          {f.nav.region.length ? <ul className="rows">{f.nav.region.map((r, i) => <li key={i}><span>可走区域 {i + 1}（{r.length} 个顶点）</span><button type="button" className="link" onClick={() => up({ nav: { ...f.nav, region: f.nav.region.filter((_, k) => k !== i) } })}>删除</button></li>)}</ul> : <p className="hint">可走区域决定路网范围。框选解析范围时会先给一个矩形，再按实际墙线重画。</p>}

          {f.kind === 'circle' ? (
            <>
              <h3>块</h3>
              <Field label="块名" hint={`${f.blocks?.length ?? 0} 个`}><Text value={(f.blocks ?? []).join(' ')} onCommit={(t) => up({ blocks: splitBlocks(t) })} /></Field>
              <button type="button" className="btn" onClick={() => void guess()}>从图中识别块名</button>
              <div className="cols"><Field label="壁位所属块"><select value={f.wallBlock ?? ''} onChange={(e) => up({ wallBlock: e.target.value })}><option value="">（无）</option>{f.blocks?.map((b) => <option key={b}>{b}</option>)}</select></Field>
                <Field label="地区字"><Text value={f.area ?? ''} placeholder="東" onCommit={(area) => { const { area: _a, ...r } = f; updateFrame(f.id, () => (area ? { ...r, area } : r)); }} /></Field></div>
              <Field label="不设摊的编号" hint="例如 め: 20, 62-65；多个块用分号隔开"><Text value={Object.entries(f.excluded ?? {}).map(([b, n]) => `${b}: ${fmtNos(n)}`).join('; ')} onCommit={(t) => up({ excluded: Object.fromEntries(t.split(/[;；]/).map((x) => x.split(/[:：]/)).filter((x) => x[1]).map(([b, n]) => [b!.trim(), parseNos(n!)])) })} /></Field>
            </>
          ) : null}
          <h3>对应的馆</h3>
          <ul className="cards">{f.spaces.map((sp, i) => {
            const put = (x: Partial<Frame['spaces'][number]> | null) => up({ spaces: f.spaces.flatMap((y, k) => (k !== i ? [y] : x ? [Object.fromEntries(Object.entries({ ...y, ...x }).filter(([, v]) => v !== undefined)) as Frame['spaces'][number]] : [])) });
            return <li key={i}><div className="cols"><Field label="馆"><select value={sp.space} onChange={(e) => put({ space: e.target.value })}>{halls.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></Field><button type="button" className="btn end" onClick={() => put(null)}>移除</button></div>
              {f.kind === 'circle' ? <div className="cols"><Field label="限定块"><Text value={(sp.blocks ?? []).join(' ')} placeholder="全部" onCommit={(t) => { const b = splitBlocks(t); put({ blocks: b.length ? b : undefined } as Partial<Frame['spaces'][number]>); }} /></Field><Field label="限定编号"><Text value={sp.range?.join('-') ?? ''} placeholder="全部" onCommit={(t) => { const m = /(\d+)\D+(\d+)/.exec(t); put({ range: m ? [Number(m[1]), Number(m[2])] : undefined } as Partial<Frame['spaces'][number]>); }} /></Field></div> : null}</li>;
          })}</ul>
          <button type="button" className="btn" disabled={!halls.length} onClick={() => up({ spaces: [...f.spaces, { space: halls.find((h) => !f.spaces.some((x) => x.space === h.id))?.id ?? halls[0]!.id }] })}>添加馆</button>
          <button type="button" className="btn danger" onClick={() => { commit({ ...p, frames: p.frames.filter((x) => x.id !== f.id) }); set({ frameId: p.frames.find((x) => x.id !== f.id)?.id ?? null }); toast('已删除图幅，可用撤销恢复'); }}>删除这个图幅</button>
        </section>
      )}
    </>
  );
}

// ───────── 配准 ─────────
export function ControlPanel({ pending, setPending }: { pending: Pending; setPending: (p: Pending) => void }) {
  const { f, up } = useFrame();
  const venue = useEditor((s) => s.venue)!, sel = useEditor((s) => s.selection);
  const T = transforms(f);
  const editing = sel?.kind === 'control' ? sel.i : null;
  const spaces = venue.spaces.filter((x) => x.level === f?.level);
  const ids = new Set(f?.spaces.map((x) => x.space));
  const mine = spaces.filter((x) => ids.has(x.id)), show = mine.length ? mine : spaces;
  const [x0, y0, x1, y1] = show.length ? bbox(show.flatMap((x) => x.polygon)) : [0, 0, 1, 1];
  const flip = (p: Vec2): Vec2 => [p[0], -p[1]];
  if (!f) return <NoFrame />;
  const put = (v: Vec2) => {
    const q: Vec2 = [r2(v[0]), r2(v[1])];
    if (pending.page) { up({ control: [...f.control, { page: pending.page, venue: q }] }); setPending({}); }
    else if (editing !== null) up({ control: f.control.map((c, k) => (k === editing ? { ...c, venue: q } : c)) });
  };
  const cur = editing !== null ? f.control[editing] : null;
  return (
    <section className="stack"><h2>配准</h2>
      <p className="hint">在图上点一个墙角，再在下方场馆图点同一个墙角。2 点即可对齐，3 点以上按最小二乘拟合并给出误差。蓝线是场馆轮廓，应与图上的墙重合。</p>
      <div className="tools"><Tool id="control">添加控制点</Tool></div>
      {T ? <p className={T.rms > 3 ? 'warn' : 'hint'}>均方误差 {T.rms.toFixed(2)} m{f.control.length === 2 ? '（两点必然为 0，建议再加一点验证）' : ''}</p> : null}
      <ol className="rows">{f.control.map((c, i) => <li key={i} aria-current={editing === i || undefined}><button type="button" className="grow" onClick={() => { set({ selection: { kind: 'control', i } }); focusOn(c.page); }}>{i + 1}. 场馆 ({c.venue.map((v) => v.toFixed(1)).join(', ')}){T && f.control.length > 2 ? ` · 差 ${T.residuals[i]!.toFixed(2)} m` : ''}</button><button type="button" className="link" onClick={() => { up({ control: f.control.filter((_, k) => k !== i) }); set({ selection: null }); }}>删除</button></li>)}</ol>
      {pending.page || cur ? (
        <div className="venue-pick"><h3>{pending.page ? '点选对应的场馆位置' : `修改第 ${editing! + 1} 点的场馆位置`}</h3>
          <Canvas width={x1 - x0} height={y1 - y0} origin={[x0, -y1]} fitKey={`${f.id}${show.length}`} label="场馆轮廓" tool={{ cursor: 'crosshair', click: (h) => { const v = flip(h.at); let best = v, d = 10 / h.k; for (const sp of show) for (const q of sp.polygon) { const e = dist(q, v); if (e < d) { d = e; best = q; } } put(best); } }}
            draw={(g, v) => { for (const sp of show) { g.beginPath(); sp.polygon.map(flip).forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fillStyle = 'rgb(26 86 255 / .08)'; g.fill(); g.strokeStyle = '#1a56ff'; g.lineWidth = 1.5 / v.k; g.stroke(); g.fillStyle = '#1a56ff'; for (const q of sp.polygon) { g.beginPath(); g.arc(q[0], -q[1], 3 / v.k, 0, 7); g.fill(); } g.font = `600 ${13 / v.k}px system-ui`; const [a, b, c, d] = bbox(sp.polygon); g.textAlign = 'center'; g.fillText(sp.name, (a + c) / 2, -(b + d) / 2); }
              g.fillStyle = '#d92d3a'; for (const c of f.control) { g.beginPath(); g.arc(c.venue[0], -c.venue[1], 5 / v.k, 0, 7); g.fill(); } }} />
          {cur ? <div className="cols"><Field label="X（米）"><Num value={cur.venue[0]} onCommit={(x) => put([x, cur.venue[1]])} /></Field><Field label="Y（米）"><Num value={cur.venue[1]} onCommit={(y) => put([cur.venue[0], y])} /></Field></div> : null}
        </div>
      ) : null}
    </section>
  );
}

// ───────── 桌位 ─────────
function Issues({ list, onPick }: { list: { level: string; message: string; at?: Vec2 | undefined }[]; onPick?: (at: Vec2) => void }) {
  if (!list.length) return <p className="ok">没有发现问题</p>;
  return <ul className="issues">{list.map((i, k) => <li key={k} className={i.level}>{i.at && onPick ? <button type="button" onClick={() => onPick(i.at!)}>{i.message}</button> : i.message}</li>)}</ul>;
}
export function BoothPanel({ pending, setPending }: { pending: Pending; setPending: (p: Pending) => void }) {
  const { f } = useFrame();
  const b = useEditor((s) => (s.frameId ? s.builds[s.frameId] : undefined)), sel = useEditor((s) => s.selection), docs = useEditor((s) => s.docs);
  const T = transforms(f);
  if (!f) return <NoFrame />;
  const r = b?.result, d = sel?.kind === 'desk' ? r?.desks.find((x) => inBox(sel.at, x.page)) : undefined, corp = sel?.kind === 'corp' ? r?.corporate.find((x) => x.no === sel.no) : undefined;
  const count = new Map<string, number>();
  for (const x of r?.desks ?? []) count.set(x.block, (count.get(x.block) ?? 0) + 1);
  return (
    <>
      <section className="stack"><h2>桌位与编号</h2>
        {b?.status === 'error' ? <p className="warn">{b.message}</p> : null}
        <Issues list={r?.issues ?? []} onPick={(at) => T && focusOn(T.toPage(at))} />
      </section>
      {d ? (
        <section className="stack" key={`${d.page}`}><h2>{d.block}{String(d.no).padStart(2, '0')}</h2>
          <div className="cols"><Field label="块"><Text id="desk-block" value={d.block} onCommit={(block) => editFrame((e) => setDesk(e, d, { block: block.trim() }))} /></Field><Field label="编号"><Num id="desk-no" value={d.no} onCommit={(no) => editFrame((e) => setDesk(e, d, { no: Math.round(no) }))} /></Field></div>
          <label className="check"><input type="checkbox" checked={d.blocked} onChange={(x) => editFrame((e) => setDesk(e, d, { blocked: x.target.checked }))} />柱位或空位，不设摊</label>
          <button type="button" className="btn danger" onClick={() => { editFrame((e) => removeDesk(e, d)); set({ selection: null }); }}>删除这张桌</button>
        </section>
      ) : corp ? (
        <section className="stack"><h2>企业 {corp.no}</h2><button type="button" className="btn danger" onClick={() => { editFrame((e) => (e.addCorporate?.some((x) => x.no === corp.no) ? { ...e, addCorporate: e.addCorporate.filter((x) => x.no !== corp.no) } : { ...e, removeCorporate: [...(e.removeCorporate ?? []), corp.no] })); set({ selection: null }); }}>删除这个摊位</button></section>
      ) : <p className="hint pad">点击图上的桌位可修改编号。</p>}
      <section className="stack"><h2>补画</h2>
        <div className="tools">{f.kind === 'circle' ? <><Tool id="grid">网格编号</Tool><Tool id="wall-add">加墙</Tool><Tool id="wall-del">删墙</Tool></> : <Tool id="corp-add">加企业摊位</Tool>}</div>
        {pending.rect && f.kind === 'circle' ? <GridForm key={pending.rect.join()} rect={pending.rect} frame={f} done={() => setPending({})} model={() => { const s = docs[f.source]!; return frameModel(s.doc, f); }} /> : null}
        {pending.rect && f.kind === 'corporate' ? <CorpForm rect={pending.rect} done={() => setPending({})} /> : null}
        {!pending.rect ? <p className="hint">{f.kind === 'circle' ? '图上编号读不出来时（文字已转曲线），用「网格编号」框住一个岛，填起始号即可整块生成。' : '框出摊位范围后填写编号。'}</p> : null}
      </section>
      {count.size ? <section><h2>各块桌数</h2><ul className="counts">{[...count].sort((x, y) => (f.blocks ?? []).indexOf(x[0]) - (f.blocks ?? []).indexOf(y[0])).map(([k, n]) => <li key={k}><b>{k}</b>{n}</li>)}</ul></section> : null}
      {f.edits && Object.values(f.edits).some((x) => Array.isArray(x) && x.length) ? <section><button type="button" className="btn danger" onClick={() => { editFrame(({ network }) => (network ? { network } : {})); toast('已清除桌位校正，可撤销'); }}>清除本图幅的全部桌位校正</button></section> : null}
    </>
  );
}
function GridForm({ rect, frame, done, model }: { rect: NonNullable<Pending['rect']>; frame: Frame; done: () => void; model: () => Promise<PageModel> }) {
  const [v, setV] = useState({ block: frame.blocks?.[0] ?? '', start: 1, cols: 2, rows: 10, order: 'loop' as GridOrder, flipX: false, flipY: false });
  const [rects, setRects] = useState<ReturnType<typeof rectsIn>>([]);
  const box = useMemo(() => (rects.length > 1 ? (bbox(rects.flatMap((r) => [[r[0], r[1]], [r[2], r[3]]] as Vec2[])) as typeof rect) : rect), [rects, rect]);
  useEffect(() => { void model().then((m) => {
    const rs = rectsIn(m, rect);
    if (rs.length < 2) return;
    setRects(rs);
    const uniq = (xs: number[]) => xs.sort((a, b) => a - b).filter((x, i, a) => !i || x - a[i - 1]! > 2).length;
    setV((o) => ({ ...o, cols: uniq(rs.map((r) => r[0])), rows: uniq(rs.map((r) => r[1])) }));
  }); }, []);
  const n = v.cols * v.rows;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); editFrame((x) => addGrid(x, v.block.trim(), { box, cols: v.cols, rows: v.rows, start: v.start, order: v.order, flipX: v.flipX, flipY: v.flipY }, rects)); done(); toast(`已添加 ${v.block} ${v.start}–${v.start + n - 1}`); }}>
      <p className="hint">{rects.length > 1 ? `图上有 ${rects.length} 个桌格，将贴合它们` : '按等分生成'}</p>
      <div className="cols"><Field label="块"><input value={v.block} onChange={(e) => setV({ ...v, block: e.target.value })} /></Field><Field label="起始编号"><input type="number" min={1} value={v.start} onChange={(e) => setV({ ...v, start: Number(e.target.value) || 1 })} /></Field></div>
      <div className="cols"><Field label="列"><input type="number" min={1} max={60} value={v.cols} onChange={(e) => setV({ ...v, cols: Math.max(1, Number(e.target.value) || 1) })} /></Field><Field label="行"><input type="number" min={1} max={99} value={v.rows} onChange={(e) => setV({ ...v, rows: Math.max(1, Number(e.target.value) || 1) })} /></Field></div>
      <Field label="编号顺序"><select value={v.order} onChange={(e) => setV({ ...v, order: e.target.value as GridOrder })}><option value="loop">环绕：右列向上，左列向下</option><option value="columns">逐列，由下往上</option><option value="rows">逐行，由左往右</option></select></Field>
      <div className="row"><label className="check"><input type="checkbox" checked={v.flipX} onChange={(e) => setV({ ...v, flipX: e.target.checked })} />左右颠倒</label><label className="check"><input type="checkbox" checked={v.flipY} onChange={(e) => setV({ ...v, flipY: e.target.checked })} />上下颠倒</label></div>
      <div className="row"><button type="submit" className="btn primary" disabled={!v.block.trim()}>生成 {n} 张桌</button><button type="button" className="btn" onClick={done}>取消</button></div>
    </form>
  );
}
function CorpForm({ rect, done }: { rect: NonNullable<Pending['rect']>; done: () => void }) {
  const [no, setNo] = useState('');
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); editFrame((x) => ({ ...x, addCorporate: [...(x.addCorporate ?? []).filter((y) => y.no !== no), { no, box: rect }], removeCorporate: (x.removeCorporate ?? []).filter((y) => y !== no) })); done(); }}><Field label="企业编号"><input autoFocus value={no} inputMode="numeric" onChange={(e) => setNo(e.target.value.trim())} /></Field><div className="row"><button type="submit" className="btn primary" disabled={!/^\d{3,4}$/.test(no)}>添加</button><button type="button" className="btn" onClick={done}>取消</button></div></form>;
}

// ───────── 路网 ─────────
const KIND: Record<string, string> = { aisle: '摊位间通道', corridor: '主通道', door: '馆口', outdoor: '室外', crossing: '横道', stairs: '楼梯', escalator: '扶梯', elevator: '电梯', ramp: '坡道' };
export function NetworkPanel({ pending, setPending }: { pending: Pending; setPending: (p: Pending) => void }) {
  const { f, up } = useFrame();
  const s = useEditor((x) => x), venue = s.venue!;
  if (!f) return <NoFrame />;
  const T = transforms(f), r = s.builds[f.id]?.result, li = venue.levels.findIndex((l) => l.id === f.level);
  const net = r && T ? netOf({ ...r, frame: f }, T.toPage) : null, manual = !!f.edits?.network;
  const save = (n: NonNullable<typeof net>) => editFrame((e) => ({ ...e, network: n }));
  // 离这张图最近的场馆出入口排在前面
  const c: Vec2 | null = T ? T.toVenue(center(f.region)) : null;
  const portals = Object.entries(venue.network.portals).map(([id, n]) => ({ id, n: venue.network.nodes[n]! })).filter((p) => p.n[2] === li).map((p) => ({ id: p.id, at: [p.n[0], p.n[1]] as Vec2 })).sort((a, b) => (c ? dist(a.at, c) - dist(b.at, c) : 0));
  const edge = s.selection?.kind === 'edge' && net ? net.edges[s.selection.i] : undefined;
  return (
    <>
      <section className="stack"><h2>馆口</h2>
        <p className="hint">馆口把本图的通道接到场馆公共通道。每个馆至少要有一个。</p>
        <ul className="rows">{f.gates.map((g) => <li key={g.id}><button type="button" className="grow" onClick={() => focusOn(g.at)}><b>{g.id}</b>{venue.network.portals[g.id] === undefined ? <em className="error"> 场馆包里没有这个馆口</em> : null}</button><button type="button" className="link" onClick={() => updateFrame(f.id, (x) => removeGate(x, g.id))}>删除</button></li>)}</ul>
        <Field label="添加或移动馆口"><select value={pending.gate ?? ''} onChange={(e) => { setPending(e.target.value ? { gate: e.target.value } : {}); set({ tool: e.target.value ? 'gate' : 'select' }); }}><option value="">选择馆口，再到图上点位置…</option>{portals.map((p) => <option key={p.id} value={p.id}>{p.id}{f.gates.some((g) => g.id === p.id) ? '（已放置）' : ''}</option>)}</select></Field>
      </section>
      <section className="stack"><h2>通道 {manual ? '（手工）' : '（自动生成）'}</h2>
        <div className="tools"><Tool id="select">选择、拖动</Tool><Tool id="link">连线</Tool><Tool id="erase">擦除</Tool></div>
        {edge && s.selection?.kind === 'edge' ? <div className="stack box"><Field label="类型"><select value={edge[2] ?? 'aisle'} onChange={(e) => save(setEdge(net!, (s.selection as { i: number }).i, e.target.value, !!edge[3]))}>{EDGE_KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></Field>
          <label className="check"><input type="checkbox" checked={!!edge[3]} onChange={(e) => save(setEdge(net!, (s.selection as { i: number }).i, edge[2] ?? 'aisle', e.target.checked))} />单向通行（箭头方向）</label>
          <div className="row"><button type="button" className="btn" disabled={!edge[3]} onClick={() => save(setEdge(net!, (s.selection as { i: number }).i, edge[2] ?? 'aisle', true, true))}>反转方向</button><button type="button" className="btn danger" onClick={() => { save(deleteEdge(net!, (s.selection as { i: number }).i)); set({ selection: null }); }}>删除通道</button></div></div> : null}
        {s.selection?.kind === 'node' && net ? <button type="button" className="btn danger" onClick={() => { save(deleteNode(net, (s.selection as { i: number }).i)); set({ selection: null }); }}>删除这个节点</button> : null}
        {manual ? <button type="button" className="btn" onClick={() => { editFrame(({ network: _n, ...e }) => e); set({ selection: null }); toast('已恢复自动路网，可撤销'); }}>放弃手工修改，重新自动生成</button> : <p className="hint">第一次改动后，本图幅改用手工路网，不再随桌位变化自动更新。</p>}
        {!manual ? <div className="cols three"><Field label="行人半径 m"><Num value={f.nav.clearance ?? 0.3} onCommit={(clearance) => up({ nav: { ...f.nav, clearance } })} /></Field><Field label="忽略细柱 m"><Num value={f.nav.ignoreSmall ?? 0} onCommit={(ignoreSmall) => up({ nav: { ...f.nav, ignoreSmall } })} /></Field><Field label="去毛刺 m"><Num value={f.nav.spur ?? 3} onCommit={(spur) => up({ nav: { ...f.nav, spur } })} /></Field></div> : null}
      </section>
      <section><Issues list={(r?.issues ?? []).filter((i) => i.level === 'error')} onPick={(at) => T && focusOn(T.toPage(at))} /></section>
    </>
  );
}

// ───────── 检查与导出 ─────────
export function CheckPanel() {
  const s = useEditor((x) => x), p = s.project!, e = p.event, venue = s.venue!;
  useEffect(() => schedule(true), []);
  const built = useMemo(() => builtAll(s), [s.project, s.builds]);
  type Issue = PackIssue & { at?: Vec2; space?: string };
  const report = useMemo((): { pack: EventPackage | null; issues: Issue[]; audit: AuditResult | null } | null => {
    if (!built) return null;
    try {
      const pack = buildEvent(p, built, venue), issues: Issue[] = validateEvent(pack, venue);
      if (issues.some((i) => i.level === 'error')) return { pack, issues, audit: null };
      const audit = auditEvent(venue, pack);
      return { pack, issues: [...issues, ...audit.issues], audit };
    } catch (err) { return { pack: null, issues: [{ level: 'error', code: 'build', message: err instanceof Error ? err.message : String(err) }], audit: null }; }
  }, [built, p, venue]);
  const frameIssues = p.frames.flatMap((f) => (s.builds[f.id]?.result?.issues ?? []).map((i) => ({ ...i, f })));
  const errors = [...frameIssues, ...(report?.issues ?? [])].filter((i) => i.level === 'error').length;
  const waiting = p.frames.filter((f) => !s.docs[f.source]), failed = p.frames.filter((f) => s.builds[f.id]?.status === 'error');
  const jump = (id: string, at: Vec2) => { const T = transforms(p.frames.find((f) => f.id === id) ?? null); go({ frameId: id, step: 'booths' }); if (T) setTimeout(() => focusOn(T.toPage(at)), 400); };
  const day = (i: number, x: Partial<(typeof e.days)[number]>) => updateEvent({ days: e.days.map((d, k) => (k === i ? { ...d, ...x } : d)) });
  const halls = venue.spaces.filter((x) => x.kind === 'hall');
  return (
    <>
      <section className="stack"><h2>检查</h2>
        {waiting.length ? <p className="warn">还有 {waiting.length} 个图幅的 PDF 没有载入：{waiting.map((f) => f.title).join('、')}</p> : failed.length ? <ul className="issues">{failed.map((f) => <li key={f.id} className="error"><button type="button" onClick={() => go({ frameId: f.id, step: 'frame' })}>{f.title}：{s.builds[f.id]!.message}</button></li>)}</ul> : !p.frames.length ? <p className="warn">还没有图幅</p> : !built ? <p className="hint">正在解析全部图幅…</p> : null}
        {report?.pack ? <dl className="stats"><div><dt>同人桌位</dt><dd>{report.pack.desks.no.length}</dd></div><div><dt>企业摊位</dt><dd>{report.pack.corporate.length}</dd></div><div><dt>块</dt><dd>{report.pack.blocks.length}</dd></div>{report.audit ? <><div><dt>从正门可达</dt><dd>{report.audit.reachable}/{report.audit.total}</dd></div><div><dt>无台阶可达</dt><dd>{report.audit.stepFree}/{report.audit.total}</dd></div></> : null}</dl> : null}
        {built ? <ul className="issues">{frameIssues.map((i, k) => <li key={`f${k}`} className={i.level}><button type="button" onClick={() => (i.at ? jump(i.f.id, i.at) : go({ frameId: i.f.id, step: 'booths' }))}>{i.f.title}：{i.message}</button></li>)}
          {report?.issues.map((i, k) => <li key={`r${k}`} className={i.level}>{i.at && i.space ? <button type="button" onClick={() => { const f = p.frames.find((x) => x.spaces.some((y) => y.space === i.space)); if (f) jump(f.id, i.at!); }}>{i.message}</button> : i.message}</li>)}
          {!frameIssues.length && !report?.issues.length ? <li className="ok">没有发现问题</li> : null}</ul> : null}
        <button type="button" className="btn primary" disabled={!report?.pack || errors > 0} onClick={() => { saveJson(report!.pack, `${e.id}.event.json`); toast('已导出。在导航 App 的「更多 → 导入地图数据包」中载入'); }}>导出展会地图包</button>
        {errors ? <p className="hint">有 {errors} 个错误，修正后才能导出。警告不影响导出，请对照官方图确认。</p> : null}
        <button type="button" className="btn" onClick={() => saveJson(p, `${e.id}.project.json`, true)}>保存工程文件</button>
      </section>
      <section className="stack"><h2>展会信息</h2>
        <Field label="名称"><Text value={e.name.ja} onCommit={(ja) => updateEvent({ name: { ...e.name, ja } })} /></Field>
        <div className="cols"><Field label="代号"><Text value={e.id} onCommit={(id) => { if (/^[a-z0-9-]{2,24}$/.test(id)) updateEvent({ id }); else toast('代号只能用小写字母、数字和连字符'); }} /></Field><Field label="数据版本"><Text value={e.version} onCommit={(version) => updateEvent({ version })} /></Field></div>
        {e.days.map((d, i) => { const open = d.hours?.circle ?? ['', '']; return <fieldset key={d.id}><legend>{d.label}</legend><div className="cols three"><Field label="日期"><input type="date" value={d.date} onChange={(x) => x.target.value && day(i, { date: x.target.value, weekday: '日月火水木金土'[new Date(`${x.target.value}T00:00:00Z`).getUTCDay()]! })} /></Field><Field label="开场"><input type="time" value={open[0]} onChange={(x) => day(i, { hours: { ...d.hours, circle: [x.target.value, open[1]!] } })} /></Field><Field label="结束"><input type="time" value={open[1]} onChange={(x) => day(i, { hours: { ...d.hours, circle: [open[0]!, x.target.value] } })} /></Field></div></fieldset>; })}
        <h3>各馆用途</h3>
        <ul className="rows">{halls.map((h) => { const u = e.usage.find((x) => x.space === h.id); return <li key={h.id}><span className="grow">{h.name}</span><select aria-label={`${h.name} 用途`} value={u?.use ?? ''} onChange={(x) => updateEvent({ usage: [...e.usage.filter((y) => y.space !== h.id), ...(x.target.value ? [{ space: h.id, use: x.target.value as (typeof e.usage)[number]['use'] }] : [])] })}><option value="">未设置</option><option value="circle">同人</option><option value="corporate">企业</option><option value="cosplay">Cosplay</option><option value="closed">不使用</option></select></li>; })}</ul>
        <Field label="精度说明" hint="显示在 App 的「数据来源与精度」里，每行一条"><textarea rows={4} defaultValue={e.notes.join('\n')} key={e.id} onBlur={(x) => updateEvent({ notes: x.target.value.split('\n').filter((y) => y.trim()) })} /></Field>
      </section>
    </>
  );
}
