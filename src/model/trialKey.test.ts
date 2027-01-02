import { describe, expect, it } from 'vitest';
import { BOARD_KEY, OWNER_KEY } from './persist';
import { COLOR_THEME_KEY, THEME_KEY } from './theme';
import { NOT_NOW_KEY, TRIAL, fromLink, trialKept, trying } from './trialKey';
import { clearTrial, trialStorage } from './trialStorage';

// The board tried before signing in (owner request, 2027-01-02) has its own place on the device.

function memory(initial: Record<string, string> = {}) {
  const d = new Map(Object.entries(initial));
  return {
    get length() {
      return d.size;
    },
    key: (i: number) => [...d.keys()][i] ?? null,
    getItem: (k: string) => d.get(k) ?? null,
    setItem: (k: string, v: string) => void d.set(k, v),
    removeItem: (k: string) => void d.delete(k),
    all: () => Object.fromEntries(d),
  };
}

describe('where the board tried before signing in is kept', () => {
  it('only ?try in the address opens it', () => {
    expect(trying('?try')).toBe(true);
    expect(trying('?try=1')).toBe(true);
    expect(trying('?x=1&try')).toBe(true);
    for (const other of ['', '?join=try', '?retry', '?tryout=1']) expect(trying(other), other).toBe(false);
    expect(trying()).toBe(false); // no page
  });

  it('knows a visit from a share or copy link', () => {
    for (const link of ['?join=a.b', '?x=1&copy=abc']) expect(fromLink(link), link).toBe(true);
    for (const other of ['', '?try', '?rejoin=1']) expect(fromLink(other), other).toBe(false);
  });

  it('never reads or writes the boards an account left on the device, nor whose they are', () => {
    const device = memory({ [BOARD_KEY]: 'alice’s boards', [OWNER_KEY]: 'alice' });
    const trial = trialStorage(device);
    expect(trial.getItem(BOARD_KEY)).toBeNull();
    expect(trial.getItem(OWNER_KEY)).toBeNull();
    trial.setItem(BOARD_KEY, 'tried');
    trial.removeItem(OWNER_KEY);
    expect(device.getItem(BOARD_KEY)).toBe('alice’s boards');
    expect(device.getItem(OWNER_KEY)).toBe('alice');
    expect(device.getItem(`${TRIAL}${BOARD_KEY}`)).toBe('tried');
  });

  it('shares the device’s own look (light or dark, color theme), so it stays the same after signing in', () => {
    const device = memory({ [THEME_KEY]: 'dark' });
    const trial = trialStorage(device);
    expect(trial.getItem(THEME_KEY)).toBe('dark');
    trial.setItem(COLOR_THEME_KEY, 'ocean');
    expect(device.getItem(COLOR_THEME_KEY)).toBe('ocean');
  });

  it('is there once a board was tried, and goes as a whole without touching anything else', () => {
    const device = memory({ [BOARD_KEY]: 'alice’s boards', [THEME_KEY]: 'dark' });
    expect(trialKept(() => device)).toBe(false);
    const trial = trialStorage(device);
    trial.setItem(BOARD_KEY, 'tried');
    trial.setItem('note-board:version:1', 'an older one');
    device.setItem(NOT_NOW_KEY, 'x');
    expect(trialKept(() => device)).toBe(true);
    clearTrial(device);
    expect(device.all()).toEqual({ [BOARD_KEY]: 'alice’s boards', [THEME_KEY]: 'dark' });
    expect(trialKept(() => device)).toBe(false);
  });

  it('blocked storage counts as none', () => {
    expect(
      trialKept(() => {
        throw new Error('blocked');
      }),
    ).toBe(false);
  });
});
