import { describe, expect, it, vi } from 'vitest';
import { addCard, createBoard, renameBoard } from '../model/board';
import { serializePublicPage } from '../model/publicPage';
import { createStore } from '../store/store';
import { ONLINE_LIMIT } from '../store/syncLimits';
import { collab } from './collabSession';
import { copyBoardById } from './publicCopy';

describe('copyBoardById safety guards', () => {
  const pid = 'abcd1234EFGH5678ijkl9012';

  function makePublished(text: string, allowCopy = true) {
    let b = renameBoard(createBoard(), 'Shared Template');
    b = addCard(b, { id: 'n1', kind: 'note', text, color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null }, { type: 'loose', x: 0, y: 0 });
    return serializePublicPage(b, {}, allowCopy);
  }

  it('asks confirmation before adding a board; cancelling adds nothing', async () => {
    const store = createStore(null);
    const home = store.getState().boards.open;
    const data = makePublished('Hello');
    const askUser = vi.fn(async () => false);
    collab.setNotice(null);

    await copyBoardById(store, { readPublished: async () => ({ data }) }, pid, { askUser });
    expect(askUser).toHaveBeenCalledTimes(1);
    expect(Object.keys(store.workspace().boards)).toEqual([home]);
  });

  it('refuses a copy that would exceed the 900,000-character online limit', async () => {
    const store = createStore(null);
    // Fill visitor's home board with 600k chars, then try copying a 400k-char public board -> > 900k.
    store.addCard('note');
    store.setNoteText(store.getState().ui.selection[0], 'a'.repeat(600_000));
    const bigData = makePublished('b'.repeat(ONLINE_LIMIT - 500_000));
    const beforeCount = Object.keys(store.workspace().boards).length;
    const askUser = vi.fn(async () => true);

    await copyBoardById(store, { readPublished: async () => ({ data: bigData }) }, pid, { askUser });
    expect(Object.keys(store.workspace().boards)).toHaveLength(beforeCount);
    expect(collab.notice()).toMatch(/900,000-character/i);
  });

  it('aborts silently if the signed-in account changes while waiting for confirmation', async () => {
    const store = createStore(null);
    const beforeCount = Object.keys(store.workspace().boards).length;
    const data = makePublished('Hello');
    collab.set(null, { uid: 'alice', name: 'Alice', photo: null });
    const askUser = vi.fn(async () => {
      // Simulate account switch while dialog is open.
      collab.set(null, { uid: 'bob', name: 'Bob', photo: null });
      return true;
    });

    await copyBoardById(store, { readPublished: async () => ({ data }) }, pid, { askUser });
    expect(Object.keys(store.workspace().boards)).toHaveLength(beforeCount);
    collab.set(null, null);
  });
});
