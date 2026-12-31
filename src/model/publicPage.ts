import { BOARD_VERSION, isId, readBoardData } from './persist';
import type { Block, Rich } from './richText';
import { sanitizeScenes } from './scenes';
import { parseJoin } from './sharing';
import type { Board, Card, Column, LinkCard, NoteCard, TextStyle, TodoCard, TodoItem } from './types';

// Publishing a board as a public read-only page (job 378, H10).
// A published page holds ONLY an allowlisted, sanitized single-board snapshot: no hidden `completed`
// cards, no unknown future fields, no other boards, no internal boardIds, no ?join= share links,
// no comments, and no unpublished sub-board names or contents.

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
 * Whether `raw` looks like one of the app's `?join=id.key` share links, whose secret key must
 * never be published on a public page.
 */
export function isShareJoinUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  for (const candidate of [trimmed, `https://${trimmed}`, `https://example.invalid/${trimmed.replace(/^\/+/, '')}`]) {
    try {
      const u = new URL(candidate);
      if (parseJoin(u.search) !== null) return true;
    } catch {
      // Try next candidate shape.
    }
  }
  return false;
}

// `join=id.key` (also `join%3D`, any case) with the id and key in the character set `parseJoin` accepts
// (`SAFE` in sharing.ts), inside a token of URL characters. Markdown `*`, brackets, quotes and Unicode
// punctuation are not URL characters, so they stay around the "Private link" that replaces the token.
const URL_TOKEN = /[A-Za-z0-9\-._~:/?#@!$&+,;=%]+/g;
const JOIN_VALUE = /join=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/i;

/**
 * Whether a token carries a share key: `join=id.key` as written or after up to 5 rounds of percent-decoding.
 * Fails closed: a token with a `%` escape that decodes to any `join=` is treated as a share link, since
 * `URLSearchParams` (what the app reads links with) decodes leniently. A plain "join=" with no `%` and no
 * id.key stays readable.
 */
function hasJoinKey(token: string): boolean {
  if (!/join|%/i.test(token)) return false;
  let text = token;
  for (let pass = 0; pass < 5; pass++) {
    if (JOIN_VALUE.test(text)) return true;
    // Each %XX is decoded on its own (not decodeURIComponent, which throws on one bad escape like %E0 and
    // would skip the whole token); only ASCII matters for spotting `join=`.
    const next = text.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    if (next === text) break;
    text = next;
  }
  return JOIN_VALUE.test(text) || (token.includes('%') && /join(=|%3D)/i.test(text));
}

/**
 * Replaces every share-invite link (`?join=id.key`) in free text with "Private link", so its secret key is
 * never published, whatever wraps it or however it is percent-encoded. Other URLs, and a "join=" with no
 * id.key after it, stay as they are.
 */
export function redactJoinLinks(s: string): string {
  return s.replace(URL_TOKEN, (token) => {
    if (!hasJoinKey(token)) return token;
    // Sentence punctuation after a link is not part of it ("…key." ends a sentence); a key never ends in it.
    const tail = /[.,;:!?]*$/.exec(token)![0];
    return `Private link${tail}`;
  });
}

/** A rich-text block with its share links redacted; marks are kept when each link sits inside one run. */
function redactBlock(blk: Block): Block {
  const joined = blk.runs.map((r) => r.text).join('');
  const target = redactJoinLinks(joined);
  if (target === joined) return blk;
  const runs = blk.runs.map((r) => ({ ...r, text: redactJoinLinks(r.text) }));
  if (runs.map((r) => r.text).join('') === target) return { ...blk, runs };
  // simple: a link split across differently styled runs turns the whole block into one plain run of the
  // redacted text (its bold, highlight etc. are lost on the public page). Upgrade to per-run offsets if it matters.
  return { ...blk, runs: [{ text: target }] };
}

const redactRich = (rich: Rich): Rich => rich.map(redactBlock);

function allowStyle(s: TextStyle | undefined): TextStyle | undefined {
  if (!s) return undefined;
  const out: TextStyle = {};
  if (s.size !== undefined) out.size = s.size;
  if (s.bold === true) out.bold = true;
  if (s.italic === true) out.italic = true;
  if (s.font !== undefined) out.font = s.font;
  return Object.keys(out).length ? out : undefined;
}

function allowCardBase(card: Card) {
  const style = allowStyle(card.style);
  return {
    id: card.id,
    color: card.color,
    collapsed: card.collapsed,
    x: card.x,
    y: card.y,
    w: card.w,
    h: card.h,
    ...(card.titleColor !== undefined ? { titleColor: card.titleColor } : {}),
    ...(card.collapsedH !== undefined ? { collapsedH: card.collapsedH } : {}),
    ...(style ? { style } : {}),
  };
}

function allowTodoItem(item: TodoItem): TodoItem {
  const style = allowStyle(item.style);
  return {
    id: item.id,
    text: redactJoinLinks(item.text),
    done: item.done,
    children: item.children.map(allowTodoItem),
    ...(style ? { style } : {}),
    ...(item.folded === true ? { folded: true as const } : {}),
    ...(item.estimate !== undefined ? { estimate: item.estimate } : {}),
    ...(item.doneOn !== undefined ? { doneOn: item.doneOn } : {}),
    ...(item.wontDo === true ? { wontDo: true as const } : {}),
    ...(item.note ? { note: redactJoinLinks(item.note) } : {}),
  };
}

function allowNoteCard(card: NoteCard): NoteCard {
  return {
    ...allowCardBase(card),
    kind: 'note',
    text: redactJoinLinks(card.text),
    ...(card.rich !== undefined ? { rich: redactRich(card.rich) } : {}),
    ...(card.estimate !== undefined ? { estimate: card.estimate } : {}),
  };
}

function allowTodoCard(card: TodoCard): TodoCard {
  return {
    ...allowCardBase(card),
    kind: 'todo',
    title: redactJoinLinks(card.title),
    items: card.items.map(allowTodoItem),
    completedOpen: card.completedOpen,
  };
}

function allowLinkCard(card: LinkCard): LinkCard {
  if (isShareJoinUrl(card.url) || redactJoinLinks(card.url) !== card.url) {
    return {
      ...allowCardBase(card),
      kind: 'link',
      title: 'Private link',
      url: '',
    };
  }
  return {
    ...allowCardBase(card),
    kind: 'link',
    title: redactJoinLinks(card.title),
    url: card.url,
  };
}

function allowColumn(col: Column, dropped: Set<string>): Column {
  const style = allowStyle(col.style);
  return {
    id: col.id,
    title: redactJoinLinks(col.title),
    x: col.x,
    y: col.y,
    w: col.w,
    h: col.h,
    color: col.color,
    collapsed: col.collapsed,
    cardIds: dropped.size ? col.cardIds.filter((cid) => !dropped.has(cid)) : [...col.cardIds],
    ...(style ? { style } : {}),
  };
}

/**
 * Produces a public-safe snapshot of a single board using strict field allowlists:
 * - Strips hidden `completed` cards (archived Clean-up items not drawn on the canvas).
 * - Copies only known safe fields on every card, checklist item, and column (unknown fields are dropped).
 * - Blanks `?join=` share links on link cards and shows them as "Private link".
 * - Replaces `?join=` share links inside every free-text field (names, titles, note text and rich text,
 *   checklist items) with "Private link".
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
        subBoards[id] = { pid: pub.pid, name: redactJoinLinks(pub.name) };
      }
      cards[id] = { ...allowCardBase(card), kind: 'board', boardId: '' };
      continue;
    }
    if (card.kind === 'note') {
      cards[id] = allowNoteCard(card);
      continue;
    }
    if (card.kind === 'todo') {
      cards[id] = allowTodoCard(card);
      continue;
    }
    if (card.kind === 'link') {
      cards[id] = allowLinkCard(card);
    }
  }

  const columns: Record<string, Column> = {};
  for (const [id, col] of Object.entries(board.columns)) {
    columns[id] = allowColumn(col, dropped);
  }

  const order = dropped.size ? board.order.filter((id) => !dropped.has(id)) : [...board.order];
  const scenes = sanitizeScenes(board.scenes, redactJoinLinks);

  return {
    version: PUBLIC_PAGE_VERSION,
    board: {
      name: redactJoinLinks(board.name),
      snap: board.snap,
      cards,
      columns,
      order,
      ...(scenes ? { scenes } : {}),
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
      if (isId(cardId) && isObject(entry) && typeof entry.pid === 'string' && isPublicId(entry.pid) && typeof entry.name === 'string') {
        subBoards[cardId] = { pid: entry.pid, name: redactJoinLinks(entry.name) };
      }
    }
  }
  // Defense in depth: never let completed cards, raw boardIds, or ?join= links through from untrusted data.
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
