import { useEffect, useMemo, useState } from 'react';
import {
  CONFIDENCE_LABEL, fixPlace, guessColumns, headSignature, INFO_FIELDS, issuesToCsv, parseDelimited, sectionOf, sessionText, tableToExchange, tn, tr,
  type ExchangeResult, type InfoActivity, type InfoChange, type InfoColumn, type InfoField, type InfoMaterial, type InfoPlace, type InfoSession, type MergeStatus, type RowKind,
} from '@cmmap/core';
import { getKv, setKv } from '../db.ts';
import { decode, ENCODINGS, guessEncoding, type Encoding } from '../encoding.ts';
import { checkInfo, commitInfo } from '../info.ts';
import { saveFile } from '../native.ts';
import { isPending } from '../packs.ts';
import { hallOnly, set, toast, useApp, type State } from '../store.ts';
import { Field, Group, Modal, Segmented, Switch } from '../ui.tsx';

export function EncodingSelect({ value, onChange }: { value: Encoding; onChange: (e: Encoding) => void }) {
  return <label className="inline"><span>{tr('文字编码')}</span> <select value={value} onChange={(e) => onChange(e.target.value as Encoding)}>{(Object.keys(ENCODINGS) as Encoding[]).map((x) => <option key={x} value={x}>{tr(ENCODINGS[x])}</option>)}</select></label>;
}

const STATUS: Record<MergeStatus, string> = { new: '新增', update: '更新', same: '未变', older: '比已有的旧', conflict: '有冲突' };
const TYPE: Record<InfoChange['type'], string> = { source: '来源', place: '地点', activity: '活动', material: '物料' };
const keyOf = (c: InfoChange) => `${c.type}:${c.id}`;

/** 这份资料写入后，地点能否定位 */
function locator(s: State, r: ExchangeResult) {
  const own = s.info.datasets.get(r.file.datasetId), byId = new Map(r.file.places.map((p) => [p.id, p])), cx = { event: s.event!, venue: s.venue!, index: s.index!, graph: s.graph!, pending: isPending(s.event!), confirmed: s.info.confirmed };
  const place = (id?: string) => (id ? byId.get(id) ?? own?.place.get(id)?.data : undefined);
  return (c: InfoChange) => {
    const d = c.data, p = c.type === 'place' ? (d as InfoPlace) : c.type === 'activity' ? place((d as InfoActivity).placeId ?? (d as InfoActivity).sessions[0]?.placeId) : place((d as InfoMaterial).offers[0]?.placeId);
    return p ? { p, fix: fixPlace(p, cx, r.file.datasetId) } : null;
  };
}

/** 导入前预览：新增、更新、冲突、待定位分开列，确认后才写入 */
export function InfoImportDialog({ raw, title }: { raw: unknown; title: string }) {
  const s = useApp((x) => x), [strict, setStrict] = useState(false), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [view, setView] = useState<'all' | 'lost' | 'stop'>('all'), [max, setMax] = useState(80), [busy, setBusy] = useState(false);
  const close = () => set({ dialog: null });
  const r = useMemo(() => { try { return { ok: checkInfo(s, raw, strict) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; } }, [raw, strict, s.info, s.event, s.lang]);
  const rows = useMemo(() => {
    if (!r.ok) return [];
    const at = locator(s, r.ok);
    return r.ok.changes.filter((c) => c.type !== 'source').map((c) => { const p = at(c); return { c, k: keyOf(c), p, can: c.status === 'new' || c.status === 'update', lost: !!p && !p.fix.ok }; });
  }, [r, s.graph]);
  if (!r.ok) return <Modal title={tr('导入活动资料')} onClose={close}><div className="form"><h3>{title}</h3><p className="warn">{r.error}</p></div></Modal>;
  const { file, issues, rejected } = r.ok, n = (f: (x: (typeof rows)[number]) => boolean) => rows.filter(f).length, use = rows.filter((x) => x.can && !off.has(x.k)), minor = issues.filter((x) => x.level === 'warning');
  const shown = rows.filter((x) => (view === 'all' ? x.c.status !== 'same' : view === 'lost' ? x.lost : x.c.status === 'conflict' || x.c.status === 'older'));
  const sure = () => setOff(new Set(rows.filter((x) => x.c.data && (x.c.data as InfoPlace).confidence !== 'confirmed').map((x) => x.k)));
  const run = async () => {
    setBusy(true);
    await commitInfo(file, r.ok.changes, new Set(use.map((x) => x.k)), title, rejected.map((x) => ({ type: x.type ?? '', id: x.id, code: x.issues.find((i) => i.level === 'error')?.code ?? '' })));
    set({ dialog: null, tab: 'list', listView: file.activities.some((a) => sectionOf({ type: 'activity', name: a.name, data: a, place: null, fix: null, sessions: a.sessions }) === 'coser') && !file.activities.some((a) => !a.participants.length) && !file.materials.length ? 'coser' : 'info' });
  };
  const exportBad = () => void saveFile(JSON.stringify(rejected.map((x) => ({ type: x.type, id: x.id, problems: x.issues.map((i) => i.message), record: x.raw })), null, 2), `cmmap-${file.datasetId}-problems.json`, 'application/json').catch(() => toast(tr('文件没有保存成功')));
  const times = (l: InfoSession[]) => l.slice(0, 4).map((x) => `${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))} ${sessionText(x)}`).join(tr('、')) + (l.length > 4 ? '…' : '');
  return (
    <Modal title={tr('导入活动资料')} onClose={close} wide footer={<><span className="grow">{tr('已选 {0} 项', [use.length])}</span><button type="button" className="btn primary" disabled={!use.length || busy} onClick={() => void run()}>{tr('导入 {0} 项', [use.length])}</button></>}>
      <div className="form">
        <div><h3>{title}</h3><p className="hint">{tr('来源 {0}，第 {1} 版，{2} 生成', [file.datasetId, file.revision, file.generatedAt.slice(0, 10)])}</p></div>
        <p>{[tr('新增 {0}', [n((x) => x.c.status === 'new')]), tr('更新 {0}', [n((x) => x.c.status === 'update')]), tr('未变 {0}', [n((x) => x.c.status === 'same')]), n((x) => x.c.status === 'older' || x.c.status === 'conflict') ? tr('停下 {0}', [n((x) => x.c.status === 'older' || x.c.status === 'conflict')]) : null, rejected.length ? tr('有问题 {0}', [rejected.length]) : null, n((x) => x.lost) ? tr('待定位 {0}', [n((x) => x.lost)]) : null].filter(Boolean).join(tr('，'))}</p>
        {isPending(s.event!) && !hallOnly(s.event!) ? <p className="warn">{tr('这场展会还没有地图。资料可以先导入，生成地图后会自动定位。')}</p> : null}
        {rejected.length || minor.length ? (
          <details className="problems"><summary>{[rejected.length ? tr('{0} 条有问题，不会导入', [rejected.length]) : null, minor.length ? tr('{0} 条提醒', [minor.length]) : null].filter(Boolean).join(tr('，'))}</summary>
            <ul>{rejected.slice(0, 100).map((x, i) => <li key={i}><b>{x.type ? tr(TYPE[x.type]) : ''} {x.id}</b> {x.issues.filter((y) => y.level === 'error').map((y) => y.message).join(tr('，'))}</li>)}{minor.slice(0, 50).map((x, i) => <li key={`w${i}`}>{x.id ? <b>{x.id}</b> : null} {x.message}</li>)}</ul>
            {rejected.length ? <button type="button" className="btn" onClick={exportBad}>{tr('导出有问题的条目')}</button> : null}</details>
        ) : null}
        <Group><Switch label={tr('严格检查')} note={tr('含有不认识字段的条目不导入；关闭时只去掉那些字段')} checked={strict} onChange={setStrict} /></Group>
        <Segmented label={tr('显示哪些')} value={view} onChange={setView} options={[{ value: 'all', label: tr('有变化') }, { value: 'lost', label: tr('待定位') }, { value: 'stop', label: tr('冲突与旧版') }]} />
        <div className="chips"><button type="button" className="chip" onClick={() => setOff(new Set())}>{tr('全选')}</button><button type="button" className="chip" onClick={() => setOff(new Set(rows.map((x) => x.k)))}>{tr('全不选')}</button><button type="button" className="chip" onClick={sure}>{tr('只选已确认的')}</button></div>
        {shown.length ? (
          <ul className="import-rows">{shown.slice(0, max).map(({ c, k, p, can }) => {
            const d = c.data as InfoPlace & InfoActivity & InfoMaterial, l = c.type === 'activity' ? d.sessions : [];
            return <li key={k} className={can && !off.has(k) ? '' : 'off'}><input type="checkbox" aria-label={tr('导入 {0}', [d.name])} disabled={!can} checked={can && !off.has(k)} onChange={() => { const m = new Set(off); if (!m.delete(k)) m.add(k); setOff(m); }} />
              <div className="grow"><p><b>{d.name}</b> <small>{[tr(TYPE[c.type]), tr(STATUS[c.status]), tr(CONFIDENCE_LABEL[d.confidence])].join(' · ')}</small></p>
                {p || l.length ? <p className="meta">{[p?.fix.label, l.length ? times(l) : null].filter(Boolean).join(' · ')}</p> : null}
                {p && !p.fix.ok ? <em className="warn-inline">{p.fix.message}{p.fix.ask ? tr('，导入后可在资料里确认') : ''}</em> : null}{c.notes.map((x) => <em key={x} className="warn-inline">{x}</em>)}</div></li>;
          })}</ul>
        ) : <p className="hint">{view === 'all' ? tr('与已有的资料相同，没有需要导入的内容。') : tr('没有。')}</p>}
        {shown.length > max ? <button type="button" className="btn" onClick={() => setMax(max + 200)}>{tr('再显示一些（还有 {0} 项）', [shown.length - max])}</button> : null}
        <p className="hint">{tr('选中的活动会连同它引用的地点一起导入。清单里你自己写的内容不受影响。')}</p>
      </div>
    </Modal>
  );
}

const TEMPLATES = 'infoColumns';
/** 普通表格：先核对每一列是什么 */
export function TableDialog({ text, bytes, title }: { text: string; bytes?: Uint8Array | undefined; title: string }) {
  const s = useApp((x) => x), [enc, setEnc] = useState<Encoding>(() => (bytes ? guessEncoding(bytes) : 'utf-8'));
  const table = useMemo(() => {
    const body = (bytes ? decode(bytes, enc) : text).replace(/^\ufeff/, ''), sep = body.split(/\r?\n/, 1)[0]!.includes('\t') ? '\t' : ',';
    try { return { rows: parseDelimited(body, sep, true) }; } catch (e) { return { rows: parseDelimited(body, sep), error: e instanceof Error ? e.message : String(e) }; }
  }, [text, bytes, enc]);
  const head = table.rows[0] ?? [], sig = headSignature(head);
  const [maps, setMaps] = useState<Record<string, (InfoField | null)[]>>({}), [day, setDay] = useState(0), [unknown, setUnknown] = useState<RowKind | ''>('');
  // 同样的表头沿用上次的对应关系
  useEffect(() => { void getKv<Record<string, (InfoField | null)[]>>(TEMPLATES).then((t) => { if (t) setMaps((m) => ({ ...t, ...m })); }); }, []);
  const columns = useMemo((): InfoColumn[] => { const saved = maps[sig]; return guessColumns(head).map((c, i) => (saved ? { ...c, field: saved[i] ?? null } : c)); }, [maps, sig]);
  const result = useMemo(() => tableToExchange(table.rows, { event: s.event!, venue: s.venue!, index: s.index!, pending: isPending(s.event!) }, { columns, defaultDay: day || null, unknownType: unknown || null, existing: s.info.datasets.get('user.table') }), [table, columns, day, unknown, s.info, s.event, s.lang]);
  const f = result.file, total = f.places.length + f.activities.length + f.materials.length, lost = result.issues.filter((x) => x.dropped).length;
  const put = (i: number, v: InfoField | null) => setMaps({ ...maps, [sig]: columns.map((c, k) => (k === i ? v : c.field)) });
  const next = async () => { if (maps[sig]) await setKv(TEMPLATES, Object.fromEntries(Object.entries(maps).slice(-30))).catch(console.warn); set({ dialog: { type: 'info', raw: f, title } }); };
  return (
    <Modal title={tr('表格里的活动资料')} onClose={() => set({ dialog: null })} wide footer={<><span className="grow">{tr('地点 {0}，活动 {1}，物料 {2}', [f.places.length, f.activities.length, f.materials.length])}</span><button type="button" className="btn primary" disabled={!total || !!table.error} onClick={() => void next()}>{tr('下一步')}</button></>}>
      <div className="form">
        <div><h3>{title}</h3><p className="hint">{tr('请核对每一列是什么。对应关系会记住，下次同样的表头直接沿用。')}</p></div>
        {table.error ? <p className="warn">{table.error}</p> : null}
        {bytes ? <EncodingSelect value={enc} onChange={setEnc} /> : null}
        <Group>
          <Field label={tr('没写日期的算作')}><select value={day} onChange={(e) => setDay(Number(e.target.value))}><option value={0}>{tr('列为待处理')}</option>{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tn(d.label)}</option>)}</select></Field>
          <Field label={tr('不认识的类型算作')}><select value={unknown} onChange={(e) => setUnknown(e.target.value as RowKind | '')}><option value="">{tr('列为待处理')}</option><option value="activity">{tr('活动')}</option><option value="material">{tr('物料')}</option><option value="place">{tr('地点')}</option></select></Field>
        </Group>
        <Group title={tr('列')}>{columns.map((c) => <Field key={c.index} label={`${c.header || tr('第 {0} 列', [c.index + 1])}${c.day ? tr('（第 {0} 天）', [c.day]) : ''}`} hint={table.rows.slice(1).map((r) => r[c.index]?.trim()).find(Boolean)?.slice(0, 40)}><select value={c.field ?? ''} onChange={(e) => put(c.index, (e.target.value || null) as InfoField | null)}><option value="">{tr('不使用')}</option>{(Object.keys(INFO_FIELDS) as InfoField[]).map((k) => <option key={k} value={k}>{tr(INFO_FIELDS[k])}</option>)}</select></Field>)}</Group>
        {result.issues.length ? (
          <details className="problems" open={lost > 0}><summary>{[lost ? tr('{0} 行没有导入', [lost]) : null, result.issues.length - lost ? tr('{0} 条提醒', [result.issues.length - lost]) : null].filter(Boolean).join(tr('，'))}</summary>
            <ul>{result.issues.slice(0, 100).map((x, i) => <li key={i}><b>{tr('第 {0} 行', [x.line])}</b> {x.message}</li>)}</ul>
            <button type="button" className="btn" onClick={() => void saveFile(issuesToCsv(head, result.issues), 'cmmap-problems.csv', 'text/csv;charset=utf-8').catch(() => toast(tr('文件没有保存成功')))}>{tr('导出这些行')}</button></details>
        ) : null}
        <button type="button" className="link" onClick={() => set({ dialog: { type: 'import', text: bytes ? decode(bytes, enc) : text } })}>{tr('这是摊位清单，按普通清单导入')}</button>
      </div>
    </Modal>
  );
}
