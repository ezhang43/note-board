import { describe, expect, it } from 'vitest';
import { addCard, addColumn, createBoard, problems } from './board';
import { createCard, createColumn } from './cards';
import { archiveHabit, deleteHabit, moveHabit, restoreHabit } from './habitArrange';
import { ARCHIVE_TITLE, HABITS_NAME, WEIGHT_TITLE, archivedHabits, habitList, hiddenHabits, tickedDays, weightCard } from './habits';
import { collectTodaySummary } from './journalSummary';
import type { Board, Card, TodoCard } from './types';
import { readWorkspace, serializeWorkspace, type Workspace } from './workspace';

// Rearranging and archiving habits (owner request, 2027-01-02): "You could reorder them, and archive
// old ones without losing their history."

const habit = (id: string, days: string[] = []): TodoCard => ({
  ...(createCard('todo') as TodoCard),
  id,
  title: id,
  items: [{ id: `${id}-blank`, text: '', done: false, children: [] }, ...days.map((d) => ({ id: `${id}-${d}`, text: d, done: true, children: [] }))],
});
const weight: TodoCard = { ...habit('w'), title: WEIGHT_TITLE, items: [{ id: 'w1', text: '2026-10-19 72.4', done: false, children: [] }] };
const boardWith = (...cards: Card[]): Board => cards.reduce((b, c, i) => addCard(b, c, { type: 'loose', x: 0, y: i * 200 }), { ...createBoard(), name: HABITS_NAME });
const names = (b: Board) => habitList(b).map((h) => h.title);
const archived = (b: Board) => archivedHabits(b).map((h) => h.title);
const ws = (habits: Board): Workspace => ({ home: 'home', boards: { home: createBoard(), h: habits } });

describe('rearranging habits', () => {
  const board = boardWith(habit('A', ['2026-10-19']), weight, habit('B'), habit('C'));

  it('moves a habit to any place, and only the order changes', () => {
    expect(names(moveHabit(board, 'A', 2))).toEqual(['B', 'C', 'A']);
    expect(names(moveHabit(board, 'A', 1))).toEqual(['B', 'A', 'C']);
    expect(names(moveHabit(board, 'C', 0))).toEqual(['C', 'A', 'B']);
    expect(names(moveHabit(board, 'C', 1))).toEqual(['A', 'C', 'B']);
    const moved = moveHabit(board, 'C', 0);
    expect(moved.cards).toBe(board.cards); // no name, tick, color or spot on the board changes
    expect(problems(moved)).toEqual([]);
    expect(weightCard(moved)).toBe(board.cards.w);
  });

  it('the same place, a place past the ends and an unknown habit', () => {
    expect(moveHabit(board, 'B', 1)).toBe(board);
    expect(moveHabit(board, 'nope', 0)).toBe(board);
    expect(moveHabit(board, 'w', 0)).toBe(board); // the Weight card is not a habit
    expect(names(moveHabit(board, 'A', 99))).toEqual(['B', 'C', 'A']);
    expect(names(moveHabit(board, 'C', -5))).toEqual(['C', 'A', 'B']);
  });

  it('a habit in a container the person made stays in it where it can, and every order is reachable', () => {
    // Loose A, then a container holding C and D, then loose B.
    let b = boardWith(habit('A'));
    b = addColumn(b, { ...createColumn('k'), title: 'Morning' });
    b = addCard(b, habit('C'), { type: 'column', columnId: 'k', index: 0 });
    b = addCard(b, habit('D'), { type: 'column', columnId: 'k', index: 1 });
    b = addCard(b, habit('B'), { type: 'loose', x: 0, y: 900 });
    expect(names(b)).toEqual(['A', 'C', 'D', 'B']);
    for (const id of ['A', 'B', 'C', 'D'])
      for (let to = 0; to < 4; to++) {
        const want = ['A', 'C', 'D', 'B'].filter((x) => x !== id);
        want.splice(to, 0, id);
        const moved = moveHabit(b, id, to);
        expect(names(moved)).toEqual(want);
        expect(problems(moved)).toEqual([]);
      }
    expect(moveHabit(b, 'C', 2).columns.k.cardIds).toEqual(['D', 'C']);
    expect(moveHabit(b, 'B', 1).columns.k.cardIds).toEqual(['C', 'D']); // after A, still loose
    // At a container's edge a loose habit stays loose: it only goes in between two habits that are both in it.
    expect(moveHabit(b, 'A', 2).columns.k.cardIds).toEqual(['C', 'D']);
    expect(moveHabit(b, 'A', 1).columns.k.cardIds).toEqual(['C', 'A', 'D']);
    const edges = { ...b, order: ['A', 'k'], cards: { ...b.cards } };
    delete edges.cards.B;
    expect(moveHabit(edges, 'A', 2)).toMatchObject({ order: ['k', 'A'], columns: { k: { cardIds: ['C', 'D'] } } }); // to the very end
    const first = { ...edges, order: ['k', 'A'] };
    expect(moveHabit(first, 'A', 0)).toMatchObject({ order: ['A', 'k'], columns: { k: { cardIds: ['C', 'D'] } } }); // to the very top
    expect(moveHabit(edges, 'A', 2).cards).toBe(edges.cards);
    // One that leaves its container goes loose beside it, not into the next container.
    const two = addCard(addColumn(edges, { ...createColumn('m'), title: 'Evening' }), habit('E'), { type: 'column', columnId: 'm', index: 0 });
    expect(names(two)).toEqual(['A', 'C', 'D', 'E']);
    const out = moveHabit(two, 'C', 3);
    expect(names(out)).toEqual(['A', 'D', 'E', 'C']);
    expect([out.columns.k.cardIds, out.columns.m.cardIds, out.order]).toEqual([['D'], ['E'], ['A', 'k', 'm', 'C']]);
    expect(problems(out)).toEqual([]);
  });
});

describe('archiving habits', () => {
  const board = boardWith(habit('A', ['2026-10-18', '2026-10-19']), habit('B', ['2026-10-19']), habit('C'));

  it('an archived habit leaves the list and keeps its card, name and ticks', () => {
    const b = archiveHabit(board, 'A');
    expect(names(b)).toEqual(['B', 'C']);
    expect(archived(b)).toEqual(['A']);
    expect(b.cards.A).toEqual(board.cards.A);
    expect(problems(b)).toEqual([]);
    // One container holds them all, the one archived last on top.
    const two = archiveHabit(b, 'B');
    expect(archived(two)).toEqual(['B', 'A']);
    expect(Object.values(two.columns).map((c) => c.title)).toEqual([ARCHIVE_TITLE]);
    // Nothing to do: already there, unknown, or not a habit.
    expect(archiveHabit(b, 'A')).toBe(b);
    expect(archiveHabit(b, 'nope')).toBe(b);
    const w = boardWith(weight);
    expect(archiveHabit(w, 'w')).toBe(w);
  });

  it('restoring puts it at the end of the list with its ticks, and the empty container goes', () => {
    const b = restoreHabit(archiveHabit(board, 'A'), 'A');
    expect(names(b)).toEqual(['B', 'C', 'A']);
    expect(archived(b)).toEqual([]);
    expect([...tickedDays(b.cards.A as TodoCard)]).toEqual(['2026-10-18', '2026-10-19']);
    expect(b.columns).toEqual({});
    expect(problems(b)).toEqual([]);
    expect(restoreHabit(b, 'A')).toBe(b); // not archived
    const two = archiveHabit(archiveHabit(board, 'A'), 'B');
    expect(archived(restoreHabit(two, 'A'))).toEqual(['B']);
  });

  it('deleting the last archived habit takes the empty container too; any other container stays', () => {
    expect(deleteHabit(archiveHabit(board, 'A'), 'A').columns).toEqual({});
    expect(archived(deleteHabit(archiveHabit(archiveHabit(board, 'A'), 'B'), 'B'))).toEqual(['A']);
    let b = addColumn(board, { ...createColumn('k'), title: 'Morning' });
    b = addCard(b, habit('D'), { type: 'column', columnId: 'k', index: 0 });
    expect(Object.keys(deleteHabit(b, 'D').columns)).toEqual(['k']);
    expect(deleteHabit(b, 'nope')).toBe(b);
  });

  it('the Habits board stays hidden with archived habits on it, and is listed with any other container', () => {
    const b = archiveHabit(board, 'A');
    expect(hiddenHabits(ws(b), [])).toBe('h');
    expect(hiddenHabits(ws(addCard(b, createCard('note'), { type: 'column', columnId: Object.keys(b.columns)[0], index: 0 })), [])).toBeNull();
    expect(hiddenHabits(ws(addColumn(b, { ...createColumn('k'), title: 'Morning' })), [])).toBeNull();
  });

  it('is saved in the shape boards already have: nothing new in the file, and it loads back the same', () => {
    const b = archiveHabit(moveHabit(board, 'C', 0), 'A');
    const raw = serializeWorkspace(ws(b));
    const back = readWorkspace(raw)!.ws.boards.h;
    expect(back).toEqual(b);
    // Only the fields every list and container has had all along.
    expect(Object.keys(b.cards.A).sort()).toEqual(Object.keys(board.cards.A).sort());
    expect(Object.keys(Object.values(b.columns)[0]).sort()).toEqual(Object.keys(createColumn()).sort());
  });

  it('a board saved before this lists its habits as it did, with none archived', () => {
    expect(names(board)).toEqual(['A', 'B', 'C']);
    expect(archivedHabits(board)).toEqual([]);
  });

  it('today’s summary counts the habits in the list, and an archived one only when it was ticked today', () => {
    const sum = (b: Board, day: string) => {
      const s = collectTodaySummary(ws(b), [], day, null);
      return [s.habitsDone, s.habitsTotal];
    };
    expect(sum(archiveHabit(board, 'A'), '2026-10-19')).toEqual([['B', 'A'], 3]);
    expect(sum(archiveHabit(board, 'C'), '2026-10-19')).toEqual([['A', 'B'], 2]);
    expect(sum(archiveHabit(board, 'A'), '2026-10-20')).toEqual([[], 2]);
  });
});
