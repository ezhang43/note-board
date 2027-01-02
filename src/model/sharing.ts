import { shownName } from './board';
import type { Board } from './types';
import { ARCHIVE_ID, asVersion, boardLinks, readWorkspace, serializeWorkspace, SHARE_VERSION, WORKSPACE_VERSION, type Workspace } from './workspace';

// Sharing a board (owner request, 2026-10-05): a shared board takes every board inside it along, and
// is saved online apart from its owner's other boards, so everyone it is shared with can edit it.

/**
 * The boards that sharing board `root` now takes with it: itself and every board inside it, however
 * deep. Never the home board, nor a board in `taken` (held by another share).
 */
export function boardsToShare(ws: Workspace, root: string, taken: Set<string>): string[] {
  if (!ws.boards[root] || root === ws.home || taken.has(root)) return [];
  const out: string[] = [];
  const queue = [root];
  while (queue.length) {
    const id = queue.shift()!;
    if (out.includes(id) || !ws.boards[id] || id === ws.home || taken.has(id)) continue;
    out.push(id);
    queue.push(...boardLinks(ws.boards[id]));
  }
  return out;
}

/**
 * The boards here that a share holds (security review fix, 2026-10-06). `agreed` is the share's
 * data as last agreed with the server. A share only ever holds:
 * - the boards in its data (its starting board `root` must be one of them, or it holds nothing);
 * - boards that a board card added here since opens (a sub-board made on a shared board), with
 *   the boards inside those.
 * A board card that came with the share's data (on any of its boards, or in an earlier version:
 * `cameWith`, see boardCardKeys) never takes in a board outside it, even once moved, so whatever is
 * saved online can't make one of this person's own boards part of a share. Nor does a card added
 * here to a board in `own` (already one of this person's own boards when the card was added: a card
 * pasted or moved in from elsewhere just opens it, for them only; main session check, 2026-10-06).
 * With its starting board gone from here, it still holds its other boards. Never the home board, the list of archived boards,
 * nor a board in `taken` (held by another share).
 */
export function groupBoardIds(ws: Workspace, root: string, agreed: Record<string, Board>, taken: Set<string>, cameWith = new Set<string>(), own = new Set<string>()): string[] {
  const ok = (id: string) => Boolean(ws.boards[id]) && id !== ws.home && id !== ARCHIVE_ID && !taken.has(id);
  if (!agreed[root] || root === ws.home || taken.has(root)) return [];
  const came = new Set([...cameWith, ...boardCardKeys(agreed)]);
  const out: string[] = [];
  const queue = [root, ...Object.keys(agreed)];
  while (queue.length) {
    const id = queue.shift()!;
    if (out.includes(id) || !ok(id)) continue;
    out.push(id);
    for (const card of Object.values(ws.boards[id].cards)) {
      // A card that came with the data: only boards in the data count (they are queued already).
      if (card.kind === 'board' && !came.has(cardKey(card.id, card.boardId)) && !own.has(card.boardId)) queue.push(card.boardId);
    }
  }
  return out;
}

/**
 * What this person may do with board `boardId` (owner request: editing together). A board someone
 * shared with them is renamed and deleted only by whoever shared it, and versions of any board in
 * that share are restored only by them. Deleting a board this person shared deletes it for everyone.
 * The home board is never deleted. Nothing in a share they can only view or comment on is renamed or
 * deleted by them (job 161).
 */
export function boardRights(shares: { root: string; boards: string[]; owner: boolean; role?: string }[], boardId: string, home: string) {
  const sharedWithMe = shares.some((s) => s.root === boardId && !s.owner);
  const readOnly = viewOnly(shares, boardId);
  return {
    rename: !sharedWithMe && !readOnly,
    delete: boardId !== home && !sharedWithMe && !readOnly,
    deleteForEveryone: shares.some((s) => s.root === boardId && s.owner),
    restore: !restorable(shares, [boardId]).kept.length,
  };
}

/** Said when something can't be put on a read-only board (job 161). */
export const VIEW_ONLY_NOTE = 'You can only view this board, so nothing was added to it.';

/**
 * Whether board `boardId` is in a share this person may only view or comment on (job 161): nothing
 * on it can be changed here. A role not known yet counts as Can edit, as before roles (the server
 * refuses a change it doesn't allow, and sharing then puts it back).
 */
export function viewOnly(shares: { boards: string[]; role?: string }[], boardId: string): boolean {
  return shares.some((s) => (s.role === 'view' || s.role === 'comment') && s.boards.includes(boardId));
}

/**
 * Which of the boards `ids` that a restore (a version or a backup file) would put in place or remove
 * this person may restore (owner, 2026-10-06): all but the boards of a share someone else shared
 * with them (its starting board and every board in it), which stay as they are. `kept`: the
 * starting boards of those shares, once each, to tell the person.
 */
export function restorable(shares: { root: string; boards: string[]; owner: boolean }[], ids: string[]) {
  const theirs = shares.filter((s) => !s.owner);
  const shareOf = (id: string) => theirs.find((s) => s.root === id || s.boards.includes(id));
  const kept = new Set<string>();
  for (const id of ids) {
    const s = shareOf(id);
    if (s) kept.add(s.root);
  }
  return { ids: ids.filter((id) => !shareOf(id)), kept: [...kept] };
}

/**
 * The notice after a restore that left the shares starting at boards `roots` as they are ('' for
 * none), or that restored nothing since the shared boards weren't known yet ('loading', job #33).
 */
export function keptNotice(roots: string[] | 'loading', nameOf: (id: string) => string): string {
  if (roots === 'loading') return 'Your shared boards are still loading, so nothing was restored. Try again in a moment.';
  if (!roots.length) return '';
  const quoted = roots.map((id) => `“${shownName(nameOf(id))}”`);
  if (quoted.length === 1) return `${quoted[0]} is shared with you, so it was left as it is.`;
  return `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)} are shared with you, so they were left as they are.`;
}

const cardKey = (cardId: string, boardId: string) => `${cardId}>${boardId}`;

/** Every board card in `boards`, as "card>board it opens" (see groupBoardIds). */
export function boardCardKeys(boards: Record<string, Board>): Set<string> {
  const out = new Set<string>();
  for (const b of Object.values(boards)) for (const c of Object.values(b.cards)) if (c.kind === 'board') out.add(cardKey(c.id, c.boardId));
  return out;
}

/**
 * Boards in a share's data (`incoming`) that have the id of a board here that isn't one of the
 * share's (`held`): taking them would replace one of this person's own boards. The list of archived
 * boards always counts as theirs, made yet or not, so a share can't say which of their boards are archived.
 */
export function clashingBoards(ws: Workspace, incoming: Record<string, Board>, held: string[]): string[] {
  return Object.keys(incoming).filter((id) => id === ARCHIVE_ID || ((ws.boards[id] || id === ws.home) && !held.includes(id)));
}

/** The shared boards as saved online: the same shape as a person's boards, with the shared board as "home". */
export function serializeShare(root: string, boards: Record<string, Board>): string {
  const sorted = Object.fromEntries(Object.keys(boards).sort().map((id) => [id, boards[id]]));
  return asVersion(serializeWorkspace({ home: root, boards: sorted }), SHARE_VERSION);
}

export function readShare(raw: string | null): { root: string; boards: Record<string, Board> } | null {
  const got = readWorkspace(raw);
  if (!got || got.legacy) return null;
  return { root: got.ws.home, boards: got.ws.boards };
}

/** Whether a share's saved data has a version number newer than this app's (job 98): it waits for an updated app. */
export function savedByNewer(raw: string | null): boolean {
  try {
    const data: unknown = raw == null ? null : JSON.parse(raw);
    return typeof data === 'object' && data !== null && 'version' in data && typeof data.version === 'number' && data.version > WORKSPACE_VERSION;
  } catch {
    return false;
  }
}

/** Share ids and link keys are made of these only, so a link can't point anywhere else. */
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;

/** The link that lets someone join share `id` (the page's address with ?join=id.key). */
export function joinLink(page: string, id: string, key: string): string {
  const url = new URL(page);
  url.search = '';
  url.hash = '';
  return `${url.href}?join=${id}.${key}`;
}

/** The share a page address asks to join, if any (its ?join= part). */
export function parseJoin(search: string): { id: string; key: string } | null {
  const value = new URLSearchParams(search).get('join');
  if (!value) return null;
  const [id, key, ...rest] = value.split('.');
  if (rest.length || !id || !key || !SAFE.test(id) || !SAFE.test(key)) return null;
  return { id, key };
}

/** A new random id or link key. */
export function randomKey(length = 20): string {
  // 32 characters (no 0, o, 1 or l), so each byte's last 5 bits pick one, all equally likely.
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => chars[b & 31]).join('');
}
