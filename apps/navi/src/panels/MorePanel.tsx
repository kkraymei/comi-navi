import { useEffect, useRef, useState } from 'react';
import { localName, packName, tn, tr, type VenuePackage } from '@cmmap/core';
import { LEGAL, LEGAL_LANGS } from '../legal.ts';
import { pruneImages, removePack } from '../db.ts';
import { isNative } from '../native.ts';
import { eventChoices, importPack, isPending, type PackInfo } from '../packs.ts';
import { onRoutingChanged } from '../plan.ts';
import { get, hallOnly, openEvent, refreshPacks, saveSettings, set, setBlocks, toast, useApp } from '../store.ts';
import { APP_VERSION, checkUpdate, installPack, REPO } from '../update.ts';
import { Confirm } from '../Menu.tsx';
import { Field, Group, Icon, IconButton, Modal, Segmented, Switch } from '../ui.tsx';
import { Conditions } from './PlanPanel.tsx';

/** 已安装的地图数据包：查看版本、导入、移除自己装的 */
export function PacksDialog() {
  const s = useApp((x) => x), e = s.event!;
  const file = useRef<HTMLInputElement>(null);
  const [ask, setAsk] = useState<PackInfo | null>(null);
  const onPack = async (f: File | undefined) => {
    if (!f) return;
    const venues = (await Promise.all(get().packs.filter((p) => p.type === 'venue').map((p) => p.load()))) as VenuePackage[];
    const r = await importPack(await f.text(), venues);
    if (!r.ok) { toast(tr('数据包无法导入：{0}', [r.issues.find((i) => i.level === 'error')!.message])); return; }
    await refreshPacks();
    if (r.type === 'recipe') { set({ dialog: { type: 'build', id: r.id! } }); return; }
    if (r.type === 'event') await openEvent(r.id!).catch((err: Error) => toast(err.message)); else await openEvent(get().event!.id).catch((err: Error) => toast(err.message));
    const used = get().packs.find((p) => p.type === r.type && p.id === r.id)!.version;
    toast(used === r.version ? tr('已导入 {0} {1}', [r.id, r.version]) : tr('已有更新的版本 {0}，继续使用它', [used]));
  };
  const ORIGIN = { builtin: null, imported: tr('自行导入'), repo: tr('联网更新'), pdf: tr('由 PDF 在本机生成') };
  const remove = async (key: string) => {
    await removePack(key); await refreshPacks();
    const left = eventChoices(get().packs);
    await openEvent((left.find((x) => x.id === e.id) ?? left[0]!).id);
    toast(tr('已移除，清单不受影响'));
  };
  const list = (type: PackInfo['type'], title: string) => {
    const l = s.packs.filter((p) => p.type === type);
    return l.length ? <Group title={title}><ul className="plain packs">{l.map((p) => <li key={p.id}><span className="grow">{packName(p)}<small>{[tr('版本 {0}', [p.version]), ORIGIN[p.origin]].filter(Boolean).join(' · ')}</small></span>
      {p.origin !== 'builtin' ? <IconButton icon="trash" label={tr('移除 {0}', [packName(p)])} onClick={() => setAsk(p)} /> : null}</li>)}</ul></Group> : null;
  };
  return (
    <Modal title={tr('地图数据包')} onClose={() => set({ dialog: null })}>
      <div className="form">
        <Group note={tr('支持 CMMap 导出的场馆、展会与布局规则文件（JSON）。')}><button type="button" className="cell action" onClick={() => file.current?.click()}>{tr('导入地图数据包')}</button></Group>
        <input ref={file} type="file" hidden accept=".json,application/json" onChange={(x) => { void onPack(x.target.files?.[0]); x.target.value = ''; }} />
        {list('event', tr('展会'))}{list('recipe', tr('布局规则'))}{list('venue', tr('场馆'))}
      </div>
      {ask ? <Confirm title={tr('移除「{0}」？', [packName(ask)])} message={tr('清单不受影响。之后要用这份地图，需要重新导入、下载或生成。')} action={tr('移除')} onDone={(yes) => { setAsk(null); if (yes) void remove(`${ask.type}:${ask.id}`).catch((err: Error) => toast(err.message)); }} /> : null}
    </Modal>
  );
}

export function MorePanel() {
  const s = useApp((x) => x), e = s.event!, v = s.venue!;
  const [usage, setUsage] = useState<string>('');
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    void navigator.storage?.estimate?.().then((x) => setUsage(`${((x.usage ?? 0) / 1048576).toFixed(1)} MB`));
    void navigator.storage?.persisted?.().then(setPersisted);
  }, [s.entries.length]);
  const events = eventChoices(s.packs);
  return (
    <div className="panel more">
      <header className="panel-head"><h1>{tr('更多')}</h1></header>

      <Group title={tr('展会地图')}>
        {events.length > 1 ? <Field label={tr('当前展会')}><select value={e.id} onChange={(x) => void openEvent(x.target.value).catch((err: Error) => toast(err.message))}>{events.map((p) => <option key={p.id} value={p.id}>{packName(p)}{p.type === 'recipe' ? tr('（未生成地图）') : ''}</option>)}</select></Field> : <p className="cell"><b>{localName(e.name)}</b></p>}
        <button type="button" className="cell action" onClick={() => set({ dialog: { type: 'build', ...(e.sample ? {} : { id: e.id }) } })}>{tr('从官方 PDF 生成地图')}</button>
        <button type="button" className="cell nav" onClick={() => set({ dialog: { type: 'packs' } })}><span className="grow">{tr('地图数据包')}</span><small>{tr('{0} 个', [s.packs.length])}</small><Icon name="chevron" size={16} /></button>
      </Group>

      <Group title={tr('路线')}>
        <Field label={tr('步行速度')}><Segmented label={tr('步行速度')} value={s.settings.pace} onChange={(pace) => { saveSettings({ pace }); void onRoutingChanged(); }} options={[{ value: 0.8, label: tr('慢') }, { value: 1, label: tr('普通') }, { value: 1.25, label: tr('快') }]} /></Field>
        <Conditions />
        <Switch label={tr('自动重新规划')} note={tr('偏离路线、进度落后或通行条件变化时调整后续顺序')} checked={s.settings.autoReplan} onChange={(autoReplan) => saveSettings({ autoReplan })} />
        <Switch label={tr('导航时保持屏幕常亮')} checked={s.settings.keepAwake} onChange={(keepAwake) => saveSettings({ keepAwake })} />
        {s.blocks.length ? <div className="cell row"><span className="grow">{tr('已标记 {0} 处不通', [s.blocks.length])}</span><button type="button" className="btn" onClick={() => { const old = s.blocks; setBlocks([]); void onRoutingChanged(); toast(tr('已清除不通标记'), { label: tr('撤销'), run: () => { setBlocks([...old, ...get().blocks]); void onRoutingChanged(); } }); }}>{tr('全部清除')}</button></div> : null}
      </Group>

      <Group title={tr('显示')}>
        <Field label={tr('语言 / Language')}><Segmented label={tr('语言 / Language')} value={s.settings.lang} onChange={(lang) => saveSettings({ lang })} options={[{ value: 'auto', label: tr('自动') }, { value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]} /></Field>
        <Field label={tr('配色')}><Segmented label={tr('配色')} value={s.settings.theme} onChange={(theme) => saveSettings({ theme })} options={[{ value: 'auto', label: tr('跟随系统') }, { value: 'light', label: tr('浅色') }, { value: 'dark', label: tr('深色') }]} /></Field>
        <Switch label={tr('在地图上显示活动资料')} note={tr('Coser、舞台、派发等，只在平面图里显示')} checked={s.settings.infoPins} onChange={(infoPins) => saveSettings({ infoPins })} />
      </Group>

      <Group title={tr('数据')} note={[usage ? tr('清单与图片只保存在这台设备上，已用 {0}。', [usage]) : tr('清单与图片只保存在这台设备上。'), s.offlineReady ? tr('应用与地图已缓存，断网可用。') : null].filter(Boolean).join(' ')}>
        {persisted === false && !isNative ? <button type="button" className="cell action" onClick={() => void navigator.storage.persist().then((ok) => { setPersisted(ok); toast(ok ? tr('浏览器不会自动清理这些数据') : tr('浏览器没有批准，建议添加到主屏幕并定期导出备份')); })}>{tr('防止浏览器自动清理')}</button> : null}
        <button type="button" className="cell action" onClick={() => set({ dialog: { type: 'share', all: true } })}>{tr('导出备份')}</button>
        <button type="button" className="cell action" onClick={() => set({ dialog: { type: 'import' } })}>{tr('导入清单')}</button>
        <button type="button" className="cell action" onClick={() => set({ tab: 'list', listView: 'info' })}>{tr('管理活动资料')}</button>
        <button type="button" className="cell action" onClick={() => void pruneImages(0).then((n) => toast(n ? tr('清理了 {0} 张不再使用的图片', [n]) : tr('没有可清理的图片')))}>{tr('清理图片')}</button>
      </Group>

      <Updates />

      <Group title={tr('说明')} note={v.disclaimer && tn(v.disclaimer)}>
        <button type="button" className="cell nav" onClick={() => set({ dialog: { type: 'about' } })}><span className="grow">{tr('声明、隐私、数据来源与许可')}</span><Icon name="chevron" size={16} /></button>
      </Group>
    </div>
  );
}

function Updates() {
  const u = useApp((x) => x.update), auto = useApp((x) => x.settings.autoUpdate), ready = useApp((x) => x.updateReady);
  const r = u.release;
  return (
    <Group title={tr('版本与更新')}>
      <div className="cell row"><span className="grow">CMMap {APP_VERSION}{' '}{u.status === 'done' && !r && !u.packs?.length && !ready ? <small>{tr('已是最新版本')}</small> : null}{u.status === 'failed' ? <small>{u.message}</small> : null}</span>
        <button type="button" className="btn" disabled={u.status === 'checking'} onClick={() => void checkUpdate()}>{u.status === 'checking' ? tr('正在检查…') : tr('检查更新')}</button></div>
      {r ? <div className="update"><b>{tr('新版本 {0}', [r.version])}</b>
        {r.notes ? <details><summary>{tr('更新内容')}</summary><p className="notes">{r.notes}</p></details> : null}
        {isNative && r.apk ? <a className="btn primary" href={r.apk.url} target="_blank" rel="noreferrer noopener">{tr('下载安装包（{0} MB）', [(r.apk.size / 1048576).toFixed(1)])}</a>
          : ready ? <button type="button" className="btn primary" onClick={ready}>{tr('更新并重新载入')}</button> : <a className="btn" href={r.url} target="_blank" rel="noreferrer noopener">{tr('查看发布页')}</a>}
        <p className="hint">{isNative ? tr('下载完成后打开安装包即可覆盖安装，清单会保留。') : ready ? tr('清单会保留。') : tr('网页版由所在网站更新，刷新后即可使用。')}</p></div> : null}
      {u.packs?.length ? <ul className="plain packs">{u.packs.map((p) => <li key={`${p.type}${p.id}`}><span className="grow">{packName(p)}<small>{p.installed ? `${p.installed} → ${p.version}` : tr('新地图，版本 {0}', [p.version])} · {(p.size / 1024).toFixed(0)} KB</small></span><button type="button" className="btn" disabled={!!u.busy} onClick={() => void installPack(p)}>{u.busy === `${p.type}:${p.id}` ? tr('下载中…') : p.installed ? tr('更新') : tr('下载')}</button></li>)}</ul> : null}
      <Switch label={tr('自动检查更新')} note={tr('联网时每天最多一次，只向 GitHub 查询版本号，不发送清单、位置等任何个人数据')} checked={auto} onChange={(autoUpdate) => saveSettings({ autoUpdate })} />
      <a className="cell nav" href={`https://github.com/${REPO}`} target="_blank" rel="noreferrer noopener"><span className="grow">{tr('项目主页与问题反馈')}</span><Icon name="chevron" size={16} /></a>
    </Group>
  );
}

/** 构建时由打包工具汇总的开源组件许可全文 */
function Licenses() {
  const [text, setText] = useState('');
  return (
    <details onToggle={(e) => { if (e.currentTarget.open && !text) void fetch('./licenses.md').then((r) => (r.ok ? r.text() : Promise.reject())).catch(() => tr('无法读取许可文本，可在项目主页查看。')).then(setText); }}>
      <summary>{tr('开源组件许可')}</summary>
      <pre className="licenses">{text}</pre>
    </details>
  );
}

export function AboutDialog() {
  const s = useApp((x) => x), e = s.event!, v = s.venue!, own = LEGAL[s.lang];
  const TITLES = { unofficial: tr('非官方声明'), accuracy: tr('地图精度'), safety: tr('现场安全'), privacy: tr('隐私'), marks: tr('名称与商标'), contact: tr('权利人联系与内容移除') };
  const issues = `https://github.com/${REPO}/issues`;
  return (
    <Modal title={tr('声明与数据来源')} onClose={() => set({ dialog: null })}>
      <div className="form prose">
        {(Object.keys(TITLES) as (keyof typeof TITLES)[]).map((k) => <section key={k}><h3>{TITLES[k]}</h3><p>{own[k]}</p>{k === 'contact' ? <p><a href={issues} target="_blank" rel="noreferrer noopener">{tr('在项目主页提交')}</a></p> : null}</section>)}
        {LEGAL_LANGS.filter((l) => l.id !== s.lang).map((l) => <details key={l.id} lang={l.tag}><summary>{l.name}</summary>{Object.values(LEGAL[l.id]).map((x, i) => <p key={i}>{x}</p>)}</details>)}
        <h3>{localName(e.name)}</h3>
        <p>{hallOnly(e) ? tr('没有逐个摊位的地图，编号只标到馆。') : isPending(e) ? tr('这场展会还没有地图。') : tr('同人摊位 {0} 桌，企业摊位 {1} 个，地图版本 {2}。', [e.quality?.desks ?? e.desks.no.length, e.corporate.length, e.version])}</p>
        <ul>{e.quality?.notes.map((n) => <li key={n}>{tr(n)}</li>)}</ul>
        <h3>{tr('数据来源')}</h3>
        <ul>{[...e.sources, ...v.sources].map((x, i) => <li key={i}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer noopener">{tn(x.title)}</a> : tn(x.title)}{x.license ? tr('（{0}）', [x.license]) : ''}{x.retrieved ? tr('，{0} 取得', [x.retrieved]) : ''}</li>)}</ul>
        <p>{tr('建筑、道路等底图数据 © OpenStreetMap contributors，依 ODbL 1.0 提供。')} <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener">openstreetmap.org/copyright</a></p>
        <h3>{tr('软件许可')}</h3>
        <p>{tr('CMMap 自己编写的代码与内容以 MIT 许可发布；地图数据、第三方组件与第三方名称不在其内，各依自己的许可。')}</p>
        <Licenses />
        <p>{v.disclaimer && tn(v.disclaimer)}</p>
      </div>
    </Modal>
  );
}
