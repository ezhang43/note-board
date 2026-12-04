import { BOARD_VERSION, readBoardData } from './persist';
import type { Board, Card, Column } from './types';

// Publishing a board as a public read-only page (job 378, H10).
// A published page holds ONLY a sanitized single-board snapshot: no hidden `completed` cards, no
// other boards, no internal boardIds, no comments, and no unpublished sub-board names or contents.

export const PUBLIC_PAGE_VERSION = 1;

/** A published sub-board that a board card on a published page may link to. */
export interface PublicSubBoard {
  pid: string;
  name: string;
}

/** The JSON stored in `published/{pid}.data`. */
export interface PublicPagePayload {
  version: typeof PUBLIC_PAGE_VERSION;
  board: Board;
  /** Maps board-card id → published sub-board's public id and name (omitted for unpublished sub-boards). */
  subBoards: Record<string, PublicSubBoard>;
}

/** Public page ids are 16–64 URL-safe characters, matching firestore.rules. */
export const PUBLIC_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function isPublicId(id: string): boolean {
  return PUBLIC_ID_RE.test(id);
}

/** The public page URL for `pid`, built from the app's base address (`pageBase`). */
export function publicPageLink(pageBase: string, pid: string): string {
  const url = new URL(pageBase);
  url.search = '';
  url.hash = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.pathname += 'p/';
  return `${url.href}?id=${pid}`;
}

/** Extracts and validates the public page id from a query string (`?id=…`). */
export function parsePublicId(search: string): string | null {
  const value = new URLSearchParams(search).get('id');
  if (!value || !isPublicId(value)) return null;
  return value;
}

/**
 * Produces a public-safe snapshot of a single board:
 * - Strips hidden `completed` cards (archived Clean-up items not drawn on the canvas).
 * - Blanks `boardId` on every `board` card so internal board ids never leak.
 * - Includes `subBoards[cardId] = { pid, name }` ONLY when that sub-board is published itself.
 */
export function sanitizeBoardForPublic(
  board: Board,
  publishedSubBoards: Record<string, PublicSubBoard> = {},
): PublicPagePayload {
  const cards: Record<string, Card> = {};
  const subBoards: Record<string, PublicSubBoard> = {};
  const dropped = new Set<string>();

  for (const [id, card] of Object.entries(board.cards)) {
    if (card.kind === 'completed') {
      dropped.add(id);
      continue;
    }
    if (card.kind === 'board') {
      const pub = card.boardId ? publishedSubBoards[card.boardId] : undefined;
      if (pub && isPublicId(pub.pid)) {
        subBoards[id] = { pid: pub.pid, name: pub.name };
      }
      cards[id] = { ...card, boardId: '' };
      continue;
    }
    cards[id] = card;
  }

  const columns: Record<string, Column> = {};
  for (const [id, col] of Object.entries(board.columns)) {
    const cardIds = dropped.size ? col.cardIds.filter((cid) => !dropped.has(cid)) : col.cardIds;
    columns[id] = cardIds === col.cardIds ? col : { ...col, cardIds };
  }

  const order = dropped.size ? board.order.filter((id) => !dropped.has(id)) : board.order;

  return {
    version: PUBLIC_PAGE_VERSION,
    board: {
      name: board.name,
      snap: board.snap,
      cards,
      columns,
      order,
    },
    subBoards,
  };
}

export function serializePublicPage(
  board: Board,
  publishedSubBoards: Record<string, PublicSubBoard> = {},
): string {
  return JSON.stringify(sanitizeBoardForPublic(board, publishedSubBoards));
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Reads untrusted public page JSON. Re-sanitizes board cards and strips any completed cards
 * as defense in depth, and drops subBoard entries with invalid public ids.
 */
export function readPublicPage(raw: string | null): PublicPagePayload | null {
  if (raw == null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || data.version !== PUBLIC_PAGE_VERSION) return null;
  const board = readBoardData(BOARD_VERSION, data.board);
  if (!board) return null;
  const subBoards: Record<string, PublicSubBoard> = {};
  if (isObject(data.subBoards)) {
    for (const [cardId, entry] of Object.entries(data.subBoards)) {
      if (isObject(entry) && typeof entry.pid === 'string' && isPublicId(entry.pid) && typeof entry.name === 'string') {
        subBoards[cardId] = { pid: entry.pid, name: entry.name };
      }
    }
  }
  // Defense in depth: never let completed cards or raw boardIds through from untrusted data.
  const clean = sanitizeBoardForPublic(board);
  return { version: PUBLIC_PAGE_VERSION, board: clean.board, subBoards };
}

/**
 * Whether the current user owns `boardId` and may publish or unpublish it.
 * Boards shared *with* this person (owner === false) can never be published or unpublished by them.
 */
export function canPublishBoard(
  shares: { root: string; boards: string[]; owner: boolean }[],
  boardId: string,
): boolean {
  return !shares.some((s) => s.boards.includes(boardId) && !s.owner);
}
