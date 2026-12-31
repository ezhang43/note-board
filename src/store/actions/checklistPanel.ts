import * as B from '../../model/board';
import { createCard, newId } from '../../model/cards';
import * as C from '../../model/checklist';
import { cleanUp, dayKey } from '../../model/completed';
import { CARD_W, NEW_BLOCK_H } from '../../model/constants';
import { CHECKLIST_NAME, CHECKLIST_TITLE, EVENING_TITLE, LATER_TITLE, checklistCardOf, eveningCardOf, findChecklistBoard, laterCardOf } from '../../model/mainChecklist';
import { spotForNewBlock } from '../../model/layout';
import type { TodoCard } from '../../model/types';
import { announce, count } from '../announce';
import type { StoreContext } from '../core';

// The Main checklist side panel (owner request, 2026-11-12): one checklist kept on the person's own
// hidden "Main checklist" board, each change on that board's own undo history.
// Also holds collapsible "This Evening" and "Later" divider sections on that same board.

type Section = 'main' | 'evening' | 'later';

const finderOf = (section: Section) => (section === 'evening' ? eveningCardOf : section === 'later' ? laterCardOf : checklistCardOf);
const titleOf = (section: Section) => (section === 'evening' ? EVENING_TITLE : section === 'later' ? LATER_TITLE : CHECKLIST_TITLE);

export function checklistPanelActions(ctx: StoreContext) {
  const sharedIds = () => ctx.state.ui.shares.flatMap((s) => s.boards);
  const checklistId = () => findChecklistBoard(ctx.workspace(), sharedIds());

  function startSection(section: Section, text: string): { board: string; card: string; item: string } | null {
    if (ctx.state.ui.preview) return null;
    const find = finderOf(section);
    let id = checklistId();
    if (id && find(ctx.workspace().boards[id])) return null;
    if (!id) {
      const made = newId('b');
      ctx.setOthers((o) => ({ ...o, [made]: { ...B.createBoard(), name: CHECKLIST_NAME } }));
      id = made;
    }
    const blank = createCard('todo') as TodoCard;
    const item = { ...blank.items[0], text };
    const card: TodoCard = { ...blank, title: titleOf(section), items: [item] };
    // Placed with guessed heights (the board isn't drawn), and tidied if that board is ever opened.
    ctx.commitTo(id, (b) => B.addCard(b, card, { type: 'loose', ...spotForNewBlock(b, CARD_W, NEW_BLOCK_H.todo, { x: 0, y: 0 }, () => undefined) }));
    if (find(ctx.workspace().boards[id])?.id !== card.id) return null;
    ctx.updateUi({ focusItem: item.id, focusOffset: text.length, itemSel: null });
    return { board: id, card: card.id, item: item.id };
  }

  function toggleSection(section: 'evening' | 'later') {
    if (ctx.state.ui.preview) return;
    const id = checklistId();
    const card = id ? finderOf(section)(ctx.workspace().boards[id]) : null;
    if (!id || !card) return;
    ctx.commitTo(id, (b) => B.toggleCollapsed(b, card.id));
    const sel = ctx.state.ui.itemSel;
    if (sel && (sel.cardId === card.id || sel.lists?.some((l) => l.cardId === card.id))) ctx.updateUi({ itemSel: null });
  }

  return {
    /** The board the Checklist panel shows and changes, or null before it first opens. */
    checklistBoard: checklistId,
    /**
     * Open or close the Checklist panel on the left (owner request, 2026-11-12). Opening changes nothing, as with
     * Habits, so a device holding an old offline copy has nothing of its own to upload over a newer online one: with
     * no list yet the panel shows an empty one, and `startChecklist` makes it on the first typing. On a phone
     * (`phone`) it takes the whole screen, so the right-hand panel closes.
     */
    openChecklist(phone = false): 'loading' | null {
      const { ui } = ctx.state;
      if (ui.checklistOpen) {
        // Items selected in the panel go with it, so keys (Ctrl + / −, Delete) never act on a list no longer shown.
        // On the Main checklist board itself the list is the board's own, and its selection stays.
        const panelSel = !!ui.itemSel && !ctx.state.board.cards[ui.itemSel.cardId];
        ctx.updateUi(panelSel ? { checklistOpen: false, itemSel: null } : { checklistOpen: false });
        return null;
      }
      if (!ui.sharesKnown) return 'loading';
      ctx.updateUi({ preview: null }); // an old version being looked at is put away first
      const id = checklistId();
      // As the Journal opens with the cursor in today's page, the cursor goes to the end of the last item (not on a
      // phone, where the keyboard would cover the list before the person has looked at it).
      const last = id ? checklistCardOf(ctx.workspace().boards[id])?.items.at(-1) : undefined;
      ctx.updateUi({
        checklistOpen: true,
        itemSel: null,
        ...(phone ? { sidePanel: null, historyOpen: false, completedSteps: null } : last && { focusItem: last.id, focusOffset: last.text.length }),
      });
      return null;
    },
    /**
     * The first change in the panel's empty main list (typing `text` into it). Makes the "Main checklist" board if there
     * is none (not an undo step, as with Habits) and its main checklist holding `text`, as one change on that board's
     * undo, in a free spot so it covers nothing already there. The cursor goes to the end of the text. Nothing (null)
     * while an old version is shown, or when the list already exists.
     */
    startChecklist: (text: string) => startSection('main', text),
    /** The first change in the panel's empty "This Evening" section: makes the board if needed and its "This Evening" checklist. */
    startEvening: (text: string) => startSection('evening', text),
    /** The first change in the panel's empty "Later" section: makes the board if needed and its "Later" checklist. */
    startLater: (text: string) => startSection('later', text),
    /** Collapse or expand the "This Evening" section on the Main checklist board (saved and undoable). */
    toggleEvening: () => toggleSection('evening'),
    /** Collapse or expand the "Later" section on the Main checklist board (saved and undoable). */
    toggleLater: () => toggleSection('later'),
    /**
     * Move one checklist item (with its sub-items) between sections in the Main checklist panel in one undo step,
     * lazily creating the destination card if needed and unfolding it if collapsed so the moved item stays visible.
     */
    moveChecklistItemSection(cardId: string, itemId: string, target: 'main' | 'evening') {
      if (ctx.state.ui.preview) return;
      const id = checklistId();
      if (!id) return;
      let moved = false;
      ctx.commitTo(id, (b) => {
        const src = b.cards[cardId];
        if (!src || src.kind !== 'todo' || !C.findItem(src.items, itemId)) return b;
        const dst = finderOf(target)(b);
        if (dst && dst.id === cardId) return b;
        if (dst) {
          let next = dst.collapsed ? B.toggleCollapsed(b, dst.id) : b;
          const hadSingleBlank = dst.items.length === 1 && !dst.items[0].text.trim() && !dst.items[0].done && !dst.items[0].children.length;
          next = C.moveItems(next, cardId, [itemId], { cardId: dst.id, drop: { mode: 'append' } });
          if (hadSingleBlank) {
            const after = next.cards[dst.id];
            if (after?.kind === 'todo' && after.items.length > 1 && after.items[0].id === dst.items[0].id) {
              next = B.updateCard(next, dst.id, (c) => (c.kind === 'todo' ? { ...c, items: c.items.slice(1) } : c));
            }
          }
          moved = next !== b;
          return next;
        }
        const spot = spotForNewBlock(b, CARD_W, NEW_BLOCK_H.todo, { x: 0, y: 0 }, () => undefined);
        const next = C.moveItems(b, cardId, [itemId], { newList: { id: newId('k'), x: spot.x, y: spot.y, title: titleOf(target) } });
        moved = next !== b;
        return next;
      });
      if (moved) {
        ctx.updateUi({ itemSel: null });
        announce(target === 'evening' ? 'Moved to This Evening' : 'Moved to daytime');
      }
    },
    /** Clean up ticked items from the main checklist, This Evening, and Later in one undo step on the Main checklist board. */
    cleanUpChecklist(now: Date = new Date()): number {
      if (ctx.state.ui.preview) return 0;
      const id = checklistId();
      const board = id ? ctx.workspace().boards[id] : null;
      if (!id || !board) return 0;
      const ids = [checklistCardOf(board)?.id, eveningCardOf(board)?.id, laterCardOf(board)?.id].filter((c): c is string => !!c);
      if (!ids.length) return 0;
      let moved = 0;
      ctx.commitTo(id, (b) => {
        const result = cleanUp(b, dayKey(now), { type: 'loose', x: 0, y: 0 }, undefined, ids);
        if (!result.count) return b;
        moved = result.count;
        return result.board;
      });
      if (moved) {
        ctx.updateUi({ itemSel: null, confirm: null });
        announce(`${count(moved, 'item')} moved to the Completed panel`);
      }
      return moved;
    },
    /**
     * The Main checklist board whose cleaned-up items the Completed panel shows with the open board's (owner,
     * 2026-11-13), or null: when there is none, while it is the open board (shown once, as the board's own), and
     * while it isn't yet known which boards are shared (a share's "Main checklist" could be taken for it).
     */
    completedChecklist(): string | null {
      if (!ctx.state.ui.sharesKnown) return null;
      const id = checklistId();
      return id && id !== ctx.state.boards.open ? id : null;
    },
    /** Ctrl+Z / Ctrl+Y in the Checklist panel: on the Main checklist board's own history, whichever board is open. */
    undoChecklist() {
      const id = checklistId();
      if (id) ctx.undoOn(id, 'undo');
    },
    redoChecklist() {
      const id = checklistId();
      if (id) ctx.undoOn(id, 'redo');
    },
  };
}
