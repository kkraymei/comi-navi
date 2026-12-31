import { useMemo, useState } from 'react';
import {
  tn, tr, countActive, emptyFilter, filterEntries, plannedCost, PRIORITY_LABEL, sortEntries, spentCost, STATUS_LABEL,
  type Entry, type EntryFilter, type EntrySort, type Priority, type VisitStatus,
} from '@cmmap/core';
import { mapRef } from '../map/controller.ts';
import { budgetLabel, deleteEntries, hallOnly, pickSpot, placeOf, saveEntries, set, setDay, spaceName, updateEntry, useApp, type ListView } from '../store.ts';
import { useBack } from '../gesture.ts';
import { isPending } from '../packs.ts';
import { yen } from '../time.ts';
import { Menu } from '../Menu.tsx';
import { Chip, Group, Icon, IconButton, Modal, PriorityBadge, PRIORITY_VAR, Segmented, Switch } from '../ui.tsx';
import { CoserView, InfoView, refTime } from './InfoPanel.tsx';

const activeFilters = (f: EntryFilter): number => countActive(f) + (f.days.length ? 1 : 0);
const toggle = <T,>(a: T[], v: T): T[] => (a.includes(v) ? a.filter((x) => x !== v) : [...a, v]);

/** 列表与规划共用的当前筛选结果（按所选日期） */
export function useVisible(): Entry[] {
  const entries = useApp((s) => s.entries), filter = useApp((s) => s.filter), sort = useApp((s) => s.sort), day = useApp((s) => s.day), index = useApp((s) => s.index);
  return useMemo(() => sortEntries(filterEntries(entries, { ...filter, days: filter.days.length ? filter.days : [day] }, index), sort), [entries, filter, sort, day, index]);
}

export function FilterDialog() {
  const s = useApp((x) => x), f = s.filter, list = useVisible();
  const put = (p: Partial<EntryFilter>) => set({ filter: { ...f, ...p } }), done = () => set({ dialog: null });
  const used = useMemo(() => [...new Set(s.entries.map((e) => (e.code ? placeOf(s, e)?.space : 'custom')).filter((x): x is string => !!x))], [s.entries, s.index]);
  const tags = useMemo(() => [...new Set(s.entries.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b, 'ja')), [s.entries]);
  const budget = (v: string) => (v === '' ? null : Math.max(0, Number(v) || 0));
  return (
    <Modal title={tr('筛选')} onClose={done}
      cancel={<button type="button" className="bar-btn" disabled={!activeFilters(f)} onClick={() => set({ filter: { ...emptyFilter(), text: f.text } })}>{tr('清除')}</button>}
      confirm={<button type="button" className="bar-btn strong" onClick={done}>{tr('完成')}</button>}
      footer={<span className="grow">{tr('符合条件 {0} 个', [list.length])}</span>}>
      <div className="form">
        <fieldset><legend>{tr('优先级')}</legend><div className="chips">{([1, 2, 3, 4] as Priority[]).map((p) => <Chip key={p} on={f.priorities.includes(p)} color={PRIORITY_VAR[p]} onClick={() => put({ priorities: toggle(f.priorities, p) })}>{tr(PRIORITY_LABEL[p])}</Chip>)}</div></fieldset>
        <fieldset><legend>{tr('状态')}</legend><div className="chips">{(Object.keys(STATUS_LABEL) as VisitStatus[]).map((x) => <Chip key={x} on={f.statuses.includes(x)} onClick={() => put({ statuses: toggle(f.statuses, x) })}>{tr(STATUS_LABEL[x])}</Chip>)}</div></fieldset>
        <fieldset><legend>{tr('日期')}</legend><div className="chips">{s.event!.days.map((d) => <Chip key={d.id} on={f.days.includes(d.id)} onClick={() => put({ days: toggle(f.days, d.id) })}>{tn(d.label)}</Chip>)}</div></fieldset>
        {used.length > 1 ? <fieldset><legend>{tr('展馆')}</legend><div className="chips">{used.map((x) => <Chip key={x} on={f.spaces.includes(x)} onClick={() => put({ spaces: toggle(f.spaces, x) })}>{x === 'custom' ? tr('自定义标记') : spaceName(s, x)}</Chip>)}</div></fieldset> : null}
        {tags.length ? <fieldset><legend>{tr('标签（同时满足）')}</legend><div className="chips">{tags.map((x) => <Chip key={x} on={f.tags.includes(x)} onClick={() => put({ tags: toggle(f.tags, x) })}>{x}</Chip>)}</div></fieldset> : null}
        <Group>
          <Switch label={tr('有截止时间')} checked={f.onlyDeadline} onChange={(onlyDeadline) => put({ onlyDeadline })} />
          <Switch label={tr('有图片')} checked={f.onlyWithImages} onChange={(onlyWithImages) => put({ onlyWithImages })} />
        </Group>
        <fieldset><legend>{budgetLabel(s.event!)}</legend><div className="row range"><input inputMode="numeric" placeholder={tr('最低')} aria-label={tr('最低预算')} value={f.budgetMin ?? ''} onChange={(e) => put({ budgetMin: budget(e.target.value) })} /><span>–</span><input inputMode="numeric" placeholder={tr('最高')} aria-label={tr('最高预算')} value={f.budgetMax ?? ''} onChange={(e) => put({ budgetMax: budget(e.target.value) })} /></div></fieldset>
      </div>
    </Modal>
  );
}

const SORTS: { value: EntrySort; label: string }[] = [{ value: 'priority', label: '按优先级' }, { value: 'code', label: '按编号' }, { value: 'deadline', label: '按截止时间' }, { value: 'updated', label: '最近修改' }];

const VIEWS: { value: ListView; label: string }[] = [{ value: 'list', label: '我的清单' }, { value: 'coser', label: 'Coser' }, { value: 'info', label: '活动资料' }];
/** 清单页：自己的清单、Coser 在场时间、活动资料 */
export function ListPanel() {
  const s = useApp((x) => x), v = s.listView, list = useVisible();
  const [picked, setPicked] = useState<Set<string> | null>(null);
  if (picked && v === 'list') return <Selecting list={list} picked={picked} setPicked={setPicked} />;
  return (
    <div className="panel">
      <header className="panel-head">
        <h1>{tr('清单')}</h1>
        {v === 'coser' ? <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'coser' } })}><Icon name="plus" size={18} />{tr('识别行程')}</button> : v === 'info' ? <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'import' } })}><Icon name="import" size={18} />{tr('导入')}</button> : (
          <>
            <Menu label={tr('更多操作')} items={[
              { label: tr('批量导入'), icon: 'import', run: () => set({ dialog: { type: 'import' } }) },
              { label: tr('导出与分享'), icon: 'share', run: () => set({ dialog: { type: 'share' } }) },
              list.length > 0 && { label: tr('选择多个'), icon: 'check', run: () => setPicked(new Set()) },
              { title: tr('排序') }, ...SORTS.map((o) => ({ label: tr(o.label), checked: s.sort === o.value, run: () => set({ sort: o.value }) })),
            ]}><Icon name="more" /></Menu>
            <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'entry', id: null } })}><Icon name="plus" size={18} />{tr('添加')}</button>
          </>
        )}
      </header>
      <Segmented<ListView> label={tr('显示哪一类')} value={v} onChange={(listView) => set({ listView })} options={VIEWS.map((o) => ({ value: o.value, label: tr(o.label) }))} />
      {v !== 'list' && s.event!.days.length > 1 ? <Segmented label={tr('展会日期')} value={s.day} onChange={setDay} options={s.event!.days.map((d) => ({ value: d.id, label: tn(d.label) }))} /> : null}
      {v === 'coser' ? <CoserView /> : v === 'info' ? <InfoView /> : <MyList list={list} />}
    </div>
  );
}

/** 多选：标题栏换成已选数量，操作放在底部工具栏 */
function Selecting({ list, picked, setPicked }: { list: Entry[]; picked: Set<string>; setPicked: (v: Set<string> | null) => void }) {
  const s = useApp((x) => x), chosen = list.filter((e) => picked.has(e.id)), all = chosen.length === list.length, none = !chosen.length;
  const batch = (patch: Partial<Entry>) => { void saveEntries(chosen.map((e) => ({ ...e, ...patch, updatedAt: Date.now() }))); setPicked(null); };
  useBack(() => setPicked(null));
  return (
    <div className="panel selecting">
      <header className="panel-head">
        <h1 className="count-title">{none ? tr('选择摊位') : tr('已选 {0} 个', [chosen.length])}</h1>
        <button type="button" className="bar-btn" onClick={() => setPicked(new Set(all ? [] : list.map((e) => e.id)))}>{all ? tr('全不选') : tr('全选')}</button>
        <button type="button" className="bar-btn strong" onClick={() => setPicked(null)}>{tr('完成')}</button>
      </header>
      <ul className="entries">
        {list.map((e) => (
          <li key={e.id} className={e.status !== 'todo' ? 'done' : ''}>
            <label className="entry-main"><input type="checkbox" aria-label={tr('选择 {0}', [e.code ?? e.name])} checked={picked.has(e.id)} onChange={() => { const n = new Set(picked); if (!n.delete(e.id)) n.add(e.id); setPicked(n); }} /><EntryText e={e} /></label>
          </li>
        ))}
      </ul>
      <div className="batch" role="toolbar" aria-label={tr('对选中的摊位')}>
        <Menu label={tr('批量设置优先级')} className="tool" disabled={none} items={([1, 2, 3, 4] as Priority[]).map((p) => ({ label: tr(PRIORITY_LABEL[p]), run: () => batch({ priority: p }) }))}><Icon name="flag" /><span>{tr('优先级')}</span></Menu>
        <Menu label={tr('批量设置日期')} className="tool" disabled={none} items={[...s.event!.days.map((d) => ({ label: tn(d.label), run: () => batch({ day: d.id }) })), { label: tr('不限'), run: () => batch({ day: null }) }]}><Icon name="clock" /><span>{tr('日期')}</span></Menu>
        <Menu label={tr('批量设置状态')} className="tool" disabled={none} items={(Object.keys(STATUS_LABEL) as VisitStatus[]).map((x) => ({ label: tr(STATUS_LABEL[x]), run: () => batch({ status: x }) }))}><Icon name="check" /><span>{tr('状态')}</span></Menu>
        <button type="button" className="tool" disabled={none} onClick={() => set({ dialog: { type: 'share', ids: chosen.map((e) => e.id) } })}><Icon name="share" /><span>{tr('分享')}</span></button>
        <button type="button" className="tool danger" disabled={none} onClick={() => { void deleteEntries(chosen.map((e) => e.id)); setPicked(null); }}><Icon name="trash" /><span>{tr('删除')}</span></button>
      </div>
    </div>
  );
}

function EntryText({ e }: { e: Entry }) {
  const s = useApp((x) => x), p = placeOf(s, e), dn = e.status !== 'todo';
  return (
    <>
      <PriorityBadge p={e.priority} done={dn} />
      <span className="grow">
        <span className="line1"><b className="code">{e.code ?? tr('标记')}</b><span className="name">{e.name}</span></span>
        <span className="line2">{[p ? (p.space ? spaceName(s, p.space) : tr('自定义 · {0}', [p.level])) : hallOnly(s.event!) ? tr('认不出是哪个馆') : isPending(s.event!) ? tr('还没有地图') : tr('编号无效'), e.day == null ? tr('不限日期') : null, refTime(s, e), e.deadline ? tr('{0} 前', [e.deadline]) : null, e.items.length ? tr('{0}/{1} 件', [e.items.filter((i) => i.status === 'bought').length, e.items.length]) : null, plannedCost(e) ? yen(plannedCost(e)) : null, e.images.length ? tr('{0} 图', [e.images.length]) : null, dn ? tr(STATUS_LABEL[e.status]) : null].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
}

function MyList({ list }: { list: Entry[] }) {
  const s = useApp((x) => x), f = s.filter, active = activeFilters(f);
  const total = list.reduce((n, e) => n + plannedCost(e), 0), spent = list.reduce((n, e) => n + spentCost(e), 0), done = list.filter((e) => e.status !== 'todo').length;
  const show = (e: Entry) => { set({ selection: { type: 'entry', id: e.id }, tab: 'map' }); requestAnimationFrame(() => mapRef()?.focusSelection({ type: 'entry', id: e.id })); };
  return (
    <>
      {s.entries.length ? (
        <>
          <div className="toolbar">
            <label className="search-inline"><Icon name="search" size={18} /><input type="search" aria-label={tr('筛选清单')} placeholder={tr('名称、编号、标签')} value={f.text} onChange={(e) => set({ filter: { ...f, text: e.target.value } })} /></label>
            <button type="button" className="btn" onClick={() => set({ dialog: { type: 'filter' } })}><Icon name="filter" size={18} /><span>{tr('筛选')}</span>{active ? <span className="count">{active}</span> : null}</button>
          </div>
          <p className="summary"><span className="num">{tr('已处理 {0} / {1}', [done, list.length])}</span><span className="num">{tr('已花 {0} / 预算 {1}', [yen(spent), yen(total)])}</span></p>
        </>
      ) : null}
      {!s.entries.length ? (
        <div className="empty">
          <h2>{tr('还没有摊位')}</h2>
          <p>{tr('粘贴一串编号就能批量导入，比如：')}</p>
          <pre>{hallOnly(s.event!) ? tr('{0}A01 徽章套装 ¥80 ★★★\n{1}B12', [s.event!.numbering.halls![0]!.label, (s.event!.numbering.halls![1] ?? s.event!.numbering.halls![0]!).label]) : tr('東ア-14a 新刊套装 ¥1500 ★★★\n西め03b\n企業 1111 立牌 2200')}</pre>
          <div className="row"><button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'import' } })}>{tr('批量导入')}</button><button type="button" className="btn" onClick={() => pickSpot()}>{tr('在地图上标记位置')}</button></div>
        </div>
      ) : !list.length ? <div className="empty"><p>{tr('没有符合条件的摊位。')}</p><button type="button" className="btn" onClick={() => set({ filter: emptyFilter() })}>{tr('清除筛选')}</button></div> : null}
      <ul className="entries">
        {list.map((e) => {
          const dn = e.status !== 'todo';
          return (
            <li key={e.id} className={dn ? 'done' : ''}>
              <button type="button" className="entry-main" onClick={() => show(e)}><EntryText e={e} /></button>
              <IconButton icon="check" label={dn ? tr('改回未访问') : tr('标为已购入')} active={dn} className="tick-btn" onClick={() => void updateEntry(e.id, { status: dn ? 'todo' : 'bought' })} />
            </li>
          );
        })}
      </ul>
    </>
  );
}
