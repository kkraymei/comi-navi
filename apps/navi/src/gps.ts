import { tr, judgeGps } from '@cmmap/core';
import { isNative } from './native.ts';
import { relocate } from './plan.ts';
import { get, set, toast } from './store.ts';

let watch: number | null = null;
let told = '';
export function stopGps(): void { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; told = ''; set({ gps: 'off' }); }

/** 室外 GPS：落在馆内或误差过大时不动用户位置，只提示改用摊位编号校准 */
export function startGps(): void {
  if (!('geolocation' in navigator)) { toast(tr('这台设备不支持定位')); return; }
  if (!isSecureContext) { toast(tr('定位需要 HTTPS 环境')); return; }
  if (watch != null) return;
  set({ gps: 'waiting' });
  watch = navigator.geolocation.watchPosition((p) => {
    const s = get();
    if (!s.venue || !s.geo) return;
    const v = judgeGps([p.coords.longitude, p.coords.latitude], p.coords.accuracy, s.venue, s.geo, s.venue.levels[0]!.id);
    set({ gps: 'on' });
    if (v.usable) { told = ''; relocate({ ...v.position, label: 'GPS 位置' }); return; }
    if (told === v.reason) return;
    told = v.reason;
    if (v.reason === 'indoor') toast(tr('GPS 显示你在{0}附近，室内精度不足，请用摊位编号校准', [v.space ?? tr('馆')]), { label: tr('校准'), run: () => set({ dialog: { type: 'locate' } }) });
    else if (v.reason === 'inaccurate') toast(tr('GPS 误差约 {0} 米，等待信号改善', [Math.round(v.accuracy)]));
    else { toast(tr('你不在场馆范围内，定位已停止')); stopGps(); }
  }, (e) => {
    toast(e.code === e.PERMISSION_DENIED ? isNative ? tr('定位权限被拒绝，可在系统的应用设置中开启') : tr('定位权限被拒绝，可在浏览器设置中开启') : tr('暂时无法取得 GPS 信号'));
    if (e.code === e.PERMISSION_DENIED) stopGps();
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 });
}
