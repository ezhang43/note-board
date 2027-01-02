import { deleteBlocks } from './board';
import { JOURNAL_NAME, readsAsDay, withJournalBody } from './journal';
import { deepEqual, mergeBoardSets } from './merge';
import { hasFormatting, journalRich, plainOf } from './richText';
import { restoreFromTrash, type TrashMap } from './trash';
import type { Board, NoteCard } from './types';
import { ARCHIVE_ID, type Workspace } from './workspace';

// Combining a person's own boards changed on two devices (launch review, owner yes 2026-12-23):
// `base` is what both started from, `mine` this device's boards, `theirs` the ones online. Boards
// combine as shared ones do (merge.ts); this adds Trash and the home board.

/** No boards at all: what both sides started from when nothing was ever agreed. */
export const NOTHING: Workspace = { home: '', boards: {} };

/** Trash entry by entry: added or changed on either side is kept (mine when both changed it); one side taking an entry out counts unless the other changed it. */
function mergeTrash(base: TrashMap, mine: TrashMap, theirs: TrashMap): TrashMap {
  const out: TrashMap = {};
  for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const [b, m, t] = [base[id], mine[id], theirs[id]];
    const entry = deepEqual(m, b) ? t : deepEqual(t, b) ? m : (m ?? t);
    if (entry) out[id] = entry;
  }
  return out;
}

/** Boards both have but never agreed on count from an empty one, so what is on each is kept. */
function withEmpty(base: Workspace, mine: Workspace, theirs: Workspace): Record<string, Board> {
  const out = { ...base.boards };
  for (const [id, t] of Object.entries(theirs.boards)) if (!out[id] && mine.boards[id]) out[id] = { ...t, cards: {}, columns: {}, order: [] };
  return out;
}

const titleOf = (n: NoteCard) => n.text.split('\n')[0].trimEnd();
const dayOf = (n: NoteCard) => titleOf(n).split(' ').slice(0, 4).join(' ');

/**
 * The Journal has one page a day (SPEC), and each device makes the day's page itself: a page begun on
 * both before they synced becomes one, the online one with this device's words under it.
 */
function joinDays(base: Board | undefined, mine: Board | undefined, theirs: Board | undefined, merged: Board): Board {
  if (merged.name !== JOURNAL_NAME || !mine || !theirs) return merged;
  const day = (id: string, here: Board, there: Board) => {
    const c = merged.cards[id];
    return c?.kind === 'note' && c.general === undefined && here.cards[id] && !there.cards[id] && readsAsDay(c.text) ? [c] : [];
  };
  const ids = Object.keys(merged.cards);
  const online = ids.flatMap((id) => day(id, theirs, mine)).filter((t) => !base?.cards[t.id]);
  let out = merged;
  for (const m of ids.flatMap((id) => day(id, mine, theirs))) {
    const at = online.findIndex((t) => dayOf(t) === dayOf(m));
    if (at < 0) continue;
    const t = online[at];
    let before = journalRich(t.text, t.rich);
    const was = base?.cards[m.id];
    if (was) {
      // Already joined online as it was when sent, and typed in since: that part is replaced.
      const part = was.kind === 'note' ? journalRich(was.text, was.rich) : [];
      const words = (r: typeof part) => plainOf(r);
      if (!part.length || words(before.slice(-part.length)) !== words(part)) continue;
      before = before.slice(0, -part.length);
    }
    online.splice(at, 1);
    const { rich: _old, ...plain } = t;
    // A title after the date is kept too: the online one's, unless that is only what this device sent before, else this device's.
    const sentTitle = was?.kind === 'note' && titleOf(was) === titleOf(t);
    const heading = sentTitle || titleOf(t) === dayOf(t) ? m.text : t.text;
    const rich = [before, journalRich(m.text, m.rich)].flatMap((r) => (plainOf(r).trim() ? r : []));
    // The words as they read, so the formatting still matches them.
    const body = rich.length ? plainOf(rich) : '';
    const joined: NoteCard = { ...plain, text: withJournalBody(heading, body), ...(hasFormatting(rich) ? { rich } : {}) };
    out = deleteBlocks({ ...out, cards: { ...out.cards, [t.id]: joined } }, [m.id]);
  }
  return out;
}

/**
 * The list of archived boards goes with its last note (offArchive). A side without it counts as an
 * empty list, so its notes combine one by one and a board brought back isn't archived again.
 */
function emptiedList(ws: Workspace, base: Board | undefined): Record<string, Board> {
  return base && !ws.boards[ARCHIVE_ID] ? { ...ws.boards, [ARCHIVE_ID]: { ...base, cards: {}, columns: {}, order: [] } } : ws.boards;
}

export function mergeWorkspaces(base: Workspace, mine: Workspace, theirs: Workspace): Workspace {
  if (deepEqual(mine, base)) return theirs;
  if (deepEqual(theirs, base)) return mine;
  const list = base.boards[ARCHIVE_ID];
  const boards = mergeBoardSets(withEmpty(base, mine, theirs), emptiedList(mine, list), emptiedList(theirs, list));
  if (boards[ARCHIVE_ID] && !boards[ARCHIVE_ID].order.length) delete boards[ARCHIVE_ID];
  for (const id of Object.keys(boards)) boards[id] = joinDays(base.boards[id], mine.boards[id], theirs.boards[id], boards[id]);
  const trash = mergeTrash(base.trash ?? {}, mine.trash ?? {}, theirs.trash ?? {});
  const wanted = mine.home !== base.home ? [mine.home, theirs.home] : [theirs.home, mine.home];
  let home = wanted.find((id) => boards[id]);
  if (home === undefined) {
    // Each side deleted the other's home board: a home board is never lost.
    home = mine.home;
    boards[home] = mine.boards[home];
  }
  delete trash[home];
  let out: Workspace = { home, boards };
  if (Object.keys(trash).length) out.trash = trash;
  // Deleted on one side, edited on the other: the edited board stays, out of Trash, with the board
  // cards that opened it put back where they were.
  for (const id of Object.keys(trash).sort()) {
    const board = out.boards[id];
    if (!board || base.trash?.[id]) continue;
    const { [id]: _live, ...others } = out.boards;
    if (!trash[id].cards.length) {
      // No card opened it: nothing to put back.
      const { [id]: _gone, ...rest } = out.trash!;
      out = { home, boards: out.boards, ...(Object.keys(rest).length ? { trash: rest } : {}) };
      continue;
    }
    // Made-up ids are the same each time, as this may run again on the same boards.
    let made = 0;
    out = restoreFromTrash({ ...out, boards: others, trash: { ...out.trash, [id]: { ...trash[id], board } } }, id, { makeId: (prefix) => `${prefix}_${id}_${made++}` });
  }
  return out;
}

/**
 * Only what differs between several versions, as small workspaces in the same order (each with the
 * home boards, so it reads back like any other): mergeWorkspaces with these gives the same as with
 * the whole ones.
 */
export function changesOnly(...versions: Workspace[]): Workspace[] {
  const differ = <T>(of: (Record<string, T> | undefined)[]) => new Set(of.flatMap((r) => Object.keys(r ?? {})).filter((id) => of.some((r) => !deepEqual(r?.[id], of[0]?.[id]))));
  const keep = <T>(from: Record<string, T> = {}, ids: Set<string>) => Object.fromEntries(Object.entries(from).filter(([id]) => ids.has(id)));
  const boards = differ(versions.map((v) => v.boards));
  versions.forEach((v) => boards.add(v.home));
  const trash = differ(versions.map((v) => v.trash));
  return versions.map((ws) => {
    const kept = keep(ws.trash, trash);
    return { home: ws.home, boards: keep(ws.boards, boards), ...(Object.keys(kept).length ? { trash: kept } : {}) };
  });
}
