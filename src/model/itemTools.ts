import { findItem, freshCopies, isWontDo } from './checklist';
import type { MakeId } from './cards';
import type { TodoItem } from './types';

// Sorting a checklist and copying items to the Main checklist (idea #29).
// Every function returns new data and never changes what it is given.

export type SortOrder = 'az' | 'doneLast';

const isBlank = (it: TodoItem) => it.text.trim() === '';
const compare: Record<SortOrder, (a: TodoItem, b: TodoItem) => number> = {
  az: (a, b) => Number(isBlank(a)) - Number(isBlank(b)) || a.text.trim().localeCompare(b.text.trim(), undefined, { numeric: true, sensitivity: 'base' }),
  doneLast: (a, b) => Number(a.done || isWontDo(a)) - Number(b.done || isWontDo(b)),
};

/**
 * The list with the level `id` is on sorted once: that item and its siblings, each keeping its sub-items
 * (which are not sorted). Null when the item isn't there or the order wouldn't change.
 */
export function sortLevel(items: TodoItem[], id: string, order: SortOrder): TodoItem[] | null {
  const next = structuredClone(items);
  const loc = findItem(next, id);
  if (!loc) return null;
  const sorted = [...loc.list].sort(compare[order]);
  if (sorted.every((it, i) => it === loc.list[i])) return null;
  loc.list.splice(0, loc.list.length, ...sorted);
  return next;
}

/** The list with a copy of `item` (and its sub-items), with new ids, at its end, in place of a lone blank item. */
export function copyOntoList(list: TodoItem[], item: TodoItem, makeId?: MakeId): TodoItem[] {
  const [only] = list;
  const blank = list.length === 1 && isBlank(only) && !only.done && !only.wontDo && !only.note && only.estimate === undefined && !only.children.length;
  return [...(blank ? [] : list), ...freshCopies([item], makeId)];
}
