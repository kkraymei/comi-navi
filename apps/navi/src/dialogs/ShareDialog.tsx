import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { tr, encodeBundle, encodeShare, entriesToCsv, type Entry, type ListFile } from '@cmmap/core';
import { getImage } from '../db.ts';
import { infoFiles } from '../info.ts';
import { canShareFile, canShareText, copyText, isNative, saveFile, shareBase, shareFile, shareText } from '../native.ts';
import { set, toast, useApp } from '../store.ts';
import { useVisible } from '../panels/ListPanel.tsx';
import { Icon, Modal, Segmented, Switch } from '../ui.tsx';

/** 二维码在手机上还能稳定扫出的上限（字节） */
const QR_LIMIT = 1300;

function Qr({ text }: { text: string }) {
  const path = useMemo(() => {
    const q = qrcode(0, 'L');
    q.addData(text); q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { d, n: n + 8 };
  }, [text]);
  return <svg className="qr" viewBox={`0 0 ${path.n} ${path.n}`} role="img" aria-label={tr('分享二维码')} shapeRendering="crispEdges"><rect width="100%" height="100%" fill="#fff" /><path d={path.d} fill="#000" /></svg>;
}

export function ShareDialog({ ids, all }: { ids?: string[] | undefined; all?: boolean | undefined }) {
  const s = useApp((x) => x);
  const visible = useVisible();
  const [scope, setScope] = useState<'picked' | 'visible' | 'all'>(ids ? 'picked' : all ? 'all' : 'visible');
  const [notes, setNotes] = useState(false);
  const list: Entry[] = scope === 'all' ? s.entries : scope === 'picked' ? s.entries.filter((e) => ids?.includes(e.id)) : visible;
  const stamp = new Date().toISOString();
  const file = (entries: Entry[]): ListFile => ({ format: 'cmmap.list', schema: 1, eventId: s.event!.id, exportedAt: stamp, entries });
  const url = useMemo(() => (list.length ? `${shareBase()}#s=${encodeShare(file(list), { notes })}` : ''), [list, notes]);
  const base = `cmmap-${s.event!.id}-${new Date().toLocaleDateString('sv')}`;
  const copy = () => copyText(url).then((ok) => toast(ok ? tr('链接已复制') : tr('无法访问剪贴板，请改用「发送」或二维码')));
  const keep = async (data: Uint8Array | string, name: string, type: string): Promise<void> => { if (await saveFile(data, name, type) && isNative) toast(tr('已保存')); };
  const save = async (send: boolean): Promise<void> => {
    const images = new Map<string, { type: string; data: Uint8Array }>();
    for (const id of new Set(list.flatMap((e) => e.images))) { const r = await getImage(id); if (r) images.set(id, { type: r.blob.type, data: new Uint8Array(await r.blob.arrayBuffer()) }); }
    const zip = encodeBundle({ list: file(list), images, info: infoFiles(s, scope === 'all' ? undefined : list) }), name = `${base}.cmmap.zip`;
    if (send) await shareFile(zip, name, 'application/zip');
    else await keep(zip, name, 'application/zip');
  };
  return (
    <Modal title={tr('导出与分享')} onClose={() => set({ dialog: null })}>
      <div className="form">
        {!ids && visible.length === s.entries.length ? null : <Segmented label={tr('范围')} value={scope} onChange={setScope} options={[...(ids ? [{ value: 'picked' as const, label: tr('选中的 {0} 条', [ids.length]) }] : []), { value: 'visible' as const, label: tr('当前筛选 {0} 条', [visible.length]) }, { value: 'all' as const, label: tr('全部 {0} 条', [s.entries.length]) }]} />}
        {!list.length && s.info.datasets.size ? <p className="hint">{tr('活动资料可以在「清单 → 资料」里单独导出。')}</p> : null}
        {!list.length ? <p className="hint">{tr('没有可导出的条目。')}</p> : (
          <>
            <section><h2>{tr('链接')}</h2>
              <p className="hint">{tr('清单内容直接写在链接里，不经过任何服务器。包含编号、名称、优先级、商品、预算、标签和链接，不含图片和访问状态。')}</p>
              {list.some((e) => e.ref) ? <p className="warn">{tr('有 {0} 条带活动时段。链接里放不下时段与出演者，对方只会看到地点和名称；要完整分享请用下面的文件。', [list.filter((e) => e.ref).length])}</p> : null}
              {isNative ? <p className="hint">{tr('对方打开链接后没有反应时，把整段链接粘贴到「批量导入」即可。')}</p> : null}
              <Switch label={tr('同时包含备注')} checked={notes} onChange={setNotes} />
              {url.length <= QR_LIMIT ? <Qr text={url} /> : <p className="hint">{tr('条目较多，二维码放不下，请用链接或文件分享。')}</p>}
              <div className="row"><button type="button" className="btn primary" onClick={() => void copy()}><Icon name="copy" size={18} />{tr('复制链接')}</button>
                {canShareText ? <button type="button" className="btn" onClick={() => void shareText(tr('CMMap 清单'), url)}><Icon name="share" size={18} />{tr('发送')}</button> : null}</div>
            </section>
            <section><h2>{tr('文件')}</h2>
              <p className="hint">{tr('完整备份，包含图片、备注、访问状态和用到的活动资料，可在另一台设备上导入。')}</p>
              <div className="row"><button type="button" className="btn" onClick={() => void save(false).catch(() => toast(tr('文件没有保存成功')))}><Icon name="import" size={18} />{tr('保存清单文件')}</button>
                {canShareFile ? <button type="button" className="btn" onClick={() => void save(true).catch(() => toast(tr('文件没有发送成功')))}><Icon name="share" size={18} />{tr('发送文件')}</button> : null}
                <button type="button" className="btn" onClick={() => void keep(entriesToCsv(list, s.event!), `${base}.csv`, 'text/csv;charset=utf-8').catch(() => toast(tr('文件没有保存成功')))}>{tr('导出 CSV')}</button></div>
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
