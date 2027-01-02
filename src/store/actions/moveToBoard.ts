import { shownName } from '../../model/board';
import { boardTree } from '../../model/workspace';
import type { StoreContext } from '../core';
import { mayMove, overfills, type MoveState } from '../moveRules';
import { blocksText } from './blocks';

// Moving cards and containers to another board (owner request, 2027-01-02, roadmap #21): the Move to board dialog
// (Arrange menu) for the selected blocks, and blocks dropped on a board card.

export type MoveActions = ReturnType<typeof moveActions>;

/** Said when moveToBoard answers 'full'. */
export const MOVE_FULL_NOTE = 'Nothing was moved: that board would pass the 900,000-character online limit.';

/** `hidden`: the Journal, Habits and Main checklist boards, left out as in the Boards menu. */
export function moveActions(ctx: StoreContext, hidden: () => string[]) {
  const rules = (): MoveState => ({ ui: ctx.state.ui, ws: ctx.workspace(), measured: ctx.measured });

  /** Every board in the Boards menu order, and whether blocks `ids` of the open board can go to it (`mayMove`). */
  function moveTargets(ids: string[]): { id: string; depth: number; takes: boolean }[] {
    const now = rules();
    const skip = hidden();
    return boardTree(now.ws)
      .filter(({ id }) => !skip.includes(id))
      .map((row) => ({ ...row, takes: mayMove(now, ctx.state.boards.open, ids, row.id) }));
  }
  const canMoveTo = (ids: string[], to: string) => moveTargets(ids).some((t) => t.id === to && t.takes);

  return {
    moveTargets,
    canMoveTo,
    /** Opens the Move to board dialog for the selected blocks (nothing selected, or a board that can't be changed: nothing). */
    openMove() {
      if (ctx.viewOnly() || ctx.state.ui.preview || !ctx.liveSelection(ctx.state.board).length) return;
      ctx.updateUi({ moveOpen: true });
    },
    closeMove: () => ctx.updateUi({ moveOpen: false }),
    /** Moves blocks `ids` of the open board to board `to` and says so, with Undo. Nothing changes when that board can't take them (false) or has no room online ('full'). */
    moveToBoard(ids: string[], to: string): boolean | 'full' {
      if (!canMoveTo(ids, to)) return false;
      if (overfills(rules(), ctx.state.boards.open, ids, to)) return 'full';
      const text = `Moved ${blocksText(ctx.state.board, ids)} to “${shownName(ctx.workspace().boards[to].name)}”`;
      return ctx.deleting(text, () => ctx.moveBlocks(ids, to));
    },
  };
}
