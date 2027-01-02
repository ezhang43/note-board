import { describe, expect, it } from 'vitest';
import { listOrder } from './listOrder';
import type { Board } from './types';

const at = (x: number, y: number, kind = 'note') => ({ kind, x, y });
/** A board with these blocks, kept in this order (the order says what is in front, not where it is). */
const board = (blocks: Record<string, { kind: string; x: number; y: number }>): Board =>
  ({
    order: Object.keys(blocks),
    cards: Object.fromEntries(Object.entries(blocks).filter(([, b]) => b.kind !== 'column').map(([id, b]) => [id, { id, ...b }])),
    columns: Object.fromEntries(Object.entries(blocks).filter(([, b]) => b.kind === 'column').map(([id, b]) => [id, { id, x: b.x, y: b.y, cardIds: ['inside'] }])),
  }) as unknown as Board;

describe('the order of the phone list', () => {
  it('reads the board from top to bottom, containers and loose cards together', () => {
    expect(listOrder(board({ low: at(0, 400), box: at(300, 200, 'column'), top: at(600, 0) }))).toEqual(['top', 'box', 'low']);
  });
  it('reads blocks side by side from left to right, also when their tops are a little apart', () => {
    expect(listOrder(board({ right: at(600, 0, 'column'), middle: at(300, 20, 'column'), left: at(0, 40, 'column') }))).toEqual(['left', 'middle', 'right']);
  });
  it('a row is measured from its first block, so a staircase of cards does not become one row', () => {
    expect(listOrder(board({ c: at(0, 80), b: at(300, 40), a: at(600, 0) }))).toEqual(['b', 'a', 'c']);
  });
  it('leaves out the Completed record (never drawn) and the cards inside containers', () => {
    expect(listOrder(board({ record: at(0, 0, 'completed'), box: at(0, 0, 'column') }))).toEqual(['box']);
  });
  it('is empty on an empty board', () => {
    expect(listOrder(board({}))).toEqual([]);
  });
});
