import { useMemo, useState } from 'react';
import { tr, formatDesk, kanaCell, romaji, type Booth, type EventBlock } from '@cmmap/core';
import { spaceName, useApp } from './store.ts';
import { Icon, Modal, Segmented } from './ui.tsx';

/** 编号的读法：シ = shi。块名不是假名时返回 null */
export const reading = (block: string | undefined): string | null => { const r = block && romaji(block); return r ? `${block} = ${r}` : null; };

interface Group { kana: boolean; cells: (EventBlock | null)[] }
/** 按五十音表排好；没有的位置留空，方便照着表找 */
function layout(blocks: EventBlock[]): Group[] {
  const kana = blocks.flatMap((b) => { const c = kanaCell(b.name); return c ? [{ b, c }] : []; }), other = blocks.filter((b) => !kanaCell(b.name)), out: Group[] = [];
  if (kana.length) {
    const cells: (EventBlock | null)[] = [];
    for (const row of [...new Set(kana.map((x) => x.c.row))].sort((a, b) => a - b)) for (let col = 0; col < 5; col++) cells.push(kana.find((x) => x.c.row === row && x.c.col === col)?.b ?? null);
    out.push({ kana: true, cells });
  }
  if (other.length) out.push({ kana: false, cells: other });
  return out;
}

/** 不用日语输入法选出摊位编号：地区 → 块 → 数字 → a / b。只列本届地图里存在的选项。 */
export function BoothPicker({ onDone, onClose, action }: { onDone: (code: string) => void; onClose: () => void; action: string }) {
  const index = useApp((s) => s.index)!, day = useApp((s) => s.day), state = useApp((s) => s);
  const corp = index.pack.numbering.corporate?.prefix ?? '企業', pad = index.pack.numbering.pad;
  const areas = useMemo(() => [...new Set(index.pack.blocks.map((b) => b.area)), ...(index.pack.corporate.length ? [corp] : [])], [index]);
  const [area, setArea] = useState(areas[0]!), [block, setBlock] = useState<EventBlock | null>(null), [no, setNo] = useState(''), [split, setSplit] = useState<'' | 'a' | 'b'>('');
  const isCorp = area === corp;
  const booths = useMemo(() => index.booths.filter((b) => (isCorp ? b.kind === 'corporate' : b.block === block)), [index, block, isCorp]);
  const label = (b: Booth) => String(b.no).padStart(isCorp ? 0 : pad, '0');
  const numbers = useMemo(() => new Set(booths.map(label)), [booths]);
  const next = useMemo(() => new Set([...numbers].filter((x) => x.startsWith(no) && x.length > no.length).map((x) => x[no.length]!)), [numbers, no]);
  const desk = numbers.has(no) ? index.byKey.get(isCorp ? `${corp}-${no}` : formatDesk(area, block!.name, Number(no), pad)) : undefined;
  const step = isCorp || block ? 'number' : 'block';
  const pickArea = (a: string) => { setArea(a); setBlock(null); setNo(''); setSplit(''); };
  const areaLabel = (a: string) => (a === corp ? tr('企业') : { 東: tr('东馆'), 西: tr('西馆'), 南: tr('南馆') }[a] ?? a);
  return (
    <Modal title={tr('选择摊位编号')} onClose={onClose} footer={<button type="button" className="btn primary wide" disabled={!desk} onClick={() => onDone(desk!.key + split)}>{action}</button>}>
      <div className="picker">
        <Segmented label={tr('地区')} value={area} onChange={pickArea} options={areas.map((a) => ({ value: a, label: areaLabel(a) }))} />
        <output className="picker-code" aria-live="polite"><b lang="ja">{isCorp ? corp : area}{block?.name ?? (isCorp ? '' : '＿')}-{no || '＿'}{split}</b>
          <small>{[desk ? `${spaceName(state, desk.space)} · ${desk.level}` : null, reading(block?.name), desk?.blocked ? tr('此处没有摊位') : null, block?.absentDays?.includes(day) ? tr('当天不设摊') : null].filter(Boolean).join(' · ') || (step === 'block' ? tr('先选块，字母下方是罗马字读音') : tr('输入数字'))}</small></output>
        {step === 'block' ? layout(index.pack.blocks.filter((b) => b.area === area)).map((g) => (
          <div key={String(g.kana)} className={`kana${g.kana ? '' : ' latin'}`} role="group" aria-label={g.kana ? tr('假名块') : tr('字母块')}>
            {g.cells.map((b, i) => (b ? <button key={b.name} type="button" className={b.absentDays?.includes(day) ? 'absent' : ''} aria-label={`${b.name} ${romaji(b.name) ?? ''}`.trim()} onClick={() => { setBlock(b); setNo(''); }}><b lang="ja">{b.name}</b>{g.kana ? <small>{romaji(b.name)}</small> : null}</button> : <i key={i} />))}
          </div>
        )) : (
          <>
            {!isCorp ? <button type="button" className="link" onClick={() => { setBlock(null); setNo(''); setSplit(''); }}><Icon name="back" size={16} />{tr('重新选块')}</button> : null}
            <div className="keypad" role="group" aria-label={tr('数字键盘')}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} type="button" disabled={!next.has(d)} onClick={() => setNo(no + d)}>{d}</button>)}
              <span /><button type="button" disabled={!next.has('0')} onClick={() => setNo(no + '0')}>0</button>
              <button type="button" aria-label={tr('退格')} disabled={!no} onClick={() => { setNo(no.slice(0, -1)); setSplit(''); }}><Icon name="erase" size={24} /></button>
            </div>
            {!isCorp ? <Segmented<'' | 'a' | 'b'> label={tr('a / b 半桌')} value={split} onChange={setSplit} options={[{ value: '', label: tr('整桌') }, { value: 'a', label: 'a' }, { value: 'b', label: 'b' }]} /> : null}
          </>
        )}
      </div>
    </Modal>
  );
}
