import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi, type Mock } from 'vitest';
import * as B from '../model/board';
import { createCard } from '../model/cards';
import { BOARD_KEY } from '../model/persist';
import { serializeWorkspace } from '../model/workspace';
import { createStore } from './store';
import { watchScreen, type DragState, type Needs, type StillState } from './screenWatch';

// Speed on big boards (2027-01-02): moving the board or dragging a card no longer makes every card and
// checklist row look at the whole state again. Every other change must still reach every part of the screen.

function setup() {
  let home = { ...B.createBoard(), name: 'Home' };
  home = B.addCard(home, createCard('note', 'k_a'), { type: 'loose', x: 0, y: 0 });
  home = B.addCard(home, createCard('note', 'k_b'), { type: 'loose', x: 0, y: 400 });
  const other = { ...B.createBoard(), name: 'Other' };
  const saved = serializeWorkspace({ home: 'home', boards: { home, b_other: other } });
  const store = createStore({ getItem: (k) => (k === BOARD_KEY ? saved : null), setItem: () => {} }, (fn) => fn());
  const screen = watchScreen(store);
  const told: Record<Needs, Mock<() => void>> = { view: vi.fn(), drag: vi.fn(), still: vi.fn() };
  const stops = (['view', 'drag', 'still'] as const).map((n) => screen[n](told[n]));
  /** Who was told about what `run` did, and forgets it. */
  const by = (run: () => unknown) => {
    Object.values(told).forEach((f) => f.mockClear());
    run();
    return (['view', 'drag', 'still'] as const).filter((n) => told[n].mock.calls.length);
  };
  return { store, screen, told, stops, by };
}

it('moving and zooming the board is told only to the parts that show where the board is', () => {
  const { store, by } = setup();
  expect(by(() => store.panBy(30, 10))).toEqual(['view']);
  expect(by(() => store.zoomAt({ x: 10, y: 10 }, 1.5))).toEqual(['view']);
});

it('each step of a drag is told to the parts that show a drag, not to the rest', () => {
  const { store, by } = setup();
  store.startDrag('card', 'k_a', 0, 0);
  expect(by(() => store.moveDrag(200, 40, null))).toEqual(['view', 'drag']);
  expect(by(() => store.moveDrag(0, 380, null))).toEqual(['view', 'drag']);
  expect(store.getState().ui.drag!.land ?? Object.keys(store.getState().ui.drag!.bumped).length).toBeTruthy(); // it was over the other card
});

it('every other change is told to everyone', () => {
  const { store, by } = setup();
  const all = ['view', 'drag', 'still'];
  expect(by(() => store.setNoteText('k_a', 'Hello'))).toEqual(all);
  expect(by(() => store.undo())).toEqual(all);
  expect(by(() => store.select('k_b'))).toEqual(all);
  expect(by(() => store.toggleTheme())).toEqual(all);
  expect(by(() => store.startMarquee({ x: 0, y: 0 }, false))).toEqual(all);
  expect(by(() => store.endMarquee())).toEqual(all);
  expect(by(() => store.openBoard('b_other'))).toEqual(all);
  expect(by(() => store.replaceBoards({ b_other: { ...B.createBoard(), name: 'From another device' } }))).toEqual(all);
});

it('dropping the card (the board changes and the drag ends at once) is told to everyone', () => {
  const { store, by } = setup();
  store.startDrag('card', 'k_a', 0, 0);
  store.moveDrag(600, 40, null);
  expect(by(() => store.dropDrag(null))).toEqual(['view', 'drag', 'still']);
  expect(store.getState().board.cards.k_a.x).toBe(600);
});

it('nothing is told when nothing changed', () => {
  const { store, by } = setup();
  expect(by(() => store.panBy(0, 0)).includes('still')).toBe(false);
  expect(by(() => store.cancelDrag())).toEqual([]);
});

it('a change made while telling about another one still reaches everyone, and is seen once', () => {
  const { store, screen, told } = setup();
  const seen: string[] = [];
  let once = true;
  screen.view(() => {
    if (!once) return;
    once = false;
    store.setNoteText('k_a', 'Changed while moving');
  });
  screen.still(() => seen.push((store.getState().board.cards.k_a as { text: string }).text));
  store.panBy(5, 5);
  expect(seen).toEqual(['Changed while moving']);
  expect(told.still).toHaveBeenCalledTimes(1);
});

it('a part that is gone is not told any more', () => {
  const { store, stops, by } = setup();
  stops.forEach((stop) => stop());
  expect(by(() => store.setNoteText('k_a', 'Hello'))).toEqual([]);
});

it('a part that isn’t told about the board moving or a drag can’t read them (npm run typecheck)', () => {
  const still = (s: StillState) => [
    s.board,
    s.view.theme,
    s.ui.selection,
    // @ts-expect-error not told when the zoom changes: use useViewState
    s.view.zoom,
    // @ts-expect-error not told when the board moves: use useViewState
    s.view.panX,
    // @ts-expect-error not told about a drag: use useDragState
    s.ui.drag,
  ];
  // @ts-expect-error not told when the board moves: use useViewState
  const drag = (s: DragState) => [s.ui.drag, s.view.panY];
  expect([still, drag]).toHaveLength(2);
});

it('the whole view or screen state is only read where every change to it is told', () => {
  // Types can't catch this one: a part that redraws whenever `s.view` is a new object reads nothing off it.
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
  const wrong = files('src').filter((f) => /use(App|Drag)State\(\((\w+)\) => \2(\.view|\.ui)?\)/.test(readFileSync(f, 'utf8')));
  expect(wrong).toEqual([]);
});
