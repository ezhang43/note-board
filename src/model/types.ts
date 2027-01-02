import type { ColorKey } from './palette';
import type { Rich } from './richText';
import type { FontSize } from './font';
import type { ColorTheme, Theme } from './theme';

export type CardKind = 'note' | 'todo' | 'link';

/**
 * How one whole text box looks (owner request): left out = the usual Normal size, regular weight,
 * upright, Plex Sans. Only what differs is saved.
 */
export interface TextStyle {
  /** A size in px, 10 to 36 (the size box, owner request 2026-11-19); 'small' and 'large' are the words saved before it, still read and drawn as before. */
  size?: 'small' | 'large' | number;
  bold?: true;
  italic?: true;
  underline?: true;
  font?: 'serif' | 'rounded' | 'hand' | 'mono';
}

interface CardBase {
  id: string;
  color: ColorKey;
  collapsed: boolean;
  /** Position on the board. Only used while the card is loose (not in a column). */
  x: number;
  y: number;
  /** Width and minimum height set by resizing; null = default width / fits its content. Ignored inside a column. */
  w: number | null;
  h: number | null;
  /**
   * Colour picked to tint the card's header (Color menu); missing / null = no tint.
   * Cards themselves are always white.
   */
  titleColor?: ColorKey | null;
  /** Height while collapsed, if resized then (owner request); its open height (h) is kept apart. */
  collapsedH?: number | null;
  /** Format of the card's title (to-do list, link) or text (note). */
  style?: TextStyle;
  /** Locked in place (see lock.ts). Left out when it isn't. */
  locked?: true;
}

export interface NoteCard extends CardBase {
  kind: 'note';
  text: string;
  /** Journal notes only: the body's formatting, used while its plain text matches `text` (see richText.ts). */
  rich?: Rich;
  /**
   * Journal general notes only (owner request, 2026-11-10): its place in the panel's list of general
   * notes, whose name is the note's first line. Left out on every other note, and on the one
   * "General notes" note of a Journal saved before there could be several (found by its first line).
   */
  general?: number;
  /** How long it should take, in whole minutes from 1 to a day (MAX_ESTIMATE). Left out when not set. */
  estimate?: number;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  children: TodoItem[];
  style?: TextStyle;
  /**
   * Its sub-items are hidden (owner request, 2026-11-09): saved with the board, left out when open.
   * Counts from 1+ sub-items at the top level (owner decision 2026-11-23) and 2+ sub-items when nested
   * (see isFolded, owner request 2026-11-11); a fold left with none is dropped on the next change, and
   * one left on a nested item with a single sub-item is kept as saved but shows open, so it is back when a second one comes.
   */
  folded?: true;
  /** How long it should take, in whole minutes from 1 to a day (MAX_ESTIMATE). Left out when not set. */
  estimate?: number;
  /**
   * The day it was ticked, "YYYY-MM-DD" in local time: set when it is ticked, left out when it is
   * unticked. Only counts while `done` (read it with tickedOn); items ticked before days were saved have none.
   */
  doneOn?: string;
  /** Cancelled / intentionally skipped ("Won’t do", v8): mutually exclusive with `done`, left out when off. */
  wontDo?: true;
  /** Optional quiet note tucked under a checklist bullet (v8); left out when empty. */
  note?: string;
}

export interface TodoCard extends CardBase {
  kind: 'todo';
  title: string;
  items: TodoItem[];
  /**
   * Unused since ticked items stay in place (job 200, 2026-10-23: there is no Completed section in a
   * list any more). Still saved, so the saved format is unchanged and older copies of the app open new boards.
   */
  completedOpen: boolean;
}

export interface LinkCard extends CardBase {
  kind: 'link';
  title: string;
  url: string;
}

/** A ticked item moved into the Completed card by Clean up, with where it came from. */
export interface CompletedEntry {
  /** The item as it was (ticked), with its sub-items. */
  item: TodoItem;
  /** The list it came from, and its title then (used if that list is gone when it's restored). */
  fromCardId: string;
  fromTitle: string;
  /** The item it was nested under, or null if it was a top-level item. */
  fromParentId: string | null;
}

/** Items cleaned up on one day ("YYYY-MM-DD", the day Clean up was clicked). */
export interface CompletedGroup {
  date: string;
  entries: CompletedEntry[];
}

/**
 * The board's master Completed card (owner request): made by the first Clean up, and never deleted.
 * Groups are newest first.
 */
export interface CompletedCard extends CardBase {
  kind: 'completed';
  groups: CompletedGroup[];
}

/**
 * A card that opens another board (owner request: boards inside boards). Its name is that board's
 * name, so it has no title of its own.
 */
export interface BoardCard extends CardBase {
  kind: 'board';
  boardId: string;
}

export type Card = NoteCard | TodoCard | LinkCard | CompletedCard | BoardCard;

export interface Column {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  /** Minimum height set by resizing; null = the default minimum. */
  h: number | null;
  /** null = the neutral stone-grey a new column starts with. */
  color: ColorKey | null;
  collapsed: boolean;
  /** Cards in this column, top to bottom. */
  cardIds: string[];
  /** Format of the column's title. */
  style?: TextStyle;
  /** Locked in place (see lock.ts). Left out when it isn't. */
  locked?: true;
}

/** A named camera bookmark on a board (v8): board-space viewport center and zoom. */
export interface Scene {
  id: string;
  name: string;
  x: number;
  y: number;
  zoom: number;
}

/** Optional weight target saved on the Habits board (v8), in canonical kg. `startKg` is omitted if set before any weigh-in. */
export interface WeightGoal {
  startKg?: number;
  targetKg: number;
}

/**
 * Board data: everything that is saved, and (from step 4) undoable.
 * Every card is in exactly one place: either listed in `order` (loose on the board)
 * or in one column's `cardIds`.
 */
export interface Board {
  name: string;
  snap: boolean;
  cards: Record<string, Card>;
  columns: Record<string, Column>;
  /** Top-level blocks (columns and loose cards), back to front. */
  order: string[];
  /** Saved camera scenes for this board (v8); left out when empty. */
  scenes?: Scene[];
  /** Optional weight goal on the Habits board (v8); left out when unset. */
  weightGoal?: WeightGoal;
}

/**
 * How the board is being looked at. Not board data: never undoable.
 * panX / panY are the screen offset (in screen pixels) of the board's 0,0 point
 * from the top-left of the canvas area.
 */
export interface View {
  panX: number;
  panY: number;
  zoom: number;
  /** Light or dark look: remembered per device under its own key, never undone or synced. */
  theme: Theme;
  /** Color theme (accent and board tint): per device, like the theme. */
  colorTheme: ColorTheme;
  /** Text size on cards and columns: per device, like the theme. */
  fontSize: FontSize;
  /** Text size in the Checklist panel (Ctrl + / − / 0 there): per device, like the theme. */
  checklistFontSize: FontSize;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
