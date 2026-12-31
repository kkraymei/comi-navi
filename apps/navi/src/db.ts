import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Entry, EventPackage, InfoBatch, InfoStore, VenuePackage } from '@cmmap/core';
import type { MapProject } from '@cmmap/mapkit';

export interface ImageRecord { id: string; blob: Blob; width: number; height: number; createdAt: number }
export interface PackRecord { key: string; type: 'venue' | 'event' | 'recipe'; id: string; version: string; data: VenuePackage | EventPackage | MapProject; addedAt: number; /** pdf = 在本机由官方 PDF 生成 */ from?: 'file' | 'repo' | 'pdf' }

interface Schema extends DBSchema {
  entries: { key: string; value: Entry; indexes: { event: string } };
  images: { key: string; value: ImageRecord };
  packs: { key: string; value: PackRecord };
  kv: { key: string; value: unknown };
}

let opening: Promise<IDBPDatabase<Schema>> | null = null;
/** 库名沿用更名前的 cominavi：改了就等于丢掉所有人的清单。用户数据与导入的数据包分表存放：更新或删除数据包不会影响清单 */
const db = () => (opening ??= openDB<Schema>('cominavi', 1, {
  upgrade(d) {
    d.createObjectStore('entries', { keyPath: 'id' }).createIndex('event', 'eventId');
    d.createObjectStore('images', { keyPath: 'id' });
    d.createObjectStore('packs', { keyPath: 'key' });
    d.createObjectStore('kv');
  },
  blocking: (_c, _b, e) => (e.target as IDBDatabase).close(),
}));

export const listEntries = async (eventId: string): Promise<Entry[]> => (await db()).getAllFromIndex('entries', 'event', eventId);
export async function putEntries(list: readonly Entry[]): Promise<void> {
  const tx = (await db()).transaction('entries', 'readwrite');
  await Promise.all([...list.map((e) => tx.store.put(e)), tx.done]);
}
export async function removeEntries(ids: readonly string[]): Promise<void> {
  const tx = (await db()).transaction('entries', 'readwrite');
  await Promise.all([...ids.map((i) => tx.store.delete(i)), tx.done]);
}

export const getImage = async (id: string): Promise<ImageRecord | undefined> => (await db()).get('images', id);
export const putImage = async (r: ImageRecord): Promise<void> => { await (await db()).put('images', r); };
/** 清掉没有任何条目引用的图片 */
export async function pruneImages(graceMs = 24 * 3600_000): Promise<number> {
  const d = await db();
  const used = new Set((await d.getAll('entries')).flatMap((e) => e.images));
  let n = 0;
  for (const id of await d.getAllKeys('images')) {
    if (used.has(id)) continue;
    const r = await d.get('images', id);
    if (r && Date.now() - r.createdAt > graceMs) { await d.delete('images', id); n++; }
  }
  return n;
}

export const listPacks = async (): Promise<PackRecord[]> => (await db()).getAll('packs');
export const putPack = async (r: PackRecord): Promise<void> => { await (await db()).put('packs', r); };
export const removePack = async (key: string): Promise<void> => (await db()).delete('packs', key);

export const getKv = async <T>(key: string): Promise<T | undefined> => (await (await db()).get('kv', key)) as T | undefined;
/** 资料与导入记录一起写，中途失败两者都不变 */
export async function putInfo(eventId: string, info: InfoStore, log: InfoBatch[]): Promise<void> {
  const tx = (await db()).transaction('kv', 'readwrite');
  await Promise.all([tx.store.put(info, `info:${eventId}`), tx.store.put(log, `infoLog:${eventId}`), tx.done]);
}
export const setKv = async (key: string, value: unknown): Promise<void> => { await (await db()).put('kv', value, key); };
