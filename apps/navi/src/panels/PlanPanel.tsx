import { useEffect, useMemo, useRef, useState } from 'react';
import { PRIORITY_LABEL, tn, tr, type PlanMode, type Priority, type SkipReason } from '@cmmap/core';
import { mapRef } from '../map/controller.ts';
import { arrive, clearPlan, computePlan, defaultStart, finishStop, forecast, gates, guidanceFor, legSummary, nextStop, startStop, stopNav } from '../plan.ts';
import { allPois, conditionList, conditionOn, get, placeOf, savePlanConfig, saveSettings, set, useApp, type PlaceRef } from '../store.ts';
import { onRoutingChanged } from '../plan.ts';
import { defaultDepart, fmtMeters, fmtMin, toHHMM } from '../time.ts';
import { refTime } from './InfoPanel.tsx';
import { Chip, Field, Group, Icon, IconButton, PriorityBadge, PRIORITY_VAR, Segmented, Switch, type IconName } from '../ui.tsx';

const REASON: Record<SkipReason, string> = {
  window: '赶不上活动时段，或停留时间不够', prerequisite: '前面要先完成的一项没有排上', unreachable: '按当前通行条件无法到达', deadline: '赶不上截止时间', 'time-budget': '超出结束时间' };
const STEP_ICON: Record<string, IconName> = { back: 'back2' };

function PlaceSelect({ label, value, onChange, end }: { label: string; value: PlaceRef | null; onChange: (v: PlaceRef | null) => void; end?: boolean }) {
  const s = useApp((x) => x);
  const pois = allPois(s).filter((p) => ['entrance', 'station', 'meet'].includes(p.kind));
  const v = !value ? '' : value.type === 'poi' ? `poi:${value.id}` : value.type;
  const start = defaultStart(s);
  return (
    <Field label={label}>
      <select value={v} onChange={(e) => {
        const x = e.target.value;
        if (x === '') onChange(null);
        else if (x === 'position') onChange({ type: 'position' });
        else if (x === 'pick') set({ tab: 'map', picking: { label: end ? tr('点选终点') : tr('点选起点'), done: (level, at) => { onChange({ type: 'spot', level, at, label: '地图选点' }); set({ tab: 'plan' }); } } });
        else if (x.startsWith('poi:')) onChange({ type: 'poi', id: x.slice(4) });
      }}>
        {end ? <option value="">{tr('不限（在最后一站结束）')}</option> : null}
        <option value="position">{s.position ? tr('当前位置（{0}）', [tn(s.position.label ?? '已定位')]) : tr('当前位置（未定位，按{0}计算）', [tn(start?.label ?? '正门')])}</option>
        {pois.map((p) => <option key={p.id} value={`poi:${p.id}`}>{tn(p.name)}</option>)}
        {value?.type === 'spot' ? <option value="spot">{tn(value.label)}</option> : null}
        <option value="pick">{tr('在地图上点选…')}</option>
      </select>
    </Field>
  );
}

function Config({ onDone }: { onDone: () => void }) {
  const s = useApp((x) => x), c = s.planConfig;
  const depart = defaultDepart(s.event!, s.day);
  const mine = s.entries.filter((e) => e.status === 'todo' && (e.day == null || e.day === s.day) && c.priorities.includes(e.priority));
  return (
    <div className="plan-config">
      <Segmented<PlanMode> label={tr('规划侧重')} value={c.mode} onChange={(mode) => savePlanConfig({ mode })} options={[{ value: 'priority', label: tr('先去重要的') }, { value: 'balanced', label: tr('均衡') }, { value: 'shortest', label: tr('少走路') }]} />
      <Group>
      <PlaceSelect label={tr('起点')} value={c.start} onChange={(start) => savePlanConfig({ start: start ?? { type: 'position' } })} />
      <PlaceSelect label={tr('终点')} value={c.end} onChange={(end) => savePlanConfig({ end })} end />
        <Field label={tr('出发时间')} hint={c.departAt ? undefined : depart.live ? tr('按现在时间') : tr('按开场 {0}', [toHHMM(depart.sec)])}><input type="time" value={c.departAt ?? ''} onChange={(e) => savePlanConfig({ departAt: e.target.value || null })} /></Field>
        <Field label={tr('最晚结束')} hint={tr('留空则不限')}><input type="time" value={c.finishBy ?? ''} onChange={(e) => savePlanConfig({ finishBy: e.target.value || null })} /></Field>
      </Group>
      <fieldset><legend>{tr('包含的优先级')}</legend><div className="chips">{([1, 2, 3, 4] as Priority[]).map((p) => <Chip key={p} on={c.priorities.includes(p)} color={PRIORITY_VAR[p]} onClick={() => savePlanConfig({ priorities: c.priorities.includes(p) ? c.priorities.filter((x) => x !== p) : [...c.priorities, p].sort() })}>{tr(PRIORITY_LABEL[p])}</Chip>)}</div></fieldset>
      <Group>
        <Field label={tr('默认停留')} hint={tr('分钟 / 摊，含排队')}><input type="number" inputMode="numeric" min={0} max={240} value={s.settings.defaultStay} onChange={(e) => saveSettings({ defaultStay: Math.max(0, Math.min(240, Number(e.target.value) || 0)) })} /></Field>
        <Field label={tr('馆内人流')}><select value={s.settings.crowd} onChange={(e) => saveSettings({ crowd: Number(e.target.value) })}><option value={1}>{tr('通畅')}</option><option value={1.3}>{tr('一般')}</option><option value={1.8}>{tr('拥挤')}</option><option value={2.6}>{tr('非常拥挤')}</option></select></Field>
        <Conditions />
      </Group>
      <button type="button" className="btn primary wide" disabled={s.planning || !mine.length} onClick={() => void computePlan().then((p) => { if (p) { onDone(); const pts = p.legs.flatMap((l) => l.path.segments.filter((x) => x.level === get().level).map((x) => x.from)); mapRef()?.fit(pts); } })}>
        {s.planning ? tr('正在计算…') : mine.length ? tr('规划 {0} 个未访问摊位', [mine.length]) : tr('当天没有未访问的摊位')}
      </button>
      {!mine.length ? <p className="hint">{tr('先在清单里添加摊位，或检查上方日期与优先级。')}</p> : null}
    </div>
  );
}

export function Conditions() {
  const s = useApp((x) => x);
  const list = conditionList(s).filter((c) => c.id !== 'elevator'), on = list.filter((c) => conditionOn(s, c)).length;
  return (
    <details className="conditions">
      <summary><span className="grow">{tr('通行条件')}</span><small>{[s.settings.stepFree ? tr('无台阶') : null, on ? tr('已启用 {0} 项', [on]) : null].filter(Boolean).join(' · ')}</small></summary>
      <Switch label={tr('无台阶路线')} note={tr('避开楼梯与扶梯，改走电梯。电梯位置为约略值，请以现场标识为准。')} checked={s.settings.stepFree} onChange={(v) => { saveSettings({ stepFree: v }); void onRoutingChanged(); }} />
      {list.map((c) => <Switch key={c.id} label={tn(c.label) + (c.hours ? tr('（{0}）', [c.hours.join('–')]) : '')} note={c.note && tn(c.note)} checked={conditionOn(s, c)} onChange={(v) => { saveSettings({ conditions: { ...s.settings.conditions, [c.id]: v } }); void onRoutingChanged(); }} />)}
    </details>
  );
}

function NavView() {
  const s = useApp((x) => x), nav = s.nav!;
  const [all, setAll] = useState(false);
  const steps = useMemo(() => guidanceFor(s), [nav.path, s.index]);
  const from = nav.target.kind === 'place' ? nav.target.from : undefined, gate = nav.target.kind === 'place' ? gates(s).find((g) => g.note && g.label === nav.label) : undefined;
  const e = nav.target.kind === 'stop' ? s.entries.find((x) => x.id === (nav.target as { id: string }).id) : null;
  const left = s.plan ? s.plan.result.stops.filter((x) => s.entries.find((y) => y.id === x.id)?.status === 'todo').length : 0;
  const f = useMemo(() => forecast(s), [s.plan, s.nav, s.entries, s.position]);
  const eta = e ? f.eta.get(e.id) : undefined;
  return (
    <section className="nav-view">
      <header>
        {e ? <PriorityBadge p={e.priority} /> : <span className="p-badge" style={{ background: 'var(--accent)' }}><Icon name="flag" size={14} /></span>}
        <div className="grow"><h2>{tn(nav.label)}</h2>
          <p>{nav.path ? `${fmtMeters(nav.path.meters)} · ${fmtMin(nav.path.seconds)}${eta !== undefined ? tr(' · {0} 到', [toHHMM(eta)]) : ''}${left ? tr(' · 剩 {0} 站', [left]) : ''}` : tr('按当前通行条件找不到路线')}</p></div>
        <IconButton icon="close" className="round" label={tr('结束导航')} onClick={stopNav} />
      </header>
      {from ? <p className="hint">{tr('从 {0} 出发', [tn(from.label)])}</p> : null}
      {gate ? <p className="warn">{tn(gate.note!)}</p> : null}
      {!s.position && !from ? <button type="button" className="notice" onClick={() => set({ dialog: { type: 'locate' } })}><Icon name="gps" size={18} />{tr('还没有定位，路线从默认起点算起。点此输入附近的摊位编号')}</button> : null}
      {e && eta !== undefined && f.late.includes(e.id) ? <p className="warn">{e.deadline ? tr('预计赶不上 {0} 的截止时间。', [e.deadline]) : tr('预计赶不上活动时段（{0}）。', [refTime(s, e)])}</p> : null}
      <ol className="steps">
        {(all ? steps : steps.slice(0, 2)).map((st, i) => (
          <li key={i}><button type="button" onClick={() => mapRef()?.flyTo(st.level, st.at, 18.4)}><Icon name={(STEP_ICON[st.kind] ?? st.kind) as IconName} size={20} /><span>{st.text}</span></button></li>
        ))}
      </ol>
      {steps.length > 2 ? <button type="button" className="link" onClick={() => setAll(!all)}>{all ? tr('收起') : tr('展开全部 {0} 步', [steps.length])}</button> : null}
      <div className="row main-actions">
        {e ? (
          <>
            <button type="button" className="btn primary" onClick={() => void finishStop(e.id, 'bought')}><Icon name="check" size={18} />{tr('已购')}</button>
            <button type="button" className="btn" onClick={() => void finishStop(e.id, 'visited')}>{tr('到访')}</button>
            <button type="button" className="btn" onClick={() => void finishStop(e.id, 'soldout')}>{tr('售罄')}</button>
            <button type="button" className="btn" onClick={() => void finishStop(e.id, 'skipped')}><Icon name="skip" size={16} />{tr('跳过')}</button>
          </>
        ) : <button type="button" className="btn primary" onClick={arrive}><Icon name="check" size={18} />{tr('已到达')}</button>}
      </div>
    </section>
  );
}

export function PlanPanel() {
  const s = useApp((x) => x), plan = s.plan;
  const [editing, setEditing] = useState(false);
  const f = useMemo(() => forecast(s), [s.plan, s.nav, s.entries, s.position]);
  const showConfig = editing || !plan;
  const todo = plan?.result.stops.filter((x) => s.entries.find((e) => e.id === x.id)?.status === 'todo') ?? [];
  const next = nextStop(s);
  const endLabel = plan?.legs.at(-1)?.toId === null ? tn(plan.legs.at(-1)!.toLabel) : null;
  // 规划完成、开始或结束导航后内容整个换掉，回到顶部
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.parentElement?.scrollTo(0, 0); }, [showConfig, !!s.nav, s.nav?.target.kind === 'stop' ? s.nav.target.id : null]);
  return (
    <div className="panel plan" ref={top}>
      {s.nav ? <NavView /> : (
        <header className="panel-head"><h1>{tr('路线')}</h1>
          {plan ? <button type="button" className="btn" onClick={() => setEditing(!editing)}>{showConfig ? tr('收起设置') : tr('调整设置')}</button> : null}
          {plan ? <IconButton icon="trash" label={tr('清除路线')} onClick={() => { setEditing(false); void clearPlan(); }} /> : null}</header>
      )}
      {!s.nav && gates(s).length ? <Group><button type="button" className="cell nav row" onClick={() => set({ dialog: { type: 'access' } })}><span className="cell-icon"><Icon name="walk" size={20} /></span><span className="grow">{tr('从车站到会场入口')}</span><Icon name="chevron" size={16} /></button></Group> : null}
      {showConfig && !s.nav ? <Config onDone={() => setEditing(false)} /> : null}
      {plan && !(showConfig && !s.nav) ? (
        <>
          <div className="summary">
            <span>{tr('共 {0} 站', [plan.result.stops.length])}</span><span>{tr('步行 {0}', [fmtMeters(plan.result.travelMeters)])}</span><span>{toHHMM(plan.departAt)} – {toHHMM(plan.result.finishAt)}</span>
            <button type="button" className="link" disabled={s.planning} onClick={() => void computePlan().then(() => { if (get().nav?.target.kind === 'stop') { const n = nextStop(); if (n) startStop(n); } })}><Icon name="refresh" size={16} />{s.planning ? tr('计算中') : tr('重新规划')}</button>
          </div>
          {!s.nav && next ? <button type="button" className="btn primary wide" onClick={() => startStop(next)}><Icon name="nav" size={18} />{todo.length < plan.result.stops.length ? tr('继续导航') : tr('开始导航')}</button> : null}
          <ol className="stops">
            <li className="terminal"><span className="dot" /><span className="grow">{tn(plan.startLabel)}</span><time>{toHHMM(plan.departAt)}</time></li>
            {plan.result.stops.map((st, i) => {
              const e = s.entries.find((x) => x.id === st.id);
              if (!e) return null;
              const leg = plan.legs.find((l) => l.toId === st.id), via = leg ? legSummary(leg) : '', done = e.status !== 'todo', cur = s.nav?.target.kind === 'stop' && s.nav.target.id === e.id;
              return (
                <li key={st.id} className={`${done ? 'done' : ''}${cur ? ' current' : ''}`}>
                  <p className="leg">{fmtMeters(st.travelMeters)} · {fmtMin(st.travelSec)}{via ? ` · ${via}` : ''}{st.startAt > st.arriveAt + 60 ? tr(' · 等待 {0}', [fmtMin(st.startAt - st.arriveAt)]) : ''}</p>
                  <button type="button" className="stop" onClick={() => { const p = placeOf(s, e); if (p) mapRef()?.flyTo(p.level, p.at); }}>
                    <span className="order" style={{ background: done ? 'var(--done)' : PRIORITY_VAR[e.priority] }}>{done ? <Icon name="check" size={14} /> : i + 1}</span>
                    <span className="grow"><b className="code">{e.code ?? tr('标记')}</b> {e.name}{f.late.includes(e.id) ? <em className="late">{e.deadline ? tr('可能赶不上 {0}', [e.deadline]) : tr('可能赶不上活动时段')}</em> : refTime(s, e) ? <small className="when">{refTime(s, e)}</small> : null}</span>
                    <time>{toHHMM(done ? st.arriveAt : f.eta.get(st.id) ?? st.arriveAt)}</time>
                  </button>
                  {!done && !cur ? <IconButton icon="nav" label={tr('直接前往 {0}', [e.code ?? e.name])} onClick={() => startStop(e.id)} /> : null}
                </li>
              );
            })}
            {endLabel ? <li className="terminal"><span className="dot" /><span className="grow">{endLabel}</span><time>{toHHMM(plan.result.finishAt)}</time></li> : null}
          </ol>
          {plan.result.skipped.length || plan.excluded.length ? (
            <section className="skipped"><h3>{tr('没有排进路线')}</h3><ul>
              {plan.result.skipped.map((x) => { const e = s.entries.find((y) => y.id === x.id); return e ? <li key={x.id}><b>{e.code ?? e.name}</b> {tr(REASON[x.reason])}</li> : null; })}
              {plan.excluded.map((x) => { const e = s.entries.find((y) => y.id === x.id); return e ? <li key={x.id}><b>{e.code ?? e.name}</b> {tr(x.reason)}</li> : null; })}
            </ul></section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
