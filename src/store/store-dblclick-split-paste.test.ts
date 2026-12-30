import { describe, expect, it } from 'vitest';
import { createStore } from './store';
import { blockRect } from '../model/layout';
import { overlaps } from '../model/geometry';

function makeStore() {
  const s = createStore(null);
  s.setViewportSize({ width: 1200, height: 800 });
  return s;
}

describe('double-click empty canvas and multi-line split paste', () => {
  it('addNoteAt creates a focused loose note near the clicked board point without overlapping existing cards, and one undo removes it', () => {
    const store = makeStore();
    store.addNoteAt({ x: 300, y: 200 });
    const s1 = store.getState();
    expect(s1.board.order).toHaveLength(1);
    const id1 = s1.board.order[0];
    const c1 = s1.board.cards[id1];
    expect(c1.kind).toBe('note');
    expect(s1.ui.selection).toEqual([id1]);
    expect(s1.ui.focusBlock).toBe(id1);

    // Adding another note at the exact same spot moves it to the nearest free spot so blocks never overlap.
    store.addNoteAt({ x: 300, y: 200 });
    const s2 = store.getState();
    expect(s2.board.order).toHaveLength(2);
    const id2 = s2.board.order[1];
    const r1 = blockRect(s2.board, id1, () => undefined)!;
    const r2 = blockRect(s2.board, id2, () => undefined)!;
    expect(overlaps(r1, r2)).toBe(false);

    store.undo();
    expect(store.getState().board.order).toEqual([id1]);
    store.undo();
    expect(store.getState().board.order).toEqual([]);
  });

  it('addNoteAt and addPastedNote do nothing on a read-only public board', () => {
    const store = makeStore();
    store.setPublicBoard(store.getState().board, {});
    store.addNoteAt({ x: 100, y: 100 });
    expect(store.addPastedNote('Hello\nWorld')).toBeNull();
    expect(store.getState().board.order).toHaveLength(0);
  });

  it('addPastedNote drops one note card, and splitNoteIntoCards explodes it into N non-overlapping notes in one undo step', () => {
    const store = makeStore();
    const text = '- Book airport train\n- Download offline map\n- Pack EU adapter';
    const cardId = store.addPastedNote(text);
    expect(cardId).toBeTruthy();
    const afterPaste = store.getState();
    expect(afterPaste.board.order).toEqual([cardId]);
    const pasted = afterPaste.board.cards[cardId!];
    expect(pasted.kind === 'note' && pasted.text).toBe(text);

    const ok = store.splitNoteIntoCards(cardId!, ['Book airport train', 'Download offline map', 'Pack EU adapter']);
    expect(ok).toBe(true);
    const afterSplit = store.getState();
    expect(afterSplit.board.order).toHaveLength(3);
    expect(afterSplit.board.cards[cardId!]).toBeUndefined();
    const texts = afterSplit.board.order.map((id) => {
      const c = afterSplit.board.cards[id];
      return c.kind === 'note' ? c.text : '';
    });
    expect(texts).toEqual(['Book airport train', 'Download offline map', 'Pack EU adapter']);
    expect(afterSplit.ui.selection).toEqual(afterSplit.board.order);

    // Every pair of split cards is non-overlapping.
    const rects = afterSplit.board.order.map((id) => blockRect(afterSplit.board, id, () => undefined)!);
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i], rects[j])).toBe(false);
    }

    // One undo brings back the single pasted note; a second undo removes the paste completely.
    store.undo();
    expect(store.getState().board.order).toEqual([cardId]);
    const restored = store.getState().board.cards[cardId!];
    expect(restored.kind === 'note' && restored.text).toBe(text);
    store.undo();
    expect(store.getState().board.order).toEqual([]);
  });

  it('splitNoteIntoCards preserves container placement when the pasted note landed in a selected container', () => {
    const store = makeStore();
    store.addColumn();
    const colId = store.getState().board.order[0];
    store.select(colId);

    const cardId = store.addPastedNote('First\nSecond');
    expect(cardId).toBeTruthy();
    expect(store.getState().board.columns[colId].cardIds).toEqual([cardId]);

    expect(store.splitNoteIntoCards(cardId!, ['First', 'Second'])).toBe(true);
    const col = store.getState().board.columns[colId];
    expect(col.cardIds).toHaveLength(2);
    expect(col.cardIds.map((id) => {
      const c = store.getState().board.cards[id];
      return c.kind === 'note' ? c.text : '';
    })).toEqual(['First', 'Second']);
  });

  it('addPastedNote rejects blank or dangerous scheme text', () => {
    const store = makeStore();
    expect(store.addPastedNote('   ')).toBeNull();
    expect(store.addPastedNote('javascript:alert(1)')).toBeNull();
    expect(store.addPastedNote('data:text/html,<h1>x</h1>')).toBeNull();
    expect(store.getState().board.order).toHaveLength(0);
  });
});
