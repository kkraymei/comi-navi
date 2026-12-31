import type { EventIndex } from './pack.ts';
import type { Entry, Priority, VisitStatus } from './types.ts';

export const PRIORITY_LABEL: Record<Priority, string> = { 1: '必去', 2: '想去', 3: '顺路', 4: '备选' };
export const STATUS_LABEL: Record<VisitStatus, string> = { todo: '未访问', visited: '已到访', bought: '已购入', soldout: '已售罄', skipped: '已跳过' };

export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createEntry(eventId: string, patch: Partial<Entry> = {}, now = Date.now()): Entry {
  return {
    id: newId(), eventId, day: null, code: null, name: '', links: [], items: [], images: [], priority: 2, status: 'todo', tags: [],
    createdAt: now, updatedAt: now, ...patch,
  };
}

/** 预算：手填优先，否则按商品单价 × 数量合计 */
export function plannedCost(e: Entry): number {
  if (e.budget != null) return e.budget;
  return e.items.reduce((s, i) => s + (i.price ?? 0) * i.qty, 0);
}
/** 已花费：标记为已购的商品；整摊标记已购且没有逐项勾选时按预算计 */
export function spentCost(e: Entry): number {
  const bought = e.items.filter((i) => i.status === 'bought').reduce((s, i) => s + (i.price ?? 0) * i.qty, 0);
  return bought || (e.status === 'bought' ? plannedCost(e) : 0);
}

export const isOpenStatus = (s: VisitStatus): boolean => s === 'todo';

export interface EntryFilter {
  text: string;
  days: number[];
  /** 馆 id；'custom' 表示自定义标记 */
  spaces: string[];
  priorities: Priority[];
  statuses: VisitStatus[];
  tags: string[];
  budgetMin: number | null;
  budgetMax: number | null;
  onlyDeadline: boolean;
  onlyWithImages: boolean;
}

export const emptyFilter = (): EntryFilter => ({
  text: '', days: [], spaces: [], priorities: [], statuses: [], tags: [], budgetMin: null, budgetMax: null, onlyDeadline: false, onlyWithImages: false,
});

export function countActive(f: EntryFilter): number {
  return [f.spaces.length, f.priorities.length, f.statuses.length, f.tags.length, f.budgetMin != null || f.budgetMax != null, f.onlyDeadline, f.onlyWithImages].filter(Boolean).length;
}

export function filterEntries(list: readonly Entry[], f: EntryFilter, index: EventIndex | null): Entry[] {
  const words = f.text.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((e) => {
    // 未指定日期的条目在任何一天都显示
    if (f.days.length && e.day != null && !f.days.includes(e.day)) return false;
    if (f.priorities.length && !f.priorities.includes(e.priority)) return false;
    if (f.statuses.length && !f.statuses.includes(e.status)) return false;
    if (f.tags.length && !f.tags.every((t) => e.tags.includes(t))) return false;
    if (f.onlyDeadline && !e.deadline) return false;
    if (f.onlyWithImages && !e.images.length) return false;
    if (f.budgetMin != null || f.budgetMax != null) {
      const c = plannedCost(e);
      if (f.budgetMin != null && c < f.budgetMin) return false;
      if (f.budgetMax != null && c > f.budgetMax) return false;
    }
    if (f.spaces.length) {
      const sp = e.code ? index?.get(e.code)?.booth.space : 'custom';
      if (!sp || !f.spaces.includes(sp)) return false;
    }
    if (words.length) {
      const hay = [e.code, e.name, e.author, e.note, ...e.tags, ...e.items.map((i) => i.name)].filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export type EntrySort = 'priority' | 'code' | 'deadline' | 'updated';

export function sortEntries(list: readonly Entry[], by: EntrySort): Entry[] {
  const code = (e: Entry) => e.code ?? '\uffff';
  const cmp: Record<EntrySort, (a: Entry, b: Entry) => number> = {
    priority: (a, b) => a.priority - b.priority || code(a).localeCompare(code(b), 'ja'),
    code: (a, b) => code(a).localeCompare(code(b), 'ja'),
    deadline: (a, b) => (a.deadline ?? '99').localeCompare(b.deadline ?? '99') || a.priority - b.priority,
    updated: (a, b) => b.updatedAt - a.updatedAt,
  };
  return [...list].sort(cmp[by]);
}
