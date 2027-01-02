import { describe, expect, it } from 'vitest';
import { checklistCardOf } from '../model/mainChecklist';
import type { StorageLike } from '../model/persist';
import type { TodoCard } from '../model/types';
import { createStore } from './store';

const memoryStorage = (): StorageLike => {
  const data: Record<string, string> = {};
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => void (data[k] = v) };
};

function setup(words: string[]) {
  const s = createStore(memoryStorage(), (fn) => fn());
  s.setViewportSize({ width: 1000, height: 800 });
  s.addCard('todo');
  const card = () => Object.values(s.getState().board.cards).find((c): c is TodoCard => c.kind === 'todo')!;
  words.forEach((w, i) => {
    if (i) s.itemEnter(card().id, card().items[i - 1].id, words[i - 1].length, words[i - 1].length);
    s.setItemText(card().id, card().items[i].id, w);
  });
  const texts = () => card().items.map((i) => i.text);
  const main = () => {
    const id = s.checklistBoard();
    return id ? (checklistCardOf(s.workspace().boards[id])?.items.map((i) => i.text) ?? []) : [];
  };
  return { s, card, texts, main };
}

describe('sorting a list', () => {
  it('sorts once, as one undo step', () => {
    const { s, card, texts } = setup(['pear', 'apple', 'fig']);
    s.sortItems(card().id, card().items[0].id, 'az');
    expect(texts()).toEqual(['apple', 'fig', 'pear']);
    s.undo();
    expect(texts()).toEqual(['pear', 'apple', 'fig']);
  });
});

describe('copying an item to the Main checklist', () => {
  it('leaves the item where it is and adds a copy, making the Main checklist if there is none', () => {
    const { s, card, texts, main } = setup(['milk', 'eggs']);
    expect(s.copyToChecklist(card().id, card().items[0].id)).toBe('copied');
    expect(texts()).toEqual(['milk', 'eggs']);
    expect(main()).toEqual(['milk']);
    expect(s.copyToChecklist(card().id, card().items[1].id)).toBe('copied');
    expect(main()).toEqual(['milk', 'eggs']);
  });

  it('is an undo step on the Main checklist only, so the board’s undo never touches the copy', () => {
    const { s, card, texts, main } = setup(['milk', 'eggs']);
    s.copyToChecklist(card().id, card().items[0].id);
    s.copyToChecklist(card().id, card().items[1].id);
    s.undoChecklist();
    expect(main()).toEqual(['milk']);
    expect(texts()).toEqual(['milk', 'eggs']);
    s.undo(); // the board's last change: typing "eggs"
    expect(main()).toEqual(['milk']);
  });
});
