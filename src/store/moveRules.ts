import { insideBoards, movedBlocks, opensBoards, putBlocks } from '../model/moveToBoard';
import { serializeShare, viewOnly } from '../model/sharing';
import type { MeasuredHeight } from '../model/layout';
import type { Board } from '../model/types';
import { serializeWorkspace, type Workspace } from '../model/workspace';
import { overLimit } from './syncLimits';
import type { Ui } from './types';

// What a move to another board must pass (actions/moveToBoard.ts), asked again when it is redone or undone (core.ts).

export interface MoveState {
  ui: Pick<Ui, 'shares' | 'sharesKnown' | 'preview' | 'publicView'>;
  /** Every board, the one the blocks leave among them. */
  ws: Workspace;
  measured: MeasuredHeight;
}

const locked = ({ ui }: MoveState, id: string) => ui.publicView || viewOnly(ui.shares, id);

/**
 * Whether blocks `ids` of board `from` may go to board `to`. Not while it isn't known which boards are shared, off or onto
 * a board that is only viewed here (or may be: the server would refuse the blocks there after they had already gone from
 * this board), and never a board card into the board it opens.
 */
export function mayMove(s: MoveState, from: string, ids: string[], to: string): boolean {
  const { ui, ws } = s;
  return (
    ui.sharesKnown && !ui.preview && !locked(s, from) && to !== from && !!ws.boards[to] &&
    !insideBoards(ws, opensBoards(ws.boards[from], ids)).has(to) &&
    ui.shares.every((x) => x.owner || !x.boards.includes(to) || x.role === 'edit')
  );
}

const shareOf = ({ ui }: MoveState, id: string) => ui.shares.find((s) => s.boards.includes(id));

/** Whether what board `id` is saved online with would be too big to be saved, were that board `board`. */
function tooBig(s: MoveState, id: string, board: Board): boolean {
  const into = shareOf(s, id);
  const together = Object.fromEntries(Object.entries({ ...s.ws.boards, [id]: board }).filter(([b]) => shareOf(s, b) === into));
  return overLimit(into ? serializeShare(into.root, together) : serializeWorkspace({ ...s.ws, boards: together }));
}

/** Whether boards `a` and `b` are saved online apart (each share is saved apart from the person's own boards). */
const apart = (s: MoveState, a: string, b: string) => shareOf(s, a) !== shareOf(s, b);

/**
 * Whether blocks `ids` of board `from` would make what board `to` is saved online with too big to be saved, while the board
 * they leave is saved without them: they would then be on this device only.
 */
export function overfills(s: MoveState, from: string, ids: string[], to: string): boolean {
  if (!apart(s, from, to)) return false;
  return tooBig(s, to, putBlocks(s.ws.boards[to], movedBlocks(s.ws.boards[from], ids, s.ws.boards[to], s.measured)));
}

/** Whether putting board `from` back as `board` (an undone move from `to`) would not be saved online, as it is saved apart from `to`. */
export function noRoomBack(s: MoveState, from: string, board: Board, to: string): boolean {
  return apart(s, from, to) && tooBig(s, from, board);
}
