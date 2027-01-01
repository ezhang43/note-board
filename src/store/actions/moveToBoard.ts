import { shownName } from '../../model/board';
import { insideBoards, movedBlocks, opensBoards, putBlocks } from '../../model/moveToBoard';
import { serializeShare } from '../../model/sharing';
import { boardTree, serializeWorkspace } from '../../model/workspace';
import type { StoreContext } from '../core';
import { overLimit } from '../syncLimits';
import { blocksText } from './blocks';

// Moving cards and containers to another board (owner request, 2027-01-02, roadmap #21): the Move to board dialog
// (Arrange menu) for the selected blocks, and blocks dropped on a board card.

export type MoveActions = ReturnType<typeof moveActions>;

/** Said when moveToBoard answers 'full'. */
export const MOVE_FULL_NOTE = 'Nothing was moved: that board would pass the 900,000-character online limit.';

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

  /**
   * Whether blocks `ids` would make what board `to` is saved online with too big to be saved, while the board they leave is
   * saved without them (each share is saved apart from the person's own boards): they would then be on this device only.
   */
  function overfills(ids: string[], to: string): boolean {
    const { ui, board, boards } = ctx.state;
    const shareOf = (id: string) => ui.shares.find((s) => s.boards.includes(id));
    const into = shareOf(to);
    if (into === shareOf(boards.open)) return false;
    const ws = ctx.workspace();
    const after = { ...ws.boards, [to]: putBlocks(ws.boards[to], movedBlocks(board, ids, ws.boards[to], ctx.measured)) };
    const together = Object.fromEntries(Object.entries(after).filter(([id]) => shareOf(id) === into));
    return overLimit(into ? serializeShare(into.root, together) : serializeWorkspace({ ...ws, boards: together }));
  }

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
      if (overfills(ids, to)) return 'full';
      const text = `Moved ${blocksText(ctx.state.board, ids)} to “${shownName(ctx.workspace().boards[to].name)}”`;
      return ctx.deleting(text, () => ctx.moveBlocks(ids, to));
    },
  };
}
