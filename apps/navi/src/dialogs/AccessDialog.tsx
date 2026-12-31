import { useMemo, useState } from 'react';
import { tn, tr, type Path, type Poi } from '@cmmap/core';
import { mapRef } from '../map/controller.ts';
import { gates, origins, routingKey, startPlace, walk, type Place } from '../plan.ts';
import { allPois, saveSettings, set, useApp } from '../store.ts';
import { fmtMeters, fmtMin } from '../time.ts';
import { Group, Icon, Modal, Segmented, Switch } from '../ui.tsx';

const cost = (p: Path | null) => (p ? `${fmtMeters(p.meters)} · ${fmtMin(p.seconds)}` : tr('走不到'));
const placeOfPoi = (p: Poi): Place => ({ label: p.name, level: p.level, at: p.at });

/** 车站、停车场卡片上的「步行到入口」 */
export function GateButtons({ from }: { from: Place }) {
  const s = useApp((x) => x);
  const list = useMemo(() => gates(s).map((g) => ({ g, path: walk(s, from, g) })), [from.label, from.at[0], from.at[1], ...routingKey(s)]);
  if (!list.length) return null;
  return (
    <div className="gates" role="group" aria-label={tr('从这里步行到会场入口')}>
      <h3>{tr('从这里步行到会场入口')}</h3>
      {list.map(({ g, path }) => <button key={g.id} type="button" disabled={!path} onClick={() => startPlace(g, from)}><b>{tn(g.label)}</b><small>{cost(path)}</small></button>)}
    </div>
  );
}

export function AccessDialog() {
  const s = useApp((x) => x), all = gates(s), access = s.event!.access;
  const [id, setId] = useState(all[0]?.id ?? '');
  const gate = all.find((g) => g.id === id) ?? all[0]!;
  const { stations, stops, lots } = useMemo(() => {
    const seconds = (x: { path: Path | null }) => x.path?.seconds ?? 1e9;
    const from = origins(s, [gate]).map(({ poi: p, paths }) => ({ p, path: paths[0]! }));
    const parking = allPois(s).filter((p) => p.kind === 'parking').map((p) => ({ p, path: walk(s, placeOfPoi(p), gate) })).sort((a, b) => seconds(a) - seconds(b));
    return { stations: from.filter((x) => x.p.kind === 'station'), stops: from.filter((x) => x.p.kind === 'bus').slice(0, 8), lots: parking };
  }, [gate.id, ...routingKey(s)]);
  const go = (from?: Place) => { set({ dialog: null }); startPlace(gate, from); };
  // 巴士编号照站牌原样显示，不翻译
  const row = ({ p, path }: { p: Poi; path: Path | null }) => {
    const size = p.kind === 'parking' ? s.venue!.parking!.find((x) => x.id === p.id)?.capacity : undefined;
    return (
      <button key={p.id} type="button" className="cell nav row access-row" disabled={!path} onClick={() => go(placeOfPoi(p))}>
        <span className="grow"><b>{tn(p.name)}{p.id === access?.recommended ? <em className="tag">{tr('官方推荐')}</em> : null}</b><small>{[cost(path), size && tr('{0} 个车位', [size]), p.note && tn(p.note)].filter(Boolean).join(' · ')}{p.lines ? <> · <span lang={s.event!.timezone === 'Asia/Tokyo' ? 'ja' : 'zh'}>{p.lines.join(' · ')}</span></> : null}</small></span>
        <Icon name="chevron" size={16} />
      </button>
    );
  };
  return (
    <Modal title={tr('从车站到会场入口')} onClose={() => set({ dialog: null })}>
      <div className="form">
        <div className="gate-pick">
          {all.length > 1 ? <Segmented label={tr('入口')} value={gate.id} onChange={setId} options={all.map((g) => ({ value: g.id, label: tn(g.label) }))} /> : null}
          {gate.note ? <p>{tn(gate.note)}</p> : null}
          {access?.note ? <p className="hint">{tn(access.note)}</p> : null}
        </div>
        <Group>
          {s.position ? <button type="button" className="cell nav row" onClick={() => go()}><span className="grow">{tr('从当前位置出发')}</span><Icon name="chevron" size={16} /></button> : null}
          <Switch label={tr('在地图上显示入场路线与停车场')} checked={s.settings.access} onChange={(v) => { saveSettings({ access: v }); if (v) { set({ dialog: null, tab: 'map' }); setTimeout(() => mapRef()?.showAccess(), 300); } }} />
        </Group>
        <Group title={tr('车站')} note={tr('点一个车站，开始步行导航。时间按「更多」里的步行速度估算，不含排队。')}>{stations.map(row)}</Group>
        {stops.length ? <Group title={tr('巴士站与码头')}>{stops.map(row)}</Group> : null}
        {lots.length ? (
          <>
            {access?.car ? <p className="warn">{tn(access.car)}</p> : null}
            <Group title={tr('附近公共停车场')} note={s.venue!.parkingNote ? tn(s.venue!.parkingNote) : tr('开放时间与收费以运营方公告为准。')}>{lots.map(row)}</Group>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
