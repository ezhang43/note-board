import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_GAP_MS, BACKUP_PAUSED } from '../model/folderBackup';
import { readWorkspace } from '../model/workspace';
import { collab } from '../sync/collabSession';
import { createFolderBackup, type BackupRecord } from './folderBackup';
import { createStore, type Store } from './store';

// Automatic backup to a folder (owner request, 2027-01-02). The folder, the browser's permission and
// the record the browser keeps are stand-ins; e2e/folder-backup.spec.ts uses real ones.

const error = (name: string) => Object.assign(new Error(name), { name });

/** A folder on the computer: its files, what the browser answers about permission, and a failure to throw. */
function fakeFolder(name = 'Backups', files: Record<string, string> = {}) {
  const f = {
    name,
    files,
    permission: 'granted' as PermissionState,
    answer: 'granted' as PermissionState,
    fail: null as string | null,
    writes: 0,
    queryPermission: async () => f.permission,
    requestPermission: async () => (f.permission = f.answer),
    async getFileHandle(file: string, opts?: { create?: boolean }) {
      if (f.fail === 'NotFoundError') throw error(f.fail);
      if (!(file in files)) {
        if (!opts?.create) throw error('NotFoundError');
        files[file] = '';
      }
      return {
        getFile: async () => ({ size: files[file].length }),
        async createWritable() {
          if (f.fail) throw error(f.fail);
          let text = '';
          return {
            write: async (t: string) => void (text += t),
            close: async () => {
              f.writes++;
              files[file] = text;
            },
          };
        },
      };
    },
  };
  return f;
}
type FakeFolder = ReturnType<typeof fakeFolder>;
const asFolder = (f: FakeFolder) => f as unknown as BackupRecord['folder'];

let kept: Map<string, BackupRecord>;
let who: string;
let picked: FakeFolder | Error;
let store: Store;
/** How many more reads of, and writes to, the browser's database fail. */
let badReads = 0;
let badPuts = 0;
/** Every open tab's backup, told when one of them changes the folder. */
let tabs: ReturnType<typeof createFolderBackup>[] = [];

const backupWith = () => {
  let last: Promise<unknown> = Promise.resolve();
  const made = createFolderBackup({
    records: {
      get: async (k) => {
        if (badReads-- > 0) throw error('UnknownError');
        return kept.get(k);
      },
      put: async (k, r) => {
        if (badPuts-- > 0) throw error('QuotaExceededError');
        kept.set(k, r);
      },
      remove: async (k) => void kept.delete(k),
    },
    who: () => who,
    pick: async () => {
      if (picked instanceof Error) throw picked;
      return asFolder(picked);
    },
    oneAtATime: (run) => (last = last.then(run, run)) as ReturnType<typeof run>,
    tellTabs: () => tabs.forEach((tab) => tab !== made && void tab.told()),
  });
  tabs.push(made);
  return made;
};
let backup: ReturnType<typeof backupWith>;

const TODAY = 'BusyAnts - Automatic backup - 2027-01-02.json';
const names = (f: FakeFolder) => Object.keys(f.files).sort();
const boardIn = (f: FakeFolder, file = TODAY) => Object.values(readWorkspace(f.files[file])!.ws.boards)[0];
const settle = () => vi.advanceTimersByTimeAsync(0);
const aMinute = () => vi.advanceTimersByTimeAsync(BACKUP_GAP_MS);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 2, 10) });
  kept = new Map();
  who = 'me';
  badReads = badPuts = 0;
  tabs = [];
  store = createStore(null);
  backup = backupWith();
  collab.setNotice(null);
});
afterEach(() => vi.useRealTimers());

/** Starts on this page with `folder` picked. */
async function on(folder = fakeFolder()) {
  picked = folder;
  backup.start(store);
  await settle();
  await backup.choose();
  return folder;
}

describe('automatic backup to a folder', () => {
  it('is off until a folder is picked, and saves nothing', async () => {
    backup.start(store);
    store.renameBoard('Changed');
    await aMinute();
    expect(backup.get()).toMatchObject({ folder: null, status: 'off' });
    expect(kept.size).toBe(0);
  });

  it('saves every board at once when a folder is picked, in a file Restore from backup can read', async () => {
    store.renameBoard('Home');
    const folder = await on();
    expect(names(folder)).toEqual([TODAY]);
    expect(store.isBackup(folder.files[TODAY])).toBe(true);
    expect(boardIn(folder).name).toBe('Home');
    expect(backup.get()).toMatchObject({ folder: 'Backups', status: 'ok', at: Date.now() });
  });

  it('closing the folder window changes nothing', async () => {
    const folder = await on();
    picked = error('AbortError');
    await backup.choose();
    expect(backup.get()).toMatchObject({ folder: 'Backups', status: 'ok' });
    expect(folder.writes).toBe(1);
  });

  it('a minute after a change, the day’s file holds it; typing on doesn’t put it off', async () => {
    const folder = await on();
    store.renameBoard('One');
    await vi.advanceTimersByTimeAsync(BACKUP_GAP_MS - 1000);
    store.renameBoard('Two');
    expect(folder.writes).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(folder.writes).toBe(2);
    expect(names(folder)).toEqual([TODAY]);
    expect(boardIn(folder).name).toBe('Two');
  });

  it('a change is saved at once when the page is hidden, and not again a minute later', async () => {
    const folder = await on();
    store.renameBoard('Leaving');
    backup.flush();
    await settle();
    expect(boardIn(folder).name).toBe('Leaving');
    await aMinute();
    expect(folder.writes).toBe(2);
  });

  it('panning, selecting or opening a menu isn’t a change', async () => {
    const folder = await on();
    store.openBrainDump();
    await aMinute();
    backup.flush();
    await settle();
    expect(folder.writes).toBe(1);
  });

  it('starts a new file the next day and leaves the earlier one alone', async () => {
    const folder = await on();
    vi.setSystemTime(new Date(2027, 0, 3, 9));
    store.renameBoard('Next day');
    await aMinute();
    expect(names(folder)).toEqual([TODAY, 'BusyAnts - Automatic backup - 2027-01-03.json']);
    expect(boardIn(folder).name).not.toBe('Next day');
  });

  it('never writes over a file it didn’t make (another computer or account using the same folder)', async () => {
    const folder = await on(fakeFolder('Shared', { [TODAY]: 'theirs' }));
    expect(folder.files[TODAY]).toBe('theirs');
    const mine = 'BusyAnts - Automatic backup - 2027-01-02 (2).json';
    expect(names(folder)).toEqual([mine, TODAY].sort());
    store.renameBoard('Again');
    await aMinute();
    expect(names(folder)).toHaveLength(2);
    expect(boardIn(folder, mine).name).toBe('Again');
  });

  it('after a reload it goes on in the same file, and writes only if the boards changed', async () => {
    const folder = await on();
    backup.stop();
    backup = backupWith();
    backup.start(store);
    await aMinute();
    expect(backup.get()).toMatchObject({ folder: 'Backups', status: 'ok' });
    expect(folder.writes).toBe(1);
    backup.stop();
    store.renameBoard('Changed while it wasn’t running');
    backup = backupWith();
    backup.start(store);
    await aMinute();
    expect(names(folder)).toEqual([TODAY]);
    expect(boardIn(folder).name).toBe('Changed while it wasn’t running');
  });

  it('a page that opened on a fresh board because the saved one was damaged starts a new file, so the good one stays', async () => {
    store.renameBoard('Good');
    const folder = await on();
    backup.stop();
    const storage = new Map([['note-board:v1', '{damaged']]);
    const fresh = createStore({ getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v) });
    expect(fresh.startNote).not.toBeNull();
    backup = backupWith();
    backup.start(fresh);
    await aMinute();
    expect(boardIn(folder).name).toBe('Good');
    expect(names(folder)).toHaveLength(2);
  });

  it('… also when the page is opened again before anything could be saved (code review, 2027-01-02)', async () => {
    store.renameBoard('Good');
    const folder = await on();
    backup.stop();
    folder.permission = 'prompt';
    const storage = new Map([['note-board:v1', '{damaged']]);
    const device = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) };
    backup = backupWith();
    backup.start(createStore(device)); // paused: nothing is written
    await aMinute();
    backup.stop();
    storage.delete('note-board:v1'); // opened again, this time with nothing wrong
    const again = createStore(device);
    expect(again.startNote).toBeNull();
    backup = backupWith();
    backup.start(again);
    await settle();
    await backup.allow();
    expect(boardIn(folder).name).toBe('Good');
    expect(names(folder)).toHaveLength(2);
  });

  describe('when the browser wants an OK again', () => {
    async function reopened() {
      const folder = await on();
      backup.stop();
      folder.permission = 'prompt';
      backup = backupWith();
      backup.start(store);
      await settle();
      return folder;
    }

    it('says it is paused, and saves nothing meanwhile', async () => {
      const folder = await reopened();
      expect(backup.get().status).toBe('paused');
      expect(collab.notice()).toBe(BACKUP_PAUSED);
      store.renameBoard('Waiting');
      await aMinute();
      expect(folder.writes).toBe(1);
    });

    it('says so once: closing the note keeps it closed', async () => {
      await reopened();
      collab.setNotice(null);
      store.renameBoard('Waiting');
      await aMinute();
      expect(collab.notice()).toBeNull();
    });

    it('never covers another note, and says so once that one is closed', async () => {
      collab.setNotice('Something else');
      await reopened();
      expect(collab.notice()).toBe('Something else');
      collab.setNotice(null);
      store.renameBoard('Waiting');
      await aMinute();
      expect(collab.notice()).toBe(BACKUP_PAUSED);
    });

    it('Allow saves what changed and takes the note away', async () => {
      const folder = await reopened();
      store.renameBoard('Allowed');
      await backup.allow();
      expect(backup.get().status).toBe('ok');
      expect(boardIn(folder).name).toBe('Allowed');
      expect(collab.notice()).toBeNull();
    });

    it('stays paused when the person says no', async () => {
      const folder = await reopened();
      folder.answer = 'denied';
      await backup.allow();
      expect(backup.get().status).toBe('paused');
      expect(folder.writes).toBe(1);
    });
  });

  describe('when saving fails', () => {
    it('says so at once when the folder is gone, and carries on in a folder picked again', async () => {
      const folder = await on();
      folder.fail = 'NotFoundError';
      store.renameBoard('Lost?');
      await aMinute();
      expect(backup.get()).toMatchObject({ status: 'failed', why: expect.stringContaining('can’t be found') });
      expect(collab.notice()).toContain('can’t be found');
      picked = fakeFolder('New');
      await backup.choose();
      expect(backup.get()).toMatchObject({ folder: 'New', status: 'ok' });
      expect(boardIn(picked as FakeFolder).name).toBe('Lost?');
      expect(collab.notice()).toBeNull();
    });

    it('tries a busy file again a minute later, and only speaks up if that fails too', async () => {
      const folder = await on();
      folder.fail = 'NoModificationAllowedError';
      store.renameBoard('Busy');
      await aMinute();
      expect(collab.notice()).toBeNull();
      await aMinute();
      expect(collab.notice()).toContain('couldn’t save in “Backups”');
      folder.fail = null;
      await aMinute();
      expect(backup.get().status).toBe('ok');
      expect(names(folder)).toEqual([TODAY]);
      expect(boardIn(folder).name).toBe('Busy');
      expect(collab.notice()).toBeNull();
    });
  });

  it('a failed Back up now stays failed until something is really written (code review, 2027-01-02)', async () => {
    const folder = await on();
    folder.fail = 'NotFoundError';
    await backup.backUpNow();
    expect(backup.get().status).toBe('failed');
    await aMinute();
    expect(backup.get().status).toBe('failed');
    folder.fail = null;
    await aMinute();
    expect(backup.get().status).toBe('ok');
    expect(folder.writes).toBe(2);
  });

  it('a new day’s file that couldn’t be filled is written after the page is opened again', async () => {
    const folder = await on();
    vi.setSystemTime(new Date(2027, 0, 3, 9));
    folder.fail = 'QuotaExceededError';
    await backup.backUpNow(); // the file is made, but stays empty
    backup.stop();
    folder.fail = null;
    backup = backupWith();
    backup.start(store);
    await aMinute();
    const next = 'BusyAnts - Automatic backup - 2027-01-03.json';
    expect(names(folder)).toEqual([TODAY, next]);
    expect(boardIn(folder, next).name).toBe(store.getState().board.name);
  });

  it('a browser database that can’t be read for a moment doesn’t turn it off (code review, 2027-01-02)', async () => {
    const folder = await on();
    badReads = 1;
    store.renameBoard('During');
    await aMinute();
    expect(backup.get()).toMatchObject({ folder: 'Backups', status: 'failed' });
    await aMinute();
    expect(backup.get().status).toBe('ok');
    expect(boardIn(folder).name).toBe('During');
    // As the page opens, too.
    backup.stop();
    backup = backupWith();
    badReads = 1;
    backup.start(store);
    await settle();
    await aMinute();
    expect(backup.get()).toMatchObject({ folder: 'Backups', status: 'ok' });
  });

  it('a tab already open joins in when a folder is picked in another, and stops when that one turns it off (code review, 2027-01-02)', async () => {
    const other = backupWith();
    other.start(store);
    await settle();
    expect(other.get().status).toBe('off');
    const folder = await on();
    backup.stop(); // that tab is closed
    await settle();
    expect(other.get()).toMatchObject({ folder: 'Backups', status: 'ok' });
    await aMinute();
    expect(folder.writes).toBe(1); // what it shows may be older than what was just saved
    store.renameBoard('In the other tab');
    await aMinute();
    expect(boardIn(folder).name).toBe('In the other tab');
    backup = backupWith();
    backup.start(store);
    await settle();
    await backup.turnOff();
    await settle();
    expect(other.get().status).toBe('off');
  });

  it('a change waiting to be saved isn’t dropped when another tab changes something', async () => {
    const folder = await on();
    store.renameBoard('Waiting');
    await backup.told();
    await aMinute();
    expect(boardIn(folder).name).toBe('Waiting');
  });

  describe('from the second code review (2027-01-02)', () => {
    /** Two tabs on the same folder, each with boards of its own, both waiting for the browser's OK. */
    async function twoPaused() {
      const folder = await on();
      backup.stop();
      folder.permission = 'prompt';
      const otherStore = createStore(null);
      tabs = [];
      backup = backupWith();
      const other = backupWith();
      backup.start(store);
      other.start(otherStore);
      await settle();
      return { folder, other, otherStore };
    }

    it('an edit made while paused is saved once Allow is pressed in another tab', async () => {
      const { folder, other, otherStore } = await twoPaused();
      otherStore.renameBoard('Edited in the other tab');
      await aMinute(); // tried, still paused
      await backup.allow();
      await settle();
      expect(boardIn(folder).name).not.toBe('Edited in the other tab');
      expect(other.get().status).toBe('ok');
      await aMinute();
      expect(boardIn(folder).name).toBe('Edited in the other tab');
    });

    it('so is one whose save the browser stopped half way', async () => {
      const folder = await on();
      store.renameBoard('Stopped half way');
      folder.fail = 'NotAllowedError';
      await aMinute();
      expect(backup.get().status).toBe('paused');
      folder.fail = null;
      await backup.told(); // the browser's OK, in another tab
      await aMinute();
      expect(boardIn(folder).name).toBe('Stopped half way');
    });

    it('only ever takes its own note away', async () => {
      await twoPaused();
      backup.stop();
      expect(collab.notice()).toBeNull();
      collab.setNotice('Preparing…');
      backup.start(store);
      backup.stop();
      expect(collab.notice()).toBe('Preparing…');
    });

    it('turning it off in one tab takes the paused note away in the others', async () => {
      const { folder } = await twoPaused(); // `backup` put the note up
      expect(collab.notice()).toBe(BACKUP_PAUSED);
      kept.clear(); // turned off in the other tab
      await backup.told();
      expect(backup.get().status).toBe('off');
      expect(collab.notice()).toBeNull();
      await aMinute();
      expect(folder.writes).toBe(1);
    });

    it('a note that another one replaced, not the person, comes back at the next try', async () => {
      const folder = await on();
      backup.stop();
      folder.permission = 'prompt';
      backup.start(store);
      await settle();
      expect(collab.notice()).toBe(BACKUP_PAUSED);
      collab.setNotice('Preparing…');
      collab.setNotice(null);
      store.renameBoard('Changed');
      await aMinute();
      expect(collab.notice()).toBe(BACKUP_PAUSED);
      collab.setNotice(null); // closed by the person: not again, whatever else is said
      collab.setNotice('Preparing…');
      collab.setNotice(null);
      store.renameBoard('Changed again');
      await aMinute();
      expect(collab.notice()).toBeNull();
    });

    it('a new day’s file is used again when its name couldn’t be kept, not one more empty file a minute', async () => {
      const folder = await on();
      vi.setSystemTime(new Date(2027, 0, 3, 9));
      store.renameBoard('Full disk');
      badPuts = 3;
      for (let i = 0; i < 5; i++) await aMinute();
      const next = 'BusyAnts - Automatic backup - 2027-01-03.json';
      expect(names(folder)).toEqual([TODAY, next]);
      expect(boardIn(folder, next).name).toBe('Full disk');
      expect(backup.get().status).toBe('ok');
    });

    it('a tab whose changes are all saved doesn’t save over a newer one when told', async () => {
      const folder = await on();
      const otherStore = createStore(null);
      const other = backupWith();
      other.start(otherStore);
      await settle();
      store.renameBoard('First');
      await aMinute();
      otherStore.renameBoard('Second');
      await aMinute();
      await backup.told();
      await aMinute();
      expect(boardIn(folder).name).toBe('Second');
    });

    it('a file name kept for a retry never fills someone else’s file in another folder', async () => {
      const first = await on(fakeFolder('First'));
      vi.setSystemTime(new Date(2027, 0, 3, 9));
      const next = 'BusyAnts - Automatic backup - 2027-01-03.json';
      store.renameBoard('Changed');
      badPuts = 1;
      await aMinute(); // the file is made, its name couldn't be kept
      expect(first.files[next]).toBe('');
      const second = fakeFolder('Second', { [next]: 'someone else’s' });
      kept.set('me', { folder: asFolder(second), file: null, hash: null, at: null }); // picked in another tab
      await aMinute();
      expect(second.files[next]).toBe('someone else’s');
      expect(names(second)).toHaveLength(2);
    });

    it('… and only while the file is still empty', async () => {
      const folder = await on();
      vi.setSystemTime(new Date(2027, 0, 3, 9));
      const next = 'BusyAnts - Automatic backup - 2027-01-03.json';
      store.renameBoard('Changed');
      badPuts = 1;
      await aMinute();
      folder.files[next] = 'someone else’s'; // the empty one was deleted, and another computer made its own
      await aMinute();
      expect(folder.files[next]).toBe('someone else’s');
      expect(names(folder)).toHaveLength(3);
    });

    it('an empty board in a damaged tab never gets the day’s file back from a tab that made it', async () => {
      const folder = await on();
      store.renameBoard('The good copy');
      await aMinute();
      kept.set('me', { ...kept.get('me')!, file: null, hash: null }); // what the damaged tab notes as it opens
      store.renameBoard('The next edit');
      await aMinute();
      expect(boardIn(folder).name).toBe('The good copy');
      expect(names(folder)).toHaveLength(2);
    });
  });

  it('Back up now writes even when nothing changed (the file may have been deleted)', async () => {
    const folder = await on();
    delete folder.files[TODAY];
    await backup.backUpNow();
    expect(names(folder)).toEqual([TODAY]);
  });

  it('Turn off forgets the folder and leaves its files', async () => {
    const folder = await on();
    await backup.turnOff();
    store.renameBoard('After');
    await aMinute();
    expect(backup.get()).toMatchObject({ folder: null, status: 'off' });
    expect(kept.size).toBe(0);
    expect(folder.writes).toBe(1);
  });

  describe('several accounts on one computer', () => {
    it('another account’s boards never go into this one’s folder', async () => {
      const folder = await on();
      store.renameBoard('Mine');
      who = 'someone else'; // signed in before this page's board closed
      store.renameBoard('Theirs');
      await aMinute();
      backup.flush();
      await settle();
      expect(folder.writes).toBe(1);
      backup.stop();
      backup.start(store);
      await aMinute();
      expect(backup.get().status).toBe('off');
      expect(folder.writes).toBe(1);
    });

    it('each keeps its own folder', async () => {
      await on(fakeFolder('A'));
      backup.stop();
      who = 'b';
      await on(fakeFolder('B'));
      backup.stop();
      who = 'me';
      backup.start(store);
      await settle();
      expect(backup.get().folder).toBe('A');
    });
  });

  it('deleting the account forgets the folder first, so the emptied board never goes over the day’s file', async () => {
    store.renameBoard('Precious');
    const folder = await on();
    await backup.forget();
    store.renameBoard('');
    backup.flush();
    await aMinute();
    expect(kept.size).toBe(0);
    expect(boardIn(folder).name).toBe('Precious');
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 8, 10])('deleting the account while a save is under way (%i steps in): the emptied board isn’t what gets saved', async (steps) => {
    store.renameBoard('Precious');
    const folder = await on();
    store.renameBoard('Still precious');
    backup.flush(); // reads the record and asks the browser about the folder first
    for (let i = 0; i < steps; i++) await Promise.resolve();
    const forgotten = backup.forget();
    store.renameBoard('Emptied');
    await forgotten;
    await settle();
    expect(boardIn(folder).name).toMatch(/precious/i);
    expect(kept.size).toBe(0);
  });

  it('a file being written when the page stops or turns off doesn’t bring the folder back', async () => {
    await on();
    store.renameBoard('Late');
    backup.flush();
    await backup.turnOff();
    await settle();
    expect(kept.size).toBe(0);
    expect(backup.get().status).toBe('off');
  });
});
