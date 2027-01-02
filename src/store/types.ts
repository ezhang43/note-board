import type { WordRange } from '../model/wordRange';
import type { Comment } from '../model/comments';
import type { DimFilter } from '../model/dim';
import type { Match } from '../model/search';
import type { VersionMeta } from '../model/versions';
import type { Guide } from '../model/align';
import type { ItemDrop } from '../model/checklist';
import type { ListSelection } from '../model/multiSelect';
import type { TextSpot } from '../model/undoCursor';
import type { ResizeDir } from '../model/sizing';
import type { Board, CardKind, Point, Rect, View } from '../model/types';
import type { TrashedBoard } from '../model/trash';
import type { PublicSubBoard } from '../model/publicPage';
import type { Links, Member, Role } from './collab';

// The shapes of the store's state: board data, view, and what is on screen (ui).

/** A block being dragged. x / y are its top-left on the board while it follows the pointer. */
export interface Drag {
  kind: 'card' | 'column';
  id: string;
  x: number;
  y: number;
  /** Where it started, so other selected blocks can move by the same amount. */
  startX: number;
  startY: number;
  /** Other selected blocks moving along with it. */
  group: string[];
  /** The column a dragged card is over (it will drop into it), if any. */
  overColumn: string | null;
  /** The checklist a dragged checklist is over (dropping pours its items into it), if any. */
  intoList: string | null;
  /** The board card the pointer is over (dropping moves the blocks to the board it opens), if any. */
  intoBoard: string | null;
  /** Where the block will land if dropped now, when that differs from x / y (shown as a dashed outline). */
  land: Rect | null;
  /** Blocks pushed out of the way to make room, and where they would go (shown live while dragging). */
  bumped: Record<string, Point>;
  /** Alignment guides to show, and which axes are lined up (those land exactly there, not on the grid). */
  guides: Guide[];
  exactX: boolean;
  exactY: boolean;
}

/** A block being resized: its size so far, which blocks it matches, and the size label by the pointer. */
export interface Resize {
  kind: 'card' | 'column';
  id: string;
  /** The size it gets when let go. */
  w: number;
  /** null = width only (a column's right edge). */
  h: number | null;
  /** The size drawn while dragging (follows the pointer smoothly). */
  liveW: number;
  liveH: number | null;
  /** Which edge or corner is dragged (left out = right edge / bottom-right corner, as before). */
  dir?: ResizeDir;
  /** Where its top-left corner goes (and is drawn while dragging) when the left or top edge is dragged. */
  x?: number;
  y?: number;
  liveX?: number;
  liveY?: number;
  matchIds: string[];
  label: string;
  /** Where to show the label, in screen pixels from the canvas's top-left. */
  labelAt: Point;
}

/** A new card or column being dragged from the toolbar onto the board (it doesn't exist until dropped). */
export interface NewDrag {
  kind: CardKind | 'column';
  /** Pointer position in screen pixels from the canvas's top-left; null while off the board. */
  at: Point | null;
  /** The column the pointer is over (the card will go into it), if any. */
  overColumn: string | null;
  /** Where the card will appear if dropped now on empty board. */
  land: Rect | null;
}

/** "Delete …?" confirmation, shown on `columnId`, for deleting `ids`. */
export interface ConfirmDelete {
  columnId: string;
  ids: string[];
}

/**
 * The Undo message after a delete (job 170): `text` as said aloud, on board `board`. It only counts
 * while nothing else has changed since (`edits`, `outside`: the store's counts when it was made).
 */
export interface UndoToast {
  text: string;
  board: string;
  edits: number;
  outside: number;
}

/** Checklist items selected together (by press-and-drag or Shift+click), all in one list. */
export interface ItemSelection {
  cardId: string;
  /** The item the range started from. */
  anchor: string;
  ids: string[];
  /**
   * Items selected in several lists (Ctrl+A step 3 or 4, or a drag into the next cards of a column):
   * every list's selected items, in board order. Then only Copy, Delete and ticking apply.
   */
  lists?: ListSelection[];
  /** Which Ctrl+A step made it: every list in the column, or the whole board. */
  level?: 'column' | 'board';
  /**
   * A Word-style highlight of exact letters across items (owner request, 2026-11-01): from a letter in
   * one item to a letter in another. `ids` are then the items it touches (ticking, the trash, the grip).
   */
  words?: WordRange;
}

/** Where dragged checklist items would go if dropped now, and which row shows the drop mark. */
export type ItemHint =
  | { cardId: string; drop: ItemDrop; markId: string | null; markMode: 'before' | 'after' | 'nest' | null }
  /** A new list: loose at this point, or at the end of a (collapsed) column. */
  | { newList: Point; columnId?: string }
  /** Dropped onto an empty Main checklist panel section ('main', 'evening', or 'later') that has no card yet. */
  | { panelSection: 'main' | 'evening' | 'later' }
  /** Over a day or free-time gap of the Google Calendar panel (calendarDrop.ts): what the ghost says. The list itself stays as it is. */
  | { calendar: string };

/** Checklist items being dragged by their grip. */
export interface ItemDrag {
  cardId: string;
  /** The dragged items (not counting their sub-items), in order. */
  roots: string[];
  /** The dragged items and all their sub-items. */
  allIds: string[];
  /** Deepest nesting under the dragged items, to keep drops within 6 levels. */
  height: number;
  label: string;
  extra: string;
  /** Pointer position, in screen pixels from the canvas's top-left. */
  at: Point;
  hint: ItemHint | null;
  /** Lifted by press-and-hold on a phone: the rows' heights (board px) and width (screen px), measured when lifted. */
  lift?: { heights: Record<string, number>; width: number };
  /** With `lift`: how far (board px) each row slides to make room; rows that stay put have no entry. */
  slide?: Record<string, number>;
  /** Dragged in the Checklist panel (`at` is then in page pixels, and its ghost is drawn there, not on the board). */
  inPanel?: true;
}

/** What the side panel beside the board can show. */
export type SidePanelKind = 'pomodoro' | 'calendar' | 'completed' | 'journal' | 'habits';

/**
 * The Completed panel's own unticks and the Ctrl+Z / Ctrl+Y steps taken there (owner, 2026-11-13): the board each
 * changed, newest last, and each board's undo history as the panel last left it. A step is taken back only while
 * its board's history is still that one, so the layout tidy (outside undo) never makes it look changed since.
 */
export interface CompletedSteps {
  undo: string[];
  redo: string[];
  seen: Record<string, object>;
}

/** Things on screen that are not board data: never saved, never undoable. */
export interface Ui {
  selection: string[];
  itemSel: ItemSelection | null;
  itemDrag: ItemDrag | null;
  /** A checklist item whose text box should get the cursor (at the end of its text, unless focusOffset says where, or which letters to highlight). */
  focusItem: string | null;
  focusOffset: TextSpot;
  /** A new note, link or column whose first text field should get the cursor. */
  focusBlock: string | null;
  colourMenuOpen: boolean;
  /** The keyboard shortcuts panel (? button or ? key). */
  shortcutsOpen: boolean;
  /** The Brain dump dialog (Add menu, ⋯ menu): typed lines become cards. */
  brainDumpOpen: boolean;
  /** The Move to board dialog (Arrange menu), for the selected blocks. */
  moveOpen: boolean;
  /** What is typed in the Brain dump box (kept while it is closed; not saved). */
  brainDumpText: string;
  /** The AI settings dialog (⋯ menu): the person's own key, model and monthly cap. Never holds the key itself. */
  aiSettingsOpen: boolean;
  /** The Tidy with AI dialog, open for one board note card (not saved, never undoable). */
  tidyNote: { boardId: string; cardId: string } | null;
  confirm: ConfirmDelete | null;
  /** Ctrl+Shift+Backspace (owner request): asking "Delete N completed items?", or saying there are none. */
  deleteCompleted: 'ask' | 'none' | null;
  undoToast: UndoToast | null;
  drag: Drag | null;
  /** A new card being dragged from a toolbar Add button. */
  newDrag: NewDrag | null;
  resize: Resize | null;
  /** The selection box being drawn, in screen pixels from the canvas's top-left. */
  marquee: Rect | null;
  canUndo: boolean;
  canRedo: boolean;
  /** The version history panel is open (owner request). */
  historyOpen: boolean;
  /**
   * An old version being looked at: the board shows it instead of the real one, which stays as it
   * is (and keeps syncing). Nothing can be changed meanwhile.
   */
  preview: { meta: VersionMeta; board: Board } | null;
  /**
   * Search (owner request): what is being looked for, and the match being shown (null: none).
   * `all`: looking on every board, not just the open one (not saved; every search starts on This
   * board). `from`: the board the matches' order started from, kept while stepping so it does not
   * reshuffle when a match opens another board. `dim`: which cards stay bright while the rest are
   * dimmed (left out: none are); like the rest of this, never saved.
   */
  find: { query: string; current: Match | null; all: boolean; from: string; dim?: DimFilter } | null;
  /**
   * The side panel beside the board (owner request: focus timer), in the right-hand spot that
   * Version history also uses: one of them at a time. 'completed' is the board's Completed panel.
   */
  sidePanel: SidePanelKind | null;
  /**
   * Whether the Checklist panel is open (owner request, 2026-11-12): the one panel on the left, open
   * alongside any right-hand one.
   */
  checklistOpen: boolean;
  /**
   * The unticks made in the Completed panel since it opened (owner, 2026-11-13: it mixes in the Main checklist's
   * items), and the Ctrl+Z / Ctrl+Y steps taken there, so those keys step the board each one changed.
   * Null while the panel is shut, and cleared when another board is shown.
   */
  completedSteps: CompletedSteps | null;
  /** The board the Journal panel writes into (set when it opens). */
  journalBoard: string | null;
  /** The shared boards this person has (owner request: editing together); empty where nothing is shared. */
  shares: ShareInfo[];
  /**
   * Whether `shares` is the whole list (job #33): this device's kept list or the server's has said
   * which shares this person has, and each one's boards are known. Until then nothing is restored.
   */
  sharesKnown: boolean;
  /** Published public pages owned by this person (job 378): maps boardId → public page id (`pid`). */
  published: Record<string, string>;
  /** Whether the initial published-pages list has loaded (Publish stays disabled until true). */
  publishedKnown: boolean;
  /** Which of the signed-in owner's published boards allow visitors to copy them (boardId → true). */
  publishedAllowCopy: Record<string, boolean>;
  /** True on the dedicated signed-out public read-only page (`p/index.html`): locks the entire store. */
  publicView: boolean;
  /** On a public page, maps board-card id → published sub-board link & name (omitted for private sub-boards). */
  publicSubBoards: Record<string, PublicSubBoard>;
}

/** A shared board as the screen shows it. */
export interface ShareInfo {
  id: string;
  /** The shared board, and every board that goes with it (the boards inside it). */
  root: string;
  boards: string[];
  /** Whether this person shared it (and so manages it). */
  owner: boolean;
  /** Who shared it. */
  ownerUid: string;
  /** Everyone who has it, with their role, the person who shared it first. */
  people: Member[];
  /** Its links' keys (job 161), each null while off; all null for anyone but an editor. */
  links: Links;
  /**
   * This person's own role on it (job 161): Can comment or Can view make it read-only here. Left out
   * while not known yet (a share joined before roles, on a device that hasn't heard yet).
   */
  role?: Role;
  /** Its comments on cards (job 161, PR 4); left out where comments aren't known. */
  comments?: Comment[];
  /** Up to when each card's comments were seen on this device ({card: time}), for the "new" dot. */
  seen?: Record<string, number>;
}

/**
 * Every board (owner request: several boards): which is home, which is open on this device, and
 * the boards not open now. The open board itself is `AppState.board`.
 */
export interface Boards {
  home: string;
  open: string;
  others: Record<string, Board>;
  trash: Record<string, TrashedBoard>;
}

export interface AppState {
  /** The open board's data: saved straight away after every change, and undoable. */
  board: Board;
  /** The other boards, and which board is open (saved with the open board, undo is per board). */
  boards: Boards;
  /** Pan / zoom: pan and zoom are saved shortly after they stop changing. */
  view: View;
  ui: Ui;
}

export const emptyUi: Ui = {
  selection: [],
  itemSel: null,
  itemDrag: null,
  focusItem: null,
  focusOffset: null,
  focusBlock: null,
  colourMenuOpen: false,
  shortcutsOpen: false,
  brainDumpOpen: false,
  moveOpen: false,
  brainDumpText: '',
  aiSettingsOpen: false,
  tidyNote: null,
  confirm: null,
  deleteCompleted: null,
  undoToast: null,
  drag: null,
  newDrag: null,
  resize: null,
  marquee: null,
  canUndo: false,
  canRedo: false,
  historyOpen: false,
  preview: null,
  find: null,
  sidePanel: null,
  checklistOpen: false,
  completedSteps: null,
  journalBoard: null,
  shares: [],
  sharesKnown: true,
  published: {},
  publishedKnown: true,
  publishedAllowCopy: {},
  publicView: false,
  publicSubBoards: {},
};
