import { centreOf, screenToBoard } from '../model/view';
import { emptyHistory, recordChange, redo as redoStep, undo as undoStep, type History } from '../model/history';
import { closeGaps, settle, type MeasuredHeight } from '../model/layout';
import { packInLanes, placeCards } from '../model/milanote';
import { BOARD_KEY, OWNER_KEY, UNREADABLE_KEY, VIEW_KEY, parseView, serializeView, type StorageLike } from '../model/persist';
import { ARCHIVE_ID, OPEN_BOARD_KEY, isLeftoverBoard, parseWorkspace, readWorkspace, serializeWorkspace, versionOf, type Workspace } from '../model/workspace';
import type { TrashedBoard } from '../model/trash';
import { savedByNewer, viewOnly } from '../model/sharing';
import type { PublicSubBoard } from '../model/publicPage';
import { recordPushes, type Pushes } from '../model/placement';
import { blockOf, createBoard, deleteBlocks, layoutSnapshot, shownName, type LayoutSnapshot } from '../model/board';
import { movedBlocks, putBlocks, sameBlock, type Moved } from '../model/moveToBoard';
import { mayMove, noRoomBack, overfills, type MoveState } from './moveRules';
import { caretAfterStep, cursorAfterStep, type TypingAt } from '../model/undoCursor';
import { tick, type BoardMarks } from './undoClock';
import { dropEmptyFolds } from '../model/checklist';
import { CHECKLIST_FONT_KEY, FONT_KEY, startingFontSize } from '../model/font';
import { THEME_KEY, startingTheme } from '../model/theme';
import type { Board, Point, Size, View } from '../model/types';
import { announce } from './announce';
import { prefersDark, typingAt, type Schedule } from './env';
import { emptyUi, type AppState, type Boards, type Ui } from './types';

// The store's core: the one state object, saving, undo history, the change function and the
// overlap clean-up queue. The action files (blocks, gestures, checklist) work through this.

/** Wait this long after the last pan/zoom before saving it, so scrolling doesn't write on every frame. */
export const VIEW_SAVE_DELAY = 250;
/** Wait this long after the last board change before saving, so typing doesn't save on every key. */
export const BOARD_SAVE_DELAY = 150;
/** How long after a collapse the gaps below keep closing as the new heights come in (ms). */
const CLOSING_MS = 1500;
/** What a gesture shows while it lasts; cleared when it ends, even while an old version is shown. */
const GESTURE_UI = new Set(['drag', 'newDrag', 'itemDrag', 'resize', 'marquee']);

/** What a scoped context shows for a board that isn't there (yet). */
const EMPTY_BOARD: Board = createBoard();

/** What `commit`'s function returns: the new board, the new board with ui changes, or null for "nothing to do". */
type Change = Board | { board: Board; ui?: Partial<Ui> } | null;

export interface StoreContext {
  /** The current state (read it again after any change). */
  readonly state: AppState;
  set(next: AppState): void;
  /**
   * Every user change to board data goes through here, so every change can be undone.
   * `merge` names a text field: a burst of typing in it is one undo step.
   * A tick still animating is applied first, so actions must work out their change inside `fn`, from
   * the board it is given (never from state.board read beforehand). Returns the new board, or null
   * when `fn` returned null (then nothing changes).
   */
  commit(fn: (b: Board) => Change, opts?: { ui?: Partial<Ui>; merge?: string }): Board | null;
  updateUi(change: Partial<Ui>): void;
  updateView(fn: (v: View) => View): void;
  /**
   * Clear up overlaps soon: after the change has been drawn, so real heights are known.
   * Waits while a drag or resize is in progress. Part of the change that caused it, not a separate undo step.
   * Blocks in the way of a block that grew go straight down; with `placed` (a paste: the blocks keep
   * their spot) they go to the nearest free spot instead, unless something else asked in the same frame
   * for the growth rule.
   */
  requestSettle(anchors?: string[], placed?: boolean): void;
  /** Collapse something (`collapse` makes the change), then close the gaps it leaves below. */
  startClosing(collapse: () => void): void;
  /** Last drawn heights of blocks, in board pixels. Not state: nothing re-renders when they change. */
  heights: Map<string, number>;
  measured: MeasuredHeight;
  /** Middle of what's on screen, in board coordinates. */
  screenCentre(): Point;
  /** Size of the board area on screen. */
  viewportSize(): Size;
  /** The selection, minus blocks that no longer exist (or are listed in `gone`). */
  liveSelection(board: Board, gone?: string[]): string[];
  /**
   * Layout memory that is not board data (forgotten on reload): blocks pushed aside by each expanded
   * block, the block just expanded (while its growth may still push others), and just-imported cards
   * waiting to be laid out again with their real heights.
   */
  layout: {
    pushedBy: Map<string, Pushes>;
    expanding: { id: string; until: number } | null;
    importLayout: { ids: string[]; origin: Point } | null;
    /**
     * The layout before and right after Collapse all, so Expand all can give it back; the open
     * heights, to close the gaps while the collapsed heights come in (until `until`); and which
     * blocks it was for (`scope`: the selected ids, or null for everything).
     */
    collapseAll: { before: LayoutSnapshot; after: LayoutSnapshot; scope: string[] | null } | null;
    /**
     * Just after something collapsed: where blocks were and how tall they were drawn before, so the
     * gaps below can be closed while the collapsed heights come in (until `until`). `after` is
     * where that left them.
     */
    closing: { before: LayoutSnapshot; after: LayoutSnapshot; openH: Record<string, number>; until: number } | null;
    /** Until when (ms) blocks opened by Expand all are still growing; meanwhile higher blocks win. */
    expandAllUntil: number;
  };
  /** Reads a value saved in the browser (null if there is none or storage is unavailable). */
  read(key: string): string | null;
  /** Saves a value in the browser (does nothing if storage is unavailable). */
  write(key: string, value: string): void;
  /** Every board as saved: the open one and the others (the same object until one changes). */
  workspace(): Workspace;
  /** Change the boards that aren't open (adding or removing boards). Not undoable. */
  setOthers(fn: (others: Record<string, Board>) => Record<string, Board>): void;
  /** Change the boards in Trash (adding, restoring, or permanently deleting). Not undoable. */
  setTrash(fn: (trash: Record<string, TrashedBoard>) => Record<string, TrashedBoard>): void;
  /** Open another board: its own undo history, nothing selected, brought into view once drawn. */
  openBoard(id: string): void;
  /** Swap in every board (from elsewhere, or a `backup` of every board); undo starts over. */
  replaceWorkspace(ws: Workspace, backup?: boolean): void;
  /**
   * A change to board `id`, open or not (the Journal panel writes into the Journal board without
   * opening it): one undo step on that board's own history, as if it were open. Nothing while an
   * old version is shown.
   */
  commitTo(id: string, fn: (b: Board) => Board, merge?: string): void;
  /**
   * Moves blocks `ids` of the open board to board `to`, in one change. It is an undo step here; on `to` it isn't one (Ctrl+Z
   * there must never take the blocks away from both boards): they are on every undo step of `to` from then on instead.
   * Undoing it here also takes them off `to`, except any that were changed there since; redoing it moves them again.
   * False (nothing changed) when it can't be done. The caller has checked that `to` may take them.
   */
  moveBlocks(ids: string[], to: string): boolean;
  /** Undo or redo on board `id`'s own history, open or not; other boards are left alone. `typing`: the item the cursor is in (read from the page when left out). */
  undoOn(id: string, which: 'undo' | 'redo', typing?: TypingAt): void;
  /**
   * Board `id`'s undo history (open or not), or undefined when it has none. A new object after every change that can
   * be undone, every undo and redo, and when the board comes from elsewhere; the same while the app only tidies blocks.
   */
  historyOf(id: string): History | undefined;
  /**
   * A delete: `run` makes it, as one change on board `board` (the open one by default). When it changed
   * something, `text` is said aloud and shown with Undo. Returns whether it did.
   */
  deleting(text: string, run: () => unknown, board?: string): boolean;
  /** Whether board `id` (the open one by default) is shared with this person to view or comment on only (job 161): it can't be changed. */
  viewOnly(id?: string): boolean;
  /**
   * The same context, working on board `id` as if it were the open one, without opening it (the
   * Checklist panel, owner request 2026-11-12): its changes are undo steps on that board's own
   * history, the screen state (item selection, drags) is shared. Not drawn on the canvas, so nothing
   * there is laid out or measured. Board `id` must exist (or be open) before its changes take effect.
   */
  scoped(id: string): StoreContext;
}

/** What is cleared on screen when a different board is shown. */
const BOARD_SWITCH_UI: Partial<Ui> = {
  selection: [],
  moveOpen: false, // it is for the blocks selected on the board being left
  confirm: null,
  tidyNote: null, // the Tidy with AI dialog belongs to a note on the board being left
  deleteCompleted: null,
  undoToast: null,
  drag: null,
  resize: null,
  marquee: null,
  itemSel: null,
  itemDrag: null,
  newDrag: null,
  focusItem: null,
  focusOffset: null,
  focusBlock: null,
  colourMenuOpen: false,
  preview: null,
  completedSteps: null,
};

/** The boards as one object, in a fixed order (so saving the same boards gives the same text). */
function workspaceFrom(board: Board, boards: Boards): Workspace {
  const all: Record<string, Board> = { ...boards.others, [boards.open]: board };
  const sorted = Object.fromEntries(Object.keys(all).sort().map((id) => [id, all[id]]));
  // Trash is passed as it is (saving sorts it), so it stays the same object until it changes: sync tells changes by that.
  return Object.keys(boards.trash).length ? { home: boards.home, boards: sorted, trash: boards.trash } : { home: boards.home, boards: sorted };
}

/** Splits a workspace into the board to open (`open`, if it exists, else home) and the others. The list of archived boards never opens. */
function split(ws: Workspace, open: string | null): { board: Board; boards: Boards } {
  const id = open && open !== ARCHIVE_ID && ws.boards[open] ? open : ws.home;
  const others = { ...ws.boards };
  delete others[id];
  return { board: ws.boards[id], boards: { home: ws.home, open: id, others, trash: ws.trash ?? {} } };
}

export function createCore(storage: StorageLike | null, schedule: Schedule) {
  function read(key: string): string | null {
    try {
      return storage ? storage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function write(key: string, value: string) {
    try {
      storage?.setItem(key, value);
    } catch {
      // Storage full or blocked: keep working, the board just isn't saved.
    }
  }

  // A save here that can't be read is never lost (job #160). One saved by a newer version of the app
  // is left as it is, for the updated app to open (as with the online copy). A damaged one is kept
  // under its own key, beside any copy kept earlier, before starting fresh; if no copy can be kept,
  // it is left as it is. Either way, this page then doesn't save over it.
  const saved = read(BOARD_KEY);
  const got = readWorkspace(saved);
  let startNote: string | null = null;
  let keepSave = false;
  if (saved != null && !got) {
    if (savedByNewer(saved)) {
      keepSave = true;
      startNote = 'Your boards were saved by a newer version of the app. Reload the page to get it. Until then, changes here aren’t saved on this device.';
    } else {
      let key = UNREADABLE_KEY;
      let held: string | null;
      for (let n = 2; (held = read(key)) != null && held !== saved; n++) key = `${UNREADABLE_KEY}-${n}`;
      if (held !== saved) write(key, saved);
      keepSave = read(key) !== saved;
      startNote = keepSave
        ? 'Your saved boards couldn’t be read, so this is a fresh board. Changes here aren’t saved on this device, so the old save is left as it is.'
        : 'Your saved boards couldn’t be read, so this is a fresh board. A copy was kept on this device.';
    }
  }

  /**
   * The account whose boards this page holds (job #145; null: none kept yet). Its boards aren't saved
   * once another tab has made the device another account's (review 181-A L1).
   */
  let owner = read(OWNER_KEY);

  let state: AppState = {
    ...split(got?.ws ?? parseWorkspace(null), read(OPEN_BOARD_KEY)),
    view: { ...parseView(read(VIEW_KEY)), theme: startingTheme(read(THEME_KEY), prefersDark()), fontSize: startingFontSize(read(FONT_KEY)), checklistFontSize: startingFontSize(read(CHECKLIST_FONT_KEY)) },
    ui: emptyUi,
  };
  const listeners = new Set<() => void>();
  let viewTimer: ReturnType<typeof setTimeout> | null = null;
  let boardTimer: ReturnType<typeof setTimeout> | null = null;
  let viewportSize: Size = { width: 0, height: 0 };
  let centreOnArrival = false;
  let outsideChanges = 0;
  let backups = 0;
  /** Changes made here by the person (not blocks re-arranging themselves, nor boards from elsewhere). */
  let edits = 0;
  const heights = new Map<string, number>();
  /** Blocks that just moved, grew or were resized: they stay put when overlaps are cleared up. */
  const settleAnchors = new Set<string>();
  let settleQueued = false;
  /**
   * Some request since the last tidy-up was for growth (expanding, typing, a container filling up):
   * then blocks in the way go straight down. Otherwise (pasted blocks, a snap) they take the nearest free spot.
   */
  let settleGrowth = false;
  /** Pasted blocks not drawn yet: the first height they report is no growth. */
  const placedIds = new Set<string>();
  /** Goes up when another board is opened or arrives from elsewhere (job #148): a tidy-up queued before then is dropped. */
  let swaps = 0;
  /** Board changes made by the app itself (tidying blocks out of each other's way), not by the person (job #148). */
  let tidies = 0;
  /** Undo history of every board, including the open one (undo belongs to each board). */
  const histories = new Map<string, History>();
  const boardHistory = (id = state.boards.open) => histories.get(id) ?? emptyHistory;
  const boardOf = (id: string) => (id === state.boards.open ? state.board : state.boards.others[id]);
  const withBoard = (id: string, board: Board, now: Pick<AppState, 'board' | 'boards'> = state) =>
    id === now.boards.open
      ? { board, boards: now.boards }
      : { board: now.board, boards: { ...now.boards, others: { ...now.boards.others, [id]: board } } };
  // On the counter shared with the calendar's undo (undoClock.ts): when each undo step was made (or redone) and each redo
  // step undone, keyed by its board, kept beside the history (never in the board, which is saved), and the last new change.
  const madeAt = new WeakMap<Board, number>();
  const undoneAt = new WeakMap<Board, number>();
  let changedAt = 0;
  /**
   * The undo and redo steps that moved blocks (`ids` here, when this board was `from`) to board `to`, where they are
   * `moved`: keyed, like the marks above, by the board in the history that the step goes to.
   */
  type Move = { from: Board; to: string; ids: string[]; moved: Moved };
  const moves = { undo: new WeakMap<Board, Move>(), redo: new WeakMap<Board, Move>() };
  /** Makes `change` to every undo and redo step of board `id` too, each keeping its marks. */
  function changeSteps(id: string, change: (b: Board) => Board) {
    const h = histories.get(id);
    if (!h) return;
    const stepped = (at: WeakMap<Board, number>, moved: WeakMap<Board, Move>) => (b: Board) => {
      const next = change(b);
      const [time, move] = [at.get(b), moved.get(b)];
      if (time) at.set(next, time);
      if (move) moved.set(next, move);
      return next;
    };
    histories.set(id, { ...h, past: h.past.map(stepped(madeAt, moves.undo)), future: h.future.map(stepped(undoneAt, moves.redo)) });
  }
  /** recordChange, marking the step (a burst of typing joined to the last step marks it newer). */
  function record(h: History, before: Board, merge: string | null): History {
    const next = recordChange(h, before, merge, Date.now());
    changedAt = tick();
    madeAt.set(next.past[next.past.length - 1], changedAt);
    return next;
  }
  /** Marks the step an undo or redo just moved. */
  function marked(which: 'undo' | 'redo', h: History) {
    if (which === 'undo') undoneAt.set(h.future[h.future.length - 1], tick());
    else madeAt.set(h.past[h.past.length - 1], tick());
  }
  let wsCache: { board: Board; boards: Boards; ws: Workspace } | null = null;
  function workspace(): Workspace {
    if (!wsCache || wsCache.board !== state.board || wsCache.boards !== state.boards) {
      wsCache = { board: state.board, boards: state.boards, ws: workspaceFrom(state.board, state.boards) };
    }
    return wsCache.ws;
  }
  const layout: StoreContext['layout'] = { pushedBy: new Map(), expanding: null, importLayout: null, collapseAll: null, closing: null, expandAllUntil: 0 };
  const measured: MeasuredHeight = (id) => heights.get(id);

  function flushView() {
    if (viewTimer) clearTimeout(viewTimer);
    viewTimer = null;
    write(VIEW_KEY, serializeView(state.view));
  }

  function flushBoard() {
    if (!boardTimer) return;
    clearTimeout(boardTimer);
    boardTimer = null;
    // Until something else replaces the save that can't be read (another account signing in), it stays.
    if (keepSave && read(BOARD_KEY) === saved) return;
    const now = read(OWNER_KEY);
    if (owner !== null && now !== null && now !== owner) return;
    keepSave = false;
    write(BOARD_KEY, serializeWorkspace(workspace()));
  }

  function set(next: AppState) {
    if (next.board === state.board && next.boards === state.boards && next.view === state.view && next.ui === state.ui) return;
    const prev = state;
    state = next;
    if (next.board !== prev.board || next.boards.others !== prev.boards.others || next.boards.trash !== prev.boards.trash) {
      if (boardTimer) clearTimeout(boardTimer);
      boardTimer = setTimeout(flushBoard, BOARD_SAVE_DELAY);
    }
    if (next.view.panX !== prev.view.panX || next.view.panY !== prev.view.panY || next.view.zoom !== prev.view.zoom) {
      if (viewTimer) clearTimeout(viewTimer);
      viewTimer = setTimeout(flushView, VIEW_SAVE_DELAY);
    }
    listeners.forEach((l) => l());
  }

  /** New ui with `change` applied, or the same object when nothing changes. */
  function uiWith(change: Partial<Ui>, open = state.boards.open): Ui {
    const ui = state.ui;
    const h = boardHistory(open);
    const full = { ...change, canUndo: h.past.length > 0, canRedo: h.future.length > 0 };
    return (Object.keys(full) as (keyof Ui)[]).every((k) => ui[k] === full[k]) ? ui : { ...ui, ...full };
  }

  /** Whether board `id` can only be viewed or commented on here (job 161, or public read-only page job 378). */
  const locked = (id = state.boards.open) => state.ui.publicView || viewOnly(state.ui.shares, id);

  /** A change that can't be made: a gesture that ends still clears what it showed (a drag outline, a size label). */
  function refuse(change: Partial<Ui> = {}) {
    const ended = Object.fromEntries(Object.entries(change).filter(([key]) => GESTURE_UI.has(key)));
    if (Object.keys(ended).length) set({ ...state, ui: uiWith(ended) });
    return null;
  }

  /** One commit path for every board (open or not), with screen changes, fold cleanup, undo recording and lock guard. */
  function commitBoard(id: string, fn: (b: Board) => Change, opts: { ui?: Partial<Ui>; merge?: string } = {}): Board | null {
    // Looking at an old version: nothing can be changed (the board shown isn't the real one).
    if (state.ui.preview) return refuse(opts.ui);
    const before = boardOf(id);
    if (!before) return refuse(opts.ui);
    const result = fn(before);
    if (!result) return null;
    const { board: changed, ui } = 'board' in result ? result : { board: result, ui: undefined };
    // A fold left with nothing under it goes with the change that emptied it (owner request, 2026-11-09).
    const board = changed === before ? before : dropEmptyFolds(before, changed);
    // A board this person may only view or comment on (job 161): every change to it stops here,
    // whatever asked for it (a button, a key, a paste, a drop); screen-only changes still apply.
    if (board !== before && locked(id)) {
      announce('You can’t change this board.');
      return refuse({ ...opts.ui, ...ui });
    }
    if (board !== before) {
      histories.set(id, record(boardHistory(id), before, opts.merge ?? null));
      edits++;
    }
    const next = board === before ? { board: state.board, boards: state.boards } : withBoard(id, board);
    set({ ...state, ...next, ui: uiWith({ ...opts.ui, ...ui }) });
    return board;
  }

  const commit: StoreContext['commit'] = (fn, opts) => commitBoard(state.boards.open, fn, opts);

  /**
   * Call before collapsing (`collapse` does it): remembers the heights drawn now, then after the
   * change closes the gaps below as the new heights come in (owner request).
   */
  function startClosing(collapse: () => void) {
    const openH = Object.fromEntries(state.board.order.flatMap((id) => (measured(id) == null ? [] : [[id, measured(id)!]])));
    collapse();
    const at = layoutSnapshot(state.board);
    layout.closing = { before: at, after: at, openH, until: Date.now() + CLOSING_MS };
    requestSettle();
  }

  function requestSettle(anchors: string[] = [], placed = false) {
    if (placed) anchors.forEach((a) => placedIds.add(a));
    else settleGrowth = true;
    // Re-adding moves a block to the end, so the most recent change is last.
    anchors.forEach((a) => {
      settleAnchors.delete(a);
      settleAnchors.add(a);
    });
    if (settleQueued) return;
    settleQueued = true;
    const queuedAt = swaps;
    schedule(() => {
      // Another board came since (opened, or from another device): this was for the one before.
      if (queuedAt !== swaps) return;
      settleQueued = false;
      // Not on a read-only board: the heights drawn here may differ from the editors' (job 161).
      if (state.ui.drag || state.ui.resize || locked()) return;
      // The most recent change wins when two anchored blocks are in each other's way.
      const a = [...settleAnchors].reverse();
      settleAnchors.clear();
      const growth = settleGrowth;
      settleGrowth = false;
      // After Expand all, everything grows at once: the higher block wins, so blocks only move down.
      if (Date.now() <= layout.expandAllUntil) a.sort((p, q) => (blockOf(state.board, p)?.y ?? 0) - (blockOf(state.board, q)?.y ?? 0));
      let board = state.board;
      // Just after collapsing: blocks below the collapsed ones move straight up (owner request).
      // Only blocks still where the collapse (or this) left them.
      const ca = layout.closing;
      if (ca && Date.now() <= ca.until) {
        const still = (id: string) => {
          const b = blockOf(board, id);
          const was = ca.before.at[id];
          const left = ca.after.at[id];
          return !!b && ((was && b.x === was.x && b.y === was.y) || (left && b.x === left.x && b.y === left.y));
        };
        board = closeGaps(board, ca.before.at, ca.openH, measured, still);
        ca.after = layoutSnapshot(board);
        // Expand all compares with where Collapse all left blocks: that now includes this.
        if (layout.collapseAll) layout.collapseAll.after = ca.after;
      }
      board = settle(board, measured, a, growth);
      const exp = layout.expanding;
      if (exp && Date.now() <= exp.until) layout.pushedBy.set(exp.id, recordPushes(layout.pushedBy.get(exp.id), state.board, board));
      if (board !== state.board) tidies++;
      set({ ...state, board });
    });
  }

  /**
   * Imported cards are first laid out with guessed heights. Once every one has been drawn, lay the
   * lanes out again with the real heights, so cards sit 20px apart. Part of the import, not a
   * separate undo step.
   */
  function relayoutImport() {
    const pendingImport = layout.importLayout;
    if (!pendingImport || locked()) return;
    const ids = pendingImport.ids.filter((id) => state.board.cards[id] && state.board.order.includes(id));
    if (!ids.length) layout.importLayout = null;
    if (!layout.importLayout || !ids.every((id) => heights.has(id))) return;
    const { spots } = packInLanes(ids, (id) => heights.get(id)!, pendingImport.origin);
    layout.importLayout = null;
    set({ ...state, board: placeCards(state.board, spots) });
    requestSettle(ids);
  }

  function liveSelection(board: Board, gone: string[] = []): string[] {
    return state.ui.selection.filter((id) => (board.cards[id] || board.columns[id]) && !gone.includes(id));
  }

  /**
   * Swap in a board (from undo, redo or elsewhere), clearing anything in progress on screen.
   * `tidy` false: don't re-arrange it now (a board from another device, already tidied there; the
   * heights known here are from before it and would move blocks wrongly). Blocks that change size
   * here are tidied once they have been drawn.
   */
  function restore(board: Board, tidy = true, boards = state.boards, ui: Partial<Ui> = {}) {
    set({
      ...state,
      board,
      boards,
      ui: uiWith(
        {
          selection: liveSelection(board),
          confirm: null,
          drag: null,
          resize: null,
          marquee: null,
          itemSel: null,
          itemDrag: null,
          ...ui,
        },
        boards.open,
      ),
    });
    if (tidy) requestSettle();
  }

  /** A tidy-up asked for until now was for the board before (job #148). */
  function dropQueuedSettle() {
    swaps++;
    settleQueued = false;
    settleGrowth = false;
    placedIds.clear();
    settleAnchors.clear();
  }

  /** Forget what belongs to the board shown until now (drawn heights, layout memory). */
  function forgetShownBoard() {
    heights.clear();
    dropQueuedSettle();
    layout.pushedBy.clear();
    layout.expanding = null;
    layout.importLayout = null;
    layout.collapseAll = null;
    layout.closing = null;
  }

  function openBoard(id: string) {
    const { boards } = state;
    if (id === boards.open || id === ARCHIVE_ID || !boards.others[id]) return;
    forgetShownBoard();
    const left = boards.open;
    const others = { ...boards.others, [left]: state.board };
    const board = others[id];
    delete others[id];
    // A new board left empty and unnamed, that no card opens, isn't kept (a shared one always is).
    const shared = state.ui.shares.some((s) => s.boards.includes(left));
    if (!shared && isLeftoverBoard(workspaceFrom(board, { ...boards, open: id, others }), left)) {
      delete others[left];
      histories.delete(left);
    }
    centreOnArrival = true;
    // Search keeps its words, but its match was on the other board.
    const find = state.ui.find && { ...state.ui.find, current: null };
    set({ ...state, board, boards: { ...boards, open: id, others }, ui: uiWith({ ...BOARD_SWITCH_UI, find }, id) });
    write(OPEN_BOARD_KEY, id);
  }

  /**
   * Swap in every board from elsewhere (the online copy, or a backup of every board). The open
   * board stays open if it is still there, else home opens. Undo starts over on every board.
   */
  function replaceWorkspace(ws: Workspace, backup = false) {
    const next = split(ws, state.boards.open);
    if (next.boards.open !== state.boards.open) {
      forgetShownBoard();
      write(OPEN_BOARD_KEY, next.boards.open);
      centreOnArrival = true;
    } else {
      dropQueuedSettle(); // it would re-arrange the arriving boards with heights from before them
      if (!state.board.order.length && next.board.order.length) centreOnArrival = true;
    }
    outsideChanges++;
    if (backup) backups++;
    histories.clear();
    restore(next.board, false, next.boards);
  }

  /**
   * Swap in some boards from elsewhere (a shared board others changed), leaving the rest as they
   * are: `null` removes a board. A removed open board opens home instead. The home board is never
   * replaced or removed here. Undo starts over on the boards that changed.
   */
  function replaceBoards(changes: Record<string, Board | null>) {
    const { boards } = state;
    let board = state.board;
    const others = { ...boards.others };
    let openGone = false;
    let changed = false;
    for (const [id, next] of Object.entries(changes)) {
      if (id === boards.home) continue;
      const now = id === boards.open ? board : others[id];
      if (next === now || (!next && !now)) continue;
      changed = true;
      histories.delete(id);
      if (id === boards.open) {
        if (next) board = next;
        else openGone = true;
      } else if (next) others[id] = next;
      else delete others[id];
    }
    if (!changed) return;
    outsideChanges++;
    if (openGone) {
      forgetShownBoard();
      const home = others[boards.home];
      delete others[boards.home];
      centreOnArrival = true;
      write(OPEN_BOARD_KEY, boards.home);
      set({ ...state, board: home, boards: { ...boards, open: boards.home, others }, ui: uiWith(BOARD_SWITCH_UI, boards.home) });
      return;
    }
    restore(board, false, { ...boards, others });
  }

  function setOthers(fn: (others: Record<string, Board>) => Record<string, Board>) {
    const others = fn(state.boards.others);
    if (others !== state.boards.others) set({ ...state, boards: { ...state.boards, others } });
  }

  function setTrash(fn: (trash: Record<string, TrashedBoard>) => Record<string, TrashedBoard>) {
    const trash = fn(state.boards.trash);
    if (trash !== state.boards.trash) set({ ...state, boards: { ...state.boards, trash } });
  }

  const commitTo: StoreContext['commitTo'] = (id, fn, merge) => void commitBoard(id, fn, { merge });

  /** Puts blocks `ids` of `from` on board `to` and on each of its undo steps; returns the boards with them there (`from` still has them too). */
  function arrive(from: Board, ids: string[], to: string) {
    const there = boardOf(to);
    const moved = movedBlocks(from, ids, there, measured);
    changeSteps(to, (b) => putBlocks(b, moved));
    return { boards: withBoard(to, putBlocks(there, moved)), move: { from, to, ids, moved } };
  }

  function moveBlocks(ids: string[], to: string): boolean {
    const from = state.boards.open;
    const before = state.board;
    if (state.ui.preview || locked() || locked(to) || to === from || !boardOf(to)) return false;
    const left = deleteBlocks(before, ids);
    if (left === before) return false;
    const { boards, move } = arrive(before, ids, to);
    histories.set(from, record(boardHistory(from), before, null));
    moves.undo.set(before, move);
    edits++;
    // Both boards in one change, so nothing ever saves the one without the other.
    set({ ...state, ...withBoard(from, left, boards), ui: uiWith({ selection: [], itemSel: null, confirm: null, colourMenuOpen: false, drag: null, moveOpen: false }) });
    return true;
  }

  /**
   * The other board's part of undoing or redoing a move of blocks (see StoreContext.moveBlocks), worked out before the step
   * is shown: the boards as they then are, or null when a redo can't be done (the rules of a move don't allow it now).
   */
  function stepMove(which: 'undo' | 'redo', id: string, before: Board, after: Board): Pick<AppState, 'board' | 'boards'> | null {
    const move = moves[which].get(after);
    if (!move) return state;
    const there = boardOf(move.to);
    const rules: MoveState = { ui: state.ui, ws: workspace(), measured };
    const { moved, from } = move;
    if (which === 'redo') {
      // Only what goes from here now: a block that has come back from elsewhere since is on every step, this one too.
      const ids = move.ids.filter((b) => blockOf(before, b) && !blockOf(after, b));
      // One still over there as it went (an undo had no room to take it back) only leaves this board: nothing arrives again.
      const coming = ids.filter((b) => !moved.order.some((to, i) => moved.was[i] === b && !!there && sameBlock(there, moved, to)));
      if (ids.length && (!mayMove(rules, id, ids, move.to) || (coming.length && overfills(rules, id, coming, move.to)))) return null;
      moves.redo.delete(after);
      if (!ids.length) return state;
      if (!coming.length) {
        moves.undo.set(before, move);
        return state;
      }
      const again = arrive(before, coming, move.to);
      moves.undo.set(before, again.move);
      return again.boards;
    }
    moves.undo.delete(after); // the next change made here starts from this same board, and isn't a move
    moves.redo.set(before, move);
    // A block is taken off the other board only if it is there as it came and the very same block is back here: never lost.
    const open = !!there && !locked(move.to);
    const back = open ? moved.order.filter((b, i) => sameBlock(there, moved, b) && sameBlock(after, from, moved.was[i])) : [];
    if (!back.length) return state;
    // No room online for them back here: they stay there too, where a copy of them is saved.
    if (noRoomBack(rules, id, after, move.to)) {
      announce(`It is still on “${shownName(there!.name)}” too: this board has no room for it online.`);
      return state;
    }
    changeSteps(move.to, (b) => deleteBlocks(b, back.filter((x) => sameBlock(b, moved, x))));
    return withBoard(move.to, deleteBlocks(there!, back));
  }

  /**
   * Undo or redo on board `id` (open or not). `typing` is the checklist item the cursor is in
   * (read from the page unless given), with `caret`, where it is in the text. The item is asked to take the cursor
   * again, as the step can redraw or move its row (which loses the cursor); when the step takes it off the screen,
   * the cursor goes to the nearest item still drawn, never to the page, where Backspace would delete the card
   * (job undo-keeps-cursor). On a non-open board (the Main checklist panel), the open board's selection stays put.
   */
  function undoOn(id: string, which: 'undo' | 'redo', typing?: TypingAt) {
    const before = boardOf(id);
    const h = histories.get(id);
    if (!before || !h || state.ui.preview || locked(id)) return;
    const step = (which === 'undo' ? undoStep : redoStep)(h, before);
    if (!step) return;
    const now = stepMove(which, id, before, step.board);
    if (!now) return announce('That board can’t take these cards any more.');
    marked(which, step.history);
    histories.set(id, step.history);
    if (step.board !== before) edits++; // counted before it shows, for version history
    const cursor = typing === undefined ? typingAt() : typing;
    if (id !== state.boards.open) {
      if (step.board !== before) {
        const onBoard = !!cursor?.itemId && !!before.cards[cursor.cardId];
        const to = onBoard ? cursorAfterStep(before, step.board, cursor!) : undefined;
        const sel = state.ui.itemSel;
        const panelSel = !!sel && (!!before.cards[sel.cardId] || !!sel.lists?.some((l) => !!before.cards[l.cardId]));
        const panelDrag = !!state.ui.itemDrag && !!before.cards[state.ui.itemDrag.cardId];
        const ui: Partial<Ui> = {
          ...(panelSel ? { itemSel: null } : {}),
          ...(panelDrag ? { itemDrag: null } : {}),
          ...(to ? { focusItem: to.itemId, focusOffset: caretAfterStep(before, step.board, cursor!, to) } : to === null ? { focusItem: null, focusOffset: null } : {}),
          ...(now.board !== state.board ? { selection: liveSelection(now.board), itemSel: null } : {}), // a move undone took blocks off the open board
        };
        set({ ...state, ...withBoard(id, step.board, now), ...(Object.keys(ui).length ? { ui: uiWith(ui) } : {}) });
      }
      return;
    }
    const to = step.board !== before && cursor?.itemId ? cursorAfterStep(before, step.board, cursor) : undefined;
    // No item of that list is drawn now (it was collapsed, or the card is gone): nothing stays selected, so Backspace on the page deletes nothing.
    // Moved to another list: that list is the one selected, as while typing in it, so Delete after Escape never takes the other card.
    const moved = to && to.cardId !== cursor!.cardId ? { selection: [to.cardId] } : {};
    const ui: Partial<Ui> = to ? { focusItem: to.itemId, focusOffset: caretAfterStep(before, step.board, cursor!, to), ...moved } : to === null ? { selection: [] } : {};
    restore(step.board, true, now.boards, ui);
  }

  function deleting(text: string, run: () => unknown, board = state.boards.open) {
    const [before, outside] = [edits, outsideChanges];
    run();
    if (edits === before) return false;
    announce(text);
    // Boards that came from elsewhere during `run` (they had waited for a drag to end) cleared the undo steps: no Undo to offer.
    set({ ...state, ui: uiWith({ undoToast: { text, board, edits, outside } }) });
    return true;
  }

  /** The Undo message, while its Undo would still undo just that delete (nothing changed since). */
  function undoToast() {
    const t = state.ui.undoToast;
    return t && !state.ui.preview && t.edits === edits && t.outside === outsideChanges ? t : null;
  }

  /** The state as board `id` sees it (see StoreContext.scoped); the same object until the state changes. */
  const projections = new Map<string, { from: AppState; to: AppState }>();
  function projected(id: string): AppState {
    if (id === state.boards.open) return state;
    const was = projections.get(id);
    if (was?.from === state) return was.to;
    const board = state.boards.others[id] ?? EMPTY_BOARD;
    const to: AppState = { ...state, board, boards: { ...state.boards, open: id } };
    projections.set(id, { from: state, to });
    return to;
  }

  const scopes = new Map<string, StoreContext>();
  function scoped(id: string): StoreContext {
    if (id === state.boards.open) return ctx;
    const had = scopes.get(id);
    if (had) return had;
    const none = new Map<string, number>();
    const s: StoreContext = {
      ...ctx,
      get state() {
        return projected(id);
      },
      set(next) {
        // Only the screen state and the board's own change come back; the projection's board stays where it is.
        if (id === state.boards.open) return set(next);
        const others = next.board === projected(id).board ? next.boards.others : { ...next.boards.others, [id]: next.board };
        set({ ...state, ui: next.ui, view: next.view, boards: { ...state.boards, others } });
      },
      commit: (fn, opts) => commitBoard(id, fn, opts),
      // simple: not drawn on the canvas, so no overlaps to clear and no gaps to close; upgrade if the panel ever shows several blocks.
      requestSettle: () => (id === state.boards.open ? requestSettle() : undefined),
      startClosing: (collapse) => collapse(),
      heights: none,
      measured: () => undefined,
      screenCentre: () => ({ x: 0, y: 0 }),
      layout: { pushedBy: new Map(), expanding: null, importLayout: null, collapseAll: null, closing: null, expandAllUntil: 0 },
      deleting: (text, run, board = id) => deleting(text, run, board),
      viewOnly: (on = id) => locked(on),
      scoped,
    };
    scopes.set(id, s);
    return s;
  }

  const ctx: StoreContext = {
    get state() {
      return state;
    },
    set,
    commit,
    updateUi: (change) => set({ ...state, ui: uiWith(change) }),
    updateView: (fn) => set({ ...state, view: fn(state.view) }),
    requestSettle,
    startClosing,
    heights,
    measured,
    screenCentre: () => screenToBoard(state.view, centreOf(viewportSize)),
    viewportSize: () => viewportSize,
    liveSelection,
    layout,
    read,
    write,
    workspace,
    setOthers,
    setTrash,
    openBoard,
    replaceWorkspace,
    commitTo,
    moveBlocks,
    undoOn,
    historyOf: (id) => histories.get(id),
    deleting,
    viewOnly: locked,
    scoped,
  };

  /** The store's own methods: reading, subscribing, saving on the way out, sizes, undo. */
  const api = {
    getState: () => state,
    /** A note to show when the page opens (the save here couldn't be read), or null. */
    startNote,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** This page now holds account `uid`'s boards (claimDevice, job #145). */
    holdBoardsOf(uid: string) {
      owner = uid;
    },
    /** Saves any waiting board change and pan/zoom now (used when the page is hidden or closed). */
    flush() {
      flushBoard();
      flushView();
    },
    /** The version number of the save this page opened from (null: none, or unreadable). */
    openedVersion: () => (got && saved != null ? versionOf(saved) : null),
    /** How many boards have arrived from elsewhere (so a change can be told apart from one made here). */
    outsideChanges: () => outsideChanges,
    /** How many of those were a backup of every board, put in place on this page. */
    backups: () => backups,
    /** How many edits were made on this page (version history tells them apart from automatic tidying). */
    edits: () => edits,
    /** How many times the app tidied the open board by itself (sync tells that apart from the person's changes). */
    tidies: () => tidies,
    /** Whether a board just arrived that should be brought into view (asked once). */
    takeCentreOnArrival() {
      const wanted = centreOnArrival;
      centreOnArrival = false;
      return wanted;
    },
    setViewportSize(size: Size) {
      viewportSize = size;
    },
    setMeasuredHeight(id: string, h: number) {
      // Heights drawn for an old version being looked at aren't the real board's.
      if (state.ui.preview || heights.get(id) === h) return;
      heights.set(id, h);
      relayoutImport();
      // A loose block or column that grew may now cover something: move that out of its way.
      if (state.board.order.includes(id)) requestSettle([id], placedIds.delete(id));
    },
    workspace,
    replaceWorkspace,
    replaceBoards,
    /** The shared boards' details, as the screen shows them (not saved, not undone). */
    setShares(shares: Ui['shares'], sharesKnown: boolean) {
      set({ ...state, ui: uiWith({ shares, sharesKnown }) });
    },
    /** The signed-in owner's published public pages (boardId → pid; not saved, not undone). */
    setPublished(published: Record<string, string>, publishedKnown = true, publishedAllowCopy: Record<string, boolean> = {}) {
      set({ ...state, ui: uiWith({ published, publishedKnown, publishedAllowCopy }) });
    },
    /** Loads or updates the single board shown on a signed-out public read-only page (preserves pan/zoom on live edits). */
    setPublicBoard(board: Board, publicSubBoards: Record<string, PublicSubBoard>) {
      const first = !state.ui.publicView;
      const openId = state.boards.open;
      histories.clear();
      if (first) centreOnArrival = true;
      swaps++;
      outsideChanges++;
      set({
        ...state,
        board,
        boards: { home: openId, open: openId, others: {}, trash: {} },
        ui: uiWith({
          ...(first ? BOARD_SWITCH_UI : {}),
          publicView: true,
          publicSubBoards,
          selection: first ? [] : liveSelection(board),
        }),
      });
    },
    /** Wipes board contents from memory on a public page (e.g. when unpublished live). */
    clearPublicBoard() {
      const openId = state.boards.open;
      histories.clear();
      swaps++;
      outsideChanges++;
      set({
        ...state,
        board: createBoard(),
        boards: { home: openId, open: openId, others: {}, trash: {} },
        ui: uiWith({ ...BOARD_SWITCH_UI, publicView: true, publicSubBoards: {} }),
      });
    },
    undo: () => undoOn(state.boards.open, 'undo'),
    redo: () => undoOn(state.boards.open, 'redo'),
    /** The open board's newest undo and redo steps and the last new change on any board, on the counter shared with the calendar (0: none). */
    undoMarks: (): BoardMarks => {
      const h = boardHistory();
      return {
        undo: (h.past.length && madeAt.get(h.past[h.past.length - 1])) || 0,
        redo: (h.future.length && undoneAt.get(h.future[h.future.length - 1])) || 0,
        changed: changedAt,
      };
    },
    undoToast,
    /** Whether the open board is shared with this person to view or comment on only (job 161). */
    viewOnly: () => locked(),
  };

  return { ctx, api };
}
