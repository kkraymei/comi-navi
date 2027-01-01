import { tr } from '@cmmap/core';
import type { EventDay, EventPackage } from '@cmmap/core';

/** 展会当地时间：日期与当天秒数。测试时可用 __CMMAP_NOW__ 固定。 */
export function eventNow(tz: string): { date: string; sec: number } {
  const now = (globalThis as { __CMMAP_NOW__?: number }).__CMMAP_NOW__ ?? Date.now();
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, sec: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) };
}
export const toSec = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3, 5)) * 60;
export const toHHMM = (sec: number): string => { const m = Math.floor(sec / 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

export function todayDay(e: EventPackage): EventDay | null {
  const { date } = eventNow(e.timezone);
  return e.days.find((d) => d.date === date) ?? null;
}
/** 开放时间；官方没有公布时为 null */
export const dayHours = (d: EventDay, corporate = false): [string, string] | null => (corporate ? d.hours?.corporate : undefined) ?? d.hours?.circle ?? null;
/** 会期进行中就用当前时间，否则用开场时间（没有公布时按 10:00） */
export function defaultDepart(e: EventPackage, day: number): { sec: number; live: boolean } {
  const d = e.days.find((x) => x.id === day)!, now = eventNow(e.timezone);
  const open = toSec(dayHours(d)?.[0] ?? '10:00'), close = toSec(dayHours(d, true)?.[1] ?? '24:00');
  if (now.date === d.date && now.sec >= open - 3 * 3600 && now.sec < close) return { sec: Math.max(now.sec, 0), live: true };
  return { sec: open, live: false };
}
export const fmtMin = (sec: number): string => (sec < 60 ? tr('不到 1 分') : sec < 5400 ? tr('{0} 分', [Math.round(sec / 60)]) : tr('{0} 小时 {1} 分', [Math.floor(sec / 3600), Math.round((sec % 3600) / 60)]));
export const fmtMeters = (m: number): string => (m < 1000 ? tr('{0} 米', [Math.round(m / 5) * 5 || Math.round(m)]) : tr('{0} 公里', [(m / 1000).toFixed(1)]));
/** 日元与人民币都写作 ¥ */
export const yen = (n: number): string => `¥${n.toLocaleString('ja-JP')}`;
