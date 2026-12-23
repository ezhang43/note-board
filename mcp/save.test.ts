import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ONLINE_LIMIT } from '../src/store/sync';
import { addCard } from '../src/model/board';
import { createCard } from '../src/model/cards';
import { findItem } from '../src/model/checklist';
import { serializeBoard } from '../src/model/persist';
import type { NoteCard, TodoCard } from '../src/model/types';
import { contentHash, VERSION_GAP_MS } from '../src/model/versions';
import { asVersion, readWorkspace, serializeWorkspace } from '../src/model/workspace';
import { addItems, deleteThings, planDelete, type Edit } from './edits';
import { fakeFirestore } from './fakeFirestore';
import { ownDb } from './firestore';
import { homeBoard, ownRaw } from './sample';
import { MAX_SAVE, PUT_BACK_MS, saveChange } from './save';

// Saving the connector's changes: never over changes it hasn't seen, a safety version first,
// and checking a moment later that the app didn't save over it.

function setup(raw: string | null = ownRaw()) {
  const fs = fakeFirestore('me');
  if (raw != null) fs.setOwn(raw);
  let clock = Date.UTC(2026, 9, 6, 12);
  const log: string[] = [];
  const waited: number[] = [];
  const memory = { lastEditAt: null as number | null };
  const deps = {
    db: ownDb(async () => 'ID', 'me', fs.fetch),
    client: 'mcp-test',
    now: () => clock,
    wait: async (ms: number) => {
      waited.push(ms);
    },
    log: (line: string) => {
      log.push(line);
    },
    memory,
  };
  return { fs, deps, log, waited, memory, advance: (ms: number) => (clock += ms) };
}

const addApples = (id = 'n1') => addItems('home', 'Groceries', [{ text: 'Apples' }], [id]);
const groceries = (raw: string | null) => (readWorkspace(raw)!.ws.boards.home.cards.listGroceries as TodoCard).items;
const count = (raw: string | null, id: string) => (raw?.match(new RegExp(`"id":"${id}"`, 'g')) ?? []).length;
const boardCommits = (fs: ReturnType<typeof fakeFirestore>) => fs.calls.filter((c) => c.path === ':commit' && JSON.stringify(c.body).includes('documents/boards/me"'));

describe('saving a change', () => {
  it('saves the boards with the connector’s client name and the server’s time, and lists what changed', async () => {
    const { fs, deps } = setup();
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    expect(r.text).toBe('Saved:\n- Added "Apples" (id: n1) to Groceries');
    expect(groceries(fs.own()).at(-1)!.text).toBe('Apples');
    expect(fs.field('boards/me', 'client')).toMatch(/^mcp-test:\d+$/);
    expect(fs.field('boards/me', 'updatedAt')).toMatch(/^2026-10-06T/);
    // Only data, client and updatedAt, as firestore.rules allow.
    expect(Object.keys(fs.docs.get('boards/me')!.fields).sort()).toEqual(['client', 'data', 'updatedAt']);
  });

  it('boards saved with arrows (removed, owner 2026-10-16) are saved without them, everything else kept', async () => {
    const data = JSON.parse(ownRaw());
    data.boards.home.arrows = [{ id: 'r1', from: 'noteIdea', to: 'colIdeas' }];
    const { fs, deps } = setup(JSON.stringify(data));
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    expect(fs.own()).not.toContain('arrows');
    expect(groceries(fs.own()).at(-1)!.text).toBe('Apples');
    expect(readWorkspace(fs.own())!.ws.boards.home.cards.noteIdea).toEqual(readWorkspace(ownRaw())!.ws.boards.home.cards.noteIdea);
  });

  it('saves under the condition that nothing changed since it read (updateTime precondition)', async () => {
    const { fs, deps } = setup();
    const before = fs.docs.get('boards/me')!.updateTime;
    await saveChange(deps, addApples());
    const write = (boardCommits(fs)[0].body as { writes: { currentDocument: unknown }[] }).writes[0];
    expect(write.currentDocument).toEqual({ updateTime: before });
  });

  it('when the app saved in between, reads again and makes the change on top (nothing of the app’s is lost)', async () => {
    const { fs, deps } = setup();
    fs.hooks.beforeCommit = (n) => {
      if (n === 2) fs.setOwn(serializeWorkspace({ home: 'home', boards: { home: { ...homeBoard(), name: 'Home (renamed in the app)' }, work: readWorkspace(ownRaw())!.ws.boards.work } }));
    };
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    const ws = readWorkspace(fs.own())!.ws;
    expect(ws.boards.home.name).toBe('Home (renamed in the app)');
    expect(count(fs.own(), 'n1')).toBe(1);
    expect(boardCommits(fs)).toHaveLength(2);
  });

  it('gives up after 3 retries, saving nothing', async () => {
    const { fs, deps } = setup();
    let n = 0;
    fs.hooks.beforeCommit = () => fs.setOwn(ownRaw().replace('"Home"', `"Home ${++n}"`));
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/kept changing/);
    expect(boardCommits(fs)).toHaveLength(4);
    expect(count(fs.own(), 'n1')).toBe(0);
  });

  it('nothing to change: nothing is saved, no version', async () => {
    const { fs, deps } = setup();
    const same: Edit = (ws) => ({ ws, changed: [] });
    const r = await saveChange(deps, same);
    expect(r.text).toMatch(/Nothing changed/);
    expect(fs.calls.filter((c) => c.method === 'POST' && c.path === ':commit')).toHaveLength(0);
  });

  it('an edit’s error is returned and nothing is saved', async () => {
    const { fs, deps } = setup();
    const r = await saveChange(deps, addItems('home', 'Nope', [{ text: 'x' }], ['n']));
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No checklist called "Nope"/);
    expect(fs.calls.some((c) => c.path === ':commit')).toBe(false);
  });

  it('never deletes anything in Firestore', async () => {
    const { fs, deps } = setup();
    await saveChange(deps, addApples());
    expect(fs.calls.some((c) => c.method === 'DELETE' || JSON.stringify(c.body ?? '').includes('"delete"'))).toBe(false);
  });

  it('writes plain lines to the activity log', async () => {
    const { deps, log } = setup();
    await saveChange(deps, addApples());
    expect(log).toEqual(['Saved: Added "Apples" (id: n1) to Groceries']);
  });
});

describe('refusing to save', () => {
  it('nothing saved online yet', async () => {
    const { fs, deps } = setup(null);
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/nothing is saved online yet/);
    expect(fs.calls.some((c) => c.path === ':commit')).toBe(false);
  });

  it('boards saved by an older version of the app (a single board)', async () => {
    const { fs, deps } = setup(serializeBoard(homeBoard()));
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/older version/);
    expect(fs.calls.some((c) => c.path === ':commit')).toBe(false);
  });

  it('boards from a newer app (data this connector doesn’t know)', async () => {
    const newer = JSON.parse(ownRaw());
    newer.boards.home.someNewThing = { x: 1 };
    const { fs, deps } = setup(JSON.stringify(newer));
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/newer version/);
    expect(fs.calls.some((c) => c.path === ':commit')).toBe(false);
  });

  it('a save over 900,000 characters', async () => {
    const { fs, deps } = setup();
    const huge: Edit = (ws) => {
      const note = { ...(createCard('note', 'big') as NoteCard), text: 'x'.repeat(MAX_SAVE) };
      return { ws: { ...ws, boards: { ...ws.boards, home: addCard(ws.boards.home, note, { type: 'loose', x: 0, y: 2000 }) } }, changed: ['big'] };
    };
    const r = await saveChange(deps, huge);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/too big/);
    expect(fs.calls.some((c) => c.path === ':commit')).toBe(false);
  });

  it('a change that would break a board’s "every card in one place" rule', async () => {
    const { fs, deps } = setup();
    const broken: Edit = (ws) => ({ ws: { ...ws, boards: { ...ws.boards, home: { ...ws.boards.home, order: [...ws.boards.home.order, 'ghost'] } } }, changed: ['x'] });
    const r = await saveChange(deps, broken);
    expect(r.isError).toBe(true);
    expect(fs.calls.some((c) => c.path === ':commit')).toBe(false);
  });
});

describe('the safety version', () => {
  it('is saved before the first change: the boards as they were, board text written before the list entry', async () => {
    const { fs, deps } = setup();
    await saveChange(deps, addApples());
    const [id] = fs.versions();
    expect(fs.field(`boards/me/versionData/${id}`, 'data')).toBe(ownRaw());
    expect(fs.field(`boards/me/versions/${id}`, 'hash')).toBe(contentHash(ownRaw()));
    expect(fs.field(`boards/me/versions/${id}`, 'savedAt')).toBe(String(deps.now()));
    expect(fs.field(`boards/me/versions/${id}`, 'cards')).toBe(String(Object.keys(homeBoard().cards).length + 1));
    expect(fs.field(`boards/me/versions/${id}`, 'boards')).toBe('2');
    const commits = fs.calls.filter((c) => c.path === ':commit');
    const names = (commits[0].body as { writes: { update: { name: string }; currentDocument: unknown }[] }).writes.map((w) => w.update.name.split('/').slice(-2, -1)[0]);
    expect(names).toEqual(['versionData', 'versions']);
    // Never over an existing version.
    expect((commits[0].body as { writes: { currentDocument: unknown }[] }).writes.every((w) => JSON.stringify(w.currentDocument) === '{"exists":false}')).toBe(true);
    expect(commits.indexOf(boardCommits(fs)[0])).toBe(1);
  });

  it('once: further changes within 10 quiet minutes save none; after 10 quiet minutes, one more', async () => {
    const { fs, deps, advance } = setup();
    await saveChange(deps, addApples('n1'));
    advance(60_000);
    await saveChange(deps, addApples('n2'));
    expect(fs.versions()).toHaveLength(1);
    advance(VERSION_GAP_MS);
    await saveChange(deps, addApples('n3'));
    expect(fs.versions()).toHaveLength(2);
  });

  it('is not saved again when the newest version already holds these boards (contentHash)', async () => {
    const { fs, deps } = setup();
    fs.addVersion('old', deps.now() - 1000, contentHash(ownRaw()));
    await saveChange(deps, addApples());
    expect(fs.versions()).toEqual(['old']);
    expect(count(fs.own(), 'n1')).toBe(1);
  });

  it('is not saved again when the newest holds these boards saved by an older version of the app (only the version number differs)', async () => {
    const { fs, deps } = setup();
    fs.addVersion('old', deps.now() - 1000, contentHash(asVersion(ownRaw(), 3)));
    await saveChange(deps, addApples());
    expect(fs.versions()).toEqual(['old']);
  });

  it('a version the app saved recently still doesn’t stop the first one (the boards may have changed since)', async () => {
    const { fs, deps } = setup();
    fs.addVersion('old', deps.now() - 1000, 'other-hash');
    await saveChange(deps, addApples());
    expect(fs.versions()).toHaveLength(2);
  });

  it('if it can’t be saved, the change isn’t made', async () => {
    const { fs, deps } = setup();
    const real = fs.fetch;
    fs.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
      String(init?.body ?? '').includes('versionData') ? new Response('{"error":{"code":403,"status":"PERMISSION_DENIED"}}', { status: 403 }) : real(input, init)) as typeof fetch;
    deps.db = ownDb(async () => 'ID', 'me', fs.fetch);
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/safety version/);
    expect(count(fs.own(), 'n1')).toBe(0);
  });
});

describe('the put-back check', () => {
  it('reads again a few seconds after saving; a change still there is left alone', async () => {
    const { fs, deps, waited } = setup();
    const r = await saveChange(deps, addApples());
    expect(waited).toEqual([PUT_BACK_MS]);
    expect(boardCommits(fs)).toHaveLength(1);
    expect(r.text).not.toMatch(/put back/);
  });

  it('the app saving over the change: it is put back once, with the same ids, never twice', async () => {
    const { fs, deps, log } = setup();
    fs.hooks.afterCommit = (n) => {
      // The app, which hadn't seen the change, saves its own copy over it.
      if (n === 2) fs.setOwn(ownRaw().replace('"Home"', '"Home!"'));
    };
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/put it back/);
    expect(count(fs.own(), 'n1')).toBe(1);
    expect(readWorkspace(fs.own())!.ws.boards.home.name).toBe('Home!');
    expect(boardCommits(fs)).toHaveLength(2);
    expect(log.at(-1)).toMatch(/put back/i);
  });

  it('the owner changing the board so the change no longer applies (list deleted): said plainly, not put back', async () => {
    const { fs, deps } = setup();
    fs.hooks.afterCommit = (n) => {
      if (n === 2) {
        const ws = readWorkspace(fs.own())!.ws;
        const home = ws.boards.home;
        const { listGroceries: _gone, ...cards } = home.cards;
        const columns = { ...home.columns, colTodo: { ...home.columns.colTodo, cardIds: home.columns.colTodo.cardIds.filter((id) => id !== 'listGroceries') } };
        fs.setOwn(serializeWorkspace({ ...ws, boards: { ...ws.boards, home: { ...home, cards, columns } } }));
      }
    };
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/^Saved:[\s\S]*changed in BusyAnts since[\s\S]*No checklist called "Groceries"/);
    expect(r.text).not.toMatch(/saved over/);
    expect(boardCommits(fs)).toHaveLength(1);
  });

  it('reading back failing (offline) still says it was saved', async () => {
    const { fs, deps } = setup();
    const real = fs.fetch;
    let saved = false;
    fs.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (saved && (init?.method ?? 'GET') === 'GET') return new Response('{}', { status: 503 });
      const r = await real(input, init);
      if (String(init?.body ?? '').includes('documents/boards/me"')) saved = true;
      return r;
    }) as typeof fetch;
    deps.db = ownDb(async () => 'ID', 'me', fs.fetch);
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/^Saved:\n- Added "Apples"[\s\S]*couldn’t be checked/);
  });

  it('saved over again after putting it back: reported, not tried a third time', async () => {
    const { fs, deps } = setup();
    fs.hooks.afterCommit = (n) => {
      if (n >= 2) fs.setOwn(ownRaw());
    };
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/isn’t on the board now/);
    expect(boardCommits(fs)).toHaveLength(2);
    expect(findItem(groceries(fs.own()), 'n1')).toBeNull();
  });
});

describe('the connector deleting a board (job 376)', () => {
  it('puts it in Trash, with the card that opened it', async () => {
    const ws = readWorkspace(ownRaw())!.ws;
    const p = planDelete(ws, 'home', ['work'], new Set(), (x) => x);
    if ('error' in p) throw new Error(p.error);
    const { fs, deps } = setup();
    const r = await saveChange(deps, deleteThings('home', ['work'], new Set(), p.print, 'z'), { deleting: true });
    expect(r.isError).toBeFalsy();
    const after = readWorkspace(fs.own())!.ws;
    expect(after.boards.work).toBeUndefined();
    expect(after.trash?.work?.board.name).toBe(ws.boards.work.name);
    expect(after.trash?.work?.cards.map((c) => c.card.id)).toEqual(['cardWork']);
  });
});

describe('saving a delete (job 110)', () => {
  const deleteNote = () => {
    const ws = readWorkspace(ownRaw())!.ws;
    const p = planDelete(ws, 'home', ['noteCall'], new Set(), (x) => x);
    if ('error' in p) throw new Error(p.error);
    return deleteThings('home', ['noteCall'], new Set(), p.print, 'z');
  };

  it('always saves a backup version first, even right after another change (no 10 quiet minutes needed)', async () => {
    const { fs, deps, advance } = setup();
    await saveChange(deps, addApples('n1'));
    expect(fs.versions()).toHaveLength(1);
    advance(60_000);
    const r = await saveChange(deps, deleteNote(), { deleting: true });
    expect(r.isError).toBeFalsy();
    expect(r.text).toBe('Saved:\n- Deleted the note "Call the bank" (id: noteCall) on Home');
    expect(fs.versions()).toHaveLength(2);
    // The backup holds the boards just before the delete: the note, and the change before it.
    const backup = fs.versions().at(-1)!;
    expect(String(fs.field(`boards/me/versionData/${backup}`, 'data'))).toContain('"noteCall"');
    expect(String(fs.field(`boards/me/versionData/${backup}`, 'data'))).toContain('"n1"');
    expect(fs.own()).not.toContain('"noteCall"');
  });

  it('the app saving in between: the backup is saved again, so it holds the boards just before the delete', async () => {
    const { fs, deps } = setup();
    fs.hooks.beforeCommit = (n) => {
      if (n === 2) fs.setOwn(ownRaw().replace('"Work"', '"Work (renamed in the app)"'));
    };
    const r = await saveChange(deps, deleteNote(), { deleting: true });
    expect(r.isError).toBeFalsy();
    expect(fs.versions()).toHaveLength(2);
    const backup = fs.versions().at(-1)!;
    expect(String(fs.field(`boards/me/versionData/${backup}`, 'data'))).toContain('Work (renamed in the app)');
    expect(String(fs.field(`boards/me/versionData/${backup}`, 'data'))).toContain('"noteCall"');
    expect(fs.own()).not.toContain('"noteCall"');
  });

  it('the boards unreadable a moment later: saved, and it says it couldn’t be checked (not "back on the board")', async () => {
    const { fs, deps } = setup();
    fs.hooks.afterCommit = (n) => {
      if (n === 2) fs.setOwn('{"not": "boards"}');
    };
    const r = await saveChange(deps, deleteNote(), { deleting: true });
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/^Saved:\n- Deleted the note/);
    expect(r.text).toMatch(/couldn’t be checked/);
    expect(r.text).not.toMatch(/back on the board/);
  });

  it('if the backup can’t be saved, nothing is deleted', async () => {
    const { fs, deps } = setup();
    const real = fs.fetch;
    fs.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
      String(init?.body ?? '').includes('versionData') ? new Response('{"error":{"code":403,"status":"PERMISSION_DENIED"}}', { status: 403 }) : real(input, init)) as typeof fetch;
    deps.db = ownDb(async () => 'ID', 'me', fs.fetch);
    const r = await saveChange(deps, deleteNote(), { deleting: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/safety version/);
    expect(fs.own()).toContain('"noteCall"');
  });

  it('the app saving over a delete: reported, never deleted again', async () => {
    const { fs, deps, log } = setup();
    fs.hooks.afterCommit = (n) => {
      if (n === 2) fs.setOwn(ownRaw());
    };
    const r = await saveChange(deps, deleteNote(), { deleting: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/back on the board[\s\S]*not deleted again/);
    expect(boardCommits(fs)).toHaveLength(1);
    expect(fs.own()).toContain('"noteCall"');
    expect(log.at(-1)).toMatch(/not deleted again/);
  });

  it('the app saving only part of a delete back: says some of it may be back, never deleted again', async () => {
    const { fs, deps } = setup();
    const ws = readWorkspace(ownRaw())!.ws;
    const both = planDelete(ws, 'home', ['noteCall', 'noteIdea'], new Set(), (x) => x);
    if ('error' in both) throw new Error(both.error);
    const ideaOnly = planDelete(ws, 'home', ['noteIdea'], new Set(), (x) => x);
    if ('error' in ideaOnly) throw new Error(ideaOnly.error);
    fs.hooks.afterCommit = (n) => {
      if (n === 2) fs.setOwn(serializeWorkspace(ideaOnly.ws)); // the call note is back, the idea still gone
    };
    const r = await saveChange(deps, deleteThings('home', ['noteCall', 'noteIdea'], new Set(), both.print, 'z'), { deleting: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/some of it may be back on the board[\s\S]*not deleted again/);
    expect(boardCommits(fs)).toHaveLength(1);
    expect(fs.own()).toContain('"noteCall"');
  });
});

describe('guards (job 156)', () => {
  it('an account deleted between reading and saving is never brought back', async () => {
    const { fs, deps } = setup();
    fs.hooks.beforeCommit = (n) => {
      if (n === 2) fs.docs.delete('boards/me');
    };
    const r = await saveChange(deps, addItems('home', 'Groceries', [{ text: 'Apples' }], ['n1']));
    expect(fs.own()).toBeNull();
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/nothing is saved online yet/);
  });

  it('the put-back can be refused too: said plainly, and logged', async () => {
    const { fs, deps, log } = setup();
    fs.hooks.afterCommit = (n) => {
      if (n === 2) fs.setOwn(ownRaw().replace('"Home"', '"Home!"'));
    };
    let k = 0;
    fs.hooks.beforeCommit = (n) => {
      if (n >= 3) fs.setOwn(ownRaw().replace('"Home"', `"Home ${++k}"`));
    };
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Saved:[\s\S]*couldn’t be put back: Nothing was changed: the boards kept changing/);
    expect(log.at(-1)).toMatch(/couldn’t put back/);
  });

  it('the safety version is written the way firestore.rules allow (keys, number type, never over an existing one)', async () => {
    const { fs, deps } = setup();
    await saveChange(deps, addApples());
    const commit = fs.calls.find((c) => c.path === ':commit')!;
    const writes = (commit.body as { writes: { update: { name: string; fields: Record<string, { integerValue?: string }> }; currentDocument: unknown }[] }).writes;
    const of = (dir: string) => writes.find((w) => w.update.name.includes(`/${dir}/`))!;
    const keys = Object.keys(of('versions').update.fields);
    expect(keys.every((k) => ['savedAt', 'cards', 'columns', 'boards', 'hash', 'kind'].includes(k))).toBe(true);
    expect(of('versions').update.fields.savedAt.integerValue).toMatch(/^\d+$/);
    expect(Object.keys(of('versionData').update.fields)).toEqual(['data']);
    for (const w of writes) expect(w.currentDocument).toEqual({ exists: false });
  });

  it('the 900,000 limit agrees in the connector, the app and firestore.rules', () => {
    expect(MAX_SAVE).toBe(ONLINE_LIMIT);
    expect(readFileSync('firestore.rules', 'utf8')).toContain(`text.size() <= ${MAX_SAVE}`);
  });

  it('keeps Trash untouched when saving a change', async () => {
    const base = readWorkspace(ownRaw())!.ws;
    const trashed = {
      ...base,
      trash: {
        old: { board: { ...homeBoard(), name: 'Old board' }, deletedAt: Date.now() - 86_400_000, cards: [] },
      },
    };
    const { fs, deps } = setup(serializeWorkspace(trashed));
    const r = await saveChange(deps, addApples());
    expect(r.isError).toBeFalsy();
    const after = readWorkspace(fs.own())!.ws;
    expect(after.trash?.old?.board.name).toBe('Old board');
    expect(groceries(fs.own()).at(-1)!.text).toBe('Apples');
  });
});
