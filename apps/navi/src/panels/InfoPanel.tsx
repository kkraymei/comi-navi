import { useMemo, useState } from 'react';
import {
  castOf, castRows, CONFIDENCE_LABEL, exchangeToCsv, exportInfo, groupInfo, isLive, normalizeText, SECTIONS, sessionText, shortName, tn, tr,
  type CastRow, type Entry, type InfoActivity, type InfoMaterial, type InfoGroup, type InfoPlace, type InfoSection, type InfoSession, type Phase,
} from '@cmmap/core';
import { addItem, confirmPlace, datasetSize, dateOf, dayItems, inList, infoItems, itemOf, itemPhase, daySessions, refPlan, removeDataset, spotSelection, ticketsFor, undoLast, useNow, type InfoItem } from '../info.ts';
import { mapRef } from '../map/controller.ts';
import { isNative, saveFile } from '../native.ts';
import { get, set, toast, updateEntry, useApp, type State } from '../store.ts';
import { toHHMM, dayHours, toSec } from '../time.ts';
import { Chip, Group, Icon, IconButton, Switch } from '../ui.tsx';
import { hostOf } from './PlaceCard.tsx';

export const KIND_LABEL: Record<string, string> = {
  photo: '摄影', stage: '舞台', signing: '签名会', meet: '见面会', distribution: '派发', ticket: '整理券', task: '打卡/任务', demo: '试玩', game: '游戏', other: '活动', merchandise: '商品', freebie: '无料', bonus: '特典', digital: '数字内容', place: '地点',
};
const METHOD_LABEL: Record<string, string> = { free: '免费领取', purchase: '购买', gift_with_purchase: '消费赠送', task: '完成任务领取', raffle: '抽选', reservation: '需预约', ticket: '凭整理券', unknown: '领取方式未注明' };
const STOCK_LABEL: Record<string, string> = { announced: '已公布', available: '有货', sold_out: '已售罄', ended: '已结束' };
export const PHASE_LABEL: Record<Phase, string> = { now: '在场', later: '稍后', unknown: '时间未公布', ended: '已结束' };
const plain = (s: string) => normalizeText(s).toLowerCase().replaceAll('东', '東');

/** 资料里能搜到的文字 */
export const itemText = (x: InfoItem): string => { const a = x.data as Partial<InfoActivity & InfoMaterial & InfoPlace>; return plain([x.name, a.aliases, x.fix?.label, x.place?.name, a.organizer, a.works, a.tags, a.participants?.flatMap((p) => [p.name, p.role, ...(p.aliases ?? [])])].flat().filter(Boolean).join(' ')); };
export const placeLabel = (x: InfoItem): string => x.fix?.label || x.place?.name || tr('地点未定');
const kindOf = (x: InfoItem) => (x.type === 'place' ? 'place' : (x.data as InfoActivity | InfoMaterial).kind);

function sessionLine(x: InfoItem, list: readonly InfoSession[]): string {
  if (!list.length) return x.type === 'activity' ? tr('时间未公布') : '';
  return list.map((y) => [sessionText(y), y.state === 'cancelled' ? tr('已取消') : null].filter(Boolean).join(' ')).join(tr('、'));
}
/** 到几点、几点起 */
function phaseText(list: readonly InfoSession[], phase: Phase, sec: number): string {
  const live = list.filter(isLive);
  if (phase === 'now') { const x = live.find((y) => y.kind !== 'unknown' && y.end && toSec(y.start!) <= sec && sec < toSec(y.end)); return x ? tr('在场，到 {0}', [x.end]) : tr('在场'); }
  if (phase === 'later') { const x = live.find((y) => y.start && toSec(y.start) > sec) ?? live[0]; return x?.start ? tr('{0} 起', [x.start]) : tr('稍后'); }
  if (phase === 'unknown' && live.some((y) => y.kind === 'start_only')) return tr('结束时间未公布');
  return tr(PHASE_LABEL[phase]);
}

/** 当天时间条：实色是公布的时段，只有开始时间的向后渐隐 */
function DayBar({ list, now }: { list: readonly InfoSession[]; now: number | null }) {
  const d = useApp((s) => s.event!.days.find((x) => x.id === s.day)!), from = Math.min(toSec(dayHours(d)?.[0] ?? '10:00'), ...list.flatMap((x) => (x.start ? [toSec(x.start)] : []))), to = Math.max(toSec(dayHours(d, true)?.[1] ?? '17:00'), ...list.flatMap((x) => (x.end ? [toSec(x.end)] : [])));
  const at = (sec: number) => `${Math.max(0, Math.min(100, ((sec - from) / (to - from)) * 100)).toFixed(1)}%`, timed = list.filter((x) => isLive(x) && x.start);
  if (!timed.length) return null;
  return <div className="day-bar" aria-hidden="true">{timed.map((x, i) => <i key={i} className={x.end ? '' : 'open'} style={{ left: at(toSec(x.start!)), right: `calc(100% - ${at(x.end ? toSec(x.end) : Math.min(to, toSec(x.start!) + 5400))})` }} />)}{now !== null && now > from && now < to ? <b style={{ left: at(now) }} /> : null}</div>;
}

export function ItemDetail({ x, map = true, only }: { x: InfoItem; map?: boolean; /** 只看这个人出场的几场 */ only?: string[] | null }) {
  const s = useApp((v) => v), list = daySessions(s, x, only ?? undefined), [picked, setPicked] = useState<string[]>([]);
  const a = x.type === 'activity' ? (x.data as InfoActivity) : null, m = x.type === 'material' ? (x.data as InfoMaterial) : null, o = x.offer, p = x.type === 'place' ? (x.data as InfoPlace) : null;
  const d = s.info.datasets.get(x.dataset), sources = [...new Set([...x.data.sourceIds, ...(o?.sourceIds ?? []), ...list.flatMap((y) => y.sourceIds)])].flatMap((id) => d?.source.get(id)?.data ?? []);
  const mine = inList(s, x, only), choice = a?.visitRule === 'any_one' && list.filter(isLive).length > 1, tickets = ticketsFor(s, x), sel = spotSelection(x);
  const cast = a ? castOf(a) : [], tag = (id: string) => setPicked(picked.includes(id) ? picked.filter((y) => y !== id) : [...picked, id]);
  const lines = [
    x.fix?.message && !x.fix.ask ? x.fix.message : null, p?.organizer && tr('主办：{0}', [p.organizer]), (a?.works ?? m?.works ?? p?.works)?.length ? tr('作品：{0}', [(a?.works ?? m?.works ?? p?.works)!.join(tr('、'))]) : null,
    x.data.summary, m && o ? [tr(METHOD_LABEL[o.method]!), o.price ? (o.price.amount ? `${o.price.amount.toLocaleString()} ${o.price.currency}` : tr('免费')) : null, o.minSpend ? tr('满 {0} {1}', [o.minSpend.amount.toLocaleString(), o.minSpend.currency]) : null, o.limitPerPerson ? tr('每人限 {0} 份', [o.limitPerPerson]) : null, STOCK_LABEL[o.availability] ? tr(STOCK_LABEL[o.availability]!) : null].filter(Boolean).join(' · ') : null,
    ...(a?.requirements ?? []), ...(o?.conditions ?? []), ...list.flatMap((y) => [y.note, y.arrivalBy ? tr('{0} 前到场', [y.arrivalBy]) : null, y.kind === 'fixed' ? tr('{0} 的场次需要从头看到尾', [y.start]) : null]), a?.visitRule === 'all_required' && list.length > 1 ? tr('每一场都要到') : null, x.data.note, o?.note,
  ].filter((v, i, l): v is string => !!v && l.indexOf(v) === i);
  return (
    <div className="info-detail">
      {cast.length ? <ul className="cast">{cast.map((c, i) => <li key={i}><b>{c.name}</b>{c.role ? ` ${c.role}` : ''}{c.sessionIds ? <small> {list.filter((y) => c.sessionIds!.includes(y.id)).map(sessionText).join(tr('、')) || tr('当天不出场')}</small> : null}</li>)}</ul> : null}
      {lines.map((l, i) => <p key={i} className="meta">{l}</p>)}
      <p className="meta">{tr(CONFIDENCE_LABEL[x.data.confidence])}{x.data.updatedAt ? tr('，{0} 更新', [x.data.updatedAt.slice(0, 10)]) : ''}{sources.length ? tr('，来源：') : tr('，没有注明来源')}{sources.map((y, i) => <span key={y.id}>{i ? tr('、') : ''}{y.url ? <a href={y.url} target="_blank" rel="noreferrer noopener" title={y.title}>{hostOf(y.url)}</a> : tn(y.title)}</span>)}</p>
      {x.fix?.ask ? <div className="warn"><p>{tr('{0}。请先核对来源', [x.fix.message])}</p><button type="button" className="link" onClick={() => void confirmPlace(x)}>{tr('核对过了，采用地图位置')}</button></div> : null}
      {choice && !mine ? <div className="chips" role="group" aria-label={tr('选择场次')}>{list.filter(isLive).map((y) => <Chip key={y.id} on={picked.includes(y.id)} onClick={() => tag(y.id)}>{sessionText(y)}</Chip>)}</div> : null}
      {tickets.map((t) => (inList(s, t) ? null : <p key={t.key} className="meta ticket">{tr('需要先领：{0}', [t.name])} <button type="button" className="link" onClick={() => void addItem(t)}>{tr('也加入清单')}</button></p>))}
      <div className="row">
        {mine ? <button type="button" className="btn" onClick={() => set({ dialog: { type: 'entry', id: mine.id } })}><Icon name="check" size={18} />{tr('已在清单里')}</button>
          : <button type="button" className="btn" disabled={!!x.off} onClick={() => void addItem(x, picked.length ? picked : only ?? [])}><Icon name="plus" size={18} />{x.off ? tr(x.off) : picked.length ? tr('加入所选 {0} 场', [picked.length]) : choice ? tr('加入清单（任选一场）') : tr('加入清单')}</button>}
        {map && sel ? <button type="button" className="btn" onClick={() => { set({ selection: sel, tab: 'map' }); requestAnimationFrame(() => mapRef()?.focusSelection(sel)); }}><Icon name="map" size={18} />{tr('在地图上查看')}</button> : null}
      </div>
    </div>
  );
}

/** full：归在企业下面时，领取条件、说明这些直接写出来，不用再点开 */
export function ItemRow({ x, map = true, open: initial = false, group }: { x: InfoItem; map?: boolean; open?: boolean; group?: InfoGroup<InfoItem> }) {
  const s = useApp((v) => v), now = useNow(), [open, setOpen] = useState(initial), list = daySessions(s, x), today = dateOf(s) === now.date;
  const phase = itemPhase(list, now), a = x.type === 'activity' ? (x.data as InfoActivity) : null, timed = list.length > 0 || x.type === 'activity';
  const title = group ? shortName(x.name, group) : x.name, cast = a?.participants.map((p) => p.name).join(tr('、')), sub = [tr(KIND_LABEL[kindOf(x)]!), cast && cast !== title ? cast : null];
  const lines = group && !open ? [x.data.summary, ...(a?.requirements ?? []), ...(x.offer?.conditions ?? []), ...list.map((y) => y.note), x.data.note].filter((v, i, l): v is string => !!v && l.indexOf(v) === i) : [];
  const tag = x.off ? tr(x.off) : !timed ? null : today ? phaseText(list, phase, now.sec) : null, soft = x.data.confidence !== 'confirmed' ? tr(CONFIDENCE_LABEL[x.data.confidence]) : null;
  return (
    <li className={x.off || (today && timed && phase === 'ended') ? 'off' : ''}>
      <div className="info-head">
        <button type="button" className="info-main" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="line1"><b className="name">{title}</b>{tag ? <em className={`phase ${x.off ? 'off' : phase}`}>{tag}</em> : null}</span>
          <span className="line2">{[...sub, map && !(group && group.codes.length < 2 && x.fix?.ok) ? placeLabel(x) : null].filter(Boolean).join(' · ')}</span>
          {timed || soft ? <span className="line2">{[timed ? sessionLine(x, list) : null, soft, map && x.fix && !x.fix.ok ? tr('待定位') : null].filter(Boolean).join(' · ')}</span> : null}
          {lines.map((l, i) => <span key={i} className="line2 says">{l}</span>)}
          <DayBar list={list} now={today ? now.sec : null} />
        </button>
        <IconButton icon={inList(s, x) ? 'check' : 'plus'} active={!!inList(s, x)} label={inList(s, x) ? tr('{0} 已在清单里', [title]) : tr('把 {0} 加入清单', [title])} onClick={() => { const e = inList(s, x); if (e) set({ dialog: { type: 'entry', id: e.id } }); else if (x.off) toast(tr(x.off)); else void addItem(x); }} />
      </div>
      {open ? <ItemDetail x={x} map={map} /> : null}
    </li>
  );
}

const Search = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => <label className="search-inline"><Icon name="search" size={18} /><input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} /></label>;

/** 一位 Coser：分散在摄影会、舞台、签名发放里的时段合成一行 */
export function PersonRow({ r, group: g, map = true, open: initial = false }: { r: CastRow<InfoItem>; group: InfoGroup<InfoItem>; map?: boolean; open?: boolean }) {
  const s = useApp((v) => v), now = useNow(), [open, setOpen] = useState(initial), today = dateOf(s) === now.date, phase = r.off ? 'ended' as Phase : itemPhase(r.sessions, now), many = r.slots.length > 1, one = r.slots[0]!;
  const tag = r.off ? tr(r.off) : today ? phaseText(r.sessions, phase, now.sec) : null, all = r.slots.every((y) => inList(s, y.item, y.only)), lost = r.slots.some((y) => y.item.fix && !y.item.fix.ok);
  // 有舞台又有摄影时，注明每段是什么
  const when = many ? r.slots.flatMap((y) => y.sessions.filter((z) => isLive(z) && z.start).map((z) => [z.start!, `${sessionText(z)} ${tr(KIND_LABEL[kindOf(y.item)]!)}`] as const)).sort((x, y) => x[0].localeCompare(y[0])).map((x) => x[1]).join(tr('、')) : '';
  // 作品就是企业名时不重复写；右上角已写着「时间未公布」时，下面也不再写
  const who = [r.role, r.works.filter((w) => !(g.company && g.works.length < 2 && plain(g.name).includes(plain(w)))).join(tr('、'))].filter(Boolean).join(' · '), time = sessionLine(one.item, r.sessions);
  const add = () => { if (all) { const e = inList(s, one.item, one.only); if (e && !many) set({ dialog: { type: 'entry', id: e.id } }); else setOpen(true); } else if (r.off) toast(tr(r.off)); else if (many) setOpen(true); else void addItem(one.item, one.only ?? []); };
  return (
    <li className={r.off || (today && phase === 'ended') ? 'off' : ''}>
      <div className="info-head">
        <button type="button" className="info-main" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="line1"><b className="name">{r.name}</b>{tag ? <em className={`phase ${r.off ? 'off' : phase}`}>{tag}</em> : null}</span>
          {who ? <span className="line2">{who}</span> : null}
          <span className="line2">{[when || (time === tag ? null : time), r.vague ? tr('没有写明是哪几场') : null, r.confidence !== 'confirmed' ? tr(CONFIDENCE_LABEL[r.confidence]) : null, map && lost ? tr('待定位') : null].filter(Boolean).join(' · ')}</span>
          {r.notes.map((l) => <span key={l} className="line2 says">{l}</span>)}
          <DayBar list={r.sessions} now={today ? now.sec : null} />
        </button>
        <IconButton icon={all ? 'check' : 'plus'} active={all} label={all ? tr('{0} 已在清单里', [r.name]) : many ? tr('选择 {0} 的安排', [r.name]) : tr('把 {0} 加入清单', [r.name])} onClick={many && open ? () => setOpen(false) : add} />
      </div>
      {open ? r.slots.map((y) => <div key={y.item.key}>{many ? <p className="slot"><b>{tr(KIND_LABEL[kindOf(y.item)]!)}</b> {sessionLine(y.item, y.sessions)}</p> : null}<ItemDetail x={y.item} map={map} only={y.only} /></div>) : null}
    </li>
  );
}

const SECTION_LABEL: Record<InfoSection, string> = { stage: '舞台活动', task: '打卡/任务/领取', coser: 'Coser 出场', event: '其它活动', goods: '物料与特典', place: '摊位' };
const startOf = (s: State, x: InfoItem) => daySessions(s, x).find((y) => y.start)?.start ?? '99';
/** 展开后的全部内容，按舞台、打卡任务、Coser 等分段 */
export function GroupSections({ g, only, map = true, open = false }: { g: InfoGroup<InfoItem>; only?: InfoSection | null; map?: boolean; open?: boolean }) {
  const s = useApp((x) => x), cast = castRows(g.items, dateOf(s));
  return (
    <>
      {SECTIONS.filter((k) => !only || k === only).map((k) => {
        const list = k === 'coser' ? [] : [...(g.sections[k] ?? [])].sort((a, b) => startOf(s, a).localeCompare(startOf(s, b)) || a.name.localeCompare(b.name, 'ja'));
        if (!(k === 'coser' ? cast : list).length) return null;
        return <section key={k} className="info-part"><h3>{tr(SECTION_LABEL[k])}</h3><ul className="info-list">{k === 'coser' ? cast.map((r) => <PersonRow key={r.key} r={r} group={g} map={map} open={open} />) : list.map((x) => <ItemRow key={x.key} x={x} map={map} group={g} open={open} />)}</ul></section>;
      })}
    </>
  );
}
/** 收起时只有名称、简介和各类数量，展开后显示全部 */
function GroupCard({ g, only, open: initial }: { g: InfoGroup<InfoItem>; only: InfoSection | null; open: boolean }) {
  const s = useApp((x) => x), [open, setOpen] = useState(initial), cast = castRows(g.items, dateOf(s)).length, works = g.works.filter((w) => !plain(g.name).includes(plain(w)));
  const n = (k: InfoSection) => (k === 'coser' ? cast : g.sections[k]?.length ?? 0), brief = g.summary ?? works.join(tr('、')), ask = g.items.some((x) => x.fix && !x.fix.ok);
  const counts = SECTIONS.filter((k) => k !== 'place' && n(k)).map((k) => (k === 'coser' ? tr('Coser {0} 位', [n(k)]) : `${tr(SECTION_LABEL[k])} ${n(k)}`));
  return (
    <section className="info-card">
      <button type="button" className="info-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="line1"><b className="name">{g.name}</b><span className="fold"><Icon name="chevron" size={18} /></span></span>
        {brief ? <span className="line2 brief">{brief}</span> : null}
        <span className="line2">{[g.codes.join(' '), ...counts, ask ? tr('待定位') : null].filter(Boolean).join(' · ')}</span>
      </button>
      {open ? <GroupSections g={g} only={only} /> : null}
    </section>
  );
}

/** 各企业、各区域的 Coser：谁在场、到几点 */
export function CoserView() {
  const s = useApp((x) => x), now = useNow(), today = dateOf(s) === now.date, groups = useGroups();
  const [q, setQ] = useState(''), [only, setOnly] = useState<Phase | null>(null);
  const all = useMemo(() => groups.map((g) => ({ g, area: g.items.some((x) => x.fix?.cosplay), rows: castRows(g.items, dateOf(s)).map((r) => ({ r, phase: r.off ? 'ended' as Phase : itemPhase(r.sessions, now) })) })).filter((x) => x.rows.length), [groups, now]);
  const rank = { now: 0, later: 1, unknown: 2, ended: 3 }, hit = (r: CastRow<InfoItem>, g: InfoGroup<InfoItem>) => plain([r.name, r.role, ...r.works, g.name, ...r.slots.map((x) => itemText(x.item))].join(' ')).includes(plain(q));
  const list = all.map((x) => ({ ...x, rows: x.rows.filter((y) => (!q || hit(y.r, x.g)) && (!today || !only || y.phase === only)) })).filter((x) => x.rows.length).sort((a, b) => Number(b.area) - Number(a.area) || (a.area ? b.rows.length - a.rows.length : 0));
  const count = (p: Phase) => all.reduce((n, x) => n + x.rows.filter((y) => y.phase === p).length, 0);
  if (!all.length) return (
    <div className="empty">
      <h2>{tr('这一天还没有 Coser 行程')}</h2>
      <p>{tr('把 Coser 公开发布的行程文字粘贴进来，会认出名字、角色、日期、区域和在场时间，例如：')}</p>
      <pre>{tr('Day1 东8 11:00-13:00 小夜 饰 雪女\nあおい 5/2 13時〜15時半 屋上 魔女')}</pre>
      <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'coser' } })}>{tr('识别 Coser 行程')}</button>
    </div>
  );
  return (
    <>
      <div className="toolbar"><Search value={q} onChange={setQ} label={tr('名字、角色、作品、企业')} /></div>
      {today ? <div className="chips" role="group" aria-label={tr('按在场情况筛选')}>{(['now', 'later', 'unknown', 'ended'] as const).map((p) => <Chip key={p} on={only === p} onClick={() => setOnly(only === p ? null : p)}>{tr(p === 'now' ? '现在在场' : PHASE_LABEL[p])} {count(p)}</Chip>)}</div> : null}
      {list.map(({ g, rows }) => {
        // 同一摊位有几部作品时，按作品分开
        const works = [...new Set(rows.map((y) => y.r.works.join(tr('、'))))], sorted = today ? [...rows].sort((a, b) => rank[a.phase] - rank[b.phase]) : rows, ul = (l: typeof rows) => <ul className="info-list">{l.map((y) => <PersonRow key={y.r.key} r={y.r} group={g} />)}</ul>;
        return <section key={g.key} className="info-group"><h2><span>{g.name}{g.company && g.codes.length ? <small> {g.codes.join(' ')}</small> : null}</span><small>{today ? tr('{0} 位，{1} 位在场', [rows.length, rows.filter((y) => y.phase === 'now').length]) : tr('{0} 位', [rows.length])}</small></h2>
          {g.company && works.length > 1 ? works.map((w) => <div key={w} className="info-part"><h3>{w || tr('未注明作品')}</h3>{ul(sorted.filter((y) => y.r.works.join(tr('、')) === w))}</div>) : ul(sorted)}</section>;
      })}
      {!list.length ? <p className="hint">{tr('没有符合条件的 Coser。')}</p> : null}
      <p className="hint">{tr('时间来自你导入的公开行程，现场可能临时变动。拍摄前请先征得本人同意，并遵守主办方的摄影规定。')}</p>
    </>
  );
}

const useGroups = (): InfoGroup<InfoItem>[] => { const s = useApp((x) => x), items = dayItems(s); return useMemo(() => groupInfo(items, tr('未注明企业')), [items]); };
const TYPES: InfoSection[] = ['stage', 'task', 'event', 'goods'];
/** 活动资料：按企业归类。公共区域的 Coser 只在「Coser」里列出 */
export function InfoView() {
  const s = useApp((x) => x), items = dayItems(s), groups = useGroups(), [q, setQ] = useState(''), [type, setType] = useState<InfoSection | null>(null), [max, setMax] = useState(100);
  const base = useMemo(() => groups.flatMap((g) => { if (g.company) return [g]; const left = g.items.filter((x) => !g.sections.coser?.includes(x)); return left.some((x) => x.type !== 'place') || !g.sections.coser ? [{ ...g, items: left }] : []; }), [groups]);
  const word = plain(q), list = base.flatMap((g) => {
    // 搜到企业名时显示这家的全部，否则只留下符合的
    const own = !word || plain(g.name).includes(word), keep = own ? g.items : g.items.filter((x) => itemText(x).includes(word));
    if (!keep.length || (type && !g.sections[type]?.some((x) => keep.includes(x)))) return [];
    return [keep.length === g.items.length ? g : { ...g, items: keep, sections: Object.fromEntries(Object.entries(g.sections).map(([k, l]) => [k, l.filter((x) => keep.includes(x))])) as typeof g.sections }];
  });
  const count = (k: InfoSection) => base.reduce((n, g) => n + (g.sections[k]?.length ?? 0), 0), lost = items.filter((x) => x.place && !x.fix?.ok).length, any = infoItems(s).length > 0, shown = list.slice(0, max);
  const cards = (l: typeof list) => {
    // 只有一条内容的社团、区域不用再套一层
    const flat = l.filter((g) => !g.company && g.items.length === 1), rest = l.filter((g) => !flat.includes(g));
    return <>{rest.map((g) => <GroupCard key={`${g.key}|${word}|${type}`} g={g} only={type} open={!!word && list.length <= 5} />)}{flat.length ? <ul className="info-list">{flat.map((g) => <ItemRow key={g.key} x={g.items[0]!} />)}</ul> : null}</>;
  };
  return (
    <>
      {any ? (
        <>
          <div className="toolbar"><Search value={q} onChange={setQ} label={tr('企业、活动、物料、作品')} /></div>
          <div className="chips" role="group" aria-label={tr('类型')}>{TYPES.map((t) => <Chip key={t} on={type === t} onClick={() => setType(type === t ? null : t)}>{tr(SECTION_LABEL[t])} {count(t)}</Chip>)}</div>
          {lost ? <p className="hint">{tr('有 {0} 项还不能定位，展开可以看原因。', [lost])}</p> : null}
          {list.length ? <>{cards(shown.filter((g) => g.company))}{shown.some((g) => !g.company) ? <>{shown.some((g) => g.company) ? <h2 className="info-kind">{tr('社团与其它地点')}</h2> : null}{cards(shown.filter((g) => !g.company))}</> : null}</> : <p className="hint">{tr('这一天没有符合条件的资料。')}</p>}
          {list.length > max ? <button type="button" className="btn" onClick={() => setMax(max + 200)}>{tr('再显示一些（还有 {0} 项）', [list.length - max])}</button> : null}
        </>
      ) : (
        <div className="empty">
          <h2>{tr('还没有活动资料')}</h2>
          <p>{tr('可以导入摊位、舞台、摄影会、无料派发等资料文件（JSON 或 CSV），也可以导入带时段、出演者、领取条件等列的普通表格。资料与你的清单分开保存，更新资料不会改动优先级、备注和访问状态。')}</p>
          <button type="button" className="btn primary" onClick={() => set({ dialog: { type: 'import' } })}>{tr('选择文件')}</button>
        </div>
      )}
      <Datasets />
    </>
  );
}

function Datasets() {
  const s = useApp((x) => x), log = s.infoLog[0], list = [...s.info.datasets.values()];
  const save = async (id: string, csv: boolean) => { const f = exportInfo(get().info, id), base = `cmmap-${s.event!.id}-${id}.import`; if (await (csv ? saveFile(`\ufeff${exchangeToCsv(f)}`, `${base}.csv`, 'text/csv;charset=utf-8') : saveFile(JSON.stringify(f, null, 2), `${base}.json`, 'application/json')) && isNative) toast(tr('已保存')); };
  const run = (id: string, csv: boolean) => void save(id, csv).catch(() => toast(tr('文件没有保存成功')));
  const NAMES: Record<string, string> = { 'user.coser': tr('Coser 行程'), 'user.table': tr('表格导入') };
  if (!list.length && !log) return null;
  return (
    <Group title={tr('资料来源')} note={log ? tr('最近一次导入：{0}，新增 {1} 项，更新 {2} 项，跳过 {3} 项。', [log.title, log.added, log.updated, log.skipped + log.failed.length]) : undefined}>
      {list.map((d) => (
        <div key={d.datasetId} className="cell row dataset"><span className="grow">{NAMES[d.datasetId] ?? d.datasetId}<small>{tr('{0} 项 · 第 {1} 版 · {2}', [datasetSize(d), d.revision, d.generatedAt.slice(0, 10)])}</small></span>
          <button type="button" className="link" onClick={() => run(d.datasetId, false)}>JSON</button><button type="button" className="link" onClick={() => run(d.datasetId, true)}>CSV</button>
          <IconButton icon="trash" label={tr('移除 {0}', [NAMES[d.datasetId] ?? d.datasetId])} onClick={() => void removeDataset(d.datasetId)} /></div>
      ))}
      {log?.before !== undefined ? <button type="button" className="cell action" onClick={() => void undoLast()}>{tr('撤销最近一次导入')}</button> : null}
    </Group>
  );
}

/** 清单条目里对应的活动资料：时间、出演者，以及时间没公布时怎么安排 */
export function RefDetail({ e }: { e: Entry }) {
  const s = useApp((x) => x), x = itemOf(s, e.ref);
  if (!e.ref) return null;
  if (!x) return <p className="meta">{tr('对应的活动资料已移除，按普通摊位处理。')}</p>;
  const day = e.day ?? s.day, plan = refPlan(s, e, day), date = dateOf(s, day), list = x.sessions.filter((y) => y.date === date && (!e.ref!.sessions?.length || e.ref!.sessions.includes(y.id))), a = x.type === 'activity' ? (x.data as InfoActivity) : null;
  const loose = plan && !plan.windows.length && plan.open.length + plan.vague.length > 0, tickets = ticketsFor(s, x);
  return (
    <div className="ref-detail">
      <p><Icon name="clock" size={16} /> <b>{sessionLine(x, list) || tr('当天全天')}</b>{x.data.confidence !== 'confirmed' ? <small> {tr(CONFIDENCE_LABEL[x.data.confidence])}</small> : null}</p>
      {x.off ? <p className="warn">{tr('{0}，不会排进路线。', [tr(x.off)])}</p> : null}
      {a?.participants.some((p) => p.role) ? <p className="meta">{a.participants.map((p) => [p.name, p.role].filter(Boolean).join(' ')).join(tr('、'))}</p> : null}
      {loose && !x.off ? <Switch label={tr('照样排进路线')} note={plan.open.length ? tr('结束时间没有公布。打开后从 {0} 起按开放时间安排，也可以自己填「最晚到达」。', [plan.open[0]!.start]) : tr('时间没有公布。打开后按开放时间安排，到了可能不在。')} checked={!!e.ref.anytime} onChange={(v) => { const { anytime: _a, ...ref } = e.ref!; void updateEntry(e.id, { ref: { ...ref, ...(v ? { anytime: true } : {}) } }); }} /> : null}
      {tickets.map((t) => { const o = inList(s, t); return <p key={t.key} className="meta">{o ? tr('先领「{0}」，已在清单里', [t.name]) : tr('需要先领：{0}', [t.name])}{!o ? <> <button type="button" className="link" onClick={() => void addItem(t)}>{tr('也加入清单')}</button></> : null}</p>; })}
    </div>
  );
}
/** 清单里一行显示的时段 */
export function refTime(s: ReturnType<typeof get>, e: Entry): string | null {
  const x = itemOf(s, e.ref);
  if (!x || !x.sessions.length) return null;
  const date = dateOf(s, e.day ?? s.day), p = refPlan(s, e, e.day ?? s.day);
  if (p?.windows.length) return p.windows.map((w) => `${toHHMM(w.from)}–${toHHMM(w.to)}`).join(' / ');
  return sessionLine(x, x.sessions.filter((y) => y.date === date && (!e.ref!.sessions?.length || e.ref!.sessions.includes(y.id))));
}
