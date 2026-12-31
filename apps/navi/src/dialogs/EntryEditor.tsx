import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDesk, newId, parseBooth, PRIORITY_LABEL, STATUS_LABEL, tn, tr, type Entry, type Priority, type ShopItem, type VisitStatus } from '@cmmap/core';
import { storeImage } from '../images.ts';
import { budgetLabel, codeExample, deleteEntries, hallOnly, levelName, newEntry, pickSpot, saveEntries, set, spaceName, toast, useApp } from '../store.ts';
import { yen } from '../time.ts';
import { BoothPicker } from '../BoothPicker.tsx';
import { isPending } from '../packs.ts';
import { Field, Group, Icon, IconButton, Modal, PRIORITY_VAR, Segmented, Thumb } from '../ui.tsx';

export function EntryEditor({ id, draft }: { id: string | null; draft?: Partial<Entry> | undefined }) {
  const s = useApp((x) => x);
  const [e, setE] = useState<Entry>(() => ({ ...(s.entries.find((x) => x.id === id) ?? newEntry({})), ...draft }));
  const [code, setCode] = useState(e.code ?? '');
  const [tags, setTags] = useState(e.tags.join(' '));
  const [links, setLinks] = useState(e.links.map((l) => l.url).join('\n'));
  const [busy, setBusy] = useState(false), [picker, setPicker] = useState(false);
  const put = (p: Partial<Entry>) => setE((x) => ({ ...x, ...p }));
  const custom = !!e.spot && !code;
  const res = useMemo(() => (code.trim() ? s.index!.resolve(code, e.day) : null), [code, e.day, s.index]);
  // 还没有地图时无从核对，写法完整就照样保存
  const loose = useMemo(() => {
    const p = isPending(s.event!) && !hallOnly(s.event!) ? parseBooth(code) : null, n = s.event!.numbering;
    return !p ? null : p.kind === 'corporate' ? `${n.corporate?.prefix ?? '企業'}-${p.no}` : p.area && p.block ? formatDesk(p.area, p.block, Number(p.no), n.pad) + p.split : null;
  }, [code, s.event]);
  // 写法认不出时按罗马字再找一遍（shi45b）
  const suggestions = useMemo(() => (!res || res.ok ? [] : 'suggestions' in res.issue && res.issue.suggestions.length ? res.issue.suggestions.slice(0, 5) : s.index!.suggest(code, 5).map((x) => x.code)), [res, code, s.index]);
  const now = (): Partial<Entry> => ({ ...e, code: code || null, tags: tags.split(/[\s,，、#]+/).filter(Boolean), links: links.split(/\s+/).filter(Boolean).map((url) => e.links.find((l) => l.url === url) ?? { url }) });
  const first = useRef('');
  useEffect(() => { first.current = draft?.id ? '' : JSON.stringify(now()); }, []);
  /** 不弹确认框打断操作：直接关闭，需要时可从提示里接着编辑 */
  const close = () => {
    const d = now(), dirty = JSON.stringify(d) !== first.current;
    set({ dialog: null });
    if (dirty) toast(tr('修改没有保存'), { label: tr('继续编辑'), run: () => set({ dialog: { type: 'entry', id, draft: d } }) });
  };
  const items = (f: (a: ShopItem[]) => ShopItem[]) => put({ items: f(e.items) });
  const sum = e.items.reduce((n, i) => n + (i.price ?? 0) * i.qty, 0);
  const badLinks = links.split(/\s+/).filter((u) => u && !/^https?:\/\//i.test(u));

  const save = async () => {
    if (!custom && !res) { toast(tr('请填写摊位编号')); return; }
    if (res && !res.ok && !loose) { toast(tr('编号在本届地图中不存在，请核对')); return; }
    const out: Entry = {
      ...e, code: res?.ok ? res.value.code : loose, spot: res?.ok || loose ? null : e.spot ?? null, name: e.name.trim(), tags: [...new Set(tags.split(/[\s,，、#]+/).filter(Boolean))],
      links: [...new Set(links.split(/\s+/).filter((u) => /^https?:\/\//i.test(u)))].map((url) => e.links.find((l) => l.url === url) ?? { url }), items: e.items.filter((i) => i.name.trim() || i.price != null), updatedAt: Date.now(),
    };
    const dup = !id && out.code && s.entries.find((x) => x.code === out.code && x.day === out.day);
    await saveEntries([out]);
    set({ dialog: null, selection: { type: 'entry', id: out.id } });
    if (dup) toast(tr('清单里已有 {0}，两条都保留了', [out.code]));
  };
  const addImages = async (files: Iterable<File>) => {
    setBusy(true);
    try { for (const f of files) if (f.type.startsWith('image/')) { const im = await storeImage(f); setE((x) => ({ ...x, images: [...x.images, im] })); } }
    catch (err) { toast(err instanceof Error ? err.message : tr('图片保存失败')); }
    setBusy(false);
  };

  return (
    <Modal title={id ? tr('编辑摊位') : custom ? tr('添加标记') : tr('添加摊位')} onClose={close} 
      cancel={<button type="button" className="bar-btn" onClick={close}>{tr('取消')}</button>} confirm={<button type="submit" form="entry-form" className="bar-btn strong" disabled={busy}>{tr('保存')}</button>}>
      <form id="entry-form" className="form" onSubmit={(ev) => { ev.preventDefault(); void save(); }} onPaste={(ev) => { const f = [...ev.clipboardData.files]; if (f.length) { ev.preventDefault(); void addImages(f); } }}>
        {custom ? <p className="hint">{tr('自定义标记：{0} 地图选点', [levelName(s, e.spot!.level)])}</p> : (
          <div className="code-row"><Field label={tr('摊位编号')} error={res && !res.ok && !loose ? (res.issue.type === 'unparsed' ? tr('无法识别的编号格式') : hallOnly(s.event!) ? tr('认不出是哪个馆，请写上馆号') : tr('本届地图中没有这个编号')) : null}
            hint={loose ? tr('{0} · 生成地图后显示位置', [loose]) : res?.ok ? <>{res.value.code} · {spaceName(s, res.value.booth.space)}{res.value.booth.approx ? ` · ${tr('没有摊位地图，只标到馆')}` : ''}{res.warnings.length ? ` · ${res.warnings.join(tr('，'))}` : ''}</> : hallOnly(s.event!) ? tr('要写上馆号，例如 {0}', [codeExample(s.event!)]) : tr('例如 東ア-14a、西め03b、企業 1111')}>
            <input id="f-code" value={code} autoFocus={!id && !code} autoComplete="off" onChange={(x) => setCode(x.target.value)} />
          </Field>{s.index!.booths.length ? <button type="button" className="kana-btn" aria-label={tr('用假名表选择编号')} title={tr('用假名表选择编号')} onClick={() => setPicker(true)}><b lang="ja">あ</b></button> : null}</div>
        )}
        {!id && !custom && !code ? <button type="button" className="btn" onClick={() => pickSpot({ name: e.name })}><Icon name="gps" size={18} />{tr('没有编号，在地图上标记位置')}</button> : null}
        {suggestions.length ? <div className="chips">{suggestions.map((x) => <button key={x} type="button" className="chip" onClick={() => setCode(x)}>{x}</button>)}</div> : null}
        <Group>
        <Field label={tr('名称')}><input id="f-name" value={e.name} placeholder={tr('社团名或备忘')} onChange={(x) => put({ name: x.target.value })} /></Field>
        <Field label={tr('作者')}><input value={e.author ?? ''} onChange={(x) => put({ author: x.target.value })} /></Field>
        </Group>
        <div className="field"><span>{tr('优先级')}</span><Segmented<Priority> label={tr('优先级')} value={e.priority} onChange={(priority) => put({ priority })} options={([1, 2, 3, 4] as Priority[]).map((p) => ({ value: p, label: <><i className="pdot" style={{ background: PRIORITY_VAR[p] }} />{tr(PRIORITY_LABEL[p])}</> }))} /></div>
        <Group>
          <Field label={tr('日期')}><select value={e.day ?? 0} onChange={(x) => put({ day: Number(x.target.value) || null })}>{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tr('{0}（{1}）', [tn(d.label), d.date.slice(5).replace('-', '/')])}</option>)}<option value={0}>{tr('不限')}</option></select></Field>
          <Field label={tr('状态')}><select value={e.status} onChange={(x) => put({ status: x.target.value as VisitStatus })}>{(Object.keys(STATUS_LABEL) as VisitStatus[]).map((x) => <option key={x} value={x}>{tr(STATUS_LABEL[x])}</option>)}</select></Field>
        </Group>
        <fieldset className="items-edit"><legend>{sum ? tr('商品（合计 {0}）', [yen(sum)]) : tr('商品')}</legend>
          {e.items.map((i, k) => (
            <div className="item-row" key={i.id}>
              <input aria-label={tr('商品 {0} 名称', [k + 1])} placeholder={tr('名称')} value={i.name} onChange={(x) => items((a) => a.map((y) => (y.id === i.id ? { ...y, name: x.target.value } : y)))} />
              <input aria-label={tr('商品 {0} 单价', [k + 1])} placeholder={tr('单价')} inputMode="numeric" value={i.price ?? ''} onChange={(x) => items((a) => a.map((y) => { if (y.id !== i.id) return y; const { price: _p, ...rest } = y; const n = Number(x.target.value.replace(/[^\d]/g, '')); return x.target.value ? { ...rest, price: n } : rest; }))} />
              <input aria-label={tr('商品 {0} 数量', [k + 1])} inputMode="numeric" type="number" min={1} max={99} value={i.qty} onChange={(x) => items((a) => a.map((y) => (y.id === i.id ? { ...y, qty: Math.max(1, Math.min(99, Number(x.target.value) || 1)) } : y)))} />
              <IconButton icon="trash" label={tr('删除商品 {0}', [k + 1])} onClick={() => items((a) => a.filter((y) => y.id !== i.id))} />
            </div>
          ))}
          <button type="button" className="btn" onClick={() => items((a) => [...a, { id: newId(), name: '', qty: 1, status: 'todo' }])}><Icon name="plus" size={18} />{tr('添加商品')}</button>
        </fieldset>
        <Group>
        <Field label={budgetLabel(s.event!)} hint={e.budget == null && sum ? tr('留空按商品合计 {0}', [yen(sum)]) : undefined}><input inputMode="numeric" value={e.budget ?? ''} onChange={(x) => put({ budget: x.target.value === '' ? null : Number(x.target.value.replace(/[^\d]/g, '')) || 0 })} /></Field>
          <Field label={tr('最早可到')}><input type="time" value={e.openFrom ?? ''} onChange={(x) => put({ openFrom: x.target.value || null })} /></Field>
          <Field label={tr('最晚到达')}><input type="time" value={e.deadline ?? ''} onChange={(x) => put({ deadline: x.target.value || null })} /></Field>
          <Field label={tr('停留（分）')}><input inputMode="numeric" placeholder={String(s.settings.defaultStay)} value={e.stayMin ?? ''} onChange={(x) => put({ stayMin: x.target.value === '' ? null : Math.min(600, Number(x.target.value.replace(/[^\d]/g, '')) || 0) })} /></Field>
        </Group>
        <div className="field"><span>{tr('图片')}</span><div className="thumbs">
          {e.images.map((im) => <span key={im} className="thumb-edit"><Thumb id={im} alt={tr('摊位图片')} /><button type="button" aria-label={tr('移除图片')} onClick={() => put({ images: e.images.filter((x) => x !== im) })}><Icon name="close" size={14} /></button></span>)}
          <label className="thumb add"><Icon name="camera" /><input type="file" accept="image/*" multiple onChange={(x) => { void addImages([...(x.target.files ?? [])]); x.target.value = ''; }} /><span className="sr">{tr('添加图片')}</span></label>
        </div></div>
        <Field label={tr('链接')} hint={tr('每行一个')} error={badLinks.length ? tr('只接受 http(s) 链接') : null}><textarea rows={2} value={links} inputMode="url" onChange={(x) => setLinks(x.target.value)} /></Field>
        <Field label={tr('标签')} hint={tr('空格分隔')}><input value={tags} onChange={(x) => setTags(x.target.value)} /></Field>
        <Field label={tr('备注')}><textarea rows={3} value={e.note ?? ''} onChange={(x) => put({ note: x.target.value })} /></Field>
        {id ? <Group><button type="button" className="cell action danger" onClick={() => { set({ dialog: null }); void deleteEntries([id]); }}>{tr('删除摊位')}</button></Group> : null}
      </form>
      {picker ? <BoothPicker action={tr('使用这个编号')} onClose={() => setPicker(false)} onDone={(x) => { setPicker(false); setCode(x); }} /> : null}
    </Modal>
  );
}
