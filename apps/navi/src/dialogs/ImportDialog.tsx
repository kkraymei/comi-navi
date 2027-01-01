import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { applyMerge, decodeBundle, decodeShare, IMPORT_LIMIT, importEntries, isInfoTable, looksLikePresence, previewMerge, readExchangeText, readExchangeZip, PRIORITY_LABEL, tn, tr, type Entry, type ImportRow, type MergeMode } from '@cmmap/core';
import { putImage } from '../db.ts';
import { decode, guessEncoding, type Encoding } from '../encoding.ts';
import { restoreInfo } from '../info.ts';
import { isPending } from '../packs.ts';
import { codeExample, codeLabels, followEvent, hallOnly, newEntry, saveEntries, set, toast, useApp } from '../store.ts';
import { Icon, Modal, PriorityBadge, Segmented } from '../ui.tsx';
import { EncodingSelect } from './InfoDialogs.tsx';

/** 活动资料：先切到所属展会，再打开预览 */
async function openInfo(raw: unknown, title: string): Promise<void> {
  const id = (raw as { eventId?: unknown }).eventId;
  if (typeof id === 'string') await followEvent(id);
  set({ dialog: { type: 'info', raw, title } });
}
/** 粘贴或读入的文字如果是活动资料，转到对应的界面 */
async function routeText(text: string, title: string, bytes?: Uint8Array): Promise<boolean> {
  const raw = readExchangeText(text);
  if (raw) { await openInfo(raw, title); return true; }
  if (!isInfoTable(text)) return false;
  set({ dialog: { type: 'table', text, title, ...(bytes ? { bytes } : {}) } });
  return true;
}

/** 读入任意支持的文件：清单 zip/json 走合并，其余当文本解析。兼容日文 CSV 常见的 Shift_JIS */
export async function readListFile(file: File): Promise<{ text: string; bytes: Uint8Array; encoding: Encoding } | { merged: true }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 200 * 1024 * 1024) throw new Error(tr('文件过大'));
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b, encoding = guessEncoding(bytes), text = zip ? '' : decode(bytes, encoding);
  const info = zip ? readExchangeZip(bytes) : [];
  // 只有资料、没有清单的压缩包
  if (info.length === 1) { try { decodeBundle(bytes); } catch { await openInfo(info[0], file.name); return { merged: true }; } }
  if (!zip && /^\s*\{/.test(text)) { if (bytes.length > IMPORT_LIMIT && /"cmmap\.import"/.test(text.slice(0, 2000))) throw new Error(tr('文件过大')); if (await routeText(text, file.name)) return { merged: true }; }
  if (zip || /\.json$/i.test(file.name)) {
    const b = decodeBundle(bytes);
    await followEvent(b.list.eventId);
    set({ dialog: { type: 'merge', title: b.list.title || file.name, entries: b.list.entries, images: b.images, ...(info.length ? { info } : {}) } });
    return { merged: true };
  }
  if (bytes.length > IMPORT_LIMIT) throw new Error(tr('文件过大'));
  if (await routeText(text, file.name, bytes)) return { merged: true };
  return { text, bytes, encoding };
}
/** 从粘贴的文字或链接里取出分享码 */
export function findShareCode(text: string): string | null { return /#s=([\w-]+)/.exec(text)?.[1] ?? (/^1[\w-]{40,}$/.test(text.trim()) ? text.trim() : null); }

export function openShareCode(code: string): boolean {
  try {
    const l = decodeShare(code), show = () => set({ dialog: { type: 'merge', title: l.title || tr('分享的清单'), entries: l.entries, images: new Map() } });
    void followEvent(l.eventId).catch((e: Error) => toast(e.message)).then(show);
    return true;
  } catch (e) { toast(e instanceof Error ? e.message : tr('分享码无法读取')); return false; }
}

export function ImportDialog({ initial = '', initialBytes }: { initial?: string | undefined; initialBytes?: Uint8Array | undefined }) {
  const s = useApp((x) => x);
  const [text, setText] = useState(initial);
  const [src, setSrc] = useState<{ bytes: Uint8Array; encoding: Encoding } | null>(() => (initialBytes ? { bytes: initialBytes, encoding: guessEncoding(initialBytes) } : null));
  const [day, setDay] = useState<number | null>(s.day);
  const [fix, setFix] = useState<Record<number, string>>({});
  const [off, setOff] = useState<Set<number>>(new Set());
  const file = useRef<HTMLInputElement>(null);
  // 识别结果可以慢半拍，输入不能卡
  const settled = useDeferredValue(text);
  const result = useMemo(() => (settled.trim() ? importEntries(settled, s.index!, day) : null), [settled, day, s.index]);
  const rows = result?.rows ?? [];
  const codeOf = (r: ImportRow, i: number) => r.code ?? fix[i] ?? null;
  const use = rows.map((r, i) => ({ r, i, code: codeOf(r, i) })).filter((x) => x.code && !off.has(x.i));
  const close = () => set({ dialog: null });
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try { const r = await readListFile(f); if ('text' in r) { setText(r.text); setSrc(r.encoding === 'utf-8' ? null : r); setFix({}); setOff(new Set()); } } catch (e) { toast(e instanceof Error ? e.message : tr('文件无法读取')); }
  };
  const submit = async () => {
    const drafts = use.map(({ r, code }) => newEntry({ ...r.draft, code, day: r.day }));
    // 同一批里重复的编号合并为一条
    const uniq = new Map<string, Entry>();
    for (const e of drafts) { const k = `${e.day}|${e.code}`, o = uniq.get(k); uniq.set(k, o ? { ...o, name: o.name || e.name, links: [...o.links, ...e.links], items: [...o.items, ...e.items], tags: [...new Set([...o.tags, ...e.tags])] } : e); }
    const p = previewMerge(s.entries, [...uniq.values()]);
    if (p.conflicts.length) { set({ dialog: { type: 'merge', title: tr('批量导入'), entries: [...uniq.values()], images: new Map() } }); return; }
    await saveEntries(p.added);
    set({ dialog: null, tab: 'list' });
    toast(tr('已导入 {0} 个摊位', [p.added.length]));
  };
  const bad = rows.filter((r, i) => !codeOf(r, i)).length;
  // 几百行时重画列表是主要开销，只在识别结果或勾选变化时重画
  const list = useMemo(() => (
    <ul className="import-rows">
      {rows.map((r, i) => {
        const code = codeOf(r, i);
        const sug = r.issue && 'suggestions' in r.issue ? r.issue.suggestions : [];
        return (
          <li key={i} className={code ? (off.has(i) ? 'off' : '') : 'bad'}>
            <input type="checkbox" aria-label={tr('导入 {0}', [code ?? r.raw])} disabled={!code} checked={!!code && !off.has(i)} onChange={() => { const n = new Set(off); if (!n.delete(i)) n.add(i); setOff(n); }} />
            <div className="grow">
              {code ? <p><PriorityBadge p={r.draft.priority ?? 2} /> <b className="code">{code}</b> {r.draft.name}{r.draft.budget ? ` ¥${r.draft.budget}` : ''}{r.draft.deadline ? tr(' · {0} 前', [r.draft.deadline]) : ''}<small> {tn(s.event!.days.find((d) => d.id === r.day)?.label ?? '不限日期')} · {tr(PRIORITY_LABEL[r.draft.priority ?? 2])}</small></p>
                : <p><b>{tr('第 {0} 行', [r.line])}</b> {r.raw.slice(0, 80)}<br /><em className="error">{r.issue?.type === 'ambiguous' ? tr('多个地区都有这个块，请选择') : hallOnly(s.event!) ? tr('认不出是哪个馆，请写上馆号') : r.issue?.type === 'unknown-number' ? tr('该块没有这个编号') : tr('本届地图中没有这个块')}</em></p>}
              {!r.code && sug.length ? <div className="chips">{sug.filter((x) => s.index!.get(x)).slice(0, 6).map((x) => <button key={x} type="button" className="chip" aria-pressed={fix[i] === x} onClick={() => setFix({ ...fix, [i]: x })}>{x}</button>)}</div> : null}
              {r.warnings.filter((w) => w !== tr('未注明 a / b')).map((w) => <em key={w} className="warn-inline">{w}</em>)}
            </div>
          </li>
        );
      })}
    </ul>
  ), [result, fix, off]);
  return (
    <Modal title={tr('批量导入')} onClose={close} wide footer={<><span className="grow">{result ? [tr('识别 {0} 条', [rows.length]), bad ? tr('{0} 条需要处理', [bad]) : null, result.ignored.length ? tr('忽略 {0} 行', [result.ignored.length]) : null].filter(Boolean).join(tr('，')) : ''}</span><button type="button" className="btn primary" disabled={!use.length || settled !== text} onClick={() => void submit()}>{tr('导入 {0}', [use.length || ''])}</button></>}>
      <div className="form">
        <textarea id="import-text" rows={7} aria-label={tr('要导入的文字')} placeholder={codeLabels(s.event!) ? tr('每行一个，编号写上馆号：\n{0}A01 某摊位 ¥80 ★★★ #徽章', [codeLabels(s.event!)![0]]) : tr('每行一个，编号写法随意：\n東ア-14a 某社团 ¥1500 ★★★ #新刊\n2日目 西め03b 13:00前\n企業1111 立牌')} value={text} onChange={(e) => { const c = findShareCode(e.target.value); if (c && openShareCode(c)) return; const v = e.target.value; setText(v); setSrc(null); setFix({}); setOff(new Set()); if (/^\s*\{[^]*"cmmap\.import"/.test(v) || /^\ufeff?"?format"?[,\t]/.test(v) || isInfoTable(v)) void routeText(v, tr('粘贴的内容')).catch(() => undefined); }} />
        {src ? <EncodingSelect value={src.encoding} onChange={(encoding) => { setSrc({ ...src, encoding }); setText(decode(src.bytes, encoding)); setFix({}); setOff(new Set()); }} /> : null}
        {looksLikePresence(settled) ? <button type="button" className="notice" onClick={() => set({ dialog: { type: 'coser', text } })}><Icon name="clock" size={18} />{tr('看起来是 Coser 的行程。点此识别名字和在场时间')}</button> : null}
        <div className="row">
          <button type="button" className="btn" onClick={() => file.current?.click()}><Icon name="import" size={18} />{tr('选择文件')}</button>
          <input ref={file} type="file" hidden accept=".csv,.tsv,.txt,.json,.zip,text/*,application/zip,application/json" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
          <label className="inline"><span>{tr('没写日期的算作')}</span> <select value={day ?? 0} onChange={(e) => setDay(Number(e.target.value) || null)}>{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tn(d.label)}</option>)}<option value={0}>{tr('不限')}</option></select></label>
        </div>
        <p className="hint">{tr('支持自由文字、带表头的 CSV / TSV、社团目录网站导出的 CSV、CMMap 清单文件、活动资料文件和分享链接。')}</p>
        {hallOnly(s.event!) ? <p className="hint">{tr('这场展会没有公开的摊位图。编号写上馆号就能标到馆，例如 {0}。', [codeExample(s.event!)])}</p> : isPending(s.event!) ? <p className="warn">{tr('这场展会还没有地图，无法核对编号。')}<button type="button" className="link" onClick={() => set({ dialog: { type: 'build', id: s.event!.id } })}>{tr('先生成地图')}</button></p> : null}
        {rows.length ? list : result ? <p className="hint">{tr('没有找到摊位编号。')}</p> : null}
      </div>
    </Modal>
  );
}

export function MergeDialog({ title, entries, images, info = [] }: { title: string; entries: Entry[]; images: Map<string, { type: string; data: Uint8Array }>; info?: unknown[] | undefined }) {
  const s = useApp((x) => x);
  const p = useMemo(() => previewMerge(s.entries, entries), [entries, s.entries]);
  const [mode, setMode] = useState<MergeMode>('keep');
  const bad = entries.filter((e) => e.code && !s.index!.get(e.code)).length;
  const run = async () => {
    const list = applyMerge(p, mode, new Set(s.entries.map((e) => e.id))).map((e) => ({ ...e, eventId: s.event!.id }));
    const used = new Set(list.flatMap((e) => e.images));
    for (const [id, im] of images) if (used.has(id)) {
      const blob = new Blob([im.data as BlobPart], { type: im.type });
      const size = await createImageBitmap(blob).then((b) => { const r = [b.width, b.height]; b.close(); return r; }, () => null);
      // 不是有效图片就不入库
      if (size) await putImage({ id, blob, width: size[0]!, height: size[1]!, createdAt: Date.now() });
    }
    const n = info.length ? await restoreInfo(info) : 0;
    await saveEntries(list);
    set({ dialog: null, tab: 'list', listView: 'list' });
    toast(n ? tr('已写入 {0} 条，活动资料 {1} 项', [list.length, n]) : tr('已写入 {0} 条', [list.length]));
  };
  const n = p.added.length + (mode === 'keep' ? 0 : p.conflicts.length);
  return (
    <Modal title={tr('导入清单')} onClose={() => set({ dialog: null })} cancel={<button type="button" className="bar-btn" onClick={() => set({ dialog: null })}>{tr('取消')}</button>} footer={<><span className="grow" /><button type="button" className="btn primary" disabled={!n && !info.length} onClick={() => void run()}>{tr('导入 {0} 条', [n])}</button></>}>
      <div className="form">
        <h3>{title}</h3>
        <p>{[tr('共 {0} 条', [entries.length]), tr('新增 {0} 条', [p.added.length]), p.conflicts.length ? tr('与现有清单重复 {0} 条', [p.conflicts.length]) : null, images.size ? tr('图片 {0} 张', [images.size]) : null].filter(Boolean).join(tr('，'))}</p>
        {isPending(s.event!) && !hallOnly(s.event!) ? <p className="warn">{tr('这场展会还没有地图。清单可以先导入，生成地图后就会显示位置。')}</p> : bad ? <p className="warn">{tr('其中 {0} 条的编号在当前展会地图中不存在，导入后需要手动修正。', [bad])}</p> : null}
        {info.length ? <p className="hint">{tr('附带 {0} 份活动资料，会一起写入。', [info.length])}</p> : null}
        {p.conflicts.length ? <div className="field"><span>{tr('重复的条目')}</span><Segmented<MergeMode> label={tr('重复处理')} value={mode} onChange={setMode} options={[{ value: 'keep', label: tr('保留我的') }, { value: 'overwrite', label: tr('用新的覆盖') }, { value: 'both', label: tr('两条都留') }]} /></div> : null}
        {mode === 'overwrite' ? <p className="hint">{tr('覆盖时保留你已标记的访问状态。')}</p> : null}
        <ul className="plain">{entries.slice(0, 60).map((e) => <li key={e.id}><PriorityBadge p={e.priority} /> <b className="code">{e.code ?? tr('标记')}</b> {e.name}</li>)}{entries.length > 60 ? <li>{tr('…另 {0} 条', [entries.length - 60])}</li> : null}</ul>
      </div>
    </Modal>
  );
}
