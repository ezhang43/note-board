import { updateCard } from './board';
import { editItems, findItem, isWontDo } from './checklist';
import type { Board, TodoItem } from './types';

// Time estimates on notes and checklist items, and the day an item was ticked (job saved-estimate-doneon).
// An estimate is whole minutes, from 1 to a day; a ticked day is "YYYY-MM-DD" in local time.

/** The longest estimate: a day, in minutes (the same cap as a brain dump's minutes). */
export const MAX_ESTIMATE = 24 * 60;

/** `v` when it is whole minutes from 1 to MAX_ESTIMATE, else undefined (loaded and imported data is checked with it). */
export function readEstimate(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_ESTIMATE ? v : undefined;
}

/** `v` when it is a real day written "YYYY-MM-DD", else undefined. */
export function readDay(v: unknown): string | undefined {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const [y, m, d] = v.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? v : undefined;
}

/**
 * Whether items in the Checklist panel, `width` px wide with its text at `scale`, have the clock that adds an
 * estimate. Not from 225% up, as on a board, nor when its room would leave an item only a few letters a line.
 */
export function clockFits(width: number, scale: number): boolean {
  return scale < 2.25 && width >= 205 * scale;
}

/** "45m", "1h", "1h 30m". */
export function estimateLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

/**
 * A list's time estimates added up, in minutes (owner request, 2027-01-02): every one entered, sub-items at every level
 * included, ticked or not. It covers the items the list's "3/5" counts (`doneCount`), so never a Won't-do item, what is under
 * one, or a blank item. 0 when none has an estimate: then no total is shown. Worked out when shown, never saved.
 */
export function totalEstimate(items: TodoItem[]): number {
  return items.reduce((sum, it) => {
    if (isWontDo(it)) return sum;
    return sum + (it.done || it.text.trim() ? (it.estimate ?? 0) : 0) + totalEstimate(it.children);
  }, 0);
}

/** That total as shown, "2h 15m", or null while no item has an estimate. */
export function totalLabel(items: TodoItem[]): string | null {
  const minutes = totalEstimate(items);
  return minutes ? estimateLabel(minutes) : null;
}

/**
 * The day an item was ticked, only while it is ticked. Items ticked before days were saved (or by
 * the Habits panel, or imported) have none, and a day left on an open item counts for nothing.
 */
export function tickedOn(item: TodoItem): string | null {
  return item.done ? (readDay(item.doneOn) ?? null) : null;
}

/** `x` with its estimate set to `minutes`, or cleared with null; `x` itself when that changes nothing. */
function estimated<T extends { estimate?: number }>(x: T, minutes: number | null): T {
  if ((x.estimate ?? null) === minutes) return x;
  const { estimate: _old, ...rest } = x;
  return (minutes === null ? rest : { ...rest, estimate: minutes }) as T;
}

/**
 * Sets (or with null clears) the estimate of a note, or of item `itemId` in a checklist. The same
 * board when nothing changes: an unknown card or item, the same estimate, or `minutes` that isn't
 * whole minutes from 1 to MAX_ESTIMATE.
 */
export function setEstimate(board: Board, cardId: string, itemId: string | null, minutes: number | null): Board {
  if (minutes !== null && readEstimate(minutes) === undefined) return board;
  if (itemId === null) return updateCard(board, cardId, (c) => (c.kind === 'note' ? estimated(c, minutes) : c));
  return editItems(board, cardId, (items) => {
    const found = findItem(items, itemId)?.item;
    if (!found || estimated(found, minutes) === found) return null;
    const next = structuredClone(items);
    const at = findItem(next, itemId)!;
    at.list[at.index] = estimated(at.item, minutes);
    return next;
  });
}
