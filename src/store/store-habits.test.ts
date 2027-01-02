import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { archivedHabits, habitList, tickedDays, weightCard, weightEntries } from '../model/habits';
import type { StorageLike } from '../model/persist';
import { fromPlain } from '../model/richText';
import { spoken } from './announce';
import { createStore } from './store';

// Habits (owner request, 2026-10-19): a Habits side panel, like the Journal one, that keeps daily
// habits on a hidden board called "Habits" without opening it.

const memoryStorage = (): StorageLike => {
  const data: Record<string, string> = {};
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => void (data[k] = v) };
};
const later = (fn: () => void) => fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 9, 19, 10, 0));
});
afterEach(() => vi.useRealTimers());

type Store = ReturnType<typeof setup>;
function setup(storage = memoryStorage()) {
  const s = createStore(storage, later);
  s.setViewportSize({ width: 1000, height: 800 });
  return s;
}
const habitsIds = (s: Store) => Object.entries(s.workspace().boards).filter(([, b]) => b.name === 'Habits').map(([id]) => id);
const habits = (s: Store) => {
  const id = s.habitsBoard();
  return id ? habitList(s.workspace().boards[id]) : [];
};

describe('Habits panel', () => {
  it('opens beside the board you are on and changes nothing until a habit is added', () => {
    const s = setup();
    const before = s.workspace();
    expect(s.openHabits()).toBeNull();
    expect(s.getState().ui.sidePanel).toBe('habits');
    expect(s.workspace()).toEqual(before);
    s.openHabits(); // closes
    expect(s.getState().ui.sidePanel).toBeNull();
  });

  it('adding a habit makes one hidden Habits board, on its own, and leaves the open board alone', () => {
    const s = setup();
    const homeBoard = s.getState().board;
    s.openHabits();
    s.addHabit('Walk');
    s.addHabit('  Read  ');
    s.addHabit('   '); // nothing
    expect(habitsIds(s)).toHaveLength(1);
    expect(habits(s).map((h) => h.title)).toEqual(['Walk', 'Read']);
    expect(s.getState().board).toBe(homeBoard);
    expect(s.hiddenBoards()).toEqual([habitsIds(s)[0]]);
  });

  it('a new habit is a checklist like any other (one blank item), the same before and after a reload', () => {
    const storage = memoryStorage();
    const s = setup(storage);
    s.openHabits();
    const id = s.addHabit('Walk')!;
    expect(habits(s)[0].items.map((i) => [i.text, i.done])).toEqual([['', false]]);
    s.toggleHabitDay(id, '2026-10-19');
    s.flush();
    expect(setup(storage).workspace()).toEqual(s.workspace());
  });

  it('a Habits board that arrives from another device while the panel is open is the one shown and used', () => {
    const s = setup();
    s.openHabits();
    const theirs = setup();
    theirs.openHabits();
    theirs.addHabit('Walk');
    s.replaceWorkspace({ ...s.workspace(), boards: { ...s.workspace().boards, ...theirs.workspace().boards, [s.workspace().home]: s.workspace().boards[s.workspace().home] } });
    expect(habits(s).map((h) => h.title)).toEqual(['Walk']);
    s.addHabit('Read');
    expect(habitsIds(s)).toHaveLength(1);
    expect(habits(s).map((h) => h.title)).toEqual(['Walk', 'Read']);
  });

  it('ticks and unticks a day, renames and deletes, all saved and kept after a reload', () => {
    const storage = memoryStorage();
    const s = setup(storage);
    s.openHabits();
    const id = s.addHabit('Walk')!;
    s.toggleHabitDay(id, '2026-10-19');
    s.toggleHabitDay(id, '2026-10-18');
    s.toggleHabitDay(id, '2026-10-18'); // off again
    s.renameHabit(id, 'Walk the dog');
    const gone = s.addHabit('Gone')!;
    s.deleteHabit(gone);
    const read = s.addHabit('Read')!;
    s.toggleHabitDay(read, '2026-10-18');
    s.renameHabit(id, 'Walk the dog!');
    s.addHabit('Not ticked yet');
    s.flush();
    const again = setup(storage);
    again.openHabits();
    // In the order they were added, whatever was changed last; one never ticked comes back too.
    expect(habits(again).map((h) => [h.title, [...tickedDays(h)]])).toEqual([
      ['Walk the dog!', ['2026-10-19']],
      ['Read', ['2026-10-18']],
      ['Not ticked yet', []],
    ]);
  });

  it('Ctrl+Z in the panel brings a deleted habit back, on the Habits board only', () => {
    const s = setup();
    s.addCard('note');
    const homeBoard = s.getState().board;
    s.openHabits();
    const id = s.addHabit('Walk')!;
    s.toggleHabitDay(id, '2026-10-19');
    s.deleteHabit(id);
    expect(habits(s)).toEqual([]);
    s.undoHabits();
    expect(habits(s).map((h) => [h.title, [...tickedDays(h)]])).toEqual([['Walk', ['2026-10-19']]]);
    s.redoHabits();
    expect(habits(s)).toEqual([]);
    expect(s.getState().board).toBe(homeBoard);
    expect(s.getState().ui.canUndo).toBe(true); // Home's own undo is still there
  });

  it('moving a habit is one undo step each, is said aloud, and is kept after a reload (2027-01-02)', () => {
    const storage = memoryStorage();
    const s = setup(storage);
    s.openHabits();
    const id = s.addHabit('A')!;
    s.addHabit('B');
    s.addHabit('C');
    s.toggleHabitDay(id, '2026-10-19');
    const names = (st: Store) => habits(st).map((h) => h.title);
    s.moveHabit(id, 2);
    expect(names(s)).toEqual(['B', 'C', 'A']);
    expect(spoken()).toBe('Moved “A” to place 3 of 3');
    s.moveHabit(id, 2); // already there: no undo step
    s.moveHabit(id, 1);
    expect(names(s)).toEqual(['B', 'A', 'C']);
    s.undoHabits();
    expect(names(s)).toEqual(['B', 'C', 'A']);
    s.undoHabits();
    expect(names(s)).toEqual(['A', 'B', 'C']);
    expect([...tickedDays(habits(s)[0])]).toEqual(['2026-10-19']); // the tick before the moves is still there
    s.redoHabits();
    s.flush();
    expect(names(setup(storage))).toEqual(['B', 'C', 'A']);
  });

  it('archiving a habit keeps its ticks, offers Undo, and restoring puts it back; all kept after a reload (2027-01-02)', () => {
    const storage = memoryStorage();
    const s = setup(storage);
    s.openHabits();
    const id = s.addHabit('Walk')!;
    s.addHabit('Read');
    s.toggleHabitDay(id, '2026-10-18');
    s.toggleHabitDay(id, '2026-10-19');
    const old = (st: Store) => archivedHabits(st.workspace().boards[st.habitsBoard()!]).map((h) => [h.title, [...tickedDays(h)]]);
    s.archiveHabit(id);
    expect(habits(s).map((h) => h.title)).toEqual(['Read']);
    expect(old(s)).toEqual([['Walk', ['2026-10-18', '2026-10-19']]]);
    expect(s.undoToast()?.text).toBe('Archived the habit “Walk”');
    expect(s.hiddenBoards()).toEqual([habitsIds(s)[0]]); // still no Habits board in the Boards menu
    s.flush();
    const again = setup(storage);
    expect(old(again)).toEqual([['Walk', ['2026-10-18', '2026-10-19']]]);
    // Undo puts it back where it was; restoring later puts it at the end.
    s.undoHabits();
    expect(habits(s).map((h) => h.title)).toEqual(['Walk', 'Read']);
    s.redoHabits();
    s.restoreHabit(id);
    expect(habits(s).map((h) => [h.title, [...tickedDays(h)]])).toEqual([['Read', []], ['Walk', ['2026-10-18', '2026-10-19']]]);
    expect(old(s)).toEqual([]);
  });

  it('an archived habit can be deleted, with Undo; nothing happens to a habit that is gone (2027-01-02)', () => {
    const s = setup();
    s.openHabits();
    const id = s.addHabit('Walk')!;
    s.toggleHabitDay(id, '2026-10-19');
    s.archiveHabit(id);
    s.deleteHabit(id);
    const board = () => s.workspace().boards[s.habitsBoard()!];
    expect(Object.keys(board().cards)).toEqual([]);
    expect(Object.keys(board().columns)).toEqual([]);
    expect(s.undoToast()?.text).toBe('Deleted the habit “Walk”');
    const gone = board();
    s.archiveHabit(id);
    s.restoreHabit(id);
    s.moveHabit(id, 0);
    expect(board()).toBe(gone);
    s.undoHabits();
    expect(archivedHabits(board()).map((h) => [h.title, [...tickedDays(h)]])).toEqual([['Walk', ['2026-10-19']]]);
  });

  it('typing a new name is one undo step', () => {
    const s = setup();
    s.openHabits();
    const id = s.addHabit('W')!;
    s.renameHabit(id, 'Wa');
    s.renameHabit(id, 'Wal');
    s.undoHabits();
    expect(habits(s)[0].title).toBe('W');
  });

  it('waits (changing nothing) until it is known which boards are shared, and never uses a shared one', () => {
    const s = setup();
    s.setShares([], false);
    expect(s.openHabits()).toBe('loading');
    expect(s.getState().ui.sidePanel).toBeNull();
    const home = s.getState().boards.home;
    const shared = s.newBoard();
    s.renameBoard('Habits');
    s.openBoard(home);
    s.setShares([{ id: 's1', root: shared, boards: [shared], owner: false, ownerUid: 'alice', people: [], links: { edit: null, comment: null, view: null, roles: false } }], true);
    s.openHabits();
    s.addHabit('Walk');
    expect(s.habitsBoard()).not.toBe(shared);
    expect(s.workspace().boards[shared].cards).toEqual({});
  });

  it('stops writing once a share holds the Habits board', () => {
    const s = setup();
    s.openHabits();
    const id = s.addHabit('Walk')!;
    const board = s.habitsBoard()!;
    s.setShares([{ id: 's1', root: board, boards: [board], owner: true, ownerUid: 'me', people: [], links: { edit: null, comment: null, view: null, roles: false } }], true);
    const before = s.workspace().boards[board];
    s.toggleHabitDay(id, '2026-10-19');
    s.deleteHabit(id);
    s.undoHabits();
    expect(s.workspace().boards[board]).toBe(before);
  });

  it('the Journal and Habits boards are both hidden, and Ctrl+arrows pass over both', () => {
    const s = setup();
    const home = s.getState().boards.home;
    s.openJournal();
    s.openHabits();
    s.addHabit('Walk');
    const other = s.newBoard();
    s.renameBoard('Recipes');
    s.openBoard(home);
    expect(s.hiddenBoards()).toHaveLength(2);
    expect(s.moveBoard('next')).toBe(other);
    expect(s.moveBoard('previous')).toBe(home);
  });

  it('restoring a version puts the hidden Habits board back too, and undo in the panel takes it back', () => {
    const s = setup();
    s.openHabits();
    const id = s.addHabit('Walk')!;
    const then = s.workspace();
    s.deleteHabit(id);
    expect(s.restoreVersion(then)).toEqual([]);
    expect(habits(s).map((h) => h.title)).toEqual(['Walk']);
    s.undoHabits();
    expect(habits(s)).toEqual([]);
  });

  it('opening the panel takes the place of the Journal panel and clears the selection behind it', () => {
    const s = setup();
    s.addCard('note');
    s.openJournal();
    s.openHabits();
    expect(s.getState().ui.sidePanel).toBe('habits');
    s.addCard('note');
    s.openHabits();
    s.openHabits();
    expect(s.getState().ui.selection).toEqual([]);
  });

  it('boards and a journal saved before Habits existed load unchanged, and opening Habits leaves them so', () => {
    const storage = memoryStorage();
    const first = setup(storage);
    first.addCard('todo');
    first.openJournal();
    const note = Object.values(first.workspace().boards[first.getState().ui.journalBoard!].cards)[0];
    first.setJournal(note.id, fromPlain('kept'));
    first.flush();
    const saved = storage.getItem('note-board:v1');
    const again = setup(storage);
    expect(again.workspace()).toEqual(first.workspace());
    again.openHabits();
    again.openHabits();
    again.flush();
    expect(storage.getItem('note-board:v1')).toBe(saved);
  });
});

describe('Weight', () => {
  beforeEach(() => vi.setSystemTime(new Date(2026, 9, 21, 10, 0))); // Wed 21 Oct 2026, so 19 and 20 Oct are earlier days
  const weights = (s: Store) => {
    const id = s.habitsBoard();
    return weightEntries(id ? weightCard(s.workspace().boards[id]) : undefined);
  };

  it('the first weight makes the hidden Habits board and one Weight card; it is not a habit and the board stays out of the menu', () => {
    const s = setup();
    const homeBoard = s.getState().board;
    s.openHabits();
    expect(s.saveWeight('72.4', '2026-10-19')).toBe(72.4);
    expect(habitsIds(s)).toHaveLength(1);
    expect(weights(s)).toEqual([{ day: '2026-10-19', kg: 72.4 }]);
    expect(habits(s)).toEqual([]);
    expect(s.hiddenBoards()).toEqual([habitsIds(s)[0]]);
    expect(s.getState().board).toBe(homeBoard);
    s.addHabit('Walk');
    expect(habits(s).map((h) => h.title)).toEqual(['Walk']);
    expect(habitsIds(s)).toHaveLength(1);
  });

  it('saves nothing for a blank or out-of-range weight, or when the panel is closed', () => {
    const s = setup();
    const before = s.workspace();
    s.openHabits();
    for (const bad of ['', '  ', '19.9', '400.1', 'abc']) expect(s.saveWeight(bad, '2026-10-19')).toBeNull();
    expect(s.workspace()).toEqual(before);
    s.openHabits(); // closed
    expect(s.saveWeight('72', '2026-10-19')).toBeNull();
    expect(s.workspace()).toEqual(before);
  });

  it('entering a day again replaces it; each save is one undo step; the same Weight card is kept', () => {
    const s = setup();
    s.openHabits();
    s.saveWeight('72,4', '2026-10-19');
    s.saveWeight('72.0', '2026-10-20');
    s.saveWeight('71.8', '2026-10-19');
    expect(weights(s)).toEqual([
      { day: '2026-10-19', kg: 71.8 },
      { day: '2026-10-20', kg: 72 },
    ]);
    const board = s.workspace().boards[s.habitsBoard()!];
    expect(Object.values(board.cards).filter((c) => c.kind === 'todo')).toHaveLength(1);
    s.undoHabits();
    expect(weights(s).map((w) => w.kg)).toEqual([72.4, 72]);
    s.undoHabits();
    expect(weights(s).map((w) => w.kg)).toEqual([72.4]);
    s.redoHabits();
    expect(weights(s).map((w) => w.kg)).toEqual([72.4, 72]);
  });

  it('removing a day is one undoable change; removing the last one removes the card, so no empty "Weight" habit appears', () => {
    const s = setup();
    s.openHabits();
    s.saveWeight('72.4', '2026-10-19');
    s.saveWeight('72.0', '2026-10-20');
    s.removeWeight('2026-10-20');
    expect(weights(s)).toEqual([{ day: '2026-10-19', kg: 72.4 }]);
    s.removeWeight('2026-10-19');
    expect(weights(s)).toEqual([]);
    expect(habits(s)).toEqual([]);
    expect(Object.values(s.workspace().boards[s.habitsBoard()!].cards)).toHaveLength(0);
    s.undoHabits();
    expect(weights(s)).toEqual([{ day: '2026-10-19', kg: 72.4 }]);
    s.undoHabits();
    expect(weights(s).map((w) => w.day)).toEqual(['2026-10-19', '2026-10-20']);
    s.removeWeight('2026-01-01'); // nothing on that day
    expect(weights(s)).toHaveLength(2);
  });

  it('an earlier day can be entered, replaced and removed, in any order, each one undoable (job 177)', () => {
    const s = setup();
    s.openHabits();
    expect(s.saveWeight('72.4', '2026-10-21')).toBe(72.4);
    expect(s.saveWeight('74.0', '2026-10-05')).toBe(74);
    expect(s.saveWeight('73.1', '2026-10-12')).toBe(73.1);
    expect(weights(s).map((w) => w.day)).toEqual(['2026-10-05', '2026-10-12', '2026-10-21']);
    expect(s.saveWeight('74.6', '2026-10-05')).toBe(74.6); // replaces that day's
    expect(weights(s)[0]).toEqual({ day: '2026-10-05', kg: 74.6 });
    expect(weights(s)).toHaveLength(3);
    s.removeWeight('2026-10-12');
    expect(weights(s).map((w) => w.day)).toEqual(['2026-10-05', '2026-10-21']);
    s.undoHabits();
    expect(weights(s).map((w) => w.day)).toEqual(['2026-10-05', '2026-10-12', '2026-10-21']);
    s.undoHabits();
    expect(weights(s)[0].kg).toBe(74);
    s.redoHabits();
    expect(weights(s)[0].kg).toBe(74.6);
    const board = s.workspace().boards[s.habitsBoard()!];
    expect(Object.values(board.cards).filter((c) => c.kind === 'todo')).toHaveLength(1);
    // The saved shape is unchanged: one item "day kg" per day, not done.
    expect(weightCard(board)!.items.filter((i) => i.text).map((i) => i.text).sort()).toEqual(['2026-10-05 74.6', '2026-10-12 73.1', '2026-10-21 72.4']);
  });

  it('a later day, or a day that is not a real date, saves nothing', () => {
    const s = setup();
    s.openHabits();
    s.saveWeight('72.4', '2026-10-21');
    const before = s.workspace();
    for (const bad of ['2026-10-22', '2999-01-01', '2026-02-30', '', 'today', '1999-12-31']) expect(s.saveWeight('72.4', bad)).toBeNull();
    expect(s.workspace()).toEqual(before);
  });

  it('weights are kept after a reload, and ticking or deleting habits leaves them alone', () => {
    const storage = memoryStorage();
    const s = setup(storage);
    s.openHabits();
    const walk = s.addHabit('Walk')!;
    s.saveWeight('72.4', '2026-10-19');
    s.toggleHabitDay(walk, '2026-10-19');
    s.deleteHabit(walk);
    s.flush();
    const again = setup(storage);
    again.openHabits();
    expect(weights(again)).toEqual([{ day: '2026-10-19', kg: 72.4 }]);
    expect(habits(again)).toEqual([]);
    expect(again.workspace()).toEqual(s.workspace());
  });

  it('a Weight card with a malformed item is read without a crash', () => {
    const s = setup();
    s.openHabits();
    s.saveWeight('72.4', '2026-10-19');
    const id = s.habitsBoard()!;
    const ws = s.workspace();
    const board = ws.boards[id];
    const card = weightCard(board)!;
    const broken = { ...board, cards: { ...board.cards, [card.id]: { ...card, items: [...card.items, { id: 'x', text: 'banana', done: false, children: [] }] } } };
    s.replaceWorkspace({ ...ws, boards: { ...ws.boards, [id]: broken } });
    expect(weights(s)).toEqual([{ day: '2026-10-19', kg: 72.4 }]);
    expect(s.saveWeight('73', '2026-10-20')).toBe(73);
    expect(weights(s)).toHaveLength(2);
  });
});

describe('habit colors (owner picks, 2026-10-22)', () => {
  it('give a habit one of the 8 bold colors as one undoable change on the Habits board, and nothing else changes', () => {
    const s = setup();
    s.openHabits();
    s.addHabit('Walk');
    s.addHabit('Read');
    const [walk, read] = habits(s);
    s.setHabitColor(walk.id, 'ocean');
    expect(habits(s).map((h) => h.titleColor ?? null)).toEqual(['ocean', null]);
    s.setHabitColor(walk.id, 'ocean'); // the same again changes nothing, so adds nothing to undo
    s.setHabitColor(read.id, 'butter' as never); // not one of the 8: refused
    expect(habits(s)[1].titleColor ?? null).toBeNull();
    s.undoHabits();
    expect(habits(s).map((h) => h.titleColor ?? null)).toEqual([null, null]);
    s.redoHabits();
    expect(habits(s)[0].titleColor).toBe('ocean');
    s.setHabitColor(walk.id, null);
    expect(habits(s)[0].titleColor ?? null).toBeNull();
    expect(habits(s).map((h) => h.title)).toEqual(['Walk', 'Read']);
  });
});
