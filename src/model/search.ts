import { findItem, isFolded } from './checklist';
import { completedCardOf } from './completed';
import { hiddenHabits } from './habits';
import { hiddenJournal } from './journal';
import { hiddenChecklist } from './mainChecklist';
import type { Board, Card, TodoItem } from './types';
import { boardTree, type Workspace } from './workspace';

// Search (owner request): find text anywhere on the board, in board order, so the screen can go
// to each match in turn and mark it.

/** One place the search text was found. */
export interface Match {
  /** Which text box: column:<id>, title:<card>, note:<card>, url:<card>, item:<card>:<item>, done:<card>:<item>, or BOARD_NAME_KEY. */
  key: string;
  start: number;
  end: number;
  /**
   * The card or column to show when the box itself is out of sight (collapsed), the folded item to
   * show for a sub-item folded away (a search never unfolds it), or the Completed record's id for
   * matches in the Completed panel.
   */
  showInstead: string | null;
}

/** Where `query` appears in `text`, ignoring upper / lower case and spaces around the query. */
export function rangesIn(text: string, query: string): [number, number][] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const lower = text.toLowerCase();
  // Lower-casing a few rare letters changes the length; then match exactly as typed instead.
  const hay = lower.length === text.length ? lower : text;
  const needle = lower.length === text.length ? q : query.trim();
  const found: [number, number][] = [];
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) found.push([at, at + needle.length]);
  return found;
}

/**
 * Text boxes on the board, in board order: columns left to right (their cards top to bottom), then
 * loose cards top to bottom, then the Completed panel's items.
 */
function boxes(board: Board): { key: string; text: string; showInstead: string | null }[] {
  const out: { key: string; text: string; showInstead: string | null }[] = [];
  const items = (card: Card, list: TodoItem[], hidden: string | null, prefix: 'item' | 'done', depth = 0) => {
    for (const it of list) {
      out.push({ key: `${prefix}:${card.id}:${it.id}`, text: it.text, showInstead: hidden });
      if (it.note) out.push({ key: `${prefix}-note:${card.id}:${it.id}`, text: it.note, showInstead: hidden });
      // Sub-items folded away (owner request, 2026-11-09) show as their folded item; the Completed panel shows every item.
      items(card, it.children, hidden ?? (prefix === 'item' && isFolded(it, depth) ? it.id : null), prefix, depth + 1);
    }
  };
  const cardBoxes = (card: Card, hiddenBy: string | null) => {
    const hidden = hiddenBy ?? (card.collapsed ? card.id : null);
    switch (card.kind) {
      case 'note':
        out.push({ key: `note:${card.id}`, text: card.text, showInstead: hidden });
        break;
      case 'link':
        out.push({ key: `title:${card.id}`, text: card.title, showInstead: hidden });
        out.push({ key: `url:${card.id}`, text: card.url, showInstead: hidden });
        break;
      case 'todo': {
        out.push({ key: `title:${card.id}`, text: card.title, showInstead: hidden });
        items(card, card.items, hidden, 'item');
        break;
      }
      case 'completed':
        break; // not on the board: listed last, below
    }
  };
  const byPlace = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x - b.x || a.y - b.y;
  const columns = board.order.filter((id) => board.columns[id]).sort((a, b) => byPlace(board.columns[a], board.columns[b]));
  for (const id of columns) {
    const col = board.columns[id];
    out.push({ key: `column:${id}`, text: col.title, showInstead: null });
    for (const cardId of col.cardIds) if (board.cards[cardId]) cardBoxes(board.cards[cardId], col.collapsed ? id : null);
  }
  const loose = board.order.filter((id) => board.cards[id]).sort((a, b) => board.cards[a].y - board.cards[b].y || board.cards[a].x - board.cards[b].x);
  for (const id of loose) cardBoxes(board.cards[id], null);
  // The Completed record shows in the Completed panel, not on the board: its matches come last.
  const done = completedCardOf(board);
  if (done) for (const g of done.groups) for (const e of g.entries) items(done, [e.item], done.id, 'done');
  return out;
}

/** The match is in a folded checklist item's hidden sub-items (not in a closed card or container, or Completed). */
export function inFoldedItem(board: Board, m: Match): boolean {
  if (!m.showInstead || !(m.key.startsWith('item:') || m.key.startsWith('item-note:'))) return false;
  const card = board.cards[m.key.split(':')[1]];
  return card?.kind === 'todo' && !!findItem(card.items, m.showInstead);
}

/** Every place `query` is found on the board, in board order. */
export function findMatches(board: Board, query: string): Match[] {
  return boxes(board).flatMap((b) => rangesIn(b.text, query).map(([start, end]) => ({ key: b.key, start, end, showInstead: b.showInstead })));
}

/** The `key` of a match in a board's name, which shows in the toolbar, not on the board. */
export const BOARD_NAME_KEY = 'board-name';

/** A match on one of several boards. */
export interface BoardMatch extends Match {
  boardId: string;
}

/**
 * Every place `query` is found on every board (owner request, 2026-10-19: search all boards): the
 * board `from` first, then the others in the Boards menu order (sub-boards under their board). The
 * Journal board the menu leaves out is searched too, in its place in that order.
 * Each board is searched with `findMatches`, so the rules are the same; nothing is changed. Only
 * boards in `ws` are searched: a shared board this person can't open is not in it.
 *
 * Boards whose name has `query` come before all of that, once each, in the same order (owner request,
 * 2027-01-02), but not the ones the Boards menu leaves out; `shared` are the boards in a share, which
 * it always lists. That doesn't look at which board is open, so opening one never changes the list.
 */
export function findMatchesAcross(ws: Workspace, from: string, query: string, shared: string[] = []): BoardMatch[] {
  const ids = boardTree(ws).map((r) => r.id);
  if (ws.boards[from]) ids.unshift(...ids.splice(ids.indexOf(from), 1));
  const unlisted = [hiddenJournal(ws, shared), hiddenHabits(ws, shared), hiddenChecklist(ws, shared)];
  const named = ids.flatMap((boardId) => {
    const at = unlisted.includes(boardId) ? undefined : rangesIn(ws.boards[boardId].name, query)[0];
    return at ? [{ boardId, key: BOARD_NAME_KEY, start: at[0], end: at[1], showInstead: null }] : [];
  });
  const onBoards = ids.flatMap((boardId) => findMatches(ws.boards[boardId], query).map((m) => ({ ...m, boardId })));
  return [...named, ...onBoards];
}
