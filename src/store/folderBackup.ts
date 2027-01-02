import { useSyncExternalStore } from 'react';
import { BACKUP_GAP_MS, BACKUP_PAUSED, backupError, folderFileName, isFileOf } from '../model/folderBackup';
import { trying } from '../model/trialKey';
import { contentHash } from '../model/versions';
import { serializeWorkspace } from '../model/workspace';
import { onAccountDeleted } from '../sync/account';
import { collab } from '../sync/collabSession';
import { demoUser } from '../sync/demo';
import { flushWhenHidden } from '../sync/pageHide';
import type { Store } from './store';

// Automatic backup to a folder (owner request, 2027-01-02). While BusyAnts is open, every board is saved
// in a folder the person picked on their computer: one file a day, written over as the day goes on, the
// earlier days left alone. It only ever reads the boards (the same text as Download backup) and never deletes
// a file, nor writes over one it didn't make. Chrome and Edge on a computer only: Firefox and Safari don't let a
// page write to a folder.

/** Folder access in Chrome and Edge, which TypeScript's own browser types don't have yet. */
type Folder = FileSystemDirectoryHandle & Record<'queryPermission' | 'requestPermission', (opts: { mode: 'readwrite' }) => Promise<PermissionState>>;
type PickFolder = (opts: { id: string; mode: 'readwrite'; startIn: 'documents' }) => Promise<Folder>;
const WRITE = { mode: 'readwrite' } as const;

/** What the browser keeps for one person on this device. */
export interface BackupRecord {
  folder: Folder;
  /** The file written last, and a fingerprint of the boards in it; null before the first. */
  file: string | null;
  hash: string | null;
  at: number | null;
}

interface Deps {
  records: { get(who: string): Promise<BackupRecord | undefined>; put(who: string, record: BackupRecord): Promise<unknown>; remove(who: string): Promise<unknown> };
  /** Whose boards this page holds. */
  who(): string;
  /** Opens the browser's folder window. */
  pick(): Promise<Folder>;
  /** Runs one at a time over every open tab, so two never write the same file at once. */
  oneAtATime<T>(run: () => Promise<T>): Promise<T>;
  /** Tells the other open tabs that the folder, or whether it may be saved in, changed (they call `told`). */
  tellTabs(): void;
}

export interface FolderBackupState {
  /** The picked folder's name, or null when automatic backup is off. */
  folder: string | null;
  /** paused: the browser wants the person's OK again. */
  status: 'off' | 'ok' | 'paused' | 'failed';
  /** When the boards were last saved there. */
  at: number | null;
  /** What went wrong (failed). */
  why: string;
}
const OFF: FolderBackupState = { folder: null, status: 'off', at: null, why: '' };
/**
 * look: as the page opens, whether the folder can be saved in (then what changed since the last backup is saved a minute
 * later); told: the same, after another tab changed something (what this tab shows may be older, so its next change is the
 * first it saves); changed: save unless the folder holds these boards already; always: even then.
 */
type Kind = 'look' | 'told' | 'changed' | 'always';
const errorName = (e: unknown) => (e as { name?: string } | null)?.name ?? '';

export function createFolderBackup(deps: Deps) {
  let state = OFF;
  let panelOpen = false;
  const listeners = new Set<() => void>();
  /**
   * The page's store while it is backed up. `newFile`: the day's file so far mustn't be written over (see start), which
   * isn't noted in the record yet. `made`: the file made last, in case its name couldn't be noted.
   * `unsaved`: changed since the last save.
   */
  let running: { store: Store; who: string; newFile: boolean; made: string | null; unsaved: boolean; unsubscribe: () => void } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** What the timer will do. */
  let next: Kind = 'changed';
  let failures = 0;
  /** The note put up last, so one that was closed doesn't come back; and whether it is still up. */
  let told: string | null = null;
  let up = false;

  const changed = () => listeners.forEach((l) => l());
  const update = (next: FolderBackupState) => {
    state = next;
    changed();
  };
  /** Says something in the notice banner, once, and never over another note (then the next try says it). */
  const tell = (note: string) => {
    if (told === note || panelOpen || collab.notice()) return;
    told = note;
    collab.setNotice(note);
    up = true;
  };
  const untell = () => {
    const mine = up;
    told = null;
    up = false;
    if (mine) collab.setNotice(null);
  };
  /** The banner changed: a note that made way for another one wasn't closed, so the next try says it again. */
  const bannerChanged = () => {
    if (!up || collab.notice() === told) return;
    up = false;
    if (collab.notice() !== null) told = null;
  };
  const unschedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = (kind: Kind = 'changed') => {
    if (!timer || kind === 'always') next = kind;
    timer ??= setTimeout(() => void save(next), BACKUP_GAP_MS);
  };
  /** Whether `mine` is still the page's store and holds the boards of the person it was started for. */
  const current = (mine: typeof running) => mine !== null && running === mine && deps.who() === mine.who;

  function off() {
    unschedule();
    failures = 0;
    update(OFF);
    untell();
  }

  function paused(record: BackupRecord) {
    update({ folder: record.folder.name, status: 'paused', at: record.at, why: '' });
    tell(BACKUP_PAUSED);
  }

  function failed(e: unknown, folder: string, at: number | null) {
    const why = backupError(errorName(e), folder);
    console.warn('Automatic backup', e);
    update({ folder, status: 'failed', at, why });
    // A file another app has open for a moment (a cloud drive, a virus check) is tried again before saying anything.
    if (++failures > 1 || errorName(e) === 'NotFoundError') tell(`Automatic backup isn’t working. ${why} See ⋯ › File › Automatic backup.`);
    schedule('always'); // still owed, even if the boards go back to what the last good file holds
  }

  /** The first name of `day` that no file in `folder` has. */
  async function freeName(folder: Folder, day: Date) {
    for (let n = 1; ; n++) {
      const name = folderFileName(day, n);
      try {
        await folder.getFileHandle(name);
      } catch (e) {
        if (errorName(e) === 'NotFoundError') return name;
        if (errorName(e) !== 'TypeMismatchError') throw e; // that one is a folder with the name: taken too
      }
    }
  }

  /** The file `made` here, if it is `day`'s and can be filled after all: still empty, so nothing in it can be lost. */
  async function unfilled(made: string | null, folder: Folder, day: Date) {
    if (!made || !isFileOf(made, day)) return null;
    const size = await folder.getFileHandle(made).then(async (handle) => (await handle.getFile()).size, () => null);
    return size === 0 ? made : null;
  }

  /** Saves every board in the folder, or only looks at it (see Kind). */
  async function save(kind: Kind): Promise<void> {
    if (kind !== 'told') unschedule(); // a change of this tab's own still waiting is saved after all
    const mine = running;
    if (!mine) return;
    await deps.oneAtATime(async () => {
      let record: BackupRecord | undefined;
      try {
        // Read again each time: another tab may have saved, or turned it off.
        record = await deps.records.get(mine.who);
        if (!current(mine)) return;
        if (!record) return off();
        const { folder } = record;
        if (mine.newFile) {
          // Kept in the record, not only on this page: it may be opened again before anything is saved.
          record = { ...record, file: null, hash: null };
          await deps.records.put(mine.who, record);
          mine.newFile = false;
        }
        const allowed = (await folder.queryPermission(WRITE)) === 'granted';
        if (!current(mine)) return;
        if (!allowed) return paused(record);
        let { at } = record;
        if (kind === 'look' || (kind === 'told' && mine.unsaved)) schedule();
        else if (kind !== 'told') {
          const data = serializeWorkspace(mine.store.workspace());
          const hash = contentHash(data);
          mine.unsaved = false;
          if (kind === 'always' || hash !== record.hash) at = await write(mine, record, data, hash);
          failures = 0;
        }
        if (!current(mine)) return;
        update({ folder: folder.name, status: 'ok', at, why: '' });
        untell();
      } catch (e) {
        if (!current(mine)) return;
        mine.unsaved = true;
        if (record && errorName(e) === 'NotAllowedError') paused(record);
        else if (record || state.folder !== null) failed(e, record?.folder.name ?? state.folder!, record?.at ?? state.at);
        else {
          // Not known yet whether there is a folder: looked at again in a minute.
          console.warn('Automatic backup', e);
          schedule('look');
        }
      }
    });
  }

  /** Writes `data` into the day's file and notes it; returns when. */
  async function write(mine: NonNullable<typeof running>, record: BackupRecord, data: string, hash: string) {
    const { folder } = record;
    const day = new Date();
    const goOn = record.file !== null && isFileOf(record.file, day);
    const file = goOn ? record.file! : ((await unfilled(mine.made, folder, day)) ?? (await freeName(folder, day)));
    const handle = await folder.getFileHandle(file, { create: true });
    // Noted before it is filled, so a save that fails is tried again in the same file.
    if (!goOn) {
      mine.made = file;
      await deps.records.put(mine.who, { ...record, file, hash: null });
    }
    // The browser writes beside the file and swaps it in on close, so a save cut short leaves the earlier one whole.
    const out = await handle.createWritable();
    await out.write(data);
    await out.close();
    const at = day.getTime();
    await deps.records.put(mine.who, { folder, file, hash, at });
    return at;
  }

  function stop() {
    running?.unsubscribe();
    running = null;
    panelOpen = false;
    off();
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    isOpen: () => panelOpen,
    open() {
      panelOpen = true;
      changed();
    },
    close() {
      panelOpen = false;
      changed();
    },
    /** Starts for the person whose boards `store` holds now. */
    start(store: Store) {
      stop();
      let last = store.workspace();
      const unwatchStore = store.subscribe(() => {
        const ws = store.workspace();
        if (ws === last) return;
        last = ws;
        if (state.status === 'off') return;
        mine.unsaved = true;
        schedule();
      });
      const unwatchBanner = collab.subscribe(bannerChanged);
      const unsubscribe = () => (unwatchStore(), unwatchBanner());
      // The save on this device couldn't be read, so the page may be on a fresh, empty board (job #160):
      // today's file may be the best copy left, and isn't written over.
      const mine = { store, who: deps.who(), newFile: store.startNote !== null, made: null, unsaved: false, unsubscribe };
      running = mine;
      void save('look');
    },
    stop,
    /** Saves a change still waiting, now (the page is being hidden or closed). */
    flush() {
      if (timer) void save(next);
    },
    /** Another tab picked a folder, turned it off or got the browser's OK. */
    told: () => save('told'),
    backUpNow: () => save('always'),
    /** Picks a folder (must be called from a click) and saves there straight away. Rejects if the folder window couldn't be used. */
    async choose() {
      const mine = running;
      let folder: Folder;
      try {
        folder = await deps.pick();
        if ((await folder.requestPermission(WRITE)) !== 'granted') return;
      } catch (e) {
        if (errorName(e) === 'AbortError') return; // the window was closed
        throw e;
      }
      if (!mine || !current(mine)) return;
      try {
        await deps.oneAtATime(() => deps.records.put(mine.who, { folder, file: null, hash: null, at: null }));
      } catch (e) {
        return failed(e, folder.name, null);
      }
      failures = 0;
      await save('always');
      deps.tellTabs();
    },
    /** Asks the browser to let BusyAnts save in the folder again (must be called from a click). */
    async allow() {
      const mine = running;
      const record = mine && (await deps.records.get(mine.who).catch(() => undefined));
      if (!record) return;
      const answer = await record.folder.requestPermission(WRITE).catch(() => 'denied');
      if (answer !== 'granted' || !current(mine)) return;
      await save('always');
      deps.tellTabs();
    },
    /** Forgets the folder. The files in it stay. */
    async turnOff() {
      const mine = running;
      if (!mine) return;
      unschedule();
      await deps.oneAtATime(() => deps.records.remove(mine.who));
      deps.tellTabs();
      if (current(mine)) off();
    },
    /** The person's account was deleted: stops at once (the board is emptied next) and forgets their folder. */
    async forget() {
      const who = running?.who ?? deps.who();
      stop();
      await deps.oneAtATime(() => deps.records.remove(who));
      deps.tellTabs();
    },
  };
}

/** Runs `use` on the browser's small database of picked folders (only it can keep a folder; localStorage holds text). */
function onRecords<T>(mode: IDBTransactionMode, use: (folders: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('note-board:folder-backup', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('folders');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction('folders', mode);
      const asked = use(tx.objectStore('folders'));
      tx.oncomplete = () => resolve(asked.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
      db.close(); // once the transaction is done
    };
  });
}

/** Whether this browser can keep a folder backed up: Chrome, Edge and the like, on a computer. */
export const canBackUpToFolder = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window && !/Android/i.test(navigator.userAgent);

const tabs = canBackUpToFolder() ? new BroadcastChannel('note-board:folder-backup') : null;

export const folderBackup = createFolderBackup({
  records: {
    get: (who) => onRecords<BackupRecord | undefined>('readonly', (f) => f.get(who)),
    put: (who, record) => onRecords('readwrite', (f) => f.put(record, who)),
    remove: (who) => onRecords('readwrite', (f) => f.delete(who)),
  },
  // A board being tried has its own folder: sharing the browser-only board's, it would write over that board's file.
  who: () => collab.me()?.uid ?? demoUser()?.uid ?? (trying() ? 'trial' : 'this-device'),
  pick: () => (window as unknown as { showDirectoryPicker: PickFolder }).showDirectoryPicker({ id: 'busyants-backup', mode: 'readwrite', startIn: 'documents' }),
  oneAtATime: (run) => navigator.locks.request('note-board:folder-backup', run),
  tellTabs: () => tabs?.postMessage('changed'),
});
if (tabs) tabs.onmessage = () => void folderBackup.told();

if (canBackUpToFolder()) {
  flushWhenHidden(document, window, folderBackup.flush);
  onAccountDeleted(folderBackup.forget);
}

export const useFolderBackup = () => useSyncExternalStore(folderBackup.subscribe, folderBackup.get);
export const useFolderBackupPanel = () => useSyncExternalStore(folderBackup.subscribe, folderBackup.isOpen);
