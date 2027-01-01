import { shownName } from '../../model/board';
import { insideBoards, opensBoards } from '../../model/moveToBoard';
import { boardTree } from '../../model/workspace';
import type { StoreContext } from '../core';
import { blocksText } from './blocks';

// Moving cards and containers to another board (owner request, 2027-01-02, roadmap #21): the Move to board dialog
// (Arrange menu) for the selected blocks, and blocks dropped on a board card.

export type MoveActions = ReturnType<typeof moveActions>;

/** `hidden`: the Journal, Habits and Main checklist boards, left out as in the Boards menu. */
export function moveActions(ctx: StoreContext, hidden: () => string[]) {
  /**
   * Every board in the Boards menu order, and whether blocks `ids` can go to it. None of them while it isn't known which
   * boards are shared, and not one that is only viewed here (or may be): the server would refuse the blocks there after
   * they had already gone from this board.
   */
  function moveTargets(ids: string[]): { id: string; depth: number; takes: boolean }[] {
    const { ui, board, boards } = ctx.state;
    const ws = ctx.workspace();
    const skip = hidden();
    const can = ui.sharesKnown && !ui.preview && !ctx.viewOnly();
    const closed = insideBoards(ws, opensBoards(board, ids));
    const mayEdit = (id: string) => ui.shares.every((s) => s.owner || !s.boards.includes(id) || s.role === 'edit');
    return boardTree(ws)
      .filter(({ id }) => !skip.includes(id))
      .map((row) => ({ ...row, takes: can && row.id !== boards.open && !closed.has(row.id) && mayEdit(row.id) }));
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
    /** Moves blocks `ids` of the open board to board `to` and says so, with Undo. False when that board can't take them. */
    moveToBoard(ids: string[], to: string): boolean {
      if (!canMoveTo(ids, to)) return false;
      const text = `Moved ${blocksText(ctx.state.board, ids)} to “${shownName(ctx.workspace().boards[to].name)}”`;
      return ctx.deleting(text, () => ctx.moveBlocks(ids, to));
    },
  };
}
