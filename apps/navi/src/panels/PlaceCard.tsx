import { Fragment, useState } from 'react';
import { reading } from '../BoothPicker.tsx';
import { describePlace, groupInfo, tn, tr, plannedCost, type Entry, type LevelId, type Poi, type Vec2, type VisitStatus } from '@cmmap/core';
import { GateButtons } from '../dialogs/AccessDialog.tsx';
import { copyText } from '../native.ts';
import { infoAt, infoSpots } from '../info.ts';
import { mapRef } from '../map/controller.ts';
import { POI_LABEL } from '../map/icons.ts';
import { finishStop, onRoutingChanged, relocate, startPlace, startStop } from '../plan.ts';
import { allPois, get, placeOf, set, setBlocks, spaceName, toast, updateEntry, useApp, type State } from '../store.ts';
import { yen } from '../time.ts';
import { Icon, IconButton, PriorityBadge, StatusText, Thumb } from '../ui.tsx';
import { GroupSections, RefDetail } from './InfoPanel.tsx';

export const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

export function EntryDetail({ e }: { e: Entry }) {
  const cost = plannedCost(e);
  const cycle = { todo: 'bought', bought: 'soldout', soldout: 'todo' } as const;
  return (
    <div className="entry-detail">
      <RefDetail e={e} />
      {e.author || e.tags.length || e.deadline || e.openFrom ? (
        <p className="meta">{[e.author, e.openFrom && tr('{0} 起', [e.openFrom]), e.deadline && tr('{0} 前到', [e.deadline]), ...e.tags.map((x) => `#${x}`)].filter(Boolean).join('　')}</p>
      ) : null}
      {e.images.length ? <div className="thumbs">{e.images.map((id) => <Thumb key={id} id={id} alt={e.name} onClick={() => set({ dialog: { type: 'image', id } })} />)}</div> : null}
      {e.items.length ? (
        <ul className="items">
          {e.items.map((i) => (
            <li key={i.id} className={i.status}>
              <button type="button" onClick={() => void updateEntry(e.id, { items: e.items.map((x) => (x.id === i.id ? { ...x, status: cycle[x.status] } : x)) })} aria-label={tr('{0}：{1}，点按切换', [i.name, { todo: tr('未购'), bought: tr('已购'), soldout: tr('售罄') }[i.status]])}>
                <span className="tick">{i.status === 'bought' ? <Icon name="check" size={15} /> : i.status === 'soldout' ? <Icon name="close" size={13} /> : null}</span>
                <span className="grow">{i.name}{i.qty > 1 ? ` ×${i.qty}` : ''}</span>
                {i.price != null ? <span className="num">{yen(i.price * i.qty)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {cost ? <p className="meta">{tr('预算')} <b className="num">{yen(cost)}</b></p> : null}
      {e.note ? <p className="note">{e.note}</p> : null}
      {e.links.length ? <p className="links">{e.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener"><Icon name="link" size={15} />{l.label || hostOf(l.url)}</a>)}</p> : null}
    </div>
  );
}

interface Info { title: string; sub: string; level: LevelId; at: Vec2; access: Vec2; code: string | null; entries: Entry[]; blockedDesk: boolean; closed: boolean; canAdd: boolean; lines?: string[]; stop?: Poi; /** 没有可走的数据 */ still?: boolean }

function describe(s: State): Info | null {
  const sel = s.selection;
  if (!sel || !s.venue || !s.index) return null;
  const place = (l: LevelId) => s.venue!.levels.find((x) => x.id === l)?.name ?? l;
  if (sel.type === 'entry') {
    const e = s.entries.find((x) => x.id === sel.id);
    if (!e) return null;
    const p = placeOf(s, e);
    const same = e.code && p ? s.entries.filter((x) => x.code === e.code && (x.day == null || x.day === s.day)) : [e];
    return { title: e.code ?? (e.name || tr('自定义标记')), sub: p ? [p.space && spaceName(s, p.space), place(p.level)].filter(Boolean).join(' · ') : tr('编号在本届地图中不存在'), level: p?.level ?? s.level, at: p?.at ?? [0, 0], access: p?.access ?? [0, 0], code: e.code, entries: same.length ? same : [e], blockedDesk: false, closed: false, canAdd: false, ...(p?.noRoute ? { still: true } : {}) };
  }
  if (sel.type === 'info') {
    const x = infoSpots(s).find((y) => y.key === sel.key);
    return x ? { title: x.label, sub: [x.space && spaceName(s, x.space) !== x.label ? spaceName(s, x.space) : null, place(x.level)].filter(Boolean).join(' · '), level: x.level, at: x.at, access: x.access, code: null, entries: [], blockedDesk: false, closed: false, canAdd: false, still: x.noRoute } : null;
  }
  if (sel.type === 'booth') {
    const r = s.index.get(sel.code);
    if (!r) return null;
    const b = r.booth, closed = !s.index.isOpenOn(b, s.day);
    return {
      title: r.code, sub: [spaceName(s, b.space), place(b.level), b.block?.wall ? tr('壁位') : null, reading(b.block?.name)].filter(Boolean).join(' · '), level: b.level, at: r.at, access: b.access, code: r.code, blockedDesk: b.blocked, closed, canAdd: !b.blocked,
      entries: s.entries.filter((e) => e.code && s.index!.get(e.code)?.booth === b && (e.code === r.code || !r.split || e.code === b.key || e.code.endsWith('ab')) && (e.day == null || e.day === s.day)),
    };
  }
  if (sel.type === 'poi') {
    const q = allPois(s).find((x) => x.id === sel.id), p = q && { ...q, capacity: s.venue.parking?.find((x) => x.id === q.id)?.capacity };
    return p ? { title: tn(p.name), sub: [tr(POI_LABEL[p.kind]), place(p.level), tn(p.name) === p.name ? null : p.name, p.capacity && tr('{0} 个车位', [p.capacity]), p.note && tn(p.note)].filter(Boolean).join(' · '), ...(p.lines ? { lines: p.lines } : {}), ...(p.kind === 'station' || p.kind === 'bus' || p.kind === 'parking' ? { stop: p } : {}), level: p.level, at: p.at, access: p.at, code: null, entries: [], blockedDesk: false, closed: false, canAdd: false } : null;
  }
  return { title: describePlace(sel.level, sel.at, s.venue, s.index), sub: tr('地图选点 · {0}', [place(sel.level)]), level: sel.level, at: sel.at, access: sel.at, code: null, entries: [], blockedDesk: false, closed: false, canAdd: true };
}

export function PlaceCard() {
  const s = useApp((x) => x);
  const [more, setMore] = useState(false);
  const info = describe(s), here2 = infoAt(s, s.selection);
  if (!info) return null;
  const { entries, code } = info, groups = groupInfo(here2, tr('未注明企业'));
  const isSpot = s.selection?.type === 'spot';
  const go = () => { const e = entries.find((x) => x.status === 'todo') ?? entries[0]; if (e && placeOf(s, e)) startStop(e.id); else startPlace({ label: info.title, level: info.level, at: info.access }); };
  const here = () => { relocate({ level: info.level, at: info.access, source: 'manual', accuracy: 4, time: Date.now(), label: info.title }); set({ selection: null }); toast(tr('当前位置：{0}', [info.title])); };
  const block = () => { setBlocks([...get().blocks, { level: info.level, at: info.access }]); void onRoutingChanged(); set({ selection: null }); toast(tr('已标记此处不通，路线会绕开'), { label: tr('撤销'), run: () => { setBlocks(get().blocks.slice(0, -1)); void onRoutingChanged(); } }); };
  const quick = (e: Entry, status: Exclude<VisitStatus, 'todo'>) => void finishStop(e.id, status);
  return (
    <section className="place-card" aria-label={info.title}>
      <header>
        <button type="button" className="title" onClick={() => mapRef()?.focusSelection(s.selection!)}><h2>{info.title}</h2><p>{info.sub}</p></button>
        <IconButton icon="close" className="round" label={tr('关闭')} onClick={() => set({ selection: null })} />
      </header>
      {info.still ? <p className="warn">{tr('这个区域没有可靠的通行数据，只标出位置，请按现场指引前往。')}</p> : null}
      {info.blockedDesk ? <p className="warn">{tr('配置图上此处为柱位或没有摊位。')}</p> : null}
      {info.closed ? <p className="warn">{tr('该块在所选日期不设摊。')}</p> : null}
      {info.stop?.kind === 'parking' && s.event?.access?.car ? <p className="warn">{tn(s.event.access.car)}</p> : null}
      {info.lines ? <p className="meta">{tr('停靠线路')} <span lang="ja">{info.lines.join(' · ')}</span></p> : null}
      {info.stop ? <GateButtons from={{ label: info.stop.name, level: info.level, at: info.at }} /> : null}
      <div className="card-scroll">
        {entries.map((e) => (
          <article key={e.id}>
            <div className="entry-head">
              <PriorityBadge p={e.priority} done={e.status !== 'todo'} /><b className="grow">{e.name || tr('未命名')}</b><StatusText s={e.status} />
              <IconButton icon="edit" label={tr('编辑')} onClick={() => set({ dialog: { type: 'entry', id: e.id } })} />
            </div>
            <EntryDetail e={e} />
            <div className="row">
              {e.status === 'todo' ? (
                <>
                  <button type="button" className="btn" onClick={() => quick(e, 'bought')}><Icon name="check" size={18} />{tr('已购')}</button>
                  <button type="button" className="btn" onClick={() => quick(e, 'visited')}>{tr('到访')}</button>
                  <button type="button" className="btn" onClick={() => quick(e, 'soldout')}>{tr('售罄')}</button>
                </>
              ) : <button type="button" className="btn" onClick={() => void updateEntry(e.id, { status: 'todo' })}>{tr('改回「未访问」')}</button>}
            </div>
          </article>
        ))}
        {here2.length ? <div className="info-here" role="group" aria-label={tr('这里的活动资料')}>{groups.map((g) => <Fragment key={g.key}>{groups.length > 1 || (g.company && !entries.length) ? <h2>{g.name}</h2> : null}<GroupSections g={g} map={false} open={here2.length === 1 && !entries.length} /></Fragment>)}</div> : null}
      </div>
      <div className="row main-actions">
        <button type="button" className="btn primary" disabled={info.still} title={info.still ? tr('这个区域没有可靠的通行数据') : undefined} onClick={go}><Icon name="nav" size={18} />{info.stop ? tr('去这里') : tr('导航')}</button>
        {info.canAdd ? <button type="button" className="btn" onClick={() => set({ dialog: { type: 'entry', id: null, draft: code ? { code } : { spot: { level: info.level, at: info.at }, name: '' } } })}><Icon name="plus" size={18} />{isSpot ? tr('添加标记') : tr('加入清单')}</button> : null}
        <button type="button" className="btn" onClick={here}><Icon name="gps" size={18} />{tr('我在这里')}</button>
        <IconButton icon="more" label={tr('更多操作')} active={more} onClick={() => setMore(!more)} />
      </div>
      {more ? (
        <div className="row">
          <button type="button" className="btn" onClick={block}><Icon name="block" size={18} />{tr('此处不通')}</button>
          <button type="button" className="btn" onClick={() => { void copyText(info.title).then((ok) => toast(ok ? tr('已复制') : tr('无法访问剪贴板'))); }}><Icon name="copy" size={18} />{tr('复制编号')}</button>
        </div>
      ) : null}
    </section>
  );
}
