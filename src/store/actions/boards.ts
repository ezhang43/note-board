import { listedBoards, tuckedBoards, withArchived, withoutArchived } from '../../model/archive';
import * as B from '../../model/board';
import { createBoardCard, newId } from '../../model/cards';
import { CARD_W, NEW_BLOCK_H } from '../../model/constants';
import { hiddenChecklist } from '../../model/mainChecklist';
import { hiddenHabits } from '../../model/habits';
import { hiddenJournal } from '../../model/journal';
import { spotForNewBlock } from '../../model/layout';
import { deleteFromTrash, restoreFromTrash, type TrashedBoard } from '../../model/trash';
import { MAX_SCENES, captureScene, cleanSceneName, sceneView } from '../../model/scenes';
import type { Board, Scene } from '../../model/types';
import { ARCHIVE_ID, boardNeighbor, boardTree, pathTo, withoutBoard, type Workspace } from '../../model/workspace';
import { boardRights, restorable } from '../../model/sharing';
import type { StoreContext } from '../core';

// Several boards, and boards inside boards (owner request, 2026-10-05): opening, adding and
// deleting boards. Undo belongs to each board; adding or deleting a board itself isn't undone
// (a deleted board can be brought back from Version history).

const blankBoard = (): Board => ({ ...B.createBoard(), name: '' });

export function boardActions(ctx: StoreContext) {
  const { commit, setOthers, setTrash, openBoard } = ctx;
  const sharedIds = () => ctx.state.ui.shares.flatMap((s) => s.boards);
  /** The Journal, Habits and Main checklist boards left out of the Boards menu and Ctrl+arrows: never the open one, none until shares are known. */
  const hidden = (): string[] => {
    if (!ctx.state.ui.sharesKnown) return [];
    const ws = ctx.workspace();
    return [hiddenJournal(ws, sharedIds()), hiddenHabits(ws, sharedIds()), hiddenChecklist(ws, sharedIds())].filter((id): id is string => !!id && id !== ctx.state.boards.open);
  };
  /** Hidden special boards (Journal, Habits, Main checklist) that can never be deleted into Trash. */
  const specialHiddenIds = (ws: Workspace): string[] => {
    if (!ctx.state.ui.sharesKnown) return [];
    return [hiddenJournal(ws, sharedIds()), hiddenHabits(ws, sharedIds()), hiddenChecklist(ws, sharedIds())].filter((id): id is string => !!id);
  };

  /** Whether board `id` may be deleted here: never before shares are known, never home, a hidden special board (open or not), or a board this person may not delete (boardRights). */
  const canDeleteBoard = (id: string): boolean => {
    const ws = ctx.workspace();
    // Not until it is known which boards are shared (and so which are hidden special boards).
    return ctx.state.ui.sharesKnown && !!ws.boards[id] && boardRights(ctx.state.ui.shares, id, ws.home).delete && !specialHiddenIds(ws).includes(id);
  };

  /** Whether board `id` may be archived here: as for deleting, but any board in a share may be (it only leaves this person's own menu), and not one already out of the menu. */
  const canArchiveBoard = (id: string): boolean => {
    const ws = ctx.workspace();
    return ctx.state.ui.sharesKnown && !!ws.boards[id] && id !== ws.home && id !== ARCHIVE_ID && !specialHiddenIds(ws).includes(id) && !tuckedBoards(ws).has(id);
  };
  /** Saves the list of archived boards as it is in `ws`. Like adding or deleting a board, not undoable. */
  const setArchive = ({ boards: { [ARCHIVE_ID]: list } }: Workspace) =>
    setOthers((o) => {
      if (list === o[ARCHIVE_ID]) return o;
      const { [ARCHIVE_ID]: _before, ...rest } = o;
      return list ? { ...rest, [ARCHIVE_ID]: list } : rest;
    });
  /** The boards among which board `id` has its place: as the Boards menu lists them, or all of them when `id` is out of the menu itself. */
  const around = (id: string): Workspace => {
    const all = ctx.workspace();
    return tuckedBoards(all).has(id) ? all : listedBoards(all, id);
  };
  /** The board above `id`, as its path shows it; home when there is none. */
  const boardAbove = (id: string): string => pathTo(around(id), id).at(-2) ?? ctx.state.boards.home;

  /** Whether deleting board `id` puts it in this person's Trash: not one in a share someone else shared with them. */
  const deleteGoesToTrash = (id: string): boolean => !restorable(ctx.state.ui.shares, [id]).kept.length;

  /**
   * Takes board `id` and every card that opens it away; `trash` says what Trash becomes. If it is
   * open, the board above it opens first. Boards inside it are kept and stand alone.
   */
  const removeBoard = (id: string, trash: (ws: Workspace, after: Workspace) => Record<string, TrashedBoard>) => {
    ctx.updateUi({ preview: null }); // an old version being looked at is put away first, so the card removal isn't refused
    const ws = ctx.workspace();
    const after = withoutBoard(ws, id);
    const nextTrash = trash(ws, after);
    if (ctx.state.boards.open === id) openBoard(boardAbove(id));
    const open = ctx.state.boards.open;
    // The cards on the open board go as an ordinary change (Ctrl+Z shows them as deleted boards).
    if (after.boards[open] !== ctx.state.board) {
      commit((b) => B.deleteBlocks(b, Object.values(b.cards).filter((c) => c.kind === 'board' && c.boardId === id).map((c) => c.id)), { ui: { selection: [] } });
    }
    setOthers(() => {
      const others = { ...after.boards };
      delete others[open];
      return others;
    });
    setTrash(() => nextTrash);
  };

  return {
    /** The boards the Boards menu leaves out, never the open one: the panels' own boards, and the archived ones with the boards inside them. */
    hiddenBoards: (): string[] => [...new Set([...hidden(), ...tuckedBoards(ctx.workspace())])].filter((id) => id !== ctx.state.boards.open),
    /** The Boards menu's rows, in order. */
    listedBoards(): ReturnType<typeof boardTree> {
      const skip = hidden();
      return boardTree(listedBoards(ctx.workspace(), ctx.state.boards.open)).filter(({ id }) => !skip.includes(id));
    },
    canDeleteBoard,
    deleteGoesToTrash,
    canArchiveBoard,
    /**
     * Archives board `id` (owner request, 2027-01-02): it leaves the Boards menu, with the boards inside it, until it is
     * brought back. If the open board goes with it, the board above opens. Returns whether it was archived.
     */
    archiveBoard(id: string): boolean {
      if (!canArchiveBoard(id)) return false;
      ctx.updateUi({ preview: null }); // an old version being looked at is put away first
      const above = boardAbove(id);
      const after = withArchived(ctx.workspace(), id);
      setArchive(after);
      if (tuckedBoards(after).has(ctx.state.boards.open)) openBoard(above);
      return true;
    },
    /** Brings an archived board back to the Boards menu (with the archived board it is inside, if any). Which board is open stays as it is. */
    bringBackBoard: (id: string) => setArchive(withoutArchived(ctx.workspace(), id)),
    openBoard,
    /** A board's name ('' if unnamed or gone). */
    boardName(id: string): string {
      const { board, boards } = ctx.state;
      return id === boards.open ? board.name : (boards.others[id]?.name ?? '');
    },
    /** The boards from the top down to the open one, for going back up. */
    pathToOpen: () => pathTo(around(ctx.state.boards.open), ctx.state.boards.open),
    /** Ctrl+arrow keys: opens the next / previous / parent / first inner board and returns its id; null (nothing opens) at an end. */
    moveBoard(move: Parameters<typeof boardNeighbor>[2]): string | null {
      // The hidden Journal, Habits and Main checklist boards are passed over, as in the Boards menu.
      // So are the archived ones, except for going up or down from one of them.
      const { open } = ctx.state.boards;
      const ws = move === 'up' || move === 'down' ? around(open) : listedBoards(ctx.workspace(), open);
      const skip = hidden();
      let id = boardNeighbor(ws, open, move);
      while (id && skip.includes(id)) id = boardNeighbor(ws, id, move);
      if (id) openBoard(id);
      return id && ctx.state.boards.open === id ? id : null;
    },
    /** New board: a fresh, unnamed board on its own (not inside another), opened straight away. */
    newBoard(): string {
      const id = newId('b');
      setOthers((o) => ({ ...o, [id]: blankBoard() }));
      openBoard(id);
      return id;
    },
    /** Saves the current camera center + zoom as a named scene on the open board (undoable). */
    addScene(name: string): Scene | null {
      if (ctx.viewOnly() || ctx.state.ui.preview) return null;
      const cur = ctx.state.board.scenes ?? [];
      if (cur.length >= MAX_SCENES) return null;
      const fallback = `View ${cur.length + 1}`;
      const scene = captureScene(ctx.state.view, ctx.viewportSize(), cleanSceneName(name, fallback));
      const committed = commit((b) => {
        const list = b.scenes ?? [];
        if (list.length >= MAX_SCENES) return null;
        return { ...b, scenes: [...list, scene] };
      });
      return committed ? scene : null;
    },
    /** Renames a saved camera scene on the open board (undoable). */
    renameScene(id: string, name: string) {
      const trimmed = name.replace(/\s+/g, ' ').trim();
      if (!trimmed) return;
      commit((b) => {
        const list = b.scenes;
        if (!list?.some((s) => s.id === id)) return null;
        const clean = cleanSceneName(trimmed);
        return { ...b, scenes: list.map((s) => (s.id === id ? { ...s, name: clean } : s)) };
      });
    },
    /** Removes a saved camera scene from the open board (undoable; drops `scenes` when empty). */
    deleteScene(id: string) {
      commit((b) => {
        const list = b.scenes;
        if (!list?.some((s) => s.id === id)) return null;
        const next = list.filter((s) => s.id !== id);
        if (next.length) return { ...b, scenes: next };
        const { scenes: _dropped, ...rest } = b;
        return rest;
      });
    },
    /** Pans and zooms the viewport to a saved scene (view-only: works on read-only & public pages, never undoable). */
    goToScene(scene: Scene) {
      const target = sceneView(scene, ctx.viewportSize());
      ctx.updateView((v) => ({ ...v, ...target }));
    },
    /** Adds a freshly cloned private board to this workspace and opens it straight away. */
    addBoardFromCopy(board: Board): string {
      const id = newId('b');
      setOthers((o) => ({ ...o, [id]: board }));
      openBoard(id);
      return id;
    },
    /** Adds boards tried before signing in (src/sync/trialOffer.ts) beside the ones here, changing none of those, and opens `open`. */
    addBoards(added: Record<string, Board>, open: string | null) {
      setOthers((o) => ({ ...added, ...o }));
      if (open) openBoard(open);
    },
    /** Puts new contents into boards already here, as ordinary changes (each one undo step on its board). */
    updateBoards(changed: Record<string, Board>) {
      for (const [id, board] of Object.entries(changed)) ctx.commitTo(id, () => board);
    },
    /**
     * Add a board here: a new board inside this one, with a card on this board that opens it ('' on a read-only board).
     * The card is placed like a new card (into the selected column, else the middle of the screen).
     */
    addBoardCard(): string {
      if (ctx.viewOnly()) return ''; // not on a read-only board (job 161), where the card couldn't go
      const id = newId('b');
      setOthers((o) => ({ ...o, [id]: blankBoard() }));
      const card = createBoardCard(id);
      const { board, ui } = ctx.state;
      const selected = ui.selection.length === 1 ? ui.selection[0] : null;
      const place =
        B.placementForNewCard(board, selected) ??
        ({ type: 'loose', ...spotForNewBlock(board, CARD_W, NEW_BLOCK_H.board, ctx.screenCentre(), ctx.measured) } as const);
      commit((b) => B.addCard(b, card, place), { ui: { selection: [card.id], itemSel: null } });
      ctx.requestSettle([place.type === 'column' ? place.columnId : card.id]);
      return id;
    },
    /**
     * Delete a board and every card that opens it (the home board, hidden special boards, and boards
     * shared with this person never). The deleted board goes to Trash for 30 days with its board cards'
     * places. If it is open, the board above it opens first. Boards inside it are kept and stand alone.
     */
    deleteBoard(id: string) {
      if (!canDeleteBoard(id)) return;
      // A board in a share someone else shared with this person (one inside it, with Can edit) is
      // deleted as before but isn't theirs to keep in Trash.
      const toTrash = deleteGoesToTrash(id);
      removeBoard(id, (ws, after) => (toTrash ? (after.trash ?? {}) : (ws.trash ?? {})));
    },
    /**
     * A board this person shared was deleted for everyone (here, or on another of their devices):
     * it goes from here whatever else is still loading. Their Trash keeps the entry another device
     * already synced for it (with its cards' places); otherwise it gets one now.
     */
    shareDeleted(id: string) {
      const ws = ctx.workspace();
      if (id === ws.home || !ws.boards[id]) return;
      removeBoard(id, (before, after) => (before.trash?.[id] ? before.trash : (after.trash ?? {})));
    },
    /**
     * Restore a board from Trash: puts the board back with its contents, removes it from Trash, and
     * puts its board cards back in their places (falling back to loose on home). Adding cards to each
     * target board is one undoable change on that board; Ctrl+Z never loses the restored board itself.
     * 'loading' (changing nothing) while it isn't yet known which boards are shared.
     */
    restoreTrashedBoard(id: string): 'loading' | undefined {
      const ws = ctx.workspace();
      if (!ws.trash?.[id] || ws.boards[id]) return;
      if (!ctx.state.ui.sharesKnown) return 'loading';
      ctx.updateUi({ preview: null }); // an old version being looked at is put away first
      // Cards with no place left go on home: near the middle of the screen when home is open, else near its top left.
      const homeOpen = ctx.state.boards.open === ws.home;
      const restored = restoreFromTrash(ws, id, {
        centre: homeOpen ? ctx.screenCentre() : undefined,
        measured: homeOpen ? ctx.measured : undefined,
        skipBoard: (bid) => ctx.viewOnly(bid),
      });
      if (restored === ws) return;
      // The board first, then its cards, and only then out of Trash.
      setOthers((o) => ({ ...o, [id]: restored.boards[id] }));
      for (const bid of Object.keys(restored.boards)) {
        if (bid === id || bid === ARCHIVE_ID || restored.boards[bid] === ws.boards[bid]) continue;
        ctx.commitTo(bid, () => restored.boards[bid]);
        if (bid === ctx.state.boards.open) ctx.requestSettle();
      }
      // Its cards couldn't go back (a board refused the change): one goes on home instead.
      const opened = Object.values(ctx.workspace().boards).some((b) => Object.values(b.cards).some((c) => c.kind === 'board' && c.boardId === id));
      if (!opened) {
        const card = createBoardCard(id, newId('c'));
        ctx.commitTo(ws.home, (b) => B.addCard(b, card, { type: 'loose', ...spotForNewBlock(b, CARD_W, NEW_BLOCK_H.board, { x: 40 + CARD_W / 2, y: 40 + NEW_BLOCK_H.board / 2 }, () => undefined) }));
      }
      setTrash(() => restored.trash ?? {});
      setArchive(withoutArchived(ctx.workspace(), id)); // back in the Boards menu, wherever its cards went
    },
    /** Permanently remove a board from Trash. */
    deleteTrashedBoard(id: string) {
      const ws = ctx.workspace();
      if (!ws.trash?.[id]) return;
      const after = deleteFromTrash(ws, id);
      setTrash(() => after.trash ?? {});
    },
    /**
     * Put an old version back (version history): the open board as it was then (one change, so
     * Ctrl+Z undoes it), and any board deleted since comes back too. Other boards are left as they are,
     * and so are boards of a share someone else shared with this person (owner, 2026-10-06; see
     * restorable). Keeps current Trash, dropping only boards brought back live by this restore.
     * Returns those shares' starting boards, or 'loading' (changing nothing) while it
     * isn't yet known which boards are shared (job #33).
     */
    restoreVersion(ws: Workspace): string[] | 'loading' {
      if (!ctx.state.ui.sharesKnown) return 'loading';
      ctx.updateUi({ preview: null });
      // The hidden Journal, Habits and Main checklist boards can't be opened to restore them on their own, so they
      // come back too (check of PR #94), each as one change on its own undo; a version without one leaves it as it is.
      for (const id of hidden()) if (ws.boards[id]) ctx.commitTo(id, () => ws.boards[id]);
      const open = ctx.state.boards.open;
      const missing = Object.keys(ws.boards).filter((id) => id !== open && id !== ARCHIVE_ID && !ctx.workspace().boards[id]); // which boards are archived stays as it is now
      const { ids, kept } = restorable(ctx.state.ui.shares, ws.boards[open] ? [open, ...missing] : missing);
      const back = ids.filter((id) => id !== open);
      if (back.length) {
        setOthers((o) => ({ ...o, ...Object.fromEntries(back.map((id) => [id, ws.boards[id]])) }));
        setTrash((t) => {
          if (!back.some((id) => t[id])) return t;
          const next = { ...t };
          back.forEach((id) => delete next[id]);
          return next;
        });
      }
      const then = ids.includes(open) ? ws.boards[open] : undefined;
      if (then) commit(() => then, { ui: { historyOpen: false, selection: [], itemSel: null } });
      else ctx.updateUi({ historyOpen: false });
      back.forEach((id) => setArchive(withoutArchived(ctx.workspace(), id))); // the boards that came back show in the Boards menu
      return kept;
    },
  };
}
