import { useMemo, useRef, useState } from 'react';
import { emptyFilter, filterEntries, normalizeText, tn, tr } from '@cmmap/core';
import { BoothPicker, pickerLabel, PickerMark, reading } from './BoothPicker.tsx';
import { dayItems, spotSelection } from './info.ts';
import { mapRef } from './map/controller.ts';
import { itemText, placeLabel } from './panels/InfoPanel.tsx';
import { allPois, codeExample, codeLabels, levelName, set, setDay, spaceName, useApp, type Selection } from './store.ts';
import { Icon, PriorityBadge } from './ui.tsx';
import { POI_LABEL } from './map/icons.ts';

export function SearchBox() {
  const s = useApp((x) => x);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false), [picker, setPicker] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => {
    const word = normalizeText(q).trim();
    if (!word) return [];
    const mine = filterEntries(s.entries, { ...emptyFilter(), text: word, days: [s.day] }, s.index).slice(0, 5).map((e) => ({ key: `e${e.id}`, sel: { type: 'entry', id: e.id } as Selection, title: `${e.code ?? ''} ${e.name}`.trim(), sub: tr('我的清单'), e }));
    const booths = s.index!.suggest(word, 8).filter((r) => !mine.some((m) => m.e.code === r.code)).map((r) => ({ key: `b${r.code}`, sel: { type: 'booth', code: r.code } as Selection, title: r.code, sub: [reading(r.booth.block?.name), spaceName(s, r.booth.space), levelName(s, r.booth.level), s.index!.isOpenOn(r.booth, s.day) ? null : tr('当天不设摊')].filter(Boolean).join(' · '), e: null }));
    const low = word.toLowerCase().replaceAll('东', '東');
    // 原文与译名都能搜到
    const has = (name: string) => name.normalize('NFKC').toLowerCase().includes(low) || tn(name).normalize('NFKC').toLowerCase().includes(low);
    const pois = allPois(s).filter((p) => has(p.name) || tr(POI_LABEL[p.kind]).toLowerCase().includes(low) || p.lines?.some((l) => l.toLowerCase() === low)).slice(0, 5).map((p) => ({ key: `p${p.id}`, sel: { type: 'poi', id: p.id } as Selection, title: tn(p.name), sub: `${tr(POI_LABEL[p.kind])} · ${p.level}`, e: null }));
    const spaces = s.venue!.spaces.filter((x) => has(x.name)).slice(0, 3).map((x) => { const n = x.polygon.length; return { key: `s${x.id}`, sel: { type: 'spot', level: x.level, at: [x.polygon.reduce((a, p) => a + p[0], 0) / n, x.polygon.reduce((a, p) => a + p[1], 0) / n] } as Selection, title: tn(x.name), sub: tr('场馆区域 · {0}', [x.level]), e: null }; });
    const info = low.length > 1 || /[^\x00-\x7f]/.test(low) ? dayItems(s).filter((x) => itemText(x).includes(low)).flatMap((x) => { const sel = spotSelection(x); return sel ? [{ key: `i${x.key}`, sel, title: x.name, sub: [x.coser ? tr('Coser') : tr('活动资料'), placeLabel(x)].join(' · '), e: null }] : []; }).slice(0, 5) : [];
    return [...mine, ...info, ...booths, ...spaces, ...pois].slice(0, 14);
  }, [q, s.entries, s.index, s.day, s.venue, s.info]);
  const go = (sel: Selection) => { set({ selection: sel, tab: 'map' }); setOpen(false); input.current?.blur(); requestAnimationFrame(() => mapRef()?.focusSelection(sel)); };
  const show = open && q.trim() !== '';
  return (
    <div className={`search${open ? ' typing' : ''}`}>
      <form role="search" onSubmit={(e) => { e.preventDefault(); if (hits[0]) go(hits[0].sel); }}>
        <Icon name="search" size={20} />
        <input id="search" ref={input} type="search" autoComplete="off" enterKeyHint="search" placeholder={tr('编号或社团')} aria-label={tr('搜索摊位、清单或设施')} value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onBlur={() => setTimeout(() => document.activeElement !== input.current && setOpen(false), 150)} />
        {s.index!.booths.length ? <button type="button" className="kana-btn" aria-label={pickerLabel(s.event!)} title={pickerLabel(s.event!)} onClick={() => setPicker(true)}><PickerMark e={s.event!} /></button> : null}
        <span className="day-pick"><span aria-hidden="true">{tn(s.event!.days.find((d) => d.id === s.day)?.label ?? '')}<Icon name="updown" size={14} /></span>
          <select aria-label={tr('展会日期')} value={s.day} onChange={(e) => setDay(Number(e.target.value))}>{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tn(d.label)} {Number(d.date.slice(5, 7))}/{Number(d.date.slice(8))}</option>)}</select></span>
      </form>
      {show ? (
        <ul className="hits" role="listbox" aria-label={tr('搜索结果')}>
          {hits.map((h) => <li key={h.key}><button type="button" role="option" aria-selected={false} onPointerDown={(e) => e.preventDefault()} onClick={() => go(h.sel)}>{h.e ? <PriorityBadge p={h.e.priority} done={h.e.status !== 'todo'} /> : null}<span className="grow"><b>{h.title}</b><small>{h.sub}</small></span></button></li>)}
          {!hits.length ? <li className="none">{codeLabels(s.event!) ? tr('没有找到。编号要写上馆号，例如 {0}。', [codeExample(s.event!)]) : !s.index!.booths.length ? tr('没有找到。') : <>{tr('没有找到。编号可以写成「東ア14a」「ア14」「企业1111」，也可以用罗马字「shi45b」。')}<button type="button" className="btn" onPointerDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); setPicker(true); }}><b lang="ja">あ</b>{tr('用假名表选择')}</button></>}</li> : null}
        </ul>
      ) : null}
      {picker ? <BoothPicker action={tr('在地图上查看')} onClose={() => setPicker(false)} onDone={(code) => { setPicker(false); setQ(code); go({ type: 'booth', code }); }} /> : null}
    </div>
  );
}
