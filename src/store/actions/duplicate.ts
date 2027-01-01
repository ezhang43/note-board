import { copyFacts, duplicateBoards } from '../../model/duplicate';
import { serializeWorkspace, type Workspace } from '../../model/workspace';
import type { StoreContext } from '../core';
import { overLimit } from '../syncLimits';

// Duplicating a whole board (owner request, 2027-01-02). Like a new board, a copy isn't undone with Ctrl+Z.

export function duplicateActions(ctx: StoreContext) {
  /** Every board as the screen shows it: an old version being looked at stands in for the open board. */
  const shown = (): Workspace => {
    const ws = ctx.workspace();
    const { preview } = ctx.state.ui;
    return preview ? { ...ws, boards: { ...ws.boards, [ctx.state.boards.open]: preview.board } } : ws;
  };
  return {
    /** What duplicating board `id` would take along (see copyFacts). */
    factsToDuplicate: (id: string) => copyFacts(shown(), id),
    /**
     * Makes a separate copy of board `id` and the boards inside it (every item unticked with `untickAll`)
     * and opens it: 'copied'. Otherwise nothing changes: 'loading' while it isn't yet known which boards are
     * shared, 'full' when the person's own boards would then pass the online limit (boards in a share are saved
     * apart and don't count; their copies do), and null when the board is gone.
     */
    duplicateBoard(id: string, untickAll: boolean): 'copied' | 'full' | 'loading' | null {
      const { shares, sharesKnown } = ctx.state.ui;
      if (!sharesKnown) return 'loading';
      const made = duplicateBoards(shown(), id, untickAll);
      if (!made) return null;
      const ws = ctx.workspace();
      const own = Object.entries(ws.boards).filter(([at]) => at === ws.home || !shares.some((s) => s.boards.includes(at)));
      if (overLimit(serializeWorkspace({ ...ws, boards: { ...Object.fromEntries(own), ...made.boards } }))) return 'full';
      ctx.setOthers((o) => ({ ...o, ...made.boards }));
      ctx.openBoard(made.id);
      return 'copied';
    },
  };
}
