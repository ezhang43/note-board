import { createItem, newId } from '../../model/cards';
import { announce, count } from '../announce';
import { columnOf } from '../../model/board';
import * as C from '../../model/checklist';
import { dayKey, deleteTicked, tickedCount } from '../../model/completed';
import { boardLists, columnLists, deleteAcross, multiAsText, rangeAcross, setDoneAcross, toggleWontDoAcross, visibleItems, type ListSelection } from '../../model/multiSelect';
import { setEstimate } from '../../model/estimate';
import { CARD_W, NEW_BLOCK_H } from '../../model/constants';
import { spotForNewBlock } from '../../model/layout';
import { CHECKLIST_TITLE, EVENING_TITLE, LATER_TITLE } from '../../model/mainChecklist';
import { snapIf } from '../../model/geometry';
import type { Point, TodoItem } from '../../model/types';
import type { StoreContext } from '../core';
import { copyText, ITEMS_MARKER, typingAt } from '../env';
import { decodeRich, encodeItems, richToItems } from '../../model/journalPaste';
import type { ItemDrag, ItemHint, ItemSelection } from '../types';
import * as W from '../../model/wordRange';

// Checklist actions: editing items, ticking, selecting several items, copying them, dragging them.

export function checklistActions(ctx: StoreContext, shared: { items: TodoItem[] | null } = { items: null }) {
  const { commit, updateUi, requestSettle } = ctx;
  /** Copied checklist items, shared with the Checklist panel's store so items copied there paste on the board and back. */
  const clip = shared;

  /**
   * Press-and-hold lift: how far each row slides. The lifted rows' list closes up over them, and the
   * list under the finger (the same one, or another) opens a gap there. Dropping on the board or on
   * nothing opens no gap.
   */
  function liftSlide(d: ItemDrag, hint: ItemHint | null): Record<string, number> {
    const { heights } = d.lift!;
    const gap = Object.values(heights).reduce((sum, h) => sum + h, 0);
    const itemsOf = (cardId: string) => {
      const card = ctx.state.board.cards[cardId];
      return card?.kind === 'todo' ? C.shownIds(card.items) : []; // the rows drawn
    };
    const mark = hint && 'markMode' in hint && hint.markMode && hint.markId ? { markId: hint.markId, markMode: hint.markMode } : null;
    const target = mark && hint && 'cardId' in hint ? hint.cardId : null;
    const order = itemsOf(d.cardId);
    const before = mark && target === d.cardId ? C.gapBefore(order, mark, d.allIds) : null;
    const slide = C.slideOffsets(order, heights, before, gap);
    if (!mark || !target || target === d.cardId) return slide;
    return { ...slide, ...C.slideOffsets(itemsOf(target), {}, C.gapBefore(itemsOf(target), mark, d.allIds), gap) };
  }

  /** Select the checklist items shown from `anchor` to `to` in one list. */
  function selectItemRange(cardId: string, anchor: string, to: string) {
    const card = ctx.state.board.cards[cardId];
    if (card?.kind !== 'todo') return;
    const ids = C.itemRange(card.items, anchor, to);
    if (ids.length) updateUi({ itemSel: { cardId, anchor, ids }, selection: [cardId] });
  }

  /** The selected checklist items, if `itemId` in `cardId` is one of several selected in that one list; otherwise null. */
  function selectedItemsIncluding(cardId: string, itemId: string): string[] | null {
    const sel = ctx.state.ui.itemSel;
    return sel && !sel.lists && sel.cardId === cardId && sel.ids.length > 1 && sel.ids.includes(itemId) ? sel.ids : null;
  }

  /** The selection across several lists, if `itemId` in `cardId` is part of it. */
  function listsIncluding(cardId: string, itemId: string): ListSelection[] | null {
    const lists = ctx.state.ui.itemSel?.lists;
    return lists?.some((l) => l.cardId === cardId && l.ids.includes(itemId)) ? lists : null;
  }

  /** Select items in several lists (or one, which is then a plain item selection). */
  function selectLists(lists: ListSelection[], level?: 'column' | 'board', anchor?: { cardId: string; itemId: string }) {
    if (!lists.length) return;
    const first = anchor ? (lists.find((l) => l.cardId === anchor.cardId) ?? lists[0]) : lists[0];
    const sel = { cardId: first.cardId, anchor: anchor?.cardId === first.cardId ? anchor.itemId : first.ids[0], ids: first.ids };
    updateUi({ itemSel: lists.length > 1 || level ? { ...sel, lists, level } : sel, selection: [first.cardId] });
  }

  /** How many items are selected across these lists (what a screen reader is told). */
  const itemsIn = (lists: ListSelection[]) => lists.reduce((n, l) => n + l.ids.length, 0);

  /**
   * Delete / Backspace with checklist items selected: as the trash on one of them, in the list the
   * selection started in (the cursor goes there). Returns false when nothing was deleted.
   */
  function deleteSelectedItems(): boolean {
    const sel = ctx.state.ui.itemSel;
    if (asking()) return false;
    if (wordSel()) return deleteWords();
    return !!sel?.ids.length && actions.trashItem(sel.cardId, sel.ids[0]);
  }

  /** Tab / Shift+Tab with several items selected: they all move in (or out) one level together. */
  function tabSelectedItems(outdent: boolean) {
    const sel = ctx.state.ui.itemSel;
    // Tab doesn't apply across several lists (owner's choice).
    if (!sel || sel.lists || asking()) return;
    commit((b) => {
      const before = b.cards[sel.cardId];
      if (before?.kind !== 'todo') return b;
      const all = new Set(C.withHidden(before.items, sel.ids));
      const board = C.editItems(b, sel.cardId, (items) => (outdent ? C.outdentItems(items, sel.ids) : C.indentItems(items, sel.ids)));
      const after = board.cards[sel.cardId];
      if (board === b || after?.kind !== 'todo') return board;
      const ids = C.shownIds(after.items).filter((id) => all.has(id));
      const anchor = ids.includes(sel.anchor) ? sel.anchor : (ids[0] ?? sel.anchor);
      const words = sel.words && ids.includes(sel.words.anchor.id) && ids.includes(sel.words.focus.id) ? sel.words : undefined;
      const itemSel: ItemSelection | null = ids.length
        ? { cardId: sel.cardId, anchor, ids, ...(sel.level ? { level: sel.level } : {}), ...(words ? { words } : {}) }
        : null;
      return { board, ui: { itemSel } };
    });
  }

  /** A container's "Delete …?" is asking: no item key edits the list behind the question. */
  const asking = () => !!ctx.state.ui.confirm;

  /** The Word-style highlight in one list, if that is what is selected. */
  function wordSel(): (ItemSelection & { words: W.WordRange }) | null {
    const sel = ctx.state.ui.itemSel;
    return sel?.words && !sel.lists ? (sel as ItemSelection & { words: W.WordRange }) : null;
  }

  /** Select the letters from `anchor` to `focus` in one list, Word-style (the items they touch are selected too). */
  function selectWords(cardId: string, anchor: W.ItemPoint, focus: W.ItemPoint) {
    const card = ctx.state.board.cards[cardId];
    if (card?.kind !== 'todo') return;
    const words = { anchor, focus };
    const ids = W.touchedIds(card.items, words);
    // Only the line break between two items highlighted: it still counts as a highlight (Delete joins them), on the first item.
    const order = W.ordered(card.items, words);
    if (order) updateUi({ itemSel: { cardId, anchor: anchor.id, ids: ids.length ? ids : [order.start.id], words }, selection: [cardId] });
  }

  /**
   * Delete, Backspace, cut or a typed letter (`insert`) with a word highlight: removes just the highlighted
   * words (wordRange.ts). When whole items go, it goes the way other item deletes do (the Undo message and
   * "Deleted…" read out); words taken from inside items are like typing, with neither. One undo step; the
   * cursor goes to where the words were. An empty highlight with nothing typed changes nothing. Returns
   * whether anything changed. `split` (Enter) then splits the item there.
   */
  function replaceWords(insert = '', split = false): boolean {
    const sel = wordSel();
    const card = sel && ctx.state.board.cards[sel.cardId];
    if (!sel || card?.kind !== 'todo' || asking()) return false;
    if (!insert && !split && W.isEmpty(card.items, sel.words)) return false;
    const r = W.deleteRange(card.items, sel.words, insert);
    if (!r) return false;
    const run = () =>
      commit((b) => {
        let items = r.items;
        let focus = { id: r.focus.id, offset: r.focus.offset };
        if (split) {
          const s = C.enterItem(r.items, r.focus.id, r.focus.offset, r.focus.offset, createItem());
          if (!s) return null;
          items = s.items;
          focus = { id: s.focus, offset: s.offset };
        }
        return { board: C.editItems(b, sel.cardId, () => items), ui: { itemSel: null, focusItem: focus.id, focusOffset: focus.offset } };
      });
    if (r.removed) return ctx.deleting(`Deleted ${count(r.removed, 'item')}`, run);
    return !!run();
  }
  const deleteWords = (insert = '') => replaceWords(insert);

  function copyItems(): boolean {
    const sel = ctx.state.ui.itemSel;
    const words = wordSel();
    if (words) {
      const card = ctx.state.board.cards[words.cardId];
      if (card?.kind !== 'todo') return false;
      // An empty highlight, or only a line break, copies nothing and leaves the earlier copy in place.
      if (W.isEmpty(card.items, words.words)) return false;
      const slice = W.sliceRange(card.items, words.words);
      if (!slice.length) return false;
      clip.items = slice;
      copyText(W.rangeAsText(card.items, words.words), ITEMS_MARKER, encodeItems(slice));
      return true;
    }
    if (sel?.lists) {
      const board = ctx.state.board;
      const copied = sel.lists.flatMap((l) => {
        const card = board.cards[l.cardId];
        return card?.kind === 'todo' ? C.copyItems(card.items, l.ids) : [];
      });
      // Text only, no marker: Ctrl+V does nothing for a copy across lists (SPEC), and the earlier copy is replaced.
      clip.items = null;
      copyText(multiAsText(board, sel.lists));
      return copied.length > 0;
    }
    const card = sel && ctx.state.board.cards[sel.cardId];
    if (!sel || card?.kind !== 'todo') return false;
    clip.items = C.copyItems(card.items, sel.ids);
    if (!clip.items.length) return false;
    copyText(C.selectionAsText(card.items, sel.ids), ITEMS_MARKER, encodeItems(clip.items));
    return true;
  }

  /** Pastes fresh copies of `source` (the copied items) into a list (`put` decides where) and selects them: one undo step. */
  function pasteAndSelect(cardId: string, source: TodoItem[], put: (items: TodoItem[], fresh: TodoItem[]) => TodoItem[]): boolean {
    const card = ctx.state.board.cards[cardId];
    if (card?.kind !== 'todo') return false;
    const fresh = C.freshCopies(source);
    const next = put(card.items, fresh);
    const freshIds = new Set(C.flatIds(fresh));
    const ids = C.shownIds(next).filter((id) => freshIds.has(id));
    commit((b) => C.editItems(b, cardId, () => next), {
      ui: { itemSel: { cardId, anchor: fresh[0].id, ids } }, // not what pasted folded items hide
    });
    return true;
  }

  const actions = {
    // ---------- selecting items in one list or several (Ctrl+A ladder, owner request) ----------
    /**
     * Ctrl+A in an item whose text is all selected: the item and every sub-item shown under it (owner request,
     * 2026-12-23). When none show (it has none, or is folded): its parent with everything shown under that, or
     * the whole list for a top-level item.
     */
    selectItemGroup(cardId: string, itemId: string) {
      const card = ctx.state.board.cards[cardId];
      const at = card?.kind === 'todo' ? C.findItem(card.items, itemId) : null;
      let ids = at ? C.shownIds([at.item], at.depth) : [];
      if (at?.parent && ids.length === 1) ids = C.shownIds([at.parent], at.depth - 1);
      if (ids.length > 1) selectLists([{ cardId, ids }]);
      else actions.selectWholeList(cardId);
    },
    /** Every item shown in that list. */
    selectWholeList(cardId: string) {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo') return;
      selectLists([{ cardId, ids: visibleItems(card) }]);
    },
    /**
     * Ctrl+A with items selected: the next step. Some of a list → the whole list → every list in its
     * column (a loose list skips this) → every item on the board, where it stays.
     */
    selectAllStep() {
      const sel = ctx.state.ui.itemSel;
      if (!sel || sel.level === 'board') return;
      const board = ctx.state.board;
      // Only some of one list's items: the whole list comes first.
      const card = board.cards[sel.cardId];
      if (!sel.lists && card?.kind === 'todo') {
        const all = visibleItems(card);
        if (all.some((id) => !sel.ids.includes(id))) return selectLists([{ cardId: sel.cardId, ids: all }]);
      }
      const col = sel.level ? null : columnOf(board, sel.cardId);
      const from = { cardId: sel.cardId, itemId: sel.anchor }; // stays the list it started in (where Delete puts the cursor)
      if (col && !col.collapsed) selectLists(columnLists(board, col.id), 'column', from);
      else selectLists(boardLists(board), 'board', from);
    },
    /** Press-and-drag from an item into another card of the same column: everything between. */
    selectAcross(columnId: string, from: { cardId: string; itemId: string }, to: { cardId: string; itemId: string }) {
      selectLists(rangeAcross(ctx.state.board, columnId, from, to), undefined, from);
    },

    // ---------- editing items ----------
    /** Ctrl+Shift+Up / Down: move the item past its neighbour; the cursor stays in it at `caret`. */
    moveItem(cardId: string, itemId: string, dir: -1 | 1, caret: number) {
      commit((b) => C.editItems(b, cardId, (items) => C.moveItemBy(items, itemId, dir)), { ui: { focusItem: itemId, focusOffset: caret } });
    },
    /**
     * The arrow by a parent item, or Ctrl+Up / Ctrl+Down in it (owner request, 2026-11-09): hides or shows its
     * sub-items. Saved with the board, one undo step. A cursor in a sub-item it hides moves to the folded item,
     * and selected items it hides are let go.
     */
    toggleFold(cardId: string, itemId: string) {
      const card = ctx.state.board.cards[cardId];
      const items = card?.kind === 'todo' ? C.toggleFold(card.items, itemId) : null;
      if (!items) return;
      const shown = new Set(C.shownIds(items));
      const at = typingAt();
      const sel = ctx.state.ui.itemSel;
      const lost = (l: { cardId: string; ids: string[] }) => l.cardId === cardId && l.ids.some((id) => !shown.has(id));
      commit((b) => C.editItems(b, cardId, () => items), {
        ui: {
          ...(at?.cardId === cardId && at.itemId && !shown.has(at.itemId) && { focusItem: itemId, focusOffset: null }),
          ...(sel && (lost(sel) || sel.lists?.some(lost)) && { itemSel: null }),
        },
      });
    },
    /** Enter in a list's title: the cursor moves to its first item. */
    focusFirstItem(cardId: string) {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo') return;
      const first = C.flatIds(card.items)[0];
      if (first) updateUi({ focusItem: first, focusOffset: null });
    },
    /**
     * Enter, like a text editor: splits the item at the cursor (`start`–`end`; the end of its text if
     * not given), or adds a blank item above when the cursor is at the start of its text.
     */
    itemEnter(cardId: string, itemId: string, start?: number, end?: number) {
      commit((b) => {
        const card = b.cards[cardId];
        if (card?.kind !== 'todo') return null;
        const text = C.findItem(card.items, itemId)?.item.text ?? '';
        const from = start ?? text.length;
        const r = C.enterItem(card.items, itemId, from, end ?? from, createItem());
        if (!r) return null;
        return { board: C.editItems(b, cardId, () => r.items), ui: { focusItem: r.focus, focusOffset: r.offset, itemSel: null } };
      });
    },
    /** Tab nests the item under the one above; Shift+Tab moves it out a level. With several items selected, they all move. */
    itemTab(cardId: string, itemId: string, outdent: boolean) {
      if (selectedItemsIncluding(cardId, itemId)) return tabSelectedItems(outdent);
      commit((b) => C.editItems(b, cardId, (items) => (outdent ? C.outdentItem(items, itemId) : C.indentItem(items, itemId))), {
        ui: { focusItem: itemId },
      });
    },
    tabSelectedItems,
    /** Delete at the end of an item pulls the item below up into it. Returns whether it did. */
    itemDeleteAtEnd(cardId: string, itemId: string): boolean {
      return !!commit((b) => {
        const card = b.cards[cardId];
        const result = card?.kind === 'todo' ? C.mergeNextItem(card.items, itemId) : null;
        if (!result) return null;
        return { board: C.editItems(b, cardId, () => result.items), ui: { focusItem: itemId, focusOffset: result.caret, itemSel: null } };
      });
    },
    /** Backspace at the start of an item joins it onto the item shown above (mirror of Delete at the end). Returns whether it did. */
    itemBackspaceAtStart(cardId: string, itemId: string): boolean {
      return !!commit((b) => {
        const card = b.cards[cardId];
        const result = card?.kind === 'todo' ? C.mergePrevItem(card.items, itemId) : null;
        if (!result) return null;
        return { board: C.editItems(b, cardId, () => result.items), ui: { focusItem: result.focus, focusOffset: result.caret, itemSel: null } };
      });
    },
    /** Backspace in an empty item deletes it (not the list's last item). Returns whether it did. */
    itemBackspace(cardId: string, itemId: string): boolean {
      return !!commit((b) => {
        const card = b.cards[cardId];
        const result = card?.kind === 'todo' ? C.removeEmptyItem(card.items, itemId) : null;
        if (!result) return null;
        return { board: C.editItems(b, cardId, () => result.items), ui: { focusItem: result.focus } };
      });
    },
    /**
     * Tick / untick. With several items selected, ticking any one ticks (or unticks) them all. Says
     * whether it changed anything. `sayOne`: say a single tick aloud too (from the keyboard, where no box is focused).
     */
    toggleItem(cardId: string, itemId: string, sayOne = false): boolean {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo') return false;
      const item = C.findItem(card.items, itemId)?.item;
      if (!item) return false;
      // Clicking the checkbox of a "Won't do" item reopens it back to open (clearing wontDo).
      const reopeningWontDo = C.isWontDo(item);
      const nextDone = reopeningWontDo ? false : !item.done;
      const word = reopeningWontDo ? 'Reopened' : nextDone ? 'Ticked' : 'Unticked';
      // One of the items selected across several lists: tick (or untick) them all at once.
      const lists = listsIncluding(cardId, itemId);
      if (lists) {
        const done = !!commit((b) => setDoneAcross(b, lists, nextDone, dayKey(new Date())));
        if (done) announce(`${word}: ${count(itemsIn(lists), 'item')}`);
        return done;
      }
      // Ticked items stay where they are (job 200): a clicked box tells a screen reader itself, so one item is only said from the keyboard.
      const ids = selectedItemsIncluding(cardId, itemId) ?? [itemId];
      const done = !!commit((b) => C.editItems(b, cardId, (items) => C.setItemsDone(items, ids, nextDone, dayKey(new Date()))));
      if (done && ids.length > 1) announce(`${word}: ${count(ids.length, 'item')}`);
      else if (done && sayOne) announce(`${word}: ${item.text.trim() || 'item'}`);
      return done;
    },
    /** Alt+click tick box or Ctrl+Alt+Enter: toggle "Won’t do" (skipped) state on an item or selection (single or multi-list). */
    toggleWontDo(cardId: string, itemId: string, sayOne = false): boolean {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo') return false;
      const item = C.findItem(card.items, itemId)?.item;
      if (!item) return false;
      const lists = listsIncluding(cardId, itemId);
      if (lists) {
        const allWont = lists.every((l) => {
          const c = ctx.state.board.cards[l.cardId];
          return c?.kind === 'todo' && l.ids.every((id) => {
            const it = C.findItem(c.items, id)?.item;
            return !!it && C.isWontDo(it);
          });
        });
        const changed = !!commit((b) => toggleWontDoAcross(b, lists));
        if (changed) announce(`${allWont ? 'Reopened' : 'Marked won’t do'}: ${count(itemsIn(lists), 'item')}`);
        return changed;
      }
      const ids = selectedItemsIncluding(cardId, itemId) ?? [itemId];
      const allWont = ids.every((id) => {
        const it = C.findItem(card.items, id)?.item;
        return !!it && C.isWontDo(it);
      });
      const changed = !!commit((b) => C.editItems(b, cardId, (items) => C.toggleWontDo(items, ids)));
      if (changed && ids.length > 1) announce(`${allWont ? 'Reopened' : 'Marked won’t do'}: ${count(ids.length, 'item')}`);
      else if (changed && sayOne) announce(`${allWont ? 'Reopened' : 'Marked won’t do'}: ${item.text.trim() || 'item'}`);
      return changed;
    },
    /** Ctrl+Alt+Enter while typing: toggles Won’t Do and keeps cursor in the item at `caret`. */
    wontDoFromKeyboard(cardId: string, itemId: string, caret: number) {
      if (!actions.toggleWontDo(cardId, itemId, true)) return;
      updateUi({ focusItem: itemId, focusOffset: caret });
    },
    /** Quiet note under a checklist bullet (Wave 2 #08): coalesces typing into one undo step; empty drops the field. */
    setItemNote(cardId: string, itemId: string, note: string) {
      commit((b) => C.editItems(b, cardId, (items) => C.setItemNote(items, itemId, note)), {
        merge: `item-note:${cardId}:${itemId}`,
      });
    },
    /**
     * Ctrl+Enter with items selected, not typing (owner request, 2026-12-23): ticks them all, or unticks them all
     * only when every one is already ticked (mixed selections including Won’t do complete them all). One undo step; they stay selected.
     */
    tickSelectedItems() {
      const sel = ctx.state.ui.itemSel;
      if (!sel) return;
      const all = (sel.lists ?? [sel]).flatMap(({ cardId, ids }) => {
        const card = ctx.state.board.cards[cardId];
        return card?.kind === 'todo' ? ids.map((id) => C.findItem(card.items, id)?.item) : [];
      });
      if (!all.length) return;
      const nextDone = !all.every((it) => it?.done === true);
      const word = nextDone ? 'Ticked' : 'Unticked';
      if (sel.lists) {
        const changed = !!commit((b) => setDoneAcross(b, sel.lists!, nextDone, dayKey(new Date())));
        if (changed) announce(`${word}: ${count(itemsIn(sel.lists), 'item')}`);
      } else {
        const changed = !!commit((b) => C.editItems(b, sel.cardId, (items) => C.setItemsDone(items, sel.ids, nextDone, dayKey(new Date()))));
        if (changed) announce(`${word}: ${count(sel.ids.length, 'item')}`);
      }
    },
    /**
     * Sets (or with null clears) how long a note (`itemId` null) or a checklist item should take, in
     * whole minutes: one undo step; nothing for the same estimate or one out of range (job saved-estimate-doneon).
     */
    setEstimate(cardId: string, itemId: string | null, minutes: number | null) {
      commit((b) => setEstimate(b, cardId, itemId, minutes));
    },
    /**
     * Ctrl+Enter while typing in an item (owner request, 2026-10-15; also the phone item bar's Tick,
     * 2026-10-19): the same as its Done box. The cursor never moves on (owner request, 2026-11-09): it stays
     * in the item at `caret`, ticked or unticked, so the next Delete acts on that item and never on the
     * list (job 223).
     */
    tickFromKeyboard(cardId: string, itemId: string, caret: number) {
      if (!actions.toggleItem(cardId, itemId, true)) return; // refused (read-only, an old version): the cursor stays
      updateUi({ focusItem: itemId, focusOffset: caret });
    },
    /**
     * Ctrl+Shift+Enter while typing in an item (owner request, 2026-12-05, job 386): ticks the item's whole
     * group (its top-level item and every sub-item under it, folded away or not), or unticks them all when
     * every one is already ticked. One undo step; the cursor stays at `caret` as for Ctrl+Enter. A group of
     * one item is ticked like Ctrl+Enter does. Several items selected don't matter: only the typed-in item's group changes.
     * Returns whether it ticked (true) or unticked (false) the group; null if nothing changed.
     */
    tickGroupFromKeyboard(cardId: string, itemId: string, caret: number): boolean | null {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo') return null;
      const group = C.groupIds(card.items, itemId);
      if (!group) return null;
      const ticking = !group.every((g) => C.findItem(card.items, g)!.item.done);
      const changed = !!commit((b) => C.editItems(b, cardId, (items) => C.toggleGroupDone(items, itemId, dayKey(new Date()))));
      if (!changed) return null; // refused (read-only, an old version): the cursor stays
      if (group.length === 1) announce(`${ticking ? 'Ticked' : 'Unticked'}: ${C.findItem(card.items, itemId)!.item.text.trim() || 'item'}`);
      else announce(`${ticking ? 'Ticked' : 'Unticked'}: ${count(ticking ? group.filter((g) => !C.findItem(card.items, g)!.item.done).length : group.length, 'item')}`);
      updateUi({ focusItem: itemId, focusOffset: caret });
      return ticking;
    },
    /**
     * Trash can: deletes the item and everything under it (or every selected item, if it is one of them).
     * Unless a text box that stays is being typed in, the cursor moves to the item above in its list (else
     * below), so the focus is never left nowhere, where the next Delete would delete the card (job 222); on a
     * phone the keyboard stays up. Says whether anything was deleted.
     */
    trashItem(cardId: string, itemId: string): boolean {
      const lists = listsIncluding(cardId, itemId) ?? [{ cardId, ids: selectedItemsIncluding(cardId, itemId) ?? [itemId] }];
      const gone = lists.find((l) => l.cardId === cardId)!.ids;
      const typing = typingAt();
      return ctx.deleting(`Deleted ${count(itemsIn(lists), 'item')}`, () =>
        commit((b) => {
          if (!lists.some((l) => b.cards[l.cardId]?.kind === 'todo')) return null; // nothing to delete: nothing is cleared
          const board = deleteAcross(b, lists);
          const card = b.cards[cardId];
          const after = board.cards[cardId];
          // The cursor stays in a text box that is still there (job 222 review); it moves when it was in a removed item, or nowhere.
          const typed = typing && board.cards[typing.cardId];
          const move = !typing || (typed?.kind === 'todo' && !C.findItem(typed.items, typing.itemId));
          const focus = move && card?.kind === 'todo' && after?.kind === 'todo' ? C.focusAfterRemoving(visibleItems(card), after.items, gone) : null;
          return { board, ui: { itemSel: null, ...(focus ? { focusItem: focus, focusOffset: null } : {}) } };
        }),
      );
    },
    /**
     * Delete with the cursor in a ticked item (owner request 2026-10-29, job 218): removes it like its trash
     * can, the cursor going to the item above (else below). Returns false, changing nothing, for an open item.
     */
    deleteTickedItem(cardId: string, itemId: string): boolean {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo' || !C.findItem(card.items, itemId)?.item.done) return false;
      return actions.trashItem(cardId, itemId);
    },
    /**
     * Undo from the phone's item bar. The item being typed in can be redrawn or removed by the undo, so
     * the cursor goes back into it at `caret` (else the nearest item still drawn, see stepOpen) and the keyboard stays up.
     */
    undoInItem(cardId: string, itemId: string, caret: number, end = caret) {
      const board = ctx.state.board;
      ctx.undoOn(ctx.state.boards.open, 'undo', { cardId, itemId, caret, end });
      if (ctx.state.board !== board) announce('Undid the last change');
    },
    /** Ctrl+Shift+Backspace (owner request): ask "Delete N completed items?" (every ticked item on the board, job 200), or say there are none. */
    askDeleteCompleted() {
      if (ctx.state.ui.preview || ctx.viewOnly()) return; // an old version, or a read-only board (job 161): nothing can be changed
      updateUi({ deleteCompleted: tickedCount(ctx.state.board) ? 'ask' : 'none' });
    },
    cancelDeleteCompleted: () => updateUi({ deleteCompleted: null }),
    /** Delete every ticked item on the open board. One undo step. */
    confirmDeleteCompleted() {
      ctx.deleting('Deleted the completed items', () => commit((b) => deleteTicked(b), { ui: { deleteCompleted: null, itemSel: null } }));
      updateUi({ deleteCompleted: null });
    },

    // ---------- selecting several checklist items ----------
    selectItemRange,
    /**
     * Shift+click: extend the item selection to `to`. With no selection in this list yet, the range
     * starts from `from` (the item being typed in), if given. Returns false if there is nothing to extend from.
     */
    extendItemSelection(cardId: string, to: string, from?: string | null): boolean {
      const sel = ctx.state.ui.itemSel;
      const anchor = sel?.cardId === cardId ? sel.anchor : from;
      if (!anchor) return false;
      selectItemRange(cardId, anchor, to);
      return true;
    },
    clearItemSelection: () => updateUi({ itemSel: null }),
    selectWords,
    deleteWords,
    /**
     * Shift+click on an item's text: extends the word highlight from where it started, or starts one from
     * `from` (the cursor in the item being typed in). Returns false when there is nothing to extend from.
     */
    extendWords(cardId: string, to: W.ItemPoint, from?: W.ItemPoint | null): boolean {
      const sel = ctx.state.ui.itemSel;
      const anchor = (sel?.cardId === cardId && !sel.lists ? sel.words?.anchor : null) ?? from;
      if (!anchor) return false;
      selectWords(cardId, anchor, to);
      return true;
    },
    /** Enter with a word highlight: the words go and the item is split where they were, as Word does. One undo step. */
    enterOverWords: () => replaceWords('', true),
    copyItems,
    deleteSelectedItems,
    /** Cut removes exactly what was copied: the selected items. Unselected sub-items stay, moving up a level. */
    cutItems(): boolean {
      const sel = ctx.state.ui.itemSel;
      if (!sel || sel.lists || asking()) return false;
      // Exactly the copied words, as Delete removes them (only a line break: nothing to copy, the two still join).
      if (sel.words) {
        copyItems(); // an empty highlight copies nothing, and deleteWords then changes nothing
        return deleteWords();
      }
      if (!copyItems()) return false;
      commit((b) => C.editItems(b, sel.cardId, (items) => C.removeExactly(items, sel.ids)), { ui: { itemSel: null } });
      return true;
    },
    /** Pastes copied items right after the selected items, and selects the pasted ones. */
    pasteItems(): boolean {
      const sel = ctx.state.ui.itemSel;
      const card = sel && ctx.state.board.cards[sel.cardId];
      if (!sel || sel.lists || asking() || card?.kind !== 'todo' || !clip.items?.length) return false;
      const order = C.flatIds(card.items).filter((id) => sel.ids.includes(id));
      return pasteAndSelect(sel.cardId, clip.items, (items, fresh) => C.pasteItemsAfter(items, order[order.length - 1], fresh));
    },

    /**
     * Ctrl+V while typing in item `itemId` (no items selected), when the component has seen that the
     * computer's clipboard still holds our own item copy (its marker): the copied items are pasted as
     * items, with their levels, ticks and formatting, after that item (in place of it when it is blank),
     * and selected. Returns false when there is nothing to paste that way.
     */
    pasteItemsInto(cardId: string, itemId: string): boolean {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo' || !clip.items?.length || asking() || ctx.viewOnly() || !C.findItem(card.items, itemId)) return false;
      return pasteAndSelect(cardId, clip.items, (items, fresh) => C.pasteItemsInto(items, itemId, fresh));
    },

    /**
     * Ctrl+V while typing in item `itemId` when the clipboard holds lines copied from a Journal note (its marker,
     * with the lines as JSON in `json`): they are pasted as items right after that item (in place of it when it is
     * blank), sub-items by indent level and keeping the looks a checklist has, and selected: one undo step.
     * Returns false for anything unreadable or with no words in it, so the browser pastes the plain text.
     */
    pasteJournalInto(cardId: string, itemId: string, json: string): boolean {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo' || asking() || ctx.viewOnly() || !C.findItem(card.items, itemId)) return false;
      const rich = decodeRich(json);
      const items = rich && richToItems(rich);
      if (!items?.length) return false;
      return pasteAndSelect(cardId, items, (list, fresh) => C.pasteItemsInto(list, itemId, fresh));
    },

    // ---------- dragging checklist items ----------
    /** Start dragging an item by its grip (or every selected item, if it is one of them). */
    startItemDrag(cardId: string, itemId: string, at: Point, measure?: (ids: string[]) => NonNullable<ItemDrag['lift']>, inPanel = false) {
      const card = ctx.state.board.cards[cardId];
      if (card?.kind !== 'todo' || ctx.viewOnly()) return;
      const loc = C.findItem(card.items, itemId);
      if (!loc || listsIncluding(cardId, itemId)) return; // items in several lists: dragging does nothing (owner, 2026-10-03)
      const selected = selectedItemsIncluding(cardId, itemId);
      const roots = selected ? C.rootsOf(card.items, selected) : [itemId];
      const subtrees = roots.map((id) => C.findItem(card.items, id)!.item);
      const allIds = subtrees.flatMap(C.subtreeIds);
      const height = subtrees.reduce((h, it) => Math.max(h, C.subtreeHeight(it)), 0);
      const kids = allIds.length - 1;
      const label = roots.length > 1 ? `${allIds.length} items` : loc.item.text || 'Untitled item';
      const extra = roots.length > 1 || !kids ? '' : `+ ${kids} ${kids === 1 ? 'sub-item' : 'sub-items'}`;
      const drag: ItemDrag = { cardId, roots, allIds, height, label, extra, at, hint: null, ...(inPanel && { inPanel }) };
      if (measure) drag.lift = measure(allIds);
      updateUi({ itemDrag: drag.lift ? { ...drag, slide: liftSlide(drag, null) } : drag, confirm: null });
    },
    moveItemDrag(at: Point, hint: ItemHint | null) {
      const d = ctx.state.ui.itemDrag;
      if (d) updateUi({ itemDrag: { ...d, at, hint, ...(d.lift && { slide: liftSlide(d, hint) }) } });
    },
    cancelItemDrag: () => updateUi({ itemDrag: null }),
    /**
     * Drop dragged items where the hint says: into a list, or as a new list (on the board, or at the
     * end of a collapsed column). A list emptied by the drag is gone; the list they went into is then selected.
     */
    dropItems() {
      const d = ctx.state.ui.itemDrag;
      if (!d) return;
      const h = d.hint;
      if (!h || 'calendar' in h) return updateUi({ itemDrag: null });
      if ('panelSection' in h) {
        const id = newId('k');
        const title = h.panelSection === 'evening' ? EVENING_TITLE : h.panelSection === 'later' ? LATER_TITLE : CHECKLIST_TITLE;
        commit((b) => {
          const spot = spotForNewBlock(b, CARD_W, NEW_BLOCK_H.todo, { x: 0, y: 0 }, () => undefined);
          const board = C.moveItems(b, d.cardId, d.roots, { newList: { id, x: spot.x, y: spot.y, title } });
          const dst = board.cards[id];
          const shown = new Set(dst?.kind === 'todo' ? C.shownIds(dst.items) : []);
          const keep = d.roots.length > 1 ? d.allIds.filter((x) => shown.has(x)) : null;
          const ui = { itemDrag: null, itemSel: keep ? { cardId: id, anchor: d.roots[0], ids: keep } : null };
          return { board, ui: board.cards[d.cardId] ? ui : { ...ui, selection: [id] } };
        });
        return;
      }
      if ('newList' in h) {
        const id = newId('k');
        const snap = (v: number) => snapIf(ctx.state.board.snap, v);
        const columnId = h.columnId;
        commit((b) => C.moveItems(b, d.cardId, d.roots, { newList: { id, x: snap(h.newList.x), y: snap(h.newList.y), columnId } }), {
          ui: { itemDrag: null, itemSel: null, selection: [id] },
        });
        return requestSettle([columnId ?? id]);
      }
      commit((b) => {
        const board = C.moveItems(b, d.cardId, d.roots, { cardId: h.cardId, drop: h.drop });
        const dst = board.cards[h.cardId];
        const shown = new Set(dst?.kind === 'todo' ? C.shownIds(dst.items) : []);
        const keep = d.roots.length > 1 ? d.allIds.filter((id) => shown.has(id)) : null; // not what folded items hide
        const ui = { itemDrag: null, itemSel: keep ? { cardId: h.cardId, anchor: d.roots[0], ids: keep } : null };
        return { board, ui: board.cards[d.cardId] ? ui : { ...ui, selection: [h.cardId] } };
      });
    },
  };
  return actions;
}
