import { describe, expect, it } from 'vitest';
import { HOTKEYS_KEY } from '../model/hotkeys';
import { createStore } from './store';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe('stale custom hotkeys cleanup on startup', () => {
  it('removes a saved custom hotkeys item and leaves other storage alone', () => {
    const storage = memoryStorage({
      [HOTKEYS_KEY]: JSON.stringify({ duplicate: { key: 'k', mod: true, shift: true }, delete: { key: 'g', mod: false, shift: false } }),
      'note-board:theme': 'dark',
    });
    createStore(storage);
    expect(storage.data.has(HOTKEYS_KEY)).toBe(false);
    expect(storage.data.get('note-board:theme')).toBe('dark');
  });

  it('removes junk JSON and old Hand / Select hotkey sets without throwing', () => {
    for (const raw of [
      '{oops',
      JSON.stringify({ hand: { key: 'g', mod: false, shift: false }, select: { key: 'h', mod: false, shift: false }, duplicate: { key: 'k', mod: true, shift: false } }),
    ]) {
      const storage = memoryStorage({ [HOTKEYS_KEY]: raw });
      expect(() => createStore(storage)).not.toThrow();
      expect(storage.data.has(HOTKEYS_KEY)).toBe(false);
    }
  });

  it('handles missing or blocked storage without throwing', () => {
    expect(() => createStore(null)).not.toThrow();
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => createStore(blocked)).not.toThrow();
  });
});
