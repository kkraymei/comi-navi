import { useEffect, useMemo, useRef, useState } from 'react';
import { tr, calibrateByBooths, tn } from '@cmmap/core';
import { BoothPicker } from '../BoothPicker.tsx';
import { startGps, stopGps } from '../gps.ts';
import { mapRef } from '../map/controller.ts';
import { ocrProvider, type OcrProvider } from '../ocr.ts';
import { relocate } from '../plan.ts';
import { allPois, codeExample, hallOnly, levelName, set, setPosition, toast, useApp } from '../store.ts';
import { Field, Group, Icon, Modal } from '../ui.tsx';

export function LocateDialog() {
  const s = useApp((x) => x);
  const [text, setText] = useState('');
  const [ocr, setOcr] = useState<OcrProvider | null>(null);
  const [source, setSource] = useState<'booth' | 'ocr'>('booth');
  const [picker, setPicker] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { void ocrProvider().then(setOcr); }, []);
  const res = useMemo(() => (text.trim() ? calibrateByBooths(text, s.index!, s.graph!, source) : null), [text, source, s.index, s.graph]);
  const close = () => set({ dialog: null });
  const apply = () => {
    if (!res?.ok) return;
    relocate({ ...res.position, time: Date.now() });
    set({ dialog: null });
    mapRef()?.flyTo(res.position.level, res.position.at, 18.8);
    toast(tr('当前位置：{0}', [res.position.label]));
  };
  const places = allPois(s).filter((p) => ['entrance', 'station', 'escalator', 'stairs', 'meet', 'info'].includes(p.kind));
  const scan = async (f: File | undefined) => {
    if (!f || !ocr) return;
    try { const t = await ocr.recognize(await createImageBitmap(f)); setSource('ocr'); setText(t); if (!t.trim()) toast(tr('没有认出文字，换个角度再试')); } catch { toast(tr('识别失败')); }
  };
  return (
    <Modal title={tr('我在哪里')} onClose={close} footer={<><span className="grow">{res?.ok ? tr('{0} · {1} · 误差约 {2} 米', [res.position.label, levelName(s, res.position.level), Math.round(res.position.accuracy)]) : null}</span><button type="button" className="btn primary" disabled={!res?.ok} onClick={apply}>{tr('设为当前位置')}</button></>}>
      <div className="form">
        <Field label={tr('附近看到的摊位编号')} error={res && !res.ok ? (res.reason === 'conflict' ? tr('这些编号彼此相距很远，请核对') : tr('没有认出本届地图中的编号')) : null}
          hint={res?.ok && res.ignored.length ? tr('已忽略相距较远的 {0}', [res.ignored.map((x) => x.code).join(tr('、'))]) : hallOnly(s.event!) ? tr('这场展会只能定位到馆，例如 {0}', [codeExample(s.event!)]) : tr('输入一个即可；两三个更准，例如「東ア-14 ア15」')}>
          <textarea id="locate-text" rows={2} autoFocus value={text} onChange={(e) => { setSource('booth'); setText(e.target.value); }} />
        </Field>
        {s.index!.booths.length ? <div className="row"><button type="button" className="btn" onClick={() => setPicker(true)}><b lang="ja">あ</b>{tr('用假名表选择编号')}</button></div> : null}
        {ocr ? <div className="row"><button type="button" className="btn" onClick={() => file.current?.click()}><Icon name="camera" size={18} />{tr('拍摊位牌识别')}</button><input ref={file} type="file" hidden accept="image/*" capture="environment" onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ''; }} /></div>
          : <p className="hint">{tr('也可以用手机相机的取字功能（iPhone 实况文本、Google Lens）拍摊位牌，把文字整段粘贴到这里，会自动找出编号。')}</p>}
        <section><h2>{tr('其他方式')}</h2>
          <div className="row">
            <button type="button" className="btn" onClick={() => set({ dialog: null, tab: 'map', selection: null, picking: { label: tr('点选你所在的位置'), done: (level, at) => { relocate({ level, at, source: 'manual', accuracy: 5, time: Date.now(), label: tr('地图选点') }); toast(tr('已设为当前位置')); } } })}><Icon name="map" size={18} />{tr('在地图上点选')}</button>
            <button type="button" className="btn" aria-pressed={s.gps !== 'off'} onClick={() => { if (s.gps === 'off') { startGps(); close(); } else stopGps(); }}><Icon name="gps" size={18} />{s.gps === 'off' ? tr('室外 GPS') : tr('关闭 GPS')}</button>
            {s.position ? <button type="button" className="btn" onClick={() => { setPosition(null); close(); }}>{tr('清除位置')}</button> : null}
          </div>
          <Group><Field label={tr('或选一个地标')}><select value="" onChange={(e) => { const p = places.find((x) => x.id === e.target.value); if (!p) return; relocate({ level: p.level, at: p.at, source: 'manual', accuracy: 6, time: Date.now(), label: p.name }); close(); mapRef()?.flyTo(p.level, p.at, 17.8); }}>
            <option value="">{tr('选择…')}</option>{places.map((p) => <option key={p.id} value={p.id}>{levelName(s, p.level)} {tn(p.name)}</option>)}</select></Field></Group>
          <p className="hint">{tr('GPS 只在室外可信。进馆后位置不会自动更新，到摊位后点「已购 / 到访」会自动把位置移到该摊位。')}</p>
          {s.position ? <p className="hint">{tr('现在位置：{0}', [tn(s.position.label ?? '')])}</p> : null}
        </section>
      </div>
      {picker ? <BoothPicker action={tr('加入')} onClose={() => setPicker(false)} onDone={(x) => { setPicker(false); setSource('booth'); setText((v) => (v.trim() ? `${v.trim()} ${x}` : x)); }} /> : null}
    </Modal>
  );
}
