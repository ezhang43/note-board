import { addCard, deleteCard, updateCard } from './board';
import { createItem, newId, type MakeId } from './cards';
import type { Board, TodoCard, TodoItem } from './types';

// Checklist rules. Every function returns new data and never changes what it is given.
// Items form a tree up to 6 levels deep (depth 0 to 5). A ticked item stays where it is (owner
// request, 2026-10-23, job 200) until Clean up moves it into the board's Completed panel.

/** Deepest level an item can be at (0 = top level), so 6 levels in all. */
export const MAX_DEPTH = 5;

/** A list always has something to type in: an emptied list gets one blank item. */
export function refill(items: TodoItem[], makeId: MakeId = newId): TodoItem[] {
  return items.length ? items : [createItem(makeId('i'))];
}

export interface ItemLocation {
  /** The list the item is in (the card's items, or its parent's children). */
  list: TodoItem[];
  index: number;
  parent: TodoItem | null;
  item: TodoItem;
  depth: number;
}

export function findItem(items: TodoItem[], id: string, parent: TodoItem | null = null, depth = 0): ItemLocation | null {
  for (let i = 0; i < items.length; i++) {
    if (items[i].id === id) return { list: items, index: i, parent, item: items[i], depth };
    const inner = findItem(items[i].children, id, items[i], depth + 1);
    if (inner) return inner;
  }
  return null;
}

/** The item and everything nested under it, top to bottom. */
export function subtreeIds(item: TodoItem): string[] {
  return [item.id, ...item.children.flatMap(subtreeIds)];
}

/** How many levels are nested under an item (0 = none). */
export function subtreeHeight(item: TodoItem): number {
  return item.children.reduce((h, c) => Math.max(h, 1 + subtreeHeight(c)), 0);
}

/** The bottom-most item shown under (or as) this item. */
function lastVisible(item: TodoItem, depth = 0): TodoItem {
  return item.children.length && !isFolded(item, depth) ? lastVisible(item.children[item.children.length - 1], depth + 1) : item;
}

/** Every item, shown or hidden in a fold, top to bottom. */
export function flatIds(items: TodoItem[]): string[] {
  return items.flatMap(subtreeIds);
}

// ---------- folding a parent item's sub-items (owner request, 2026-11-09) ----------

/**
 * Whether an item can fold: a top-level parent (depth 0) can fold with 1 or more direct sub-items
 * (owner decision, 2026-11-23), while a nested parent (depth >= 1) requires 2 or more direct sub-items
 * (owner request, 2026-11-11).
 */
export function canFold(item: TodoItem, depth = 0): boolean {
  return item.children.length >= (depth === 0 ? 1 : 2);
}

/** Whether a list has a top-level parent that can fold, so its arrow needs room left of the rows. */
export function hasFoldable(items: TodoItem[]): boolean {
  return items.some((it) => canFold(it, 0));
}

/**
 * Whether an item's sub-items are hidden: a fold counts only while it can fold at its depth. A fold saved on a
 * nested item with one sub-item (or any item with none) is kept as saved but shows as open, so it is back if a
 * second sub-item comes.
 */
export function isFolded(item: TodoItem, depth = 0): boolean {
  return !!item.folded && canFold(item, depth);
}

/** The items shown, top to bottom: everything under a folded item is left out. */
export function shownIds(items: TodoItem[], depth = 0): string[] {
  return items.flatMap((it) => [it.id, ...(isFolded(it, depth) ? [] : shownIds(it.children, depth + 1))]);
}

/** `ids` plus everything hidden under the folded items among them (what a copy, cut or delete takes), in list order. */
export function withHidden(items: TodoItem[], ids: string[], alone: readonly string[] = []): string[] {
  const given = new Set(ids);
  const skip = new Set(alone); // a word highlight's end items: their hidden sub-items stay
  const out: string[] = [];
  let added = false;
  // One walk down the list: under a given folded item, everything is taken.
  const walk = (list: TodoItem[], taken: boolean, depth: number) => {
    for (const it of list) {
      if (taken || given.has(it.id)) out.push(it.id);
      if (taken && !given.has(it.id)) added = true;
      walk(it.children, taken || (given.has(it.id) && !skip.has(it.id) && isFolded(it, depth)), depth + 1);
    }
  };
  walk(items, false, 0);
  return added ? out : ids;
}

/** Unfolds every item above `id`, so it is in sight (the same list when none is folded). */
export function showItem(items: TodoItem[], id: string): TodoItem[] {
  if (!ancestorsOf(items, id).some((a, depth) => isFolded(a, depth))) return items;
  const next = cloned(items);
  ancestorsOf(next, id).forEach((a, depth) => {
    if (isFolded(a, depth)) delete a.folded; // a saved fold on a nested one-sub-item parent stays
  });
  return next;
}

/** Folds an item that can fold at its depth, or unfolds it (the open state is left out, not saved as false). Null for an item that can't fold. */
export function toggleFold(items: TodoItem[], id: string): TodoItem[] | null {
  const loc = findItem(items, id);
  if (!loc || !canFold(loc.item, loc.depth)) return null;
  const next = cloned(items);
  const it = findItem(next, id)!.item;
  if (it.folded) delete it.folded;
  else it.folded = true;
  return next;
}

/** Without its fold, in place: an item that gets a new sub-item is opened so it is in sight. */
function unfold(item: TodoItem) {
  delete item.folded;
}

/**
 * An item that reaches the top level from a nested spot with fewer than 2 sub-items loses its saved fold: a nested item
 * with one sub-item shows open and keeps a fold as saved (see `isFolded`), but a top-level one can fold with 1, so the
 * old fold would suddenly hide its only sub-item (weekly review 2026-11-29). In place.
 */
function dropUnfoldableFold(item: TodoItem) {
  if (item.children.length < 2) delete item.folded;
}

/** The same items with a fold dropped from every item left with no sub-items; the same array when there is none. */
function dropFoldsIn(items: TodoItem[]): TodoItem[] {
  let changed = false;
  const out = items.map((it) => {
    const children = dropFoldsIn(it.children);
    if (children === it.children && !(it.folded && !it.children.length)) return it;
    changed = true;
    const { folded, ...rest } = { ...it, children };
    return folded && children.length ? { ...rest, folded } : rest;
  });
  return changed ? out : items;
}

/**
 * After any change to the board: a fold left on an item whose last sub-item went (deleted, dragged
 * out, cleaned up) is dropped, so a later sub-item isn't hidden as soon as it is added. Only lists that
 * changed since `before` are looked at; the same board comes back when nothing needs it.
 */
export function dropEmptyFolds(before: Board, board: Board): Board {
  let cards: Board['cards'] | null = null;
  for (const [id, card] of Object.entries(board.cards)) {
    if (card.kind !== 'todo' || before.cards[id] === card) continue;
    const items = dropFoldsIn(card.items);
    if (items !== card.items) (cards ??= { ...board.cards })[id] = { ...card, items };
  }
  return cards ? { ...board, cards } : board;
}

/** Whether an item is marked "Won’t do" (cancelled, mutually exclusive with done). */
export const isWontDo = (item: TodoItem): boolean => item.wontDo === true && !item.done;

/**
 * What Clean up moves: a ticked or Won’t-do item with nothing left open under it. Ticking an item's own box leaves its sub-items as they
 * are, so an open one can be under a ticked one; both then stay in the list (owner request, 2026-12-26: nothing that isn't
 * ticked or won't-do is ever swept away). An open sub-item with no words doesn't count, as in `doneCount`.
 */
export function isFinished(item: TodoItem): boolean {
  const noneOpen = (list: TodoItem[]): boolean => list.every((it) => (it.done || isWontDo(it) || isBlank(it)) && noneOpen(it.children));
  return (item.done || isWontDo(item)) && noneOpen(item.children);
}

/** True if any item, at any level, is ticked or Won’t-do and finished (see `isFinished`): there is something for Clean up to move. */
export function hasTicked(items: TodoItem[]): boolean {
  return items.some((it) => isFinished(it) || hasTicked(it.children));
}

/**
 * "3 of 5 done" (owner request, 2026-11-03): how many of the items, at every level, are ticked, out of all of them.
 * Worked out when shown, never saved. A blank item that is not ticked is left out of both numbers (so the blank item
 * waiting at the end of a list doesn't stop it reading "all done"); a ticked blank one counts, as Clean up moves it
 * like any other ticked item. Won’t-do items (and their subtrees) are excluded from both numbers so cancelling an item
 * never blocks reaching "all done". For one parent's count, pass its `children`.
 */
export function doneCount(items: TodoItem[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const it of items) {
    if (isWontDo(it)) continue;
    if (it.done || it.text.trim() !== '') {
      total++;
      if (it.done) done++;
    }
    const inner = doneCount(it.children);
    done += inner.done;
    total += inner.total;
  }
  return { done, total };
}

/** Items shown from `a` to `b` inclusive (either way round), ticked ones included. */
export function itemRange(items: TodoItem[], a: string, b: string): string[] {
  const order = shownIds(items);
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i === -1 || j === -1) return [];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** The selected items that are not inside another selected item, in the order shown. */
export function rootsOf(items: TodoItem[], ids: string[]): string[] {
  const picked = new Set(ids);
  const covered = new Set<string>();
  for (const id of ids) {
    const loc = findItem(items, id);
    if (loc) loc.item.children.flatMap(subtreeIds).forEach((c) => covered.add(c));
  }
  return flatIds(items).filter((id) => picked.has(id) && !covered.has(id));
}

function cloned(items: TodoItem[]): TodoItem[] {
  return structuredClone(items);
}

/**
 * Enter in an item, like a text editor (owner request). `start`–`end` is the cursor or selection in
 * its text (a selection is removed first). `blank` is the new item to add.
 * - At the start of an item with text: `blank` goes right above it; the cursor stays with the text.
 * - Anywhere else: the text after the cursor moves into `blank` (one space at the split is dropped),
 *   directly below: as the item's first
 *   sub-item when it has sub-items shown (they stay where they are), otherwise right after it (after
 *   the whole group when its sub-items are folded away). A split
 *   ticked item stays ticked in both halves; an empty new item is never ticked.
 * Returns the new items and where the cursor goes (item id and offset).
 */
export function enterItem(
  items: TodoItem[],
  id: string,
  start: number,
  end: number,
  blank: TodoItem,
): { items: TodoItem[]; focus: string; offset: number } | null {
  const next = cloned(items);
  const loc = findItem(next, id);
  if (!loc) return null;
  const text = loc.item.text;
  const after = text.slice(end);
  // The new item looks like the one it came from (text formatting, owner request).
  if (loc.item.style) blank = { ...blank, style: loc.item.style };
  if (start === 0 && after !== '') {
    loc.item.text = after;
    loc.list.splice(loc.index, 0, blank);
    reopenAbove(next, blank); // an open item never sits under a ticked one
    return { items: next, focus: id, offset: 0 };
  }
  let before = text.slice(0, start);
  let rest = after;
  // Splitting at a word gap: the gap's space is dropped, rather than starting the new item with it.
  if (rest.startsWith(' ')) rest = rest.slice(1);
  else if (rest && before.endsWith(' ')) before = before.slice(0, -1);
  loc.item.text = before;
  // A ticked half keeps the day it was ticked; the time estimate stays on the first half only.
  const done = after !== '' && loc.item.done;
  const added: TodoItem = { ...blank, text: rest, done, ...(done && loc.item.doneOn ? { doneOn: loc.item.doneOn } : {}) };
  if (loc.item.children.length && !isFolded(loc.item, loc.depth)) loc.item.children.unshift(added);
  else loc.list.splice(loc.index + 1, 0, added);
  reopenAbove(next, added); // e.g. Enter at the end of the last ticked sub-item: its new blank sibling unticks the parent
  return { items: next, focus: added.id, offset: 0 };
}

/**
 * Tab: nest an item (and its sub-items) under the item above it at the same level.
 * Nothing happens if there is no item above or the result would be more than 6 levels deep.
 */
export function indentItem(items: TodoItem[], id: string): TodoItem[] | null {
  const next = cloned(items);
  return indentIn(next, id) ? next : null;
}

/** Nests the item in place (`items` must be a copy). False if it can't move. */
function indentIn(items: TodoItem[], id: string): boolean {
  const loc = findItem(items, id);
  if (!loc || loc.depth + 1 + subtreeHeight(loc.item) > MAX_DEPTH) return false;
  const above = loc.list[loc.index - 1];
  if (!above) return false;
  loc.list.splice(loc.index, 1);
  above.children.push(loc.item);
  unfold(above); // nested under a folded item: it opens, so the item stays in sight
  reopenAbove(items, loc.item);
  return true;
}

/** Shift+Tab: move an item out one level, to just after the item it was nested under. */
export function outdentItem(items: TodoItem[], id: string): TodoItem[] | null {
  const next = cloned(items);
  return outdentIn(next, id) ? next : null;
}

/** Moves the item out in place (`items` must be a copy). False if it can't move. */
function outdentIn(items: TodoItem[], id: string): boolean {
  const loc = findItem(items, id);
  if (!loc || !loc.parent) return false;
  const parentLoc = findItem(items, loc.parent.id)!;
  loc.list.splice(loc.index, 1);
  parentLoc.list.splice(parentLoc.index + 1, 0, loc.item);
  if (!parentLoc.parent) dropUnfoldableFold(loc.item); // reached the top level
  // Leaving its parent counts as deleting it there (owner request 2026-11-22): a parent whose sub-items are now all ticked ticks again.
  if (!loc.item.done) tickCompleteParents(items, [loc.parent.id]);
  return true;
}

/**
 * Tab with several items selected: every selected item (with its sub-items) moves in one level,
 * each as Tab would move it. One that can't (e.g. the first item of a list, with nothing above it)
 * stays, and the ones after it nest under it. Null if none of them can move.
 * The list is copied once, then changed in place (a copy per item made 1,000 items take seconds).
 */
export function indentItems(items: TodoItem[], ids: string[]): TodoItem[] | null {
  const next = cloned(items);
  let moved = false;
  for (const id of rootsOf(items, ids)) moved = indentIn(next, id) || moved;
  return moved ? next : null;
}

/** Shift+Tab with several items selected: every selected item that can moves out one level. */
export function outdentItems(items: TodoItem[], ids: string[]): TodoItem[] | null {
  const next = cloned(items);
  let moved = false;
  // Bottom one first, so items that end up side by side keep their order.
  for (const id of rootsOf(items, ids).reverse()) moved = outdentIn(next, id) || moved;
  return moved ? next : null;
}

/**
 * Delete at the very end of an item: the item shown below it is pulled up into it. Its text is added
 * to the end of this item's text, and its sub-items move up one level into its place (as when a
 * blank item is deleted). Nothing happens at the end of the list. Returns the new items and where
 * the cursor goes (the join point).
 */
export function mergeNextItem(items: TodoItem[], id: string): { items: TodoItem[]; caret: number } | null {
  const order = shownIds(items);
  const at = order.indexOf(id);
  const nextId = at < 0 ? undefined : order[at + 1];
  if (!nextId) return null;
  const next = cloned(items);
  const cur = findItem(next, id)!.item;
  const below = findItem(next, nextId)!;
  const caret = cur.text.length;
  cur.text += below.item.text;
  // One estimate is kept: the upper item's, or the lower one's when it has none (Enter at an item's start, then Backspace, gives it back).
  if (cur.estimate === undefined && below.item.estimate !== undefined) cur.estimate = below.item.estimate;
  if (below.item.note) cur.note = cur.note ? `${cur.note}\n${below.item.note}` : below.item.note;
  // Preserve ticked only if both were ticked, and Won't do only if both were Won't do (otherwise reopen); never open under a ticked item (job 183).
  const bothWont = isWontDo(cur) && isWontDo(below.item);
  if (bothWont) {
    cur.done = false;
    delete cur.doneOn;
    cur.wontDo = true;
  } else if (!cur.done || !below.item.done) {
    untick(cur);
  }
  if (!below.parent) below.item.children.forEach(dropUnfoldableFold); // promoted to the top level
  below.list.splice(below.index, 1, ...below.item.children);
  for (const it of [cur, ...below.item.children]) reopenAbove(next, it);
  return { items: next, caret };
}

/**
 * Backspace at the very start of an item, the mirror of Delete at the end: the item is joined onto
 * the end of the item shown above it, exactly as Delete at the end of that item would join it (that
 * item keeps its id, level and look; this one's sub-items move up one level into its place; ticked
 * only if both were). Nothing happens on the first item of the list. Returns the new items, the item
 * the cursor goes to (the one above) and where in it (the join point).
 */
export function mergePrevItem(items: TodoItem[], id: string): { items: TodoItem[]; focus: string; caret: number } | null {
  const order = shownIds(items);
  const at = order.indexOf(id);
  const prevId = at > 0 ? order[at - 1] : undefined;
  const result = prevId ? mergeNextItem(items, prevId) : null;
  return result && { ...result, focus: prevId! };
}

const isBlank = (it: TodoItem) => it.text.trim() === '';

/** True if any of these items, or anything nested under them, has text. */
function anyText(items: TodoItem[]): boolean {
  return items.some((it) => !isBlank(it) || anyText(it.children));
}

/**
 * Removes one item from a (cloned) list, in place. Normally its sub-items go with it; but when the
 * item itself is blank and something under it has text, its sub-items are kept and move up one
 * level into its place (owner's rule), unless `keepChildren` is false. Returns the id of the item it
 * was nested in, for `tickCompleteParents`: only when the removed item was open (null for a top-level
 * item, a ticked one or one not found), since only an open item can have been what kept that item open.
 */
function removeItemInPlace(items: TodoItem[], id: string, keepChildren = true): string | null {
  const loc = findItem(items, id);
  if (!loc) return null;
  const promote = keepChildren && isBlank(loc.item) && anyText(loc.item.children);
  if (promote && !loc.parent) loc.item.children.forEach(dropUnfoldableFold); // promoted to the top level
  loc.list.splice(loc.index, 1, ...(promote ? loc.item.children : []));
  return loc.item.done ? null : (loc.parent?.id ?? null);
}

/**
 * After items were removed from a (cloned) list, in place: an item left with sub-items that are all
 * ticked is ticked, and so on upwards, as when the last open sub-item is ticked (owner request,
 * 2026-11-10: a blank sub-item added under a ticked parent unticks it; taking that item away ticks it
 * again). An item left with no sub-items keeps its tick as it is. `parentIds` are the items the
 * removed ones were nested in.
 */
function tickCompleteParents(items: TodoItem[], parentIds: (string | null)[]) {
  for (const id of new Set(parentIds)) {
    if (!id || !findItem(items, id)) continue;
    const chain = [findItem(items, id)!.item, ...ancestorsOf(items, id).reverse()]; // innermost first
    for (const it of chain) {
      if (!(it.children.length && it.children.some((c) => c.done) && it.children.every((c) => c.done || isWontDo(c)))) break;
      if (!it.done) delete it.doneOn; // ticked again by a removal: no day (a day left from before would be stale)
      delete it.wontDo;
      it.done = true;
    }
  }
}

/**
 * Backspace in an empty item deletes it, and the cursor goes to the item shown above it.
 * Its sub-items stay (moving up a level) if any of them has text; otherwise they go too.
 * Never empties the list: a list's last item, or its last open one, can't be deleted this way (the
 * cursor always has an open item to go to). That is judged before the parent is ticked again, so a
 * blank sub-item under the list's only open item can still go.
 */
export function removeEmptyItem(items: TodoItem[], id: string): { items: TodoItem[]; focus: string | null } | null {
  const loc = findItem(items, id);
  if (!loc || loc.item.text !== '') return null;
  const next = cloned(items);
  const parent = removeItemInPlace(next, id);
  if (!next.some((it) => !it.done)) return null;
  tickCompleteParents(next, [parent]);
  return { items: next, focus: focusAfterRemoving(shownIds(items), next, [id]) };
}

/**
 * Where the cursor goes after `gone` were removed: the nearest item above the first of them that is
 * still there, else the nearest one below. Only items in `shown` (the ids on screen, top to bottom,
 * before the change) count, so the cursor never lands in a collapsed card. A list emptied
 * by the delete has a new blank item, which takes the cursor.
 */
export function focusAfterRemoving(shown: string[], after: TodoItem[], gone: string[]): string | null {
  const left = new Set(flatIds(after));
  const at = shown.findIndex((x) => gone.includes(x));
  if (at < 0) return null; // nothing that was on screen went
  return (
    shown.slice(0, at).reverse().find((x) => left.has(x)) ??
    shown.slice(at + 1).find((x) => left.has(x)) ??
    shownIds(after).find((x) => !shown.includes(x) && findItem(after, x)!.item.text === '' && !findItem(after, x)!.item.done) ??
    null
  );
}

/**
 * Deletes items and everything nested under them (except that a blank item's sub-items with text
 * are kept, moving up a level; pass keepChildren = false to remove them too, e.g. when cutting).
 * An emptied list gets one blank item.
 */
export function deleteItems(items: TodoItem[], ids: string[], makeId: MakeId = newId, keepChildren = true): TodoItem[] {
  const next = cloned(items);
  const parents = ids.map((id) => removeItemInPlace(next, id, keepChildren));
  tickCompleteParents(next, parents);
  return refill(next, makeId);
}

/** The items an item is nested in, outermost first. */
function ancestorsOf(items: TodoItem[], id: string): TodoItem[] {
  for (const it of items) {
    if (it.id === id) return [];
    const inner = ancestorsOf(it.children, id);
    if (inner.length || it.children.some((c) => c.id === id)) return [it, ...inner];
  }
  return [];
}

/**
 * An open item can't sit under a ticked one (Clean up would sweep it away unticked): in a copy of the
 * list, untick ticked ancestors of an open `item` (owner decision, 2026-10-22, job 183).
 * Won’t do items are finished and neither reopen ticked ancestors nor lose their own Won’t do state.
 */
export function reopenAbove(items: TodoItem[], item: TodoItem): void {
  if (!item.done && !isWontDo(item)) for (const a of ancestorsOf(items, item.id)) if (a.done) untick(a);
}

/** Unticks an item in a copy of the list, clearing both `doneOn` and `wontDo`. */
export function untick(item: TodoItem): void {
  item.done = false;
  delete item.doneOn;
  delete item.wontDo;
}

/**
 * Tick or untick items; they stay where they are. Owner's rule: when ticking leaves every sub-item of
 * an item ticked (or Won’t-do with at least one ticked), that item is ticked too (and so on upwards).
 * Unticking a sub-item unticks the items it is nested in. Ticking or unticking clears `wontDo`.
 */
export function setItemsDone(items: TodoItem[], ids: string[], done: boolean, today: string): TodoItem[] {
  const next = cloned(items);
  const tick = (it: TodoItem) => {
    delete it.wontDo;
    if (it.done) return;
    it.done = true;
    it.doneOn = today;
  };
  for (const id of ids) {
    const loc = findItem(next, id);
    if (loc) (done ? tick : untick)(loc.item);
  }
  for (const id of ids) {
    const above = ancestorsOf(next, id).reverse(); // innermost first
    for (const it of above) {
      if (!done) untick(it);
      else if (it.children.some((c) => c.done) && it.children.every((c) => c.done || isWontDo(c))) tick(it);
      else break;
    }
  }
  return next;
}

/**
 * Toggle "Won’t do" (cancelled) state on `ids` (Wave 2 #05): if all are already Won’t-do, clears it back
 * to open; otherwise sets `wontDo: true` and clears `done` & `doneOn`.
 */
export function toggleWontDo(items: TodoItem[], ids: string[]): TodoItem[] {
  const next = cloned(items);
  const locs = ids.map((id) => findItem(next, id)).filter((l): l is ItemLocation => !!l);
  if (!locs.length) return items;
  const allWont = locs.every((l) => isWontDo(l.item));
  for (const loc of locs) {
    if (allWont) {
      delete loc.item.wontDo;
      reopenAbove(next, loc.item);
    } else {
      loc.item.done = false;
      delete loc.item.doneOn;
      loc.item.wontDo = true;
    }
  }
  if (!allWont) {
    tickCompleteParents(
      next,
      locs.map((l) => l.parent?.id ?? null),
    );
  }
  return next;
}

/** Sets or clears an item's quiet note (Wave 2 #08). Empty string drops the property cleanly. */
export function setItemNote(items: TodoItem[], id: string, note: string): TodoItem[] {
  const loc = findItem(items, id);
  if (!loc) return items;
  const current = loc.item.note ?? '';
  if (current === note) return items;
  const next = cloned(items);
  const target = findItem(next, id)!.item;
  if (note.length > 0) target.note = note;
  else delete target.note;
  return next;
}

/**
 * The group an item belongs to (owner request, 2026-12-05, job 386): its top-level item and everything
 * nested under that, at every depth, hidden in a fold or not. Null when the item isn't in the list.
 */
export function groupIds(items: TodoItem[], id: string): string[] | null {
  const top = items.find((it) => subtreeIds(it).includes(id));
  return top ? subtreeIds(top) : null;
}

/**
 * Ctrl+Shift+Enter (job 386): when every item in the item's group is ticked, unticks them all; otherwise
 * ticks them all (items already ticked keep their day). Ticks and days work as in `setItemsDone`. Null
 * for an item that isn't there.
 */
export function toggleGroupDone(items: TodoItem[], id: string, today: string): TodoItem[] | null {
  const group = groupIds(items, id);
  if (!group) return null;
  const allDone = group.every((g) => findItem(items, g)!.item.done);
  return setItemsDone(items, group, !allDone, today);
}

/**
 * Copies of exactly the selected items, for the clipboard: each keeps only the sub-items that are
 * selected too (sub-items that weren't highlighted are left out).
 */
export function copyItems(items: TodoItem[], ids: string[], alone: readonly string[] = []): TodoItem[] {
  ids = withHidden(items, ids, alone); // a folded item's hidden sub-items go with it (not those of `alone`)
  const picked = new Set(ids);
  const keep = (it: TodoItem): TodoItem => ({ ...structuredClone(it), children: it.children.filter((c) => picked.has(c.id)).map(keep) });
  const roots = rootsOf(items, ids).map((id) => findItem(items, id)!);
  const base = Math.min(...roots.map((r) => r.depth));
  // Selected items whose parent wasn't copied keep their level relative to the least-indented one: a deeper
  // one nests under the nearest copied item above it that is shallower (a first item can't nest under nothing).
  const out: TodoItem[] = [];
  const open: { depth: number; item: TodoItem }[] = [];
  for (const r of roots) {
    const copy = keep(r.item);
    while (open.length && open[open.length - 1].depth >= r.depth - base) open.pop();
    (open.length ? open[open.length - 1].item.children : out).push(copy);
    open.push({ depth: r.depth - base, item: copy });
  }
  return out;
}

/**
 * Cut: removes exactly the selected items. A sub-item that wasn't selected stays, moving up into
 * the place of the removed item it was under. An emptied list gets one blank item.
 */
export function removeExactly(items: TodoItem[], ids: string[], makeId: MakeId = newId, alone: readonly string[] = []): TodoItem[] {
  const picked = new Set(withHidden(items, ids, alone)); // a folded item's hidden sub-items go with it (those of `alone` move up)
  const prune = (list: TodoItem[]): TodoItem[] =>
    list.flatMap((it) => (picked.has(it.id) ? prune(it.children) : [{ ...it, children: prune(it.children) }]));
  return refill(prune(items), makeId);
}

/**
 * The selected items as plain text for other apps, exactly as highlighted: one per line in the
 * order shown, indented two spaces per level below the least-indented selected item.
 */
export function selectionAsText(items: TodoItem[], ids: string[], alone: readonly string[] = []): string {
  const picked = new Set(withHidden(items, ids, alone)); // a folded item's hidden sub-items come too (not those of `alone`)
  const rows = flatIds(items)
    .filter((id) => picked.has(id))
    .map((id) => findItem(items, id)!);
  const top = Math.min(...rows.map((r) => r.depth));
  return rows.map((r) => '  '.repeat(r.depth - top) + r.item.text).join('\n');
}

/** Copies with brand-new ids throughout, ready to paste. */
export function freshCopies(items: TodoItem[], makeId: MakeId = newId): TodoItem[] {
  return items.map((it) => ({ ...it, id: makeId('i'), children: freshCopies(it.children, makeId) }));
}

/**
 * Pastes items right after `afterId` (at its level), or at the end if it isn't found. If that would
 * go past 6 levels, they go after the nearest item above `afterId` that leaves room.
 */
export function pasteItemsAfter(items: TodoItem[], afterId: string, pasted: TodoItem[]): TodoItem[] {
  const next = cloned(items);
  const height = pasted.reduce((h, p) => Math.max(h, subtreeHeight(p)), 0);
  let loc = findItem(next, afterId);
  while (loc && loc.depth + height > MAX_DEPTH) loc = loc.parent && findItem(next, loc.parent.id);
  const copies = structuredClone(pasted);
  if (loc) loc.list.splice(loc.index + 1, 0, ...copies);
  else next.push(...copies);
  // An open item never sits under a ticked one: inside the paste, then the ticked items it lands under (one pass, not one per item).
  reopenWithin(copies);
  if (loc && copies.some((c) => !c.done && !isWontDo(c))) for (const a of ancestorsOf(next, loc.item.id)) if (a.done) untick(a); // the pasted items sit beside `loc.item`
  return next;
}

/** Unticks every ticked item that has an open item under it, in place (pasted copies keep their other ticks and Won’t do states). */
function reopenWithin(list: TodoItem[]): void {
  for (const it of list) {
    reopenWithin(it.children);
    if (it.done && it.children.some((c) => !c.done && !isWontDo(c))) untick(it);
  }
}

/**
 * Pastes items while typing in `itemId`: right after it (as `pasteItemsAfter`), but in place of it when
 * it is blank and has nothing under it, so a new list's empty first item isn't left behind.
 */
export function pasteItemsInto(items: TodoItem[], itemId: string, pasted: TodoItem[]): TodoItem[] {
  const next = pasteItemsAfter(items, itemId, pasted); // the depth rule lives there
  const at = findItem(next, itemId);
  if (at && at.item.text.trim() === '' && !at.item.children.length) at.list.splice(at.index, 1);
  return next;
}

/** Where dragged items go in a list: before / after / nested under an item, or at the end. */
export type ItemDrop = { mode: 'before' | 'after' | 'nest'; targetId: string } | { mode: 'append' };

/** How far each level of sub-items is indented (board pixels; 32 since 2026-10-29, owner request: it was 22 and the levels were hard to tell apart). */
export const ITEM_INDENT = 32;
/** Dropping this far right of a row's own indent (board pixels) nests under it. */
export const NEST_ZONE = 56;

/**
 * Where dragged items go when dropped on a row: before it (top half), after it (bottom half), or
 * nested under it (bottom half, far enough right). `xInRow` is how far right of the row's left edge
 * the pointer is. The teal mark shows where they will go: after an item with sub-items, under its
 * last sub-item. Null (dropping does nothing) over the dragged items themselves, or past 6 levels.
 * `indent` is the row's drawn indent when it is not depth * ITEM_INDENT (the deepest rows of a narrow list stop short).
 */
export function dropOnRow(
  items: TodoItem[],
  targetId: string,
  at: { xInRow: number; lowerHalf: boolean; indent?: number },
  dragged: { ids: string[]; height: number },
): { drop: ItemDrop; markId: string; markMode: 'before' | 'after' | 'nest' } | null {
  if (dragged.ids.includes(targetId)) return null;
  const t = findItem(items, targetId);
  if (!t) return null;
  const inNestZone = at.xInRow > (at.indent ?? t.depth * ITEM_INDENT) + NEST_ZONE;
  if (at.lowerHalf && inNestZone && t.depth + 1 + dragged.height <= MAX_DEPTH) {
    return { drop: { mode: 'nest', targetId }, markId: targetId, markMode: 'nest' };
  }
  if (t.depth + dragged.height > MAX_DEPTH) return null;
  const mode = at.lowerHalf ? 'after' : 'before';
  const markId = at.lowerHalf && t.item.children.length ? lastVisible(t.item, t.depth).id : targetId;
  return { drop: { mode, targetId }, markId, markMode: mode };
}

/**
 * Phone press-and-hold: the row that must move down to open the gap where lifted items would go.
 * `order` is the list's rows as shown. A "before" mark opens it before that row; "after" and "nest"
 * (nested items go first under their parent) open it before the next row not being lifted. Null: at the end.
 */
export function gapBefore(
  order: string[],
  mark: { markId: string; markMode: 'before' | 'after' | 'nest' },
  lifted: string[],
): string | null {
  if (mark.markMode === 'before') return mark.markId;
  return order.slice(order.indexOf(mark.markId) + 1).find((id) => !lifted.includes(id)) ?? null;
}

/**
 * How far (px, up is negative) each row slides while items are lifted: up to close the space of
 * lifted rows (`lifted`: row id -> height) above it, down by `gap` to open the space before `before`.
 * Lifted rows themselves are not moved (they are hidden). Rows that stay put have no entry.
 */
export function slideOffsets(order: string[], lifted: Record<string, number>, before: string | null, gap: number): Record<string, number> {
  const slide: Record<string, number> = {};
  let closed = 0;
  let opened = 0;
  for (const id of order) {
    if (id in lifted) closed += lifted[id];
    else {
      if (id === before) opened = gap;
      if (opened !== closed) slide[id] = opened - closed;
    }
  }
  return slide;
}

/**
 * Ctrl+Shift+Up / Down: move an item (with its sub-items) past the item above (`dir` -1) or below
 * (1) at the same level, ticked or not. Null when there is nothing to pass.
 */
export function moveItemBy(items: TodoItem[], id: string, dir: -1 | 1): TodoItem[] | null {
  const next = cloned(items);
  const loc = findItem(next, id);
  const j = loc && passTarget(loc, dir);
  if (!loc || j === null) return null;
  const { list, index, item } = loc;
  const passed = list[j];
  list.splice(index, 1);
  const k = list.indexOf(passed);
  list.splice(dir < 0 ? k : k + 1, 0, item);
  return next;
}

/** Whether `moveItemBy` would move the item: the hover arrows fade when it would not. */
export function canMoveItem(items: TodoItem[], id: string, dir: -1 | 1): boolean {
  const loc = findItem(items, id);
  return !!loc && passTarget(loc, dir) !== null;
}

/** The index of the neighbour an item would pass, or null. */
function passTarget({ list, index }: ItemLocation, dir: -1 | 1): number | null {
  const j = index + dir;
  return j < 0 || j >= list.length ? null : j;
}

/**
 * Take items (with their sub-items) out of a list. What is left is judged as after deleting them
 * (owner request 2026-11-22): a parent whose remaining sub-items are all ticked ticks again. If they
 * go back under that parent, `insertItems` unticks it, so a move within the parent changes no tick.
 */
export function extractItems(items: TodoItem[], rootIds: string[]): { rest: TodoItem[]; moving: TodoItem[] } {
  const rest = cloned(items);
  const moving: TodoItem[] = [];
  const parents = rootIds.map((id) => {
    const loc = findItem(rest, id);
    if (!loc) return null;
    moving.push(loc.item);
    return removeItemInPlace(rest, id, false);
  });
  tickCompleteParents(rest, parents);
  return { rest, moving };
}

/** Put items into a list at a drop position. Null if that would break the 6-level limit or the target is gone. */
export function insertItems(items: TodoItem[], drop: ItemDrop, moving: TodoItem[]): TodoItem[] | null {
  const next = cloned(items);
  const height = moving.reduce((h, m) => Math.max(h, subtreeHeight(m)), 0);
  if (drop.mode === 'append') {
    next.push(...moving);
    return next;
  }
  const t = findItem(next, drop.targetId);
  if (!t) return null;
  if (drop.mode === 'nest') {
    if (t.depth + 1 + height > MAX_DEPTH) return null;
    t.item.children.unshift(...moving);
    unfold(t.item); // dropped into a folded item: it opens, so the dropped items are in sight
  } else {
    if (t.depth + height > MAX_DEPTH) return null;
    t.list.splice(t.index + (drop.mode === 'after' ? 1 : 0), 0, ...moving);
  }
  for (const m of moving) reopenAbove(next, m);
  return next;
}

// ---------- on the board ----------

/** Change one to-do list's items. `change` returns null when nothing should happen. */
export function editItems(board: Board, cardId: string, change: (items: TodoItem[]) => TodoItem[] | null): Board {
  return updateCard(board, cardId, (card) => {
    if (card.kind !== 'todo') return card;
    const items = change(card.items);
    return items ? { ...card, items: dropFoldsIn(items) } : card; // a fold left with nothing under it goes, for every caller
  });
}

/**
 * Where dragged items are dropped: into a list, or as a new list: loose on the board, or at the end
 * of a column (items dropped on a collapsed column).
 */
export type ItemDestination = { cardId: string; drop: ItemDrop } | { newList: { id: string; x: number; y: number; columnId?: string; title?: string } };

/**
 * Moves items (with their sub-items) from one list to a drop position, possibly in another list,
 * or as a new untitled list in the source list's colour and width. A list emptied this way is removed, title
 * or not (owner request, 2026-10-06). Returns the same board if the move isn't allowed.
 */
export function moveItems(board: Board, fromCardId: string, rootIds: string[], to: ItemDestination): Board {
  const src = board.cards[fromCardId];
  if (!src || src.kind !== 'todo') return board;
  const nested = new Set(rootIds.filter((id) => (findItem(src.items, id)?.depth ?? 0) >= 1));
  const { rest, moving } = extractItems(src.items, rootIds);
  if (!moving.length) return board;
  // Items that were nested and land at the top level lose a fold their one sub-item can no longer carry (see `dropUnfoldableFold`).
  const settle = (list: TodoItem[]): TodoItem[] => {
    list.forEach((it) => nested.has(it.id) && dropUnfoldableFold(it));
    return list;
  };
  if ('cardId' in to && to.cardId === fromCardId) {
    const items = insertItems(rest, to.drop, moving);
    return items ? editItems(board, fromCardId, () => settle(items)) : board;
  }
  const leftBehind = (b: Board) => (rest.length ? editItems(b, fromCardId, () => rest) : deleteCard(b, fromCardId));

  if ('newList' in to) {
    const { id, x, y, columnId } = to.newList;
    if (columnId && !board.columns[columnId]) return board; // the column went meanwhile: nothing moves
    // Width only (owner request, job 203): as wide as the loose list they came from; its height fits the items.
    // A list in a column has no width of its own (the column sets it), so then, and into a column, the default.
    // simple: the default stands in for a column's width; upgrade if the owner wants that carried over too.
    const w = columnId || !board.order.includes(fromCardId) ? null : src.w;
    const card: TodoCard = { id, kind: 'todo', color: src.color, collapsed: false, x, y, w, h: null, title: to.newList.title ?? '', items: settle(moving), completedOpen: true };
    // Into a column: at its end (addCard opens a collapsed column, as dropping a card into one does).
    const place = columnId ? { type: 'column' as const, columnId, index: Infinity } : { type: 'loose' as const, x, y };
    return addCard(leftBehind(board), card, place);
  }

  const dst = board.cards[to.cardId];
  if (!dst || dst.kind !== 'todo') return board;
  const items = insertItems(dst.items, to.drop, moving);
  if (!items) return board;
  return leftBehind(editItems(board, to.cardId, () => settle(items)));
}

/**
 * A whole list dropped onto another (owner request, 2026-10-06): its items, with their sub-items and
 * ticks, go to the end of the target in their own order,
 * leaving out blank items; the dropped list and its title are gone. Only between two checklists.
 */
export function pourList(board: Board, fromCardId: string, toCardId: string): Board {
  const src = board.cards[fromCardId];
  const dst = board.cards[toCardId];
  if (fromCardId === toCardId || src?.kind !== 'todo' || dst?.kind !== 'todo') return board;
  const moving = src.items.filter((it) => !isBlank(it) || anyText(it.children));
  return deleteCard(editItems(board, toCardId, (items) => [...items, ...structuredClone(moving)]), fromCardId);
}
