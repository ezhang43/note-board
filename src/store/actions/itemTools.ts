import * as B from '../../model/board';
import { createCard, newId } from '../../model/cards';
import * as C from '../../model/checklist';
import { CARD_W, NEW_BLOCK_H } from '../../model/constants';
import { copyOntoList, sortLevel, type SortOrder } from '../../model/itemTools';
import { spotForNewBlock } from '../../model/layout';
import { CHECKLIST_NAME, CHECKLIST_TITLE, checklistCardOf, findChecklistBoard } from '../../model/mainChecklist';
import type { TodoCard } from '../../model/types';
import { announce } from '../announce';
import type { StoreContext } from '../core';

// Sorting a checklist, and copying one of its items to the Main checklist (idea #29).
// `ctx` is the board the item is on (the open one, or the Checklist panel's).

export function itemToolActions(ctx: StoreContext) {
  return {
    /**
     * Sorts the level the item is on once: one undo step, and nothing when it is already in order.
     * `caret`: where the cursor was in the item's text, if it was there, to put it back after its row moves.
     */
    sortItems(cardId: string, itemId: string, order: SortOrder, caret: number | null = null) {
      const card = ctx.state.board.cards[cardId];
      const items = card?.kind === 'todo' ? sortLevel(card.items, itemId, order) : null;
      if (!items) return;
      if (ctx.commit((b) => C.editItems(b, cardId, () => items), { ui: { itemSel: null, ...(caret !== null && { focusItem: itemId, focusOffset: caret }) } })) announce('Sorted');
    },
    /**
     * Adds a copy of the item and its sub-items to the end of the Main checklist, as one undo step there
     * (never on this board, which is left as it is, so no undo can lose the item). Makes the Main checklist
     * when there is none. 'loading' while it isn't yet known which boards are shared.
     */
    copyToChecklist(cardId: string, itemId: string): 'copied' | 'loading' | null {
      const { ui, board } = ctx.state;
      const from = board.cards[cardId];
      const item = from?.kind === 'todo' ? C.findItem(from.items, itemId)?.item : null;
      if (!item || ui.preview) return null;
      if (!ui.sharesKnown) return 'loading';
      let id = findChecklistBoard(ctx.workspace(), ui.shares.flatMap((s) => s.boards));
      if (!id) {
        const made = newId('b');
        ctx.setOthers((o) => ({ ...o, [made]: { ...B.createBoard(), name: CHECKLIST_NAME } }));
        id = made;
      }
      const list = checklistCardOf(ctx.workspace().boards[id]);
      const blank = createCard('todo') as TodoCard;
      const cardTo = list?.id ?? blank.id;
      const items = copyOntoList(list?.items ?? blank.items, item);
      ctx.commitTo(id, (b) => {
        if (list) return C.editItems(b, list.id, () => items);
        const spot = spotForNewBlock(b, CARD_W, NEW_BLOCK_H.todo, { x: 0, y: 0 }, () => undefined);
        return B.addCard(b, { ...blank, title: CHECKLIST_TITLE, items }, { type: 'loose', ...spot });
      });
      if (checklistCardOf(ctx.workspace().boards[id])?.id !== cardTo) return null;
      announce('Copied to the Main checklist');
      return 'copied';
    },
  };
}
