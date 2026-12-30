import { describe, expect, it } from 'vitest';
import { createBoard, addCard } from './board';
import { createCard } from './cards';
import { plainOf, type Rich } from './richText';
import type { CompletedCard, TodoCard } from './types';
import type { Workspace } from './workspace';
import { buildSummaryRich, collectTodaySummary } from './journalSummary';

function makeWorkspace(): Workspace {
  const home = { ...createBoard(), name: 'Home' };
  const todo: TodoCard = {
    ...(createCard('todo', 'c1') as TodoCard),
    title: 'Work',
    items: [
      { id: 'i1', text: 'Ship PR #432', done: true, doneOn: '2026-12-31', children: [] },
      { id: 'i2', text: 'Old task', done: true, doneOn: '2026-12-30', children: [] },
      { id: 'i3', text: 'Open task', done: false, children: [] },
    ],
  };
  const completed: CompletedCard = {
    id: 'comp1',
    kind: 'completed',
    color: 'stone',
    collapsed: false,
    x: 0,
    y: 0,
    w: null,
    h: null,
    groups: [
      {
        date: '2026-12-31',
        entries: [
          { item: { id: 'i4', text: 'Book dentist', done: true, children: [] }, fromCardId: 'c1', fromTitle: 'Work', fromParentId: null },
          // Duplicate of active ticked item should only appear once.
          { item: { id: 'i1b', text: 'Ship PR #432', done: true, children: [] }, fromCardId: 'c1', fromTitle: 'Work', fromParentId: null },
        ],
      },
      {
        date: '2026-12-30',
        entries: [{ item: { id: 'i5', text: 'Yesterday item', done: true, children: [] }, fromCardId: 'c1', fromTitle: 'Work', fromParentId: null }],
      },
    ],
  };
  let bHome = addCard(home, todo, { type: 'loose', x: 0, y: 0 });
  bHome = addCard(bHome, completed, { type: 'loose', x: 0, y: 0 });

  // Habits board with 2 habits (1 ticked today) + Weight logged today.
  let bHabits = { ...createBoard(), name: 'Habits' };
  const hWalk: TodoCard = {
    ...(createCard('todo', 'h1') as TodoCard),
    title: 'Walk',
    items: [
      { id: 'hi1', text: '', done: false, children: [] },
      { id: 'hi2', text: '2026-12-31', done: true, children: [] },
    ],
  };
  const hRead: TodoCard = {
    ...(createCard('todo', 'h2') as TodoCard),
    title: 'Read',
    items: [
      { id: 'hi3', text: '', done: false, children: [] },
      { id: 'hi4', text: '2026-12-30', done: true, children: [] },
    ],
  };
  const wCard: TodoCard = {
    ...(createCard('todo', 'hw') as TodoCard),
    title: 'Weight',
    items: [
      { id: 'wi0', text: '', done: false, children: [] },
      { id: 'wi1', text: '2026-12-31 72.4', done: false, children: [] },
    ],
  };
  bHabits = addCard(bHabits, hWalk, { type: 'loose', x: 0, y: 0 });
  bHabits = addCard(bHabits, hRead, { type: 'loose', x: 0, y: 0 });
  bHabits = addCard(bHabits, wCard, { type: 'loose', x: 0, y: 0 });

  return { home: 'home', boards: { home: bHome, habits: bHabits } };
}

describe('collectTodaySummary and buildSummaryRich', () => {
  it('collects today’s completed tasks, ticked habits, weight, and focus sessions without duplicates or Habits date items', () => {
    const ws = makeWorkspace();
    const s = collectTodaySummary(ws, [], '2026-12-31', { day: '2026-12-31', rounds: 3, minutes: 75 });
    expect(s.completed).toEqual(['Book dentist', 'Ship PR #432']);
    expect(s.habitsDone).toEqual(['Walk']);
    expect(s.habitsTotal).toBe(2);
    expect(s.weightKg).toBe(72.4);
    expect(s.focus).toEqual({ rounds: 3, minutes: 75 });
  });

  it('ignores focus counts from a previous day and ignores a shared board named Habits', () => {
    const ws = makeWorkspace();
    const s = collectTodaySummary(ws, ['habits'], '2026-12-31', { day: '2026-12-30', rounds: 4, minutes: 100 });
    expect(s.habitsDone).toEqual([]);
    expect(s.habitsTotal).toBe(0);
    expect(s.weightKg).toBeNull();
    expect(s.focus).toBeNull();
  });

  it('returns null from buildSummaryRich when nothing is recorded today, and preserves existing rich text when appending', () => {
    const emptyWs: Workspace = { home: 'home', boards: { home: { ...createBoard(), name: 'Home' } } };
    const emptySummary = collectTodaySummary(emptyWs, [], '2026-12-31', null);
    expect(buildSummaryRich([{ type: 'p', runs: [{ text: '' }] }], emptySummary)).toBeNull();

    const ws = makeWorkspace();
    const s = collectTodaySummary(ws, [], '2026-12-31', { day: '2026-12-31', rounds: 2, minutes: 50 });
    const existing: Rich = [{ type: 'p', runs: [{ text: 'Morning reflection', i: true }] }];
    const next = buildSummaryRich(existing, s)!;
    // Existing block & italic formatting preserved intact at index 0.
    expect(next[0]).toEqual(existing[0]);
    const text = plainOf(next);
    expect(text).toContain('Today’s summary');
    expect(text).toContain('Focus: 2 rounds (50 min)');
    expect(text).toContain('Habits (1/2): Walk');
    expect(text).toContain('Weight: 72.4 kg');
    expect(text).toContain('Done: Book dentist');
    expect(text).toContain('Done: Ship PR #432');
  });
});
