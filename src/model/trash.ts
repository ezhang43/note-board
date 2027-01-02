import { withoutArchived } from './archive';
import { addCard, columnOf } from './board';
import { createBoardCard, newId, type MakeId } from './cards';
import { CARD_W, NEW_BLOCK_H } from './constants';
import { spotForNewBlock, type MeasuredHeight } from './layout';
import { BOARD_VERSION, isId, parseCard, readBoardData } from './persist';
import type { Board, BoardCard, Point } from './types';
import { ARCHIVE_ID, type Workspace } from './workspace';

// Trash for deleted boards (owner decisions 2026-12-04, after STRATEGY.md verdict H5 of 2026-12-03):
// a deleted board waits in Trash for 30 days with its deletion time and where its board cards were,
// so Restore puts the board and its cards back where they belong.

export const TRASH_DAYS = 30;
export const TRASH_MS = TRASH_DAYS * 86_400_000;

/** Where a board card was when its board was deleted, so Restore can put it back. */
export interface TrashedCard {
  /** The board the card was on. */
  boardId: string;
  /** The card as it was (position, size, color, collapsed state, style). */
  card: BoardCard;
  /** The column it was in, and its position there (0 = top); left out when loose on the board. */
  columnId?: string;
  index?: number;
}

/** A deleted board waiting in Trash for 30 days. */
export interface TrashedBoard {
  board: Board;
  /** When it was deleted (ms since 1970). */
  deletedAt: number;
  /** Every board card that opened it, on every board, with where each was. */
  cards: TrashedCard[];
}

export type TrashMap = Record<string, TrashedBoard>;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Drops entries whose deletion time is more than 30 days before `now`; returns undefined when empty. */
export function pruneTrash(trash: TrashMap | undefined, now = Date.now()): TrashMap | undefined {
  if (!trash) return undefined;
  const out: TrashMap = {};
  for (const id of Object.keys(trash).sort()) {
    const entry = trash[id];
    if (entry && now - entry.deletedAt <= TRASH_MS) out[id] = entry;
  }
  return Object.keys(out).length ? out : undefined;
}

function parseTrashedCards(raw: unknown, targetBoardId: string): TrashedCard[] | null {
  if (!Array.isArray(raw)) return null;
  const out: TrashedCard[] = [];
  for (const item of raw) {
    if (!isObject(item) || !isId(item.boardId) || !item.boardId || !isObject(item.card) || typeof item.card.id !== 'string' || !item.card.id) {
      continue;
    }
    const card = parseCard(item.card.id, item.card);
    if (!card || card.kind !== 'board' || card.boardId !== targetBoardId) continue;
    const inCol = isId(item.columnId) && typeof item.index === 'number' && Number.isInteger(item.index) && item.index >= 0;
    out.push(inCol ? { boardId: item.boardId, card, columnId: item.columnId as string, index: item.index as number } : { boardId: item.boardId, card });
  }
  return out;
}

/**
 * Reads saved Trash data. Damaged or wrong-typed entries, expired entries (> 30 days old) and
 * entries for the home board are dropped without failing the load.
 * A deletion time in the future counts as `now`.
 */
export function parseTrash(raw: unknown, home: string, now = Date.now()): TrashMap | undefined {
  if (!isObject(raw)) return undefined;
  const out: TrashMap = {};
  for (const id of Object.keys(raw).sort()) {
    // An entry whose board is also live is kept (the owner's shared board, still here on another device
    // until its share is seen to go): it can't be restored while the board is live.
    if (!id || !isId(id) || id === home) continue;
    const entry = raw[id];
    if (!isObject(entry)) continue;
    if (typeof entry.deletedAt !== 'number' || !Number.isFinite(entry.deletedAt)) continue;
    const deletedAt = entry.deletedAt > now ? now : entry.deletedAt;
    if (now - deletedAt > TRASH_MS) continue;
    const board = readBoardData(BOARD_VERSION, entry.board);
    if (!board) continue;
    const cards = parseTrashedCards(entry.cards, id);
    if (!cards) continue;
    out[id] = { board, deletedAt, cards };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Finds every board card opening `id` across all boards, with where each sits (loose or column+index). */
// simple: only live boards are looked at. A card for `id` on a board that is itself in Trash stays
// inside that board's entry, so restoring both can give `id` two cards (copies are allowed), and
// restoring that board alone after `id` left Trash for good gives a card for a deleted board (as
// Ctrl+Z after a delete does). Upgrade if the owner finds either confusing.
export function captureBoardCards(ws: Workspace, id: string): TrashedCard[] {
  const out: TrashedCard[] = [];
  for (const bid of Object.keys(ws.boards).sort()) {
    if (bid === id) continue;
    const board = ws.boards[bid];
    for (const card of Object.values(board.cards)) {
      if (card.kind !== 'board' || card.boardId !== id) continue;
      const col = columnOf(board, card.id);
      if (col) out.push({ boardId: bid, card, columnId: col.id, index: col.cardIds.indexOf(card.id) });
      else out.push({ boardId: bid, card });
    }
  }
  return out;
}

function uniqueCardId(board: Board, preferred: string, makeId: MakeId): string {
  if (!board.cards[preferred] && !board.columns[preferred]) return preferred;
  let id = makeId('c');
  while (board.cards[id] || board.columns[id]) id = makeId('c');
  return id;
}

export interface RestoreOptions {
  /** Preferred centre on the home board for fallback loose cards. */
  centre?: Point;
  /** Drawn heights for the home board, if available. */
  measured?: MeasuredHeight;
  /** Boards that cannot be modified (e.g. view-only shared boards) fall back to home. */
  skipBoard?: (boardId: string) => boolean;
  makeId?: MakeId;
}

/**
 * Restores board `id` from Trash: puts the board back with its contents, removes it from Trash, and
 * puts its board cards back in their places. A place on a gone/uneditable board or gone column falls
 * back to a loose card on the home board at a free spot. If none of its places exist, one board card
 * goes on the home board.
 */
export function restoreFromTrash(ws: Workspace, id: string, opts: RestoreOptions = {}): Workspace {
  const entry = ws.trash?.[id];
  if (!entry) return ws;
  const restTrash = { ...ws.trash };
  delete restTrash[id];
  const trash = Object.keys(restTrash).length ? restTrash : undefined;
  if (ws.boards[id]) return ws; // still live (see parseTrash): not restored, kept in Trash

  const makeId = opts.makeId ?? newId;
  const centre = opts.centre ?? { x: 40 + CARD_W / 2, y: 40 + NEW_BLOCK_H.board / 2 };
  const measured = opts.measured ?? (() => undefined);
  const skip = opts.skipBoard ?? (() => false);

  const boards: Record<string, Board> = { ...ws.boards, [id]: entry.board };
  const fallbacks: BoardCard[] = [];
  let placedDirect = 0;

  // Column places in order, so two cards in one column go back in their order.
  const ordered = [...entry.cards].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  for (const tc of ordered) {
    const target = boards[tc.boardId];
    // Already back (Ctrl+Z put the card back after the delete): not added twice.
    const there = target?.cards[tc.card.id];
    if (there?.kind === 'board' && there.boardId === id) {
      placedDirect++;
      continue;
    }
    const canPlace = Boolean(target && !skip(tc.boardId) && (tc.columnId === undefined || Boolean(target.columns[tc.columnId])));
    if (canPlace && target) {
      const cardId = uniqueCardId(target, tc.card.id, makeId);
      const card: BoardCard = cardId === tc.card.id ? tc.card : { ...tc.card, id: cardId };
      if (tc.columnId !== undefined) {
        const col = target.columns[tc.columnId];
        const index = Math.max(0, Math.min(tc.index ?? col.cardIds.length, col.cardIds.length));
        boards[tc.boardId] = addCard(target, card, { type: 'column', columnId: tc.columnId, index });
      } else {
        boards[tc.boardId] = addCard(target, card, { type: 'loose', x: card.x, y: card.y });
      }
      placedDirect++;
    } else {
      fallbacks.push(tc.card);
    }
  }

  // If some places worked and others fell back, place each fallback on home.
  // If none of its places exist (or it had none), place one board card on home.
  const toHome: BoardCard[] = placedDirect > 0 ? fallbacks : [fallbacks[0] ?? createBoardCard(id, makeId('c'))];
  let homeBoard = boards[ws.home];
  for (const orig of toHome) {
    const cardId = uniqueCardId(homeBoard, orig.id, makeId);
    const spot = spotForNewBlock(homeBoard, orig.w ?? CARD_W, orig.h ?? NEW_BLOCK_H.board, centre, measured);
    const card: BoardCard = { ...orig, id: cardId, x: spot.x, y: spot.y };
    homeBoard = addCard(homeBoard, card, { type: 'loose', x: spot.x, y: spot.y });
  }
  boards[ws.home] = homeBoard;

  // It comes back to the Boards menu, even if it was archived on another device meanwhile or its card is on an archived board.
  return withoutArchived(trash ? { home: ws.home, boards, trash } : { home: ws.home, boards }, id);
}

/** Permanently removes board `id` from Trash. */
export function deleteFromTrash(ws: Workspace, id: string): Workspace {
  if (!ws.trash?.[id]) return ws;
  const rest = { ...ws.trash };
  delete rest[id];
  return Object.keys(rest).length ? { ...ws, trash: rest } : { home: ws.home, boards: ws.boards };
}

/** Active (non-expired) Trash entries, newest first; not one whose board is in `live` (it can't be restored yet). */
export function activeTrash(trash: TrashMap | undefined, now = Date.now(), live: Record<string, unknown> = {}): { id: string; entry: TrashedBoard }[] {
  const pruned = pruneTrash(trash, now);
  if (!pruned) return [];
  return Object.entries(pruned)
    .filter(([id]) => !live[id] && id !== ARCHIVE_ID) // an older copy of the app can delete the list of archived boards like a board
    .map(([id, entry]) => ({ id, entry }))
    .sort((a, b) => b.entry.deletedAt - a.entry.deletedAt || a.id.localeCompare(b.id));
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** e.g. "Deleted Dec 4 · goes Jan 3" (local time). */
export function formatTrashDates(deletedAt: number): string {
  const fmt = (ms: number) => {
    const d = new Date(ms);
    return `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
  };
  return `Deleted ${fmt(deletedAt)} · goes ${fmt(deletedAt + TRASH_MS)}`;
}
