import { describe, expect, it } from 'vitest';
import { PHONE_MARGIN } from '../model/constants';
import { createStore } from './store';

// Phone: lists fill the screen width (owner request, job 113).

function phone() {
  const s = createStore(null);
  s.setViewportSize({ width: 390, height: 700 });
  return s;
}
const only = (s: ReturnType<typeof phone>) => s.getState().board.cards[s.getState().ui.selection[0]];

describe('a new card made on a phone', () => {
  it('is as wide as the screen less a margin each side, and on the screen', () => {
    const s = phone();
    s.addCard('todo', true);
    const card = only(s);
    expect(card.w).toBe(390 - 2 * PHONE_MARGIN);
    const { panX, zoom } = s.getState().view;
    expect(card.x * zoom + panX).toBeGreaterThanOrEqual(0);
    expect((card.x + card.w!) * zoom + panX).toBeLessThanOrEqual(390);
  });
  it('follows a zoom-in: the same screen width is less board', () => {
    const s = phone();
    s.zoomAt({ x: 195, y: 350 }, 1.5);
    s.addCard('note', true);
    expect(only(s).w).toBe(Math.round((390 - 2 * PHONE_MARGIN) / s.getState().view.zoom));
  });
  it('zoomed out, is sized for the zoom it is typed at, not for the whole board on screen', () => {
    for (const make of [(s: ReturnType<typeof phone>) => s.addCard('todo', true), (s: ReturnType<typeof phone>) => s.addListAt({ x: 0, y: 0 }, true)]) {
      const s = phone();
      s.zoomAt({ x: 195, y: 350 }, 0.5);
      make(s);
      expect(only(s).w).toBe(390 - 2 * PHONE_MARGIN);
    }
  });
  it('is the usual width on a computer', () => {
    const s = phone();
    s.addCard('note');
    expect(only(s).w).toBe(340);
  });
  it('inside a selected container keeps following the container', () => {
    const s = phone();
    s.addColumn(true);
    s.addCard('todo', true);
    expect(only(s).w).toBe(340); // not drawn inside the container
  });
});

describe('starting to edit a list on a phone', () => {
  it('zooms and pans so its block fills the screen width', () => {
    const s = phone();
    s.addColumn(true);
    const col = s.getState().board.columns[s.getState().ui.selection[0]];
    s.fitBlockWidth(col.id, { from: 200, to: 12 });
    const { zoom, panX } = s.getState().view;
    expect(zoom).toBeCloseTo((390 - 2 * PHONE_MARGIN) / col.w, 5);
    expect(col.x * zoom + panX).toBeCloseTo(PHONE_MARGIN, 0);
  });
  it('and brings the top of the tapped block to the top of the screen (owner request, job 198)', () => {
    const s = phone();
    s.addCard('todo', true);
    const card = only(s);
    s.panBy(0, 300); // the card is now lower on the screen
    const before = s.getState().view;
    const from = card.y * before.zoom + before.panY;
    s.fitBlockWidth(card.id, { from, to: 12 });
    const { zoom, panY } = s.getState().view;
    expect(card.y * zoom + panY).toBeCloseTo(12, 0);
  });
  it('for a card inside a container fits the container', () => {
    const s = phone();
    s.addColumn(true);
    const col = s.getState().board.columns[s.getState().ui.selection[0]];
    s.addCard('note');
    s.fitBlockWidth(only(s).id, { from: 200, to: 12 });
    expect(s.getState().view.zoom).toBeCloseTo((390 - 2 * PHONE_MARGIN) / col.w, 5);
  });
  it('ignores an unknown id', () => {
    const s = phone();
    const before = s.getState().view;
    s.fitBlockWidth('nope', { from: 0, to: 12 });
    expect(s.getState().view).toEqual(before);
  });
});
