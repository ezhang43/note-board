import { describe, expect, it } from 'vitest';
import { addCard, addColumn, blockOf, createBoard } from './board';
import { createCard, createColumn } from './cards';
import { lineUp } from './lineUp';
import type { Board } from './types';

// Line up (owner request 2027-01-02: "line up selected cards in one click").

/** Blocks as [id, x, y, w, h]; an id starting with "c" is a container. */
type Place = [string, number, number, number, number];

function boardOf(places: Place[], snap = false) {
  let b: Board = { ...createBoard(), snap };
  const heights: Record<string, number> = {};
  for (const [id, x, y, w, h] of places) {
    heights[id] = h;
    if (id.startsWith('c')) b = addColumn(b, { ...createColumn(id), x, y, w });
    else b = addCard(b, { ...createCard('note', id), w }, { type: 'loose', x, y });
  }
  return { b, measured: (id: string) => heights[id] };
}

function lined(places: Place[], ids = places.map((p) => p[0]), snap = false) {
  const { b, measured } = boardOf(places, snap);
  const after = lineUp(b, ids, measured);
  return Object.fromEntries(places.map(([id]) => [id, [blockOf(after, id)!.x, blockOf(after, id)!.y]]));
}

describe('lining up the selected blocks', () => {
  it('blocks roughly side by side become one row: tops level, the same gap between them, in their left-to-right order', () => {
    expect(lined([['a', 0, 30, 240, 100], ['b', 620, 0, 200, 160], ['d', 290, 50, 240, 100]])).toEqual({ a: [0, 0], d: [260, 0], b: [520, 0] });
  });

  it('blocks roughly above each other become one column: left edges level, the same gap between them', () => {
    expect(lined([['a', 40, 0, 240, 100], ['b', 0, 190, 300, 60], ['d', 25, 400, 240, 100]])).toEqual({ a: [0, 0], b: [0, 120], d: [0, 200] });
  });

  it('a scattered bunch becomes rows and columns, each block staying near where it was', () => {
    const at = lined([['a', 0, 10, 240, 100], ['b', 300, 0, 200, 150], ['d', 560, 40, 240, 100], ['e', 30, 200, 240, 100], ['f', 590, 230, 240, 100]]);
    expect(at).toEqual({ a: [0, 0], b: [260, 0], d: [480, 0], e: [0, 120], f: [480, 120] });
  });

  it('a lone block under the last column stays under it, not under the first', () => {
    const at = lined([['a', 0, 0, 240, 100], ['b', 260, 0, 240, 100], ['d', 520, 0, 240, 100], ['e', 540, 130, 240, 100]]);
    expect(at.e).toEqual([520, 120]);
  });

  it('blocks stacked beside a tall container stay stacked beside it', () => {
    const at = lined([['c1', 0, 0, 280, 800], ['a', 310, 20, 240, 100], ['b', 320, 150, 240, 100], ['d', 300, 300, 240, 100]]);
    expect(at).toEqual({ c1: [0, 0], a: [300, 0], b: [300, 120], d: [300, 240] });
  });

  it('tall containers on both sides keep the cards between them in between', () => {
    const at = lined([['c1', 0, 0, 280, 800], ['a', 310, 10, 240, 100], ['b', 300, 130, 240, 100], ['c2', 560, 120, 280, 600]]);
    expect(at).toEqual({ c1: [0, 0], a: [300, 0], b: [300, 120], c2: [560, 120] });
  });

  it('a row that starts further right, under only some of the cards above, stays there', () => {
    const at = lined([['a', 0, 0, 240, 100], ['b', 260, 0, 240, 100], ['e', 290, 130, 240, 100], ['f', 560, 140, 240, 100]]);
    expect(at).toEqual({ a: [0, 0], b: [260, 0], e: [260, 120], f: [520, 120] });
  });

  it('rows half a card out of step keep two rows', () => {
    const at = lined([['a', 0, 0, 240, 100], ['b', 260, 0, 240, 100], ['d', 520, 0, 240, 100], ['e', 130, 110, 240, 100], ['f', 390, 110, 240, 100]]);
    expect(at).toEqual({ a: [0, 0], b: [260, 0], d: [520, 0], e: [0, 120], f: [260, 120] });
  });

  it('two blocks with no side in common go beside each other when they are further apart sideways, else above each other', () => {
    expect(lined([['a', 0, 0, 240, 100], ['b', 400, 150, 240, 100]])).toEqual({ a: [0, 0], b: [260, 0] });
    expect(lined([['a', 0, 0, 240, 100], ['b', 250, 600, 240, 100]])).toEqual({ a: [0, 0], b: [0, 120] });
  });

  it('with Snap to grid on, the corner they start from is on the grid', () => {
    expect(lined([['a', 7, 12, 240, 100], ['b', 300, 20, 240, 100]], undefined, true)).toEqual({ a: [0, 20], b: [260, 20] });
  });

  it('doing it again changes nothing', () => {
    const { b, measured } = boardOf([['a', 0, 10, 240, 100], ['b', 300, 0, 200, 150], ['e', 30, 200, 240, 100], ['c1', 330, 260, 280, 400]], true);
    const ids = ['a', 'b', 'e', 'c1'];
    const once = lineUp(b, ids, measured);
    expect(once).not.toBe(b);
    expect(lineUp(once, ids, measured)).toBe(once);
  });

  it('blocks that come level with each other as the gaps close are one row at once, not at the next press', () => {
    const places: Place[] = [['a', 0, 0, 240, 100], ['b', 260, 0, 240, 130], ['d', 0, 300, 240, 100], ['e', 260, 500, 240, 100]];
    expect(lined(places)).toEqual({ a: [0, 0], b: [260, 0], d: [0, 150], e: [260, 150] });
  });

  it('leaves the blocks that are not selected, and cards in containers, alone; fewer than two loose blocks change nothing', () => {
    const { b, measured } = boardOf([['a', 0, 30, 240, 100], ['b', 300, 0, 240, 100], ['d', 900, 900, 240, 100], ['c1', 2000, 0, 280, 300]]);
    const inside = addCard(b, createCard('note', 'in'), { type: 'column', columnId: 'c1', index: 0 });
    const after = lineUp(inside, ['a', 'in', 'b'], measured);
    expect([after.cards.d, after.cards.in, after.columns]).toEqual([inside.cards.d, inside.cards.in, inside.columns]);
    expect(lineUp(inside, ['a', 'in'], measured)).toBe(inside);
    expect(lineUp(inside, [], measured)).toBe(inside);
  });
});
