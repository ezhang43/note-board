import { duplicateBoards } from '../../model/duplicate';
import { serializeWorkspace } from '../../model/workspace';
import type { StoreContext } from '../core';
import { overLimit } from '../syncLimits';

// Duplicating a whole board (owner request, 2027-01-02). Like a new board, a copy isn't undone with Ctrl+Z.

export function duplicateActions(ctx: StoreContext) {
  return {
    /**
     * Makes a separate copy of board `id` and the boards inside it (every item unticked with `untickAll`)
     * and opens it: 'copied'. 'full', changing nothing, when the person's own boards would then pass the
     * online limit (boards in a share are saved apart and don't count; their copies do). Null when the board is gone.
     */
    duplicateBoard(id: string, untickAll: boolean): 'copied' | 'full' | null {
      const ws = ctx.workspace();
      const made = duplicateBoards(ws, id, untickAll);
      if (!made) return null;
      const own = Object.entries(ws.boards).filter(([at]) => at === ws.home || !ctx.state.ui.shares.some((s) => s.boards.includes(at)));
      if (overLimit(serializeWorkspace({ ...ws, boards: { ...Object.fromEntries(own), ...made.boards } }))) return 'full';
      ctx.setOthers((o) => ({ ...o, ...made.boards }));
      ctx.openBoard(made.id);
      return 'copied';
    },
  };
}
