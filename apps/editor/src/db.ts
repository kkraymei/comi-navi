import { openDB, type DBSchema } from 'idb';
import type { MapProject } from '@cmmap/mapkit';

interface Schema extends DBSchema {
  projects: { key: string; value: { id: string; name: string; savedAt: number; project: MapProject } };
  /** 官方 PDF 只留在本机，便于下次直接打开；不会写进工程文件或数据包 */
  files: { key: string; value: { sha256: string; name: string; data: ArrayBuffer; savedAt: number } };
}
// 库名沿用更名前的 cominavi-editor，已有的工程与 PDF 才不会丢
const db = openDB<Schema>('cominavi-editor', 1, { upgrade(d) { d.createObjectStore('projects', { keyPath: 'id' }); d.createObjectStore('files', { keyPath: 'sha256' }); } });

export const saveProject = async (project: MapProject): Promise<void> => { await (await db).put('projects', { id: project.event.id, name: project.event.name.ja, savedAt: Date.now(), project }); };
export const listProjects = async () => (await (await db).getAll('projects')).sort((a, b) => b.savedAt - a.savedAt);
export const removeProject = async (id: string): Promise<void> => { await (await db).delete('projects', id); };
export const saveFile = async (sha256: string, name: string, data: ArrayBuffer): Promise<void> => { await (await db).put('files', { sha256, name, data, savedAt: Date.now() }); };
export const getFile = async (sha256: string) => (await db).get('files', sha256);
