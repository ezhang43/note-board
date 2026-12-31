import { describe, expect, it } from 'vitest';
import { addCard, createBoard, renameBoard } from './board';
import { cleanUp } from './completed';
import { journalRich, parseRich, plainOf, type Rich } from './richText';
import {
  canPublishBoard,
  clonePublicBoard,
  isPublicId,
  parseCopyId,
  parsePublicId,
  publicPageLink,
  readPublicPage,
  redactJoinLinks,
  sanitizeBoardForPublic,
  serializePublicPage,
  withPublicAllowCopy,
} from './publicPage';
import type { Board, BoardCard, LinkCard, NoteCard, TodoCard } from './types';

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

  it('copies only allowlisted card, item, and column fields (unknown fields are stripped)', () => {
    const base = boardWithEverything();
    const noteWithExtra = { ...base.cards['c-note'], secretExtra: 'do-not-leak', general: 2 };
    const todoCard = base.cards['c-todo'] as TodoCard;
    const todoWithExtra = {
      ...todoCard,
      privateFlag: true,
      items: [{ ...todoCard.items[0], internalNote: 'hidden-item-field' }],
    };
    const boardWithCol: Board = {
      ...base,
      cards: {
        ...base.cards,
        'c-note': noteWithExtra as Board['cards'][string],
        'c-todo': todoWithExtra as Board['cards'][string],
      },
      columns: {
        col1: {
          id: 'col1',
          title: 'Col',
          x: 0,
          y: 0,
          w: 280,
          h: null,
          color: null,
          collapsed: false,
          cardIds: [],
          unknownColField: 'secret-col',
        } as unknown as Board['columns'][string],
      },
      order: [...base.order, 'col1'],
    };

    const raw = serializePublicPage(boardWithCol);
    expect(raw).not.toContain('do-not-leak');
    expect(raw).not.toContain('secretExtra');
    expect(raw).not.toContain('privateFlag');
    expect(raw).not.toContain('hidden-item-field');
    expect(raw).not.toContain('internalNote');
    expect(raw).not.toContain('unknownColField');
    expect(raw).not.toContain('secret-col');
    expect(raw).not.toContain('"general"');
  });

  it('blanks ?join= share link URLs on link cards and marks them Private link, while keeping normal links', () => {
    let b = renameBoard(createBoard(), 'Links');
    b = addCard(
      b,
      {
        id: 'l-secret',
        kind: 'link',
        title: 'Team edit invite',
        url: 'https://ezhang43.github.io/note-board/?join=s123456789012.secretkey9876543210',
        color: 'sky',
        collapsed: false,
        x: 0,
        y: 0,
        w: null,
        h: null,
      },
      { type: 'loose', x: 0, y: 0 },
    );
    b = addCard(
      b,
      {
        id: 'l-local',
        kind: 'link',
        title: 'Local invite',
        url: 'http://localhost:5173/?join=s123456789012.localsecret12345678',
        color: 'sky',
        collapsed: false,
        x: 0,
        y: 120,
        w: null,
        h: null,
      },
      { type: 'loose', x: 0, y: 120 },
    );
    b = addCard(
      b,
      {
        id: 'l-public',
        kind: 'link',
        title: 'Docs',
        url: 'https://example.com/docs?page=2',
        color: 'sky',
        collapsed: false,
        x: 0,
        y: 240,
        w: null,
        h: null,
      },
      { type: 'loose', x: 0, y: 240 },
    );

    const payload = sanitizeBoardForPublic(b);
    const raw = serializePublicPage(b);
    expect(raw).not.toContain('secretkey9876543210');
    expect(raw).not.toContain('localsecret12345678');
    expect(raw).not.toContain('Team edit invite');
    expect(payload.board.cards['l-secret']).toMatchObject({ kind: 'link', title: 'Private link', url: '' });
    expect(payload.board.cards['l-local']).toMatchObject({ kind: 'link', title: 'Private link', url: '' });
    expect(payload.board.cards['l-public']).toMatchObject({ kind: 'link', title: 'Docs', url: 'https://example.com/docs?page=2' });
  });
});

describe('redactJoinLinks and free-text ?join= redaction', () => {
  const KEY = 'secretJoinKey9876543210';
  const JOIN_URL = `https://ezhang43.github.io/note-board/?join=share1234567890.${KEY}`;
  const NORMAL_URL = 'https://example.com/docs?page=2';

  it('redactJoinLinks replaces ?join= URLs in prose, punctuation, parens, markdown, and schemeless forms while keeping normal URLs', () => {
    expect(redactJoinLinks(`Join ${JOIN_URL} or read ${NORMAL_URL}.`)).toBe(
      `Join Private link or read ${NORMAL_URL}.`,
    );
    expect(redactJoinLinks(`Invite (${JOIN_URL}).`)).toBe('Invite (Private link).');
    expect(redactJoinLinks(`[edit](${JOIN_URL}) and [docs](${NORMAL_URL})`)).toBe(
      `[edit](Private link) and [docs](${NORMAL_URL})`,
    );
    expect(redactJoinLinks(`http://localhost:5173/?foo=1&join=sid123.${KEY}&bar=2#top`)).toBe('Private link');
    expect(redactJoinLinks(`ezhang43.github.io/note-board/?join=sid123.${KEY}`)).toBe('Private link');
    expect(redactJoinLinks(`/?join=sid123.${KEY}`)).toBe('Private link');
    // Public page links (?id=...) and normal links stay untouched.
    const pubUrl = 'https://ezhang43.github.io/note-board/p/?id=abcd1234efgh5678ijkl9012';
    expect(redactJoinLinks(`Public: ${pubUrl}`)).toBe(`Public: ${pubUrl}`);
  });

  it('redacts ?join= links in a note card’s plain text while keeping normal URLs', () => {
    let b = renameBoard(createBoard(), 'Notes');
    const note: NoteCard = {
      id: 'n1',
      kind: 'note',
      text: `Join at ${JOIN_URL} and see ${NORMAL_URL}`,
      color: 'butter',
      collapsed: false,
      x: 0,
      y: 0,
      w: null,
      h: null,
    };
    b = addCard(b, note, { type: 'loose', x: 0, y: 0 });

    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    expect(raw).toContain(NORMAL_URL);
    const parsed = readPublicPage(raw)!;
    expect((parsed.board.cards['n1'] as NoteCard).text).toBe(`Join at Private link and see ${NORMAL_URL}`);
  });

  it('redacts ?join= links in a note card’s rich text (including across styled runs) while keeping rich structure valid and normal URLs intact', () => {
    let b = renameBoard(createBoard(), 'Journal');
    const rich: Rich = [
      { type: 'h1', runs: [{ text: `Heading ${JOIN_URL}`, b: true }] },
      {
        type: 'bullet',
        indent: 1,
        runs: [
          { text: 'Split: ' },
          { text: 'https://ezhang43.github.io/note-board/?join=share1234567890.', i: true },
          { text: KEY, b: true, hl: 'yellow' },
          { text: ` — docs: ${NORMAL_URL}` },
        ],
      },
      { type: 'hr', runs: [{ text: '---' }] },
    ];
    const bodyText = plainOf(rich);
    const note: NoteCard = {
      id: 'n-rich',
      kind: 'note',
      text: `2026-12-04\n${bodyText}`,
      rich,
      color: 'butter',
      collapsed: false,
      x: 0,
      y: 0,
      w: null,
      h: null,
    };
    b = addCard(b, note, { type: 'loose', x: 0, y: 0 });

    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    expect(raw).toContain(NORMAL_URL);

    const parsed = readPublicPage(raw)!;
    const outNote = parsed.board.cards['n-rich'] as NoteCard;
    expect(outNote.rich).toBeDefined();
    // Structure stays valid for parseRich and stays in sync with plain text for journalRich.
    expect(parseRich(outNote.rich)).toEqual(outNote.rich);
    expect(journalRich(outNote.text, outNote.rich)).toEqual(outNote.rich);
    expect(outNote.rich![0]).toEqual({ type: 'h1', runs: [{ text: 'Heading Private link', b: true }] });
    expect(outNote.rich![1].type).toBe('bullet');
    expect(outNote.rich![1].indent).toBe(1);
    expect(plainOf(outNote.rich!)).toContain('Private link');
    expect(plainOf(outNote.rich!)).toContain(NORMAL_URL);
    expect(outNote.rich![2]).toEqual({ type: 'hr', runs: [{ text: '---' }] });
  });

  it('redacts ?join= links in a checklist card’s title while keeping normal URLs', () => {
    let b = renameBoard(createBoard(), 'Checklist Title');
    const todo: TodoCard = {
      id: 't1',
      kind: 'todo',
      title: `Team list ${JOIN_URL} (${NORMAL_URL})`,
      items: [{ id: 'i1', text: 'Task', done: false, children: [] }],
      completedOpen: false,
      color: 'mint',
      collapsed: false,
      x: 0,
      y: 0,
      w: null,
      h: null,
    };
    b = addCard(b, todo, { type: 'loose', x: 0, y: 0 });

    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    expect(raw).toContain(NORMAL_URL);
    const parsed = readPublicPage(raw)!;
    expect((parsed.board.cards['t1'] as TodoCard).title).toBe(`Team list Private link (${NORMAL_URL})`);
  });

  it('redacts ?join= links in checklist items and nested child items while keeping normal URLs', () => {
    let b = renameBoard(createBoard(), 'Checklist Items');
    const nestedKey = 'nestedSecretKey11223344';
    const nestedJoin = `http://localhost:5173/?join=subshare99.${nestedKey}`;
    const todo: TodoCard = {
      id: 't2',
      kind: 'todo',
      title: 'Steps',
      items: [
        {
          id: 'i1',
          text: `Open ${JOIN_URL} and ${NORMAL_URL}`,
          done: false,
          children: [
            {
              id: 'i1-1',
              text: `Nested invite: ${nestedJoin} / ${NORMAL_URL}`,
              done: false,
              children: [
                {
                  id: 'i1-1-1',
                  text: `Deep (${JOIN_URL})`,
                  done: false,
                  children: [],
                },
              ],
            },
          ],
        },
      ],
      completedOpen: false,
      color: 'mint',
      collapsed: false,
      x: 0,
      y: 0,
      w: null,
      h: null,
    };
    b = addCard(b, todo, { type: 'loose', x: 0, y: 0 });

    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain(nestedKey);
    expect(raw).toContain(NORMAL_URL);
    const parsed = readPublicPage(raw)!;
    const items = (parsed.board.cards['t2'] as TodoCard).items;
    expect(items[0].text).toBe(`Open Private link and ${NORMAL_URL}`);
    expect(items[0].children[0].text).toBe(`Nested invite: Private link / ${NORMAL_URL}`);
    expect(items[0].children[0].children[0].text).toBe('Deep (Private link)');
  });

  it('redacts ?join= links in a link card’s title while keeping its normal URL and any normal URL in the title', () => {
    let b = renameBoard(createBoard(), 'Link Title');
    const link: LinkCard = {
      id: 'l1',
      kind: 'link',
      title: `Invite ${JOIN_URL} — mirror ${NORMAL_URL}`,
      url: 'https://example.com/project',
      color: 'sky',
      collapsed: false,
      x: 0,
      y: 0,
      w: null,
      h: null,
    };
    b = addCard(b, link, { type: 'loose', x: 0, y: 0 });

    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    expect(raw).toContain(NORMAL_URL);
    expect(raw).toContain('https://example.com/project');
    const parsed = readPublicPage(raw)!;
    expect(parsed.board.cards['l1']).toMatchObject({
      kind: 'link',
      title: `Invite Private link — mirror ${NORMAL_URL}`,
      url: 'https://example.com/project',
    });
  });

  it('redacts ?join= links in a column title while keeping normal URLs', () => {
    const base = renameBoard(createBoard(), 'Columns');
    const b: Board = {
      ...base,
      columns: {
        col1: {
          id: 'col1',
          title: `Col ${JOIN_URL} | ${NORMAL_URL}`,
          x: 0,
          y: 0,
          w: 280,
          h: null,
          color: null,
          collapsed: false,
          cardIds: [],
        },
      },
      order: ['col1'],
    };

    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    expect(raw).toContain(NORMAL_URL);
    const parsed = readPublicPage(raw)!;
    expect(parsed.board.columns['col1'].title).toBe(`Col Private link | ${NORMAL_URL}`);
  });

  it('redacts ?join= links in the board name (and published sub-board names) while keeping normal URLs', () => {
    const subKey = 'subBoardSecretKey556677';
    const subJoin = `https://ezhang43.github.io/note-board/?join=sub123.${subKey}`;
    let b = renameBoard(createBoard(), `Board ${JOIN_URL} (${NORMAL_URL})`);
    const subCard: BoardCard = {
      id: 'bc1',
      kind: 'board',
      boardId: 'sub-board-id',
      color: 'stone',
      collapsed: false,
      x: 0,
      y: 0,
      w: null,
      h: null,
    };
    b = addCard(b, subCard, { type: 'loose', x: 0, y: 0 });

    const raw = serializePublicPage(b, {
      'sub-board-id': { pid: 'sub1234567890abcdef12345', name: `Sub ${subJoin} ${NORMAL_URL}` },
    });
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain(subKey);
    expect(raw).toContain(NORMAL_URL);
    const parsed = readPublicPage(raw)!;
    expect(parsed.board.name).toBe(`Board Private link (${NORMAL_URL})`);
    expect(parsed.subBoards['bc1'].name).toBe(`Sub Private link ${NORMAL_URL}`);
  });
});

describe('redactJoinLinks never leaves a share key, whatever wraps it', () => {
  const KEY = 'wrappedSecretKey13579';
  const KEY2 = 'secondSecretKey24680';
  const URL = `https://ezhang43.github.io/note-board/?join=sid42.${KEY}`;

  function noteBoard(text: string): Board {
    const note: NoteCard = { id: 'n', kind: 'note', text, color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null };
    return addCard(renameBoard(createBoard(), 'B'), note, { type: 'loose', x: 0, y: 0 });
  }

  const cases: [string, string, string][] = [
    ['markdown bold', `See **${URL}** now`, 'See **Private link** now'],
    ['markdown italic', `See *${URL}* now`, 'See *Private link* now'],
    ['Unicode closing quote', `He said “${URL}” today`, 'He said “Private link” today'],
    ['ideographic full stop', `链接 ${URL}。`, '链接 Private link。'],
    ['uppercase JOIN=', `Go https://x.example/?JOIN=sid42.${KEY} ok`, 'Go Private link ok'],
    ['percent-encoded join%3D', `Go https://x.example/?next=%2F%3Fjoin%3Dsid42.${KEY} ok`, 'Go Private link ok'],
    ['comma-joined links', `Links: a?join=x1.${KEY},b?join=z2.${KEY2} end`, 'Links: Private link end'],
    ['sentence full stop', `Open ${URL}.`, 'Open Private link.'],
  ];

  for (const [name, input, expected] of cases) {
    it(`redacts ${name}`, () => {
      expect(redactJoinLinks(input)).toBe(expected);
      const raw = serializePublicPage(noteBoard(input));
      expect(raw).not.toContain(KEY);
      expect(raw).not.toContain(KEY2);
    });
  }

  const encoded: [string, string, string][] = [
    ['%2E in place of the dot', `Go https://x.example/?join=sid42%2E${KEY} ok`, KEY],
    ['j%6Fin=', `Go https://x.example/?j%6Fin=sid42.${KEY} ok`, KEY],
    ['encoded characters inside the id', `Go https://x.example/?join=s%69d42.${KEY} ok`, KEY],
    ['encoded characters inside the key', `Go https://x.example/?join=sid42.wrapped%53ecretKey13579 ok`, 'ecretKey13579'],
    ['double-encoded join%253D', `Go https://x.example/?next=join%253Dsid42.${KEY} ok`, KEY],
    ['an encoded link next to a broken %ZZ', `Go https://x.example/?a=%ZZ&j%6Fin=sid42.${KEY} ok`, KEY],
    ['a bad escape %E0 before the join', `Go https://x.example/?x=%E0&join=sid42%2E${KEY} ok`, KEY],
    ['an unfinished % at the end', `Go https://x.example/?join=sid42%2E${KEY}% ok`, KEY],
    ['triple-encoded join%25253D', `Go https://x.example/?next=join%25253Dsid42%25252E${KEY} ok`, KEY],
    ['an encoded join= whose value is not a clean id.key (fail closed)', `Go https://x.example/?j%6Fin=sid42%ZZ${KEY} ok`, KEY],
  ];

  for (const [name, input, secret] of encoded) {
    it(`redacts ${name}`, () => {
      expect(redactJoinLinks(input)).toBe('Go Private link ok');
      expect(serializePublicPage(noteBoard(input))).not.toContain(secret);
    });
  }

  it('leaves a normal URL with %20 unchanged', () => {
    const s = 'See https://example.com/my%20file?x=1%2C2 and 100% done.';
    expect(redactJoinLinks(s)).toBe(s);
  });

  it('leaves normal URLs and a bare "join=" with no key unchanged', () => {
    const prose = 'Use join= to add people, or see https://example.com/?join=now and https://example.com/a?b=c.';
    expect(redactJoinLinks(prose)).toBe(prose);
  });

  it('redacts a wrapped link inside rich-text runs', () => {
    const rich: Rich = [
      { type: 'p', runs: [{ text: `Bold **${URL}**`, b: true }, { text: ' and ' }, { text: `“${URL}”`, i: true }] },
      { type: 'p', runs: [{ text: 'https://x.example/?JOIN=sid42.' }, { text: KEY, b: true }, { text: '。' }] },
    ];
    const note: NoteCard = {
      id: 'r', kind: 'note', text: `2026-12-04\n${plainOf(rich)}`, rich,
      color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null,
    };
    const b = addCard(renameBoard(createBoard(), 'R'), note, { type: 'loose', x: 0, y: 0 });
    const raw = serializePublicPage(b);
    expect(raw).not.toContain(KEY);
    const out = readPublicPage(raw)!.board.cards['r'] as NoteCard;
    expect(parseRich(out.rich)).toEqual(out.rich);
    expect(journalRich(out.text, out.rich)).toEqual(out.rich);
    expect(out.rich![0].runs[0]).toEqual({ text: 'Bold **Private link**', b: true });
  });

  it('blanks a link card whose url hides the key in a percent-encoded join%3D', () => {
    const link: LinkCard = {
      id: 'l', kind: 'link', title: 'Invite', url: `https://x.example/?next=%3Fjoin%3Dsid42.${KEY}`,
      color: 'sky', collapsed: false, x: 0, y: 0, w: null, h: null,
    };
    const b = addCard(renameBoard(createBoard(), 'L'), link, { type: 'loose', x: 0, y: 0 });
    expect(serializePublicPage(b)).not.toContain(KEY);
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

describe('public copy opt-in (allowCopy) and clonePublicBoard', () => {
  it('defaults allowCopy to off (omitted) and round-trips allowCopy: true only when explicitly enabled', () => {
    const b = boardWithEverything();
    const defaultRaw = serializePublicPage(b, {});
    expect(defaultRaw).not.toContain('allowCopy');
    expect(readPublicPage(defaultRaw)!.allowCopy).toBeUndefined();

    const optInRaw = serializePublicPage(b, {}, true);
    expect(readPublicPage(optInRaw)!.allowCopy).toBe(true);

    // Non-boolean truthy values in untrusted JSON are never accepted as allowCopy.
    const spoofed = JSON.stringify({ ...JSON.parse(defaultRaw), allowCopy: 'yes' });
    expect(readPublicPage(spoofed)!.allowCopy).toBeUndefined();
  });

  it('parseCopyId validates ?copy=<pid> with PUBLIC_ID_RE', () => {
    expect(parseCopyId('?copy=abcd1234EFGH5678')).toBe('abcd1234EFGH5678');
    expect(parseCopyId('?demo-user=Bob&copy=abcd1234EFGH5678')).toBe('abcd1234EFGH5678');
    expect(parseCopyId('?copy=too-short')).toBeNull();
    expect(parseCopyId('?copy=bad/chars/here123456')).toBeNull();
    expect(parseCopyId('?id=abcd1234EFGH5678')).toBeNull();
  });

  it('clonePublicBoard assigns fresh ids to every card, column, and checklist item, drops board & completed cards, and redacts ?join= links', () => {
    let b = boardWithEverything();
    b = addCard(
      b,
      { id: 'c-sub', kind: 'board', boardId: 'secret-sub', color: 'stone', collapsed: false, x: 400, y: 40, w: null, h: null },
      { type: 'loose', x: 400, y: 40 },
    );
    const cleaned = cleanUp(b, '2026-12-31', { type: 'loose', x: 0, y: 0 }).board;
    let seq = 0;
    const makeId = (p = 'x') => `${p}_fresh_${++seq}`;

    const cloned = clonePublicBoard(cleaned, makeId);
    expect(cloned.name).toBe('Roadmap');
    // No completed cards or orphaned board cards carried over.
    const kinds = Object.values(cloned.cards).map((c) => c.kind);
    expect(kinds).not.toContain('completed');
    expect(kinds).not.toContain('board');
    // Every id is brand new.
    for (const id of Object.keys(cloned.cards)) expect(id).toMatch(/^k_fresh_/);
    for (const id of Object.keys(cloned.columns)) expect(id).toMatch(/^c_fresh_/);
    const todo = Object.values(cloned.cards).find((c): c is TodoCard => c.kind === 'todo')!;
    expect(todo.items[0].id).toMatch(/^i_fresh_/);
    // Cloned checklist items strip doneOn so the owner's completion dates never leak into the visitor's Journal summary.
    const withDoneOn: Board = {
      ...cleaned,
      cards: {
        ...cleaned.cards,
        'c-todo': {
          ...(cleaned.cards['c-todo'] as TodoCard),
          items: [{ id: 'i-old', text: 'Done task', done: true, doneOn: '2026-12-31', children: [] }],
        },
      },
    };
    const clonedDone = clonePublicBoard(withDoneOn, makeId);
    const clonedTodo = Object.values(clonedDone.cards).find((c): c is TodoCard => c.kind === 'todo')!;
    expect(clonedTodo.items[0].done).toBe(true);
    expect('doneOn' in clonedTodo.items[0]).toBe(false);
    // withPublicAllowCopy flips only allowCopy on an existing serialized payload.
    const rawOff = serializePublicPage(b, {}, false);
    const rawOn = withPublicAllowCopy(rawOff, true)!;
    expect(readPublicPage(rawOn)!.allowCopy).toBe(true);
    expect(readPublicPage(withPublicAllowCopy(rawOn, false)!)!.allowCopy).toBeUndefined();
    // Order and column cardIds only reference existing fresh ids.
    for (const id of cloned.order) expect(Boolean(cloned.cards[id] || cloned.columns[id])).toBe(true);
    for (const col of Object.values(cloned.columns)) {
      for (const cid of col.cardIds) expect(Boolean(cloned.cards[cid])).toBe(true);
    }
  });
});
