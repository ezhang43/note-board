import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_KEY, type StorageLike } from '../model/persist';
import { readWorkspace } from '../model/workspace';
import type { TodoCard } from '../model/types';
import { NO_LINKS } from './collab';
import { BOARD_SAVE_DELAY, createStore, type ShareInfo } from './store';

// Duplicate this board (owner request, 2027-01-02): a separate copy, opened straight away.

function memoryStorage(): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => void (data[k] = v) };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const storage = memoryStorage();
  const s = createStore(storage, (fn) => fn());
  s.setViewportSize({ width: 1000, height: 800 });
  const saved = () => {
    vi.advanceTimersByTime(BOARD_SAVE_DELAY);
    return readWorkspace(storage.data[BOARD_KEY])!.ws;
  };
  return { s, saved };
}
type S = ReturnType<typeof setup>['s'];
const firstList = (s: S) => Object.values(s.getState().board.cards).find((c): c is TodoCard => c.kind === 'todo')!;

const shared = (id: string, owner: boolean, role: 'edit' | 'view'): ShareInfo => ({ id: 's1', root: id, boards: [id], owner, ownerUid: owner ? 'me' : 'sam', people: [], links: NO_LINKS, role });

/** A board "Weekly" on its own, with a one-item list that is ticked. */
function weekly(s: S) {
  const id = s.newBoard();
  s.renameBoard('Weekly');
  s.addCard('todo');
  const card = firstList(s);
  s.setItemText(card.id, card.items[0].id, 'Water the plants');
  s.toggleItem(card.id, card.items[0].id);
  return id;
}

describe('duplicateBoard', () => {
  it('opens a saved copy on its own; the original is untouched and changes to one don’t reach the other', () => {
    const { s, saved } = setup();
    const id = weekly(s);
    const original = s.workspace().boards[id];
    expect(s.duplicateBoard(id, true)).toBe('copied');
    const { boards, board } = s.getState();
    expect(boards.open).not.toBe(id);
    expect(board.name).toBe('Weekly copy');
    expect(firstList(s).items[0]).toMatchObject({ text: 'Water the plants', done: false });
    expect(s.workspace().boards[id]).toBe(original);
    const list = firstList(s);
    s.setItemText(list.id, list.items[0].id, 'Changed');
    expect(s.workspace().boards[id]).toBe(original);
    const ws = saved();
    expect(Object.values(ws.boards).map((b) => b.name)).toEqual(expect.arrayContaining(['Weekly', 'Weekly copy']));
    expect(ws.boards[boards.open].name).toBe('Weekly copy');
  });

  it('keeps the ticks unless asked', () => {
    const { s } = setup();
    expect(s.duplicateBoard(weekly(s), false)).toBe('copied');
    expect(firstList(s).items[0].done).toBe(true);
  });

  it('Ctrl+Z on the copy doesn’t take it away, and the original keeps its own undo', () => {
    const { s } = setup();
    const id = weekly(s);
    s.duplicateBoard(id, false);
    const copy = s.getState().boards.open;
    s.undo();
    expect(s.getState().boards.open).toBe(copy);
    expect(firstList(s).items[0].done).toBe(true);
    s.openBoard(id);
    s.undo();
    expect(firstList(s).items[0].done).toBe(false);
  });

  it('a copy that would pass the online limit isn’t made; a shared board doesn’t count toward it, its copy does', () => {
    const { s } = setup();
    const id = weekly(s);
    const list = firstList(s);
    s.setItemText(list.id, list.items[0].id, 'x'.repeat(500_000));
    const before = s.workspace();
    expect(s.duplicateBoard(id, false)).toBe('full');
    expect(s.workspace()).toEqual(before);
    expect(s.getState().boards.open).toBe(id);
    s.setShares([shared(id, true, 'edit')], true);
    expect(s.duplicateBoard(id, false)).toBe('copied');
  });

  it('works on a board shared to view only: the copy can be changed', () => {
    const { s } = setup();
    const id = weekly(s);
    s.setShares([shared(id, false, 'view')], true);
    expect(s.duplicateBoard(id, false)).toBe('copied');
    s.renameBoard('Mine now');
    expect(s.getState().board.name).toBe('Mine now');
    expect(s.workspace().boards[id].name).toBe('Weekly');
  });

  it('waits until it is known which boards are shared: nothing is made before that (code review)', () => {
    const { s } = setup();
    const id = weekly(s);
    s.setShares([], false);
    const before = s.workspace();
    expect(s.duplicateBoard(id, false)).toBe('loading');
    expect(s.workspace()).toEqual(before);
  });

  it('while an old version is being looked at, copies that version; the real board stays as it is (code review)', () => {
    const { s } = setup();
    const id = weekly(s);
    const old = s.workspace().boards[id];
    s.toggleItem(firstList(s).id, firstList(s).items[0].id);
    s.renameBoard('Weekly now');
    const now = s.workspace().boards[id];
    s.previewVersion({ id: 'v1', savedAt: 1, cards: 1, columns: 0 }, old);
    expect(s.factsToDuplicate(id).ticked).toBe(true); // only the old version has a tick
    expect(s.duplicateBoard(id, false)).toBe('copied');
    expect(s.getState().board.name).toBe('Weekly copy');
    expect(firstList(s).items[0].done).toBe(true);
    expect(s.getState().ui.preview).toBeNull();
    expect(s.workspace().boards[id]).toEqual(now);
  });

  it('null, changing nothing, when the board is gone', () => {
    const { s } = setup();
    const before = s.workspace();
    expect(s.duplicateBoard('b_gone', false)).toBeNull();
    expect(s.workspace()).toEqual(before);
  });
});
