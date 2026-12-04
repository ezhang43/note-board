import { describe, expect, it } from 'vitest';
import { addCard, createBoard, renameBoard } from './board';
import { cleanUp } from './completed';
import {
  canPublishBoard,
  isPublicId,
  parsePublicId,
  publicPageLink,
  readPublicPage,
  sanitizeBoardForPublic,
  serializePublicPage,
} from './publicPage';
import type { Board, BoardCard, TodoCard } from './types';

function boardWithEverything(): Board {
  let b = renameBoard(createBoard(), 'Roadmap');
  b = addCard(
    b,
    { id: 'c-note', kind: 'note', text: 'Public note', color: 'butter', collapsed: false, x: 40, y: 40, w: null, h: null },
    { type: 'loose', x: 40, y: 40 },
  );
  const todoCard: TodoCard = {
    id: 'c-todo',
    kind: 'todo',
    title: 'Tasks',
    items: [
      { id: 'i1', text: 'Done secret task', done: true, children: [] },
      { id: 'i2', text: 'Open task', done: false, children: [] },
    ],
    completedOpen: false,
    color: 'mint',
    collapsed: false,
    x: 340,
    y: 40,
    w: null,
    h: null,
  };
  b = addCard(b, todoCard, { type: 'loose', x: 340, y: 40 });
  // Clean up creates a hidden `completed` card on the board.
  b = cleanUp(b, '2026-12-04', { type: 'loose', x: 0, y: 0 }).board;

  // Add two board cards: one for an unpublished sub-board, one for a published sub-board.
  const privateSub: BoardCard = {
    id: 'bc-priv',
    kind: 'board',
    boardId: 'secret-board-id',
    color: 'stone',
    collapsed: false,
    x: 40,
    y: 260,
    w: null,
    h: null,
  };
  const publicSub: BoardCard = {
    id: 'bc-pub',
    kind: 'board',
    boardId: 'pub-board-id',
    color: 'stone',
    collapsed: false,
    x: 340,
    y: 260,
    w: null,
    h: null,
  };
  b = addCard(b, privateSub, { type: 'loose', x: 40, y: 260 });
  b = addCard(b, publicSub, { type: 'loose', x: 340, y: 260 });
  return b;
}

describe('publicPageLink and parsePublicId', () => {
  const pid = 'abcd1234efgh5678ijkl9012';

  it('builds a link to the dedicated /p/ page from both root and subpath bases', () => {
    expect(publicPageLink('http://localhost:5173/', pid)).toBe(`http://localhost:5173/p/?id=${pid}`);
    expect(publicPageLink('https://ezhang43.github.io/note-board/', pid)).toBe(`https://ezhang43.github.io/note-board/p/?id=${pid}`);
    expect(publicPageLink('https://ezhang43.github.io/note-board/?demo-user=Alice', pid)).toBe(`https://ezhang43.github.io/note-board/p/?id=${pid}`);
  });

  it('parses valid public ids and rejects missing, short, or unsafe ids', () => {
    expect(parsePublicId(`?id=${pid}`)).toBe(pid);
    expect(parsePublicId('')).toBeNull();
    expect(parsePublicId('?id=short')).toBeNull();
    expect(parsePublicId('?id=../boards/alice')).toBeNull();
    expect(parsePublicId(`?id=${'a'.repeat(65)}`)).toBeNull();
    expect(isPublicId(pid)).toBe(true);
    expect(isPublicId('bad/id/with/slashes0000')).toBe(false);
  });
});

describe('sanitizeBoardForPublic and serialization', () => {
  it('strips hidden completed cards and blanks internal boardIds on all board cards', () => {
    const subPid = 'sub1234567890abcdef12345';
    const b = boardWithEverything();
    const payload = sanitizeBoardForPublic(b, {
      'pub-board-id': { pid: subPid, name: 'Public Sub' },
    });

    // Completed card (and archived "Done secret task") must not appear anywhere.
    expect(Object.values(payload.board.cards).some((c) => c.kind === 'completed')).toBe(false);
    const raw = serializePublicPage(b, { 'pub-board-id': { pid: subPid, name: 'Public Sub' } });
    expect(raw).not.toContain('Done secret task');
    expect(raw).not.toContain('secret-board-id');
    expect(raw).not.toContain('pub-board-id');

    // Board cards keep their positions/layout, with blank boardId.
    expect((payload.board.cards['bc-priv'] as BoardCard).boardId).toBe('');
    expect((payload.board.cards['bc-pub'] as BoardCard).boardId).toBe('');

    // Only the published sub-board is listed in subBoards; the unpublished one is omitted.
    expect(payload.subBoards).toEqual({
      'bc-pub': { pid: subPid, name: 'Public Sub' },
    });
    expect(payload.subBoards['bc-priv']).toBeUndefined();
  });

  it('round-trips valid payloads and rejects damaged or newer-version payloads', () => {
    const subPid = 'sub1234567890abcdef12345';
    const raw = serializePublicPage(boardWithEverything(), { 'pub-board-id': { pid: subPid, name: 'Public Sub' } });
    const parsed = readPublicPage(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.board.name).toBe('Roadmap');
    expect(parsed!.subBoards['bc-pub']).toEqual({ pid: subPid, name: 'Public Sub' });
    expect(Object.values(parsed!.board.cards).some((c) => c.kind === 'completed')).toBe(false);

    expect(readPublicPage(null)).toBeNull();
    expect(readPublicPage('not json')).toBeNull();
    expect(readPublicPage(JSON.stringify({ version: 99, board: createBoard(), subBoards: {} }))).toBeNull();
    expect(readPublicPage(JSON.stringify({ version: 1, board: null, subBoards: {} }))).toBeNull();
  });

  it('drops subBoard entries with unsafe pids when reading untrusted data', () => {
    const raw = JSON.stringify({
      version: 1,
      board: createBoard(),
      subBoards: {
        bad: { pid: '../evil', name: 'Evil' },
        good: { pid: 'valid1234567890abcdef123', name: 'Good' },
      },
    });
    const parsed = readPublicPage(raw);
    expect(parsed?.subBoards).toEqual({ good: { pid: 'valid1234567890abcdef123', name: 'Good' } });
  });
});

describe('canPublishBoard', () => {
  it('allows publishing own boards and boards in a share the user owns, never boards shared by someone else', () => {
    const shares = [
      { root: 'mine', boards: ['mine', 'mine-sub'], owner: true },
      { root: 'theirs', boards: ['theirs', 'theirs-sub'], owner: false },
    ];
    expect(canPublishBoard(shares, 'home')).toBe(true);
    expect(canPublishBoard(shares, 'private')).toBe(true);
    expect(canPublishBoard(shares, 'mine')).toBe(true);
    expect(canPublishBoard(shares, 'mine-sub')).toBe(true);
    expect(canPublishBoard(shares, 'theirs')).toBe(false);
    expect(canPublishBoard(shares, 'theirs-sub')).toBe(false);
  });
});
