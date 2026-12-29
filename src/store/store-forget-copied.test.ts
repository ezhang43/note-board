import { describe, expect, it } from 'vitest';
import type { TodoCard } from '../model/types';
import { createStore } from './store';

// Gemini review, 2026-12-29: cards copied by one person could be pasted by whoever signed in next on the same tab.

describe('what was copied is forgotten when the person changes', () => {
  it('copied blocks no longer paste', () => {
    const s = createStore(null, (fn) => fn());
    s.addCard('note');
    expect(s.copySelection()).toBe(true);
    s.forgetCopied();
    expect(s.paste()).toBe(false);
    expect(Object.keys(s.getState().board.cards)).toHaveLength(1);
  });

  it('copied checklist items no longer paste, on the board or in the Checklist panel', () => {
    const s = createStore(null, (fn) => fn());
    s.addCard('todo');
    const [cardId] = Object.keys(s.getState().board.cards);
    const item = (s.getState().board.cards[cardId] as TodoCard).items[0].id;
    s.setItemText(cardId, item, 'private');
    s.selectItemRange(cardId, item, item);
    expect(s.copyItems()).toBe(true);
    s.forgetCopied();
    expect(s.pasteItemsInto(cardId, item)).toBe(false);
    const other = s.newBoard();
    s.renameBoard('Other');
    s.openBoard(s.getState().boards.home);
    const scoped = s.storeFor(other);
    scoped.addCard('todo');
    const [c2] = Object.keys(s.workspace().boards[other].cards);
    expect(scoped.pasteItemsInto(c2, (s.workspace().boards[other].cards[c2] as TodoCard).items[0].id)).toBe(false);
  });

  it('copying again after that works as usual', () => {
    const s = createStore(null, (fn) => fn());
    s.addCard('note');
    s.copySelection();
    s.forgetCopied();
    expect(s.copySelection()).toBe(true);
    expect(s.paste()).toBe(true);
  });
});
