import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import './en.ts';
import { Root } from './App.tsx';
import { findShareCode, openShareCode } from './dialogs/ImportDialog.tsx';
import { pruneImages } from './db.ts';
import { restoreSession } from './plan.ts';
import { initNative, isNative } from './native.ts';
import { boot, get, set } from './store.ts';
import { closeTopModal } from './ui.tsx';
import { autoCheck, setServiceWorker } from './update.ts';

createRoot(document.getElementById('root')!).render(<Root />);

/** 分享链接的内容在 # 之后，不会发给服务器；读完即从地址栏移除 */
function takeShare(): void {
  const code = findShareCode(location.hash);
  if (!code) return;
  history.replaceState(null, '', location.pathname + location.search);
  openShareCode(code);
}

void boot().then(async () => {
  if (get().phase !== 'ready') return;
  await restoreSession().catch(console.warn);
  takeShare();
  setTimeout(() => {
    void autoCheck().catch(console.warn);
    // 取消编辑或删除条目后留下的图片，一天后清掉（期间仍可撤销）
    void pruneImages().catch(console.warn);
  }, 5000);
});
addEventListener('hashchange', takeShare);

/** 安卓返回键：依次关闭最上层的东西，最后才退到后台 */
function back(): boolean {
  const s = get();
  if (closeTopModal()) return true;
  if (s.picking) set({ picking: null });
  else if (s.selection) set({ selection: null });
  else if (s.tab !== 'map') set({ tab: 'map' });
  else return false;
  return true;
}
void initNative({ onBack: back, onUrl: (url) => { const code = findShareCode(url); if (code) openShareCode(code); } });

// 安装包自带全部文件，不需要离线缓存
if (isNative) set({ offlineReady: true });
else if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js').then((reg) => {
    const offer = (w: ServiceWorker) => set({ updateReady: () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); w.postMessage('skip-waiting'); } });
    setServiceWorker(reg);
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    void navigator.serviceWorker.ready.then(() => set({ offlineReady: true }));
  }).catch((e) => console.warn('离线缓存未启用', e));
}
