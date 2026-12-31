import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { COSER_SET, normalizeText, parsePresence, parseTimes, presenceAreas, presenceToExchange, tn, tr, type PresenceArea, type PresenceOrigin, type PresenceRow, type PresenceTime } from '@cmmap/core';
import { checkInfo, commitInfo, infoItems } from '../info.ts';
import { ocrProvider } from '../ocr.ts';
import { isPending } from '../packs.ts';
import { get, set, toast, useApp } from '../store.ts';
import { Field, Group, Icon, Modal, Segmented } from '../ui.tsx';

const timeText = (l: readonly PresenceTime[]) => l.map((t) => (t.kind === 'unknown' ? '' : `${t.start}-${t.end ?? ''}`)).filter(Boolean).join(' / ');
type Patch = Partial<Pick<PresenceRow, 'name' | 'role' | 'work' | 'days'>> & { area?: string; time?: string };

/** 粘贴公开行程，认出谁、哪天、在哪、几点到几点；逐行核对后再保存 */
export function CoserDialog({ initial = '' }: { initial?: string | undefined }) {
  const s = useApp((x) => x), [text, setText] = useState(initial), settled = useDeferredValue(text), [fix, setFix] = useState<Record<number, Patch>>({}), [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const cx = { event: s.event!, venue: s.venue!, index: s.index!, pending: isPending(s.event!) }, areas = useMemo(() => presenceAreas(cx), [s.event, s.venue, s.lang]);
  const [day, setDay] = useState(s.day), [area, setArea] = useState(areas.length === 1 || areas[0]?.locator.spaceId !== 'rooftop' ? areas[0]?.label ?? '' : ''), [origin, setOrigin] = useState<PresenceOrigin>('participant'), [url, setUrl] = useState(''), [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [ocr, setOcr] = useState(false), [busy, setBusy] = useState(false), photo = useRef<HTMLInputElement>(null);
  useEffect(() => { void ocrProvider().then((p) => setOcr(!!p)); }, []);
  const parsed = useMemo(() => (settled.trim() ? parsePresence(settled, cx) : null), [settled, s.event, s.index, s.lang]);
  const areaOf = (label: string, own: PresenceArea | null) => areas.find((a) => a.label === label) ?? (own?.label === label ? own : null);
  const rows = (parsed?.rows ?? []).map((r, i) => {
    const p = fix[i] ?? {}, label = p.area ?? r.area?.label ?? (r.cancelled ? '' : area), t = p.time !== undefined ? (p.time.trim() ? parseTimes(p.time).times : []) : r.times;
    const row: PresenceRow = { ...r, ...p, days: p.days ?? (r.days.length ? r.days : r.warnings.length ? [] : [day]), area: areaOf(label, r.area), times: t.length ? t : [{ kind: 'unknown' }] };
    const missing = [!row.name.trim() ? tr('名字') : null, !row.days.length ? tr('日期') : null].filter(Boolean).join(tr('、'));
    return { r, i, row, missing, time: p.time ?? timeText(r.times), bad: p.time !== undefined && !!p.time.trim() && !t.length };
  });
  const use = rows.filter((x) => !x.missing && !off.has(x.i)), put = (i: number, p: Patch) => setFix({ ...fix, [i]: { ...fix[i], ...p } });
  const key = (n: string) => normalizeText(n).toLowerCase().replace(/\s+/g, ''), known = useMemo(() => infoItems(s).filter((x) => x.coser), [s.info, s.event]);
  /** 已保存的同一人同一天：同地点会改时间，别处的保留并提醒 */
  const old = (r: PresenceRow) => { const dates = r.days.map((d) => s.event!.days.find((x) => x.id === d)!.date); return known.filter((x) => 'participants' in x.data && x.data.participants.some((p) => key(p.name) === key(r.name)) && x.sessions.some((y) => y.state !== 'cancelled' && dates.includes(y.date))); };
  const again = use.some((x) => old(x.row).some((y) => y.dataset === COSER_SET && y.fix?.label === x.row.area?.label));
  const badUrl = !!url.trim() && !/^https?:\/\/\S+$/.test(url.trim());
  const read = async (f: File | undefined) => {
    const p = f && await ocrProvider();
    if (!p) return;
    setBusy(true);
    try { const im = await createImageBitmap(f), t = await p.recognize(im); im.close(); if (t.trim()) { setText([text, t].filter(Boolean).join('\n')); setFix({}); setOff(new Set()); } else toast(tr('图片里没有认出文字')); } catch { toast(tr('图片无法识别')); }
    setBusy(false);
  };
  const save = async () => {
    setBusy(true);
    try {
      const now = get(), f = presenceToExchange(use.map((x) => ({ ...x.row, name: x.row.name.trim() })), cx, { origin, mode, ...(url.trim() ? { url: url.trim() } : {}), existing: now.info.datasets.get(COSER_SET) }), r = checkInfo(now, f);
      if (r.rejected.length) { toast(r.rejected[0]!.issues[0]!.message); return; }
      const first = use[0]!.row.days[0]!;
      await commitInfo(r.file, r.changes, new Set(r.changes.map((c) => `${c.type}:${c.id}`)), tr('Coser 行程'));
      set({ dialog: null, tab: 'list', listView: 'coser', ...(use.every((x) => !x.row.days.includes(now.day)) ? { day: first, plan: null, nav: null } : {}) });
    } catch (e) { toast(e instanceof Error ? e.message : tr('导入失败')); } finally { setBusy(false); }
  };
  return (
    <Modal title={tr('识别 Coser 行程')} onClose={() => set({ dialog: null })} wide footer={<><span className="grow">{parsed ? tr('识别 {0} 条', [rows.length]) + (rows.length - use.length ? tr('，{0} 条未选或待补', [rows.length - use.length]) : '') : ''}</span><button type="button" className="btn primary" disabled={!use.length || busy || badUrl || settled !== text} onClick={() => void save()}>{tr('保存 {0} 条', [use.length || ''])}</button></>}>
      <div className="form">
        <textarea id="coser-text" rows={6} aria-label={tr('行程文字')} placeholder={tr('粘贴 Coser 公开发布的行程，例如：\n星野ミオ\n1日目 11:00〜13:00 東8 アリス\n2日目 13:00-15:00 屋上 魔女')} value={text} onChange={(e) => { setText(e.target.value); setFix({}); setOff(new Set()); }} />
        {ocr ? <div className="row"><button type="button" className="btn" disabled={busy} onClick={() => photo.current?.click()}><Icon name="camera" size={18} />{tr('识别行程截图')}</button><input ref={photo} type="file" hidden accept="image/*" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} /></div> : null}
        <Group>
          <Field label={tr('没写日期的算作')}><select value={day} onChange={(e) => setDay(Number(e.target.value))}>{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tn(d.label)}</option>)}</select></Field>
          <Field label={tr('没写地点的算作')}><select value={area} onChange={(e) => setArea(e.target.value)}><option value="">{tr('地点未定')}</option>{areas.map((a) => <option key={a.label} value={a.label}>{a.label}</option>)}</select></Field>
          <Field label={tr('消息来自')}><select value={origin} onChange={(e) => setOrigin(e.target.value as PresenceOrigin)}><option value="participant">{tr('本人公开发布')}</option><option value="official">{tr('主办方或企业公告')}</option><option value="secondary">{tr('他人转述')}</option><option value="user">{tr('不确定')}</option></select></Field>
        </Group>
        <Field label={tr('原文链接（可选）')} error={badUrl ? tr('只接受 http(s) 链接') : null}><input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        {again ? <div className="field"><span>{tr('已有同一人当天的时间')}</span><Segmented label={tr('已有同一人当天的时间')} value={mode} onChange={setMode} options={[{ value: 'replace', label: tr('改成新的时间') }, { value: 'append', label: tr('再加一场') }]} /></div> : null}
        {rows.length ? (
          <ul className="import-rows coser-rows">{rows.map(({ r, i, row, missing, time, bad }) => {
            const others = missing ? [] : old(row).filter((y) => y.fix?.label !== row.area?.label), choices = [...areas, ...(r.area && !areas.some((a) => a.label === r.area!.label) ? [r.area] : [])], n = row.name || tr('第 {0} 行', [r.line]);
            return (
              <li key={i} className={missing ? 'bad' : off.has(i) ? 'off' : ''}>
                <input type="checkbox" aria-label={tr('导入 {0}', [n])} disabled={!!missing} checked={!missing && !off.has(i)} onChange={() => { const m = new Set(off); if (!m.delete(i)) m.add(i); setOff(m); }} />
                <div className="grow">
                  <div className="coser-fields">
                    <input aria-label={tr('{0} 的名字', [n])} placeholder={tr('名字')} value={row.name} onChange={(e) => put(i, { name: e.target.value })} />
                    <input aria-label={tr('{0} 的角色', [n])} placeholder={tr('角色')} value={row.role} onChange={(e) => put(i, { role: e.target.value })} />
                    <input aria-label={tr('{0} 的作品', [n])} placeholder={tr('作品')} value={row.work} onChange={(e) => put(i, { work: e.target.value })} />
                    <select aria-label={tr('{0} 的日期', [n])} value={row.days.join()} onChange={(e) => put(i, { days: e.target.value.split(',').filter(Boolean).map(Number) })}>{!row.days.length ? <option value="">{tr('选择日期')}</option> : null}{row.days.length > 1 ? <option value={row.days.join()}>{row.days.map((d) => tn(s.event!.days.find((x) => x.id === d)!.label)).join(tr('、'))}</option> : null}{s.event!.days.map((d) => <option key={d.id} value={d.id}>{tn(d.label)}</option>)}</select>
                    <select aria-label={tr('{0} 的地点', [n])} value={row.area?.label ?? ''} onChange={(e) => put(i, { area: e.target.value })}><option value="">{tr('地点未定')}</option>{choices.map((a) => <option key={a.label} value={a.label}>{a.label}</option>)}</select>
                    <input aria-label={tr('{0} 的在场时间', [n])} placeholder={tr('时间未公布')} value={time} disabled={r.cancelled} onChange={(e) => put(i, { time: e.target.value })} />
                  </div>
                  {missing ? <em className="error">{tr('请补上{0}', [missing])}</em> : null}{bad ? <em className="error">{tr('没有认出时间，可写成 11:00-13:00')}</em> : null}
                  {r.cancelled ? <em className="warn-inline">{tr('写着不参加或中止，会把当天的场次标为取消')}</em> : row.times.some((t) => t.kind === 'start_only') ? <em className="warn-inline">{tr('没有写结束时间，只记开始时间')}</em> : null}
                  {row.times.some((t) => t.approx) ? <em className="warn-inline">{tr('原文写的是约略时间')}</em> : null}{row.times.flatMap((t) => (t.kind === 'unknown' && t.note ? [t.note] : [])).map((x) => <em key={x} className="warn-inline">{tr('原文：{0}', [x])}</em>)}
                  {r.warnings.map((w) => <em key={w} className="warn-inline">{w}</em>)}{others.map((y) => <em key={y.key} className="warn-inline">{tr('同一天在 {0} 另有一场，会一起保留', [y.fix?.label ?? tr('地点未定')])}</em>)}
                  <small className="raw">{r.raw}</small>
                </div>
              </li>
            );
          })}</ul>
        ) : parsed ? <p className="hint">{tr('没有认出时间。每条行程至少要有时间，或写明「未定」「不参加」。')}</p> : null}
        {parsed?.ignored.length ? <details className="problems"><summary>{tr('没有用到的 {0} 行', [parsed.ignored.length])}</summary><ul>{parsed.ignored.slice(0, 40).map((x) => <li key={x.line}><b>{tr('第 {0} 行', [x.line])}</b> {x.raw}</li>)}</ul></details> : null}
        <p className="hint">{tr('只记录本人或主办方已经公开的行程，不要录入私下得知的位置与联系方式。内容只保存在这台设备上。')}</p>
      </div>
    </Modal>
  );
}
