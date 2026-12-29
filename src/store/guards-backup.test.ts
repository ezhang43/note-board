import { describe, expect, it, vi } from 'vitest';
import { serializeBoard } from '../model/persist';
import { serializeWorkspace } from '../model/workspace';
import type { VersionStore } from './versions';
import { createStore } from './store';
import { localVersionStore, restoreFromBackup, restoreVersion, startVersions, VERSION_SAVE_WAIT_MS } from './versions';

// Restoring from a backup file (review pass, job 156). Both tests pass today.

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

describe('restoring a backup made before there were several boards', () => {
  it('with several boards here, replaces only the open board, and Ctrl+Z undoes it', async () => {
    const store = createStore(null, (fn) => fn());
    const home = store.getState().boards.home;
    store.renameBoard('Home');
    const second = store.newBoard();
    store.renameBoard('Second');
    store.openBoard(home);
    const legacy = serializeBoard({ ...store.getState().board, name: 'From file' });

    expect(store.isFullBackup(legacy)).toBe(false);
    await restoreFromBackup(store, localVersionStore(memory()), legacy);

    expect(store.getState().board.name).toBe('From file');
    expect(store.boardName(second)).toBe('Second');
    store.undo();
    expect(store.getState().board.name).toBe('Home');
  });

  it('a one-board restore still goes ahead when its safety copy cannot be saved, and Ctrl+Z brings the old board back', async () => {
    const failing: VersionStore = {
      list: async () => [],
      get: async () => null,
      save: async () => {
        throw new Error('quota');
      },
      remove: async () => {},
    };
    const store = createStore(null, (fn) => fn());
    store.renameBoard('Mine');
    const backup = serializeBoard({ ...store.getState().board, name: 'Old' });
    await restoreFromBackup(store, failing, backup);
    expect(store.getState().board.name).toBe('Old');
    store.undo();
    expect(store.getState().board.name).toBe('Mine');
  });
});

describe('restoring a backup of every board when the boards as they are can’t be kept first (Gemini review, 2026-12-29)', () => {
  const start = () => {
    const s = createStore(null, (fn) => fn());
    s.setShares([], true);
    const { home } = s.getState().boards;
    const backup = serializeWorkspace({ home, boards: { [home]: { ...s.getState().board, name: 'Old home' } } });
    const newer = s.newBoard();
    s.renameBoard('Made since the backup');
    return { s, home, backup, newer };
  };
  const saving = (save: VersionStore['save']): VersionStore => ({ ...localVersionStore(memory()), save });

  it('changes nothing: Undo can’t bring the other boards back', async () => {
    const { s, home, backup, newer } = start();
    expect(s.isFullBackup(backup)).toBe(true);
    await expect(restoreFromBackup(s, saving(() => Promise.reject(new Error('quota'))), backup)).rejects.toThrow('could not be saved');
    expect(s.boardName(newer)).toBe('Made since the backup');
    expect(s.boardName(home)).not.toBe('Old home');
  });

  it('goes ahead without a connection (the copy waits on this device), and says so if it is refused later', async () => {
    vi.useFakeTimers();
    try {
      const { s, backup, newer } = start();
      let refuse = () => {};
      const late = vi.fn();
      const done = restoreFromBackup(s, saving(() => new Promise((_, no) => (refuse = () => no(new Error('refused'))))), backup, Date.now, null, late);
      await vi.advanceTimersByTimeAsync(VERSION_SAVE_WAIT_MS);
      expect(await done).toEqual([]);
      expect(s.workspace().boards[newer]).toBeUndefined();
      expect(late).not.toHaveBeenCalled();
      refuse();
      await vi.advanceTimersByTimeAsync(0);
      expect(late).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('restoring a backup while things change (Gemini review of pull request 423, 2026-12-29)', () => {
  const start = () => {
    const s = createStore(null, (fn) => fn());
    s.setShares([], true);
    const { home } = s.getState().boards;
    const backup = serializeWorkspace({ home, boards: { [home]: { ...s.getState().board, name: 'Ann’s backup' }, other: { ...s.getState().board, name: 'Ann’s other' } } });
    return { s, home, backup };
  };

  it('stops when the person signs out, or another signs in, while the copy is being saved', async () => {
    vi.useFakeTimers();
    try {
      const { s, home, backup } = start();
      let refuse = () => {};
      const slow = { ...localVersionStore(memory()), save: () => new Promise<void>((_, no) => (refuse = () => no(new Error('refused')))) };
      const ann = startVersions(s, slow);
      const late = vi.fn();
      const done = restoreFromBackup(s, slow, backup, Date.now, null, late);
      ann.stop();
      const bob = startVersions(s, localVersionStore(memory()));
      s.replaceWorkspace({ home, boards: { [home]: { ...s.getState().board, name: 'Bob’s' } } });
      await vi.advanceTimersByTimeAsync(VERSION_SAVE_WAIT_MS);
      expect(await done).toBe(false);
      expect(s.getState().board.name).toBe('Bob’s');
      expect(s.workspace().boards.other).toBeUndefined();
      refuse();
      await vi.advanceTimersByTimeAsync(0);
      expect(late).not.toHaveBeenCalled();
      bob.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('doesn’t tell the next person that the copy was refused, when they signed in after the restore', async () => {
    vi.useFakeTimers();
    try {
      const { s, backup } = start();
      let refuse = () => {};
      const slow = { ...localVersionStore(memory()), save: () => new Promise<void>((_, no) => (refuse = () => no(new Error('refused')))) };
      const ann = startVersions(s, slow);
      const late = vi.fn();
      const done = restoreFromBackup(s, slow, backup, Date.now, null, late);
      await vi.advanceTimersByTimeAsync(VERSION_SAVE_WAIT_MS);
      expect(await done).toEqual([]);
      ann.stop();
      const bob = startVersions(s, localVersionStore(memory()));
      refuse();
      await vi.advanceTimersByTimeAsync(0);
      expect(late).not.toHaveBeenCalled();
      bob.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an earlier version isn’t put back once the person has signed out while it was opening', async () => {
    vi.useFakeTimers();
    try {
      const { s, home, backup } = start();
      s.renameBoard('As it is now');
      let refuse = () => {};
      let give = () => {};
      const slow: VersionStore = {
        ...localVersionStore(memory()),
        save: () => new Promise<void>((_, no) => (refuse = () => no(new Error('refused')))),
        get: () => new Promise((yes) => (give = () => yes(backup))),
      };
      const ann = startVersions(s, slow);
      const done = restoreVersion(s, slow, 'v1');
      await vi.advanceTimersByTimeAsync(VERSION_SAVE_WAIT_MS);
      ann.stop();
      refuse();
      await vi.advanceTimersByTimeAsync(0);
      give();
      expect(await done).toEqual([]);
      expect(s.boardName(home)).toBe('As it is now');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says nothing about a copy refused later when nothing was restored', async () => {
    vi.useFakeTimers();
    try {
      const { s, home, backup } = start();
      let refuse = () => {};
      const slow = { ...localVersionStore(memory()), save: () => new Promise<void>((_, no) => (refuse = () => no(new Error('refused')))) };
      const late = vi.fn();
      const done = restoreFromBackup(s, slow, backup, Date.now, null, late);
      s.setShares([], false); // a shared board is being opened
      await vi.advanceTimersByTimeAsync(VERSION_SAVE_WAIT_MS);
      expect(await done).toBe('loading');
      expect(s.boardName(home)).not.toBe('Ann’s backup');
      refuse();
      await vi.advanceTimersByTimeAsync(0);
      expect(late).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('boards too big for Version history are still replaced (the question says they can’t be kept)', async () => {
    const { s, home, backup } = start();
    const save = vi.fn(async () => {});
    expect(await restoreFromBackup(s, { ...localVersionStore(memory()), limit: 10, save }, backup)).toEqual([]);
    expect(save).not.toHaveBeenCalled();
    expect(s.boardName(home)).toBe('Ann’s backup');
    expect(s.boardName('other')).toBe('Ann’s other');
  });
});
