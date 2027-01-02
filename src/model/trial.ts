import { archivedBoards, tuckedBoards, withArchived } from './archive';
import { deleteBlocks } from './board';
import { newId } from './cards';
import { DEFAULT_BOARD_NAME } from './constants';
import { HABITS_NAME, findHabitsBoard, hiddenHabits } from './habits';
import { JOURNAL_NAME, findJournalBoard, hiddenJournal, readsAsDay } from './journal';
import { CHECKLIST_NAME, findChecklistBoard, hiddenChecklist } from './mainChecklist';
import { BOARD_KEY, type StorageLike } from './persist';
import { NOT_NOW_KEY, TRIAL } from './trialKey';
import type { Board, Card, TodoItem } from './types';
import { contentHash } from './versions';
import { ARCHIVE_ID, boardLinks, readWorkspace, type Workspace } from './workspace';

// What of a board tried before signing in (trialKey.ts) goes into the account (owner request, 2027-01-02): every board
// with something on it, each as a new board beside the account's own. Nothing the account has is changed or replaced.

/** What the trial's home board is called in the account when the person didn't name it. */
export const TRIAL_NAME = 'Trial board';

/** Boards the side panels find by their name: the account keeps its own. */
const PANEL_BOARDS: [string, (ws: Workspace, shared: string[]) => string | null][] = [
  [JOURNAL_NAME, findJournalBoard],
  [HABITS_NAME, findHabitsBoard],
  [CHECKLIST_NAME, findChecklistBoard],
];

/** A Journal page with only its date: the panel adds today's whenever it is opened. */
const onlyDated = (c: Card) => c.kind === 'note' && readsAsDay(c.text) && c.text.trim().split(/\s+/).length === 4;
const emptyItem = (i: TodoItem): boolean => !i.text.trim() && !i.note?.trim() && i.children.every(emptyItem);
/** `titles`: whether a checklist's title counts as something written (not the Main checklist's own ones). */
const emptyCard = (c: Card, titles: boolean) => (c.kind === 'note' ? !c.text.trim() : c.kind === 'todo' && !(titles && c.title.trim()) && c.items.every(emptyItem));

/** Nothing was written on it, and it wasn't named. */
function untouched(b: Board): boolean {
  const name = b.name.trim();
  if (b.weightGoal || b.scenes?.length || Object.keys(b.columns).length) return false;
  if (!['', DEFAULT_BOARD_NAME, ...PANEL_BOARDS.map(([n]) => n)].includes(name)) return false;
  return Object.values(b.cards).every((c) => emptyCard(c, name !== CHECKLIST_NAME) || (name === JOURNAL_NAME && onlyDated(c)));
}

/** Whether anything was written on the trial, on any of its boards: then there is something to keep. */
export const written = (trial: Workspace): boolean => Object.entries(trial.boards).some(([id, b]) => id !== ARCHIVE_ID && !untouched(b));

/** Whether signing in will bring the question about the trial kept in `storage`: not one turned down as it is now. */
export function promisesTrial(storage: Pick<StorageLike, 'getItem'>): boolean {
  const raw = storage.getItem(TRIAL + BOARD_KEY);
  const notNow = storage.getItem(NOT_NOW_KEY);
  const ws = readWorkspace(raw)?.ws;
  return !!ws && written(ws) && contentHash(raw!) !== notNow;
}

/**
 * The boards `trial` adds to `account` (`shared`: the boards in it that came with a share), under new ids and with their
 * board cards opening those; null when nothing was written on it. `open`: the one to open (the one last open in the
 * trial, `last`, else its home board; null when only a panel's hidden board came). `shown`: how many of them the Boards
 * menu lists. A Journal, Habits or Main checklist the account already has stays the one its panel uses: the trial's
 * comes as an ordinary board with "(tried)" in its name.
 * `known`: the account ids boards were given before (trial id to account id), used again; the boards in
 * `skip` went into the account already and are never added again: cards open them there, and a card for one
 * deleted there since is left out. `archived`: the
 * added boards to archive in the account too (the list of archived boards itself is never added).
 * simple: boards deleted in the trial (its Trash) and its version history aren't carried over.
 */
export function trialBoards(trial: Workspace, account: Workspace, shared: string[], last: string | null, makeId: (prefix: string) => string = newId, known: Record<string, string> = {}, skip: Set<string> = new Set()) {
  const wanted = new Set(Object.keys(trial.boards).filter((id) => id !== ARCHIVE_ID && !skip.has(id) && !untouched(trial.boards[id])));
  // And the empty ones their cards open, so no card opens nothing (a Set goes on to what is added to it meanwhile).
  for (const id of wanted) for (const to of boardLinks(trial.boards[id])) if (trial.boards[to] && !skip.has(to)) wanted.add(to);
  if (!wanted.size) return null;

  const ids = new Map([...wanted].map((id) => [id, known[id] ?? makeId('b')]));
  const opens = (id: string) => ids.get(id) ?? (skip.has(id) ? known[id] : id);
  const nameOf = (id: string) => {
    const { name } = trial.boards[id];
    if (id === trial.home && ['', DEFAULT_BOARD_NAME].includes(name.trim())) return TRIAL_NAME;
    const panel = PANEL_BOARDS.find(([n]) => n === name);
    return panel?.[1](account, shared) ? `${name} (tried)` : name;
  };
  const boards: Record<string, Board> = {};
  for (const [id, to] of ids) {
    const cards = Object.entries(trial.boards[id].cards).map(([cid, c]): [string, Card] => [cid, c.kind === 'board' ? { ...c, boardId: opens(c.boardId) } : c]);
    const gone = Object.entries(trial.boards[id].cards).flatMap(([cid, c]) => (c.kind === 'board' && skip.has(c.boardId) && !account.boards[known[c.boardId]] ? [cid] : []));
    boards[to] = deleteBlocks({ ...trial.boards[id], name: nameOf(id), cards: Object.fromEntries(cards) }, gone);
  }

  const archived = archivedBoards(trial).flatMap((id) => ids.get(id) ?? []);
  const after = archived.reduceRight(withArchived, { home: account.home, boards: { ...account.boards, ...boards } } as Workspace);
  const tucked = tuckedBoards(after);
  const hidden = [hiddenJournal(after, shared), hiddenHabits(after, shared), hiddenChecklist(after, shared)];
  const listed = Object.keys(boards).filter((id) => !hidden.includes(id) && !tucked.has(id));
  const open = [last, trial.home].map((id) => id && ids.get(id)).find((id) => id && listed.includes(id)) ?? listed[0] ?? null;
  return { boards, open, shown: listed.length, archived, ids: Object.fromEntries(ids) };
}
