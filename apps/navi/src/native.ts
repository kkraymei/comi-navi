/**
 * Android 安装包与网页版的差异都收在这里。
 * WebView 不支持 <a download> 与系统分享，改走 Capacitor 插件；插件按需载入，网页版不会下载它们。
 */
interface CapacitorGlobal { isNativePlatform?(): boolean }
export const isNative = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor?.isNativePlatform?.() === true;

/** 分享链接的网址。安装包没有自己的网址：构建时可指定网页版地址，否则使用应用自己的协议。 */
export const shareBase = (): string => (isNative ? __WEB_URL__ || 'cmmap://list' : `${location.origin}${location.pathname}`);

export const canShareText = isNative || 'share' in navigator;
export async function shareText(title: string, url: string): Promise<void> {
  if (isNative) { const { Share } = await import('@capacitor/share'); await Share.share({ title, text: url }).catch(() => undefined); return; }
  await navigator.share({ title, url }).catch(() => undefined);
}

/** 部分 WebView 拒绝剪贴板接口，退回到选中文本再复制。临时文本框放进最上层弹窗，否则拿不到焦点 */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 继续用旧方法 */ }
  const box = document.createElement('textarea');
  box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;opacity:0';
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  return ok;
}

function base64(data: Uint8Array): string {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
interface OwnPlugins {
  SaveFile: { save(o: { name: string; type: string }): Promise<{ saved: boolean }> };
  WindowTheme: { apply(o: { dark: boolean }): Promise<void> };
}
const own: { [K in keyof OwnPlugins]?: OwnPlugins[K] } = {};
/** 本应用自带的原生插件。包一层对象返回：插件代理会被 await 误当成 Promise */
async function plugin<K extends keyof OwnPlugins>(name: K): Promise<{ api: OwnPlugins[K] }> {
  const { registerPlugin } = await import('@capacitor/core');
  return { api: (own[name] ??= registerPlugin<OwnPlugins[K]>(name) as never) as OwnPlugins[K] };
}

/** 写入应用缓存，返回可供其它应用读取的地址 */
async function toCache(data: Uint8Array, name: string): Promise<string> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  return (await Filesystem.writeFile({ path: name, data: base64(data), directory: Directory.Cache })).uri;
}

/** 网页版直接下载；安装包打开系统的「保存到…」对话框。用户取消时返回 false */
export async function saveFile(data: Uint8Array | string, name: string, type: string): Promise<boolean> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  if (isNative) {
    await toCache(bytes, name);
    return (await (await plugin('SaveFile')).api.save({ name, type: type.split(';')[0]! })).saved;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return true;
}

export const canShareFile = isNative || 'canShare' in navigator;
/** 交给系统分享面板；浏览器不支持分享这类文件时改为下载 */
export async function shareFile(data: Uint8Array, name: string, type: string): Promise<void> {
  if (isNative) {
    const uri = await toCache(data, name), { Share } = await import('@capacitor/share');
    await Share.share({ title: name, files: [uri] }).catch(() => undefined);
    return;
  }
  const f = new File([data as BlobPart], name, { type });
  if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }).catch(() => undefined);
  else await saveFile(data, name, type);
}

/** 安装包的状态栏、导航栏与 App 内的配色保持一致 */
export async function syncBars(dark: boolean): Promise<void> {
  if (!isNative) return;
  const { SystemBars, SystemBarsStyle } = await import('@capacitor/core');
  await SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
  await (await plugin('WindowTheme')).api.apply({ dark }).catch(() => undefined);
}

/** 系统返回键与分享链接；onBack 返回 false 表示已经在最外层，应退到后台 */
export async function initNative(o: { onBack: () => boolean; onUrl: (url: string) => void }): Promise<void> {
  if (!isNative) return;
  const { App } = await import('@capacitor/app');
  await App.addListener('backButton', () => { if (!o.onBack()) void App.minimizeApp(); });
  await App.addListener('appUrlOpen', (e) => o.onUrl(e.url));
  // 由链接冷启动时不会触发上面的事件
  const launch = await App.getLaunchUrl();
  if (launch?.url) o.onUrl(launch.url);
}
