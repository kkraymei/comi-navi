import { useMemo, useState } from 'react';
import {
  tn, tr, countActive, emptyFilter, filterEntries, plannedCost, PRIORITY_LABEL, sortEntries, spentCost, STATUS_LABEL,
  type Entry, type EntryFilter, type EntrySort, type Priority, type VisitStatus,
} from '@cmmap/core';
import { mapRef } from '../map/controller.ts';
import { deleteEntries, pickSpot, placeOf, saveEntries, set, setDay, spaceName, updateEntry, useApp, type ListView } from '../store.ts';
import { isPending } from '../packs.ts';
import { yen } from '../time.ts';
import { Chip, Icon, IconButton, PriorityBadge, PRIORITY_VAR, Segmented } from '../ui.tsx';
import { CoserView, InfoView, refTime } from './InfoPanel.tsx';

const toggle = <T,>(a: T[], v: T): T[] => (a.includes(v) ? a.filter((x) => x !== v) : [...a, v]);

/** 列表与规划共用的当前筛选结果（按所选日期） */
export function useVisible(): Entry[] {
  const entries = useApp((s) => s.entries), filter = useApp((s) => s.filter), sort = useApp((s) => s.sort), day = useApp((s) => s.day), index = useApp((s) => s.index);
  return useMemo(() => sortEntries(filterEntries(entries, { ...filter, days: filter.days.length ? filter.days : [day] }, index), sort), [entries, filter, sort, day, index]);
}

function FilterPanel({ f, set: put }: { f: EntryFilter; set: (p: Partial<EntryFilter>) => void }) {
  const s = useApp((x) => x);
  const used = useMemo(() => [...new Set(s.entries.map((e) => (e.code ? placeOf(s, e)?.space : 'custom')).filter((x): x is string => !!x))], [s.entries, s.index]);
  const tags = useMemo(() => [...new Set(s.entries.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b, 'ja')), [s.entries]);
  const budget = (v: string) => (v === '' ? null : Math.max(0, Number(v) || 0));
  return (
    <div className="filters">
      <fieldset><legend>{tr('优先级')}</legend><div className="chips">{([1, 2, 3, 4] as Priority[]).map((p) => <Chip key={p} on={f.priorities.includes(p)} color={PRIORITY_VAR[p]} onClick={() => put({ priorities: toggle(f.priorities, p) })}>{tr(PRIORITY_LABEL[p])}</Chip>)}</div></fieldset>
      <fieldset><legend>{tr('状态')}</legend><div className="chips">{(Object.keys(STATUS_LABEL) as VisitStatus[]).map((x) => <Chip key={x} on={f.statuses.includes(x)} onClick={() => put({ statuses: toggle(f.statuses, x) })}>{tr(STATUS_LABEL[x])}</Chip>)}</div></fieldset>
      {used.length > 1 ? <fieldset><legend>{tr('展馆')}</legend><div className="chips">{used.map((x) => <Chip key={x} on={f.spaces.includes(x)} onClick={() => put({ spaces: toggle(f.spaces, x) })}>{x === 'custom' ? tr('自定义标记') : spaceName(s, x)}</Chip>)}</div></fieldset> : null}
      {tags.length ? <fieldset><legend>{tr('标签（同时满足）')}</legend><div className="chips">{tags.map((x) => <Chip key={x} on={f.tags.includes(x)} onClick={() => put({ tags: toggle(f.tags, x) })}>{x}</Chip>)}</div></fieldset> : null}
      <fieldset><legend>{tr('日期')}</legend><div className="chips">{s.event!.days.map((d) => <Chip key={d.id} on={f.days.includes(d.id)} onClick={() => put({ days: toggle(f.days, d.id) })}>{tn(d.label)}</Chip>)}</div></fieldset>
      <fieldset><legend>{tr('预算（日元）')}</legend><div className="row"><input inputMode="numeric" placeholder={tr('最低')} aria-label={tr('最低预算')} value={f.budgetMin ?? ''} onChange={(e) => put({ budgetMin: budget(e.target.value) })} /><span>–</span><input inputMode="numeric" placeholder={tr('最高')} aria-label={tr('最高预算')} value={f.budgetMax ?? ''} onChange={(e) => put({ budgetMax: budget(e.target.value) })} /></div></fieldset>
      <div className="chips"><Chip on={f.onlyDeadline} onClick={() => put({ onlyDeadline: !f.onlyDeadline })}>{tr('有截止时间')}</Chip><Chip on={f.onlyWithImages} onClick={() => put({ onlyWithImages: !f.onlyWithImages })}>{tr('有图片')}</Chip>
        <button type="button" className="link" onClick={() => set({ filter: { ...emptyFilter(), text: f.text } })}>{tr('清除筛选')}</button></div>
    </div>
  );
}

const SORTS: { value: EntrySort; label: string }[] = [{ value: 'priority', label: '按优先级' }, { value: 'code', label: '按编号' }, { value: 'deadline', label: '按截止时间' }, { value: 'updated', label: '最近修改' }];

const VIEWS: { value: ListView; label: string }[] = [{ value: 'list', label: '我的清单' }, { value: 'coser', label: 'Coser' }, { value: 'info', label: '活动资料' }];
/** 清单页：自己的清单、Coser 在场时间、活动资料 */
export function ListPanel() {
  const s = useApp((x) => x), v = s.listView;
  return (
    <div className="panel">
      <header className="panel-head">
        <h1>{tr('清单')}</h1>
        {v === 'coser' ? <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'coser' } })}><Icon name="plus" size={18} />{tr('识别行程')}</button> : v === 'info' ? <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'import' } })}><Icon name="import" size={18} />{tr('导入')}</button> : (
          <>
            <IconButton icon="import" label={tr('批量导入')} onClick={() => set({ dialog: { type: 'import' } })} />
            <IconButton icon="share" label={tr('导出与分享')} onClick={() => set({ dialog: { type: 'share' } })} />
            <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'entry', id: null } })}><Icon name="plus" size={18} />{tr('添加')}</button>
          </>
        )}
      </header>
      <Segmented<ListView> label={tr('显示哪一类')} value={v} onChange={(listView) => set({ listView })} options={VIEWS.map((o) => ({ value: o.value, label: tr(o.label) }))} />
      {v !== 'list' && s.event!.days.length > 1 ? <Segmented label={tr('展会日期')} value={s.day} onChange={setDay} options={s.event!.days.map((d) => ({ value: d.id, label: tn(d.label) }))} /> : null}
      {v === 'coser' ? <CoserView /> : v === 'info' ? <InfoView /> : <MyList />}
    </div>
  );
}

function MyList() {
  const s = useApp((x) => x);
  const list = useVisible();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const f = s.filter, put = (p: Partial<EntryFilter>) => set({ filter: { ...f, ...p } });
  const total = list.reduce((n, e) => n + plannedCost(e), 0), spent = list.reduce((n, e) => n + spentCost(e), 0), done = list.filter((e) => e.status !== 'todo').length;
  const active = countActive(f) + (f.days.length ? 1 : 0);
  const show = (e: Entry) => { set({ selection: { type: 'entry', id: e.id }, tab: 'map' }); requestAnimationFrame(() => mapRef()?.focusSelection({ type: 'entry', id: e.id })); };
  const chosen = picked ? list.filter((e) => picked.has(e.id)) : [];
  const batch = (patch: Partial<Entry>) => { void saveEntries(chosen.map((e) => ({ ...e, ...patch, updatedAt: Date.now() }))); setPicked(null); };
  return (
    <>
      <div className="toolbar">
        <label className="search-inline"><Icon name="search" size={18} /><input type="search" aria-label={tr('筛选清单')} placeholder={tr('名称、编号、标签')} value={f.text} onChange={(e) => put({ text: e.target.value })} /></label>
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="filter" size={18} /><span>{tr('筛选')}</span>{active ? <span className="count">{active}</span> : null}</button>
      </div>
      {open ? <FilterPanel f={f} set={put} /> : null}
      {s.entries.length ? (
        <div className="summary">
          <span className="grow"><span className="num">{tr('已处理 {0} / {1}', [done, list.length])}</span><span className="num">{tr('已花 {0} / 预算 {1}', [yen(spent), yen(total)])}</span></span>
          <select aria-label={tr('排序')} value={s.sort} onChange={(e) => set({ sort: e.target.value as EntrySort })}>{SORTS.map((o) => <option key={o.value} value={o.value}>{tr(o.label)}</option>)}</select>
          <button type="button" className="link" onClick={() => setPicked(picked ? null : new Set())}>{picked ? tr('取消') : tr('多选')}</button>
        </div>
      ) : null}
      {picked ? (
        <div className="batch">
          <button type="button" className="link" onClick={() => setPicked(new Set(picked.size === list.length ? [] : list.map((e) => e.id)))}>{picked.size === list.length ? tr('全不选') : tr('全选')}</button>
          <select aria-label={tr('批量设置优先级')} value="" disabled={!chosen.length} onChange={(e) => batch({ priority: Number(e.target.value) as Priority })}><option value="">{tr('优先级…')}</option>{([1, 2, 3, 4] as Priority[]).map((p) => <option key={p} value={p}>{tr(PRIORITY_LABEL[p])}</option>)}</select>
          <select aria-label={tr('批量设置日期')} value="" disabled={!chosen.length} onChange={(e) => batch({ day: e.target.value === '0' ? null : Number(e.target.value) })}><option value="">{tr('日期…')}</option>{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tn(d.label)}</option>)}<option value="0">{tr('不限')}</option></select>
          <select aria-label={tr('批量设置状态')} value="" disabled={!chosen.length} onChange={(e) => batch({ status: e.target.value as VisitStatus })}><option value="">{tr('状态…')}</option>{(Object.keys(STATUS_LABEL) as VisitStatus[]).map((x) => <option key={x} value={x}>{tr(STATUS_LABEL[x])}</option>)}</select>
          <button type="button" className="btn" disabled={!chosen.length} onClick={() => set({ dialog: { type: 'share', ids: chosen.map((e) => e.id) } })}>{tr('分享')}</button>
          <button type="button" className="btn danger" disabled={!chosen.length} onClick={() => { void deleteEntries(chosen.map((e) => e.id)); setPicked(null); }}>{tr('删除 {0}', [chosen.length || ''])}</button>
        </div>
      ) : null}
      {!s.entries.length ? (
        <div className="empty">
          <h2>{tr('还没有摊位')}</h2>
          <p>{tr('粘贴一串编号就能批量导入，比如：')}</p>
          <pre>{tr('東ア-14a 新刊套装 ¥1500 ★★★\n西め03b\n企業 1111 立牌 2200')}</pre>
          <div className="row"><button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'import' } })}>{tr('批量导入')}</button><button type="button" className="btn" onClick={() => pickSpot()}>{tr('在地图上标记位置')}</button></div>
        </div>
      ) : !list.length ? <div className="empty"><p>{tr('没有符合条件的摊位。')}</p><button type="button" className="btn" onClick={() => set({ filter: emptyFilter() })}>{tr('清除筛选')}</button></div> : null}
      <ul className="entries">
        {list.map((e) => {
          const p = placeOf(s, e), dn = e.status !== 'todo';
          return (
            <li key={e.id} className={dn ? 'done' : ''}>
              {picked ? <input type="checkbox" aria-label={tr('选择 {0}', [e.code ?? e.name])} checked={picked.has(e.id)} onChange={() => { const n = new Set(picked); if (!n.delete(e.id)) n.add(e.id); setPicked(n); }} /> : null}
              <button type="button" className="entry-main" onClick={() => show(e)}>
                <PriorityBadge p={e.priority} done={dn} />
                <span className="grow">
                  <span className="line1"><b className="code">{e.code ?? tr('标记')}</b><span className="name">{e.name}</span></span>
                  <span className="line2">{[p ? (p.space ? spaceName(s, p.space) : tr('自定义 · {0}', [p.level])) : isPending(s.event!) ? tr('还没有地图') : tr('编号无效'), e.day == null ? tr('不限日期') : null, refTime(s, e), e.deadline ? tr('{0} 前', [e.deadline]) : null, e.items.length ? tr('{0}/{1} 件', [e.items.filter((i) => i.status === 'bought').length, e.items.length]) : null, plannedCost(e) ? yen(plannedCost(e)) : null, e.images.length ? tr('{0} 图', [e.images.length]) : null, dn ? tr(STATUS_LABEL[e.status]) : null].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
              {!picked ? <IconButton icon="check" label={dn ? tr('改回未访问') : tr('标为已购入')} active={dn} className="tick-btn" onClick={() => void updateEntry(e.id, { status: dn ? 'todo' : 'bought' })} /> : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
