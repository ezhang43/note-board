import { describe, expect, it } from 'vitest';
import { stopsWhenLost } from './hotkeys';

describe('stopsWhenLost (owner decision on PR #242, 2026-11-09)', () => {
  const key = (k: string, more: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more });

  it('stops Delete, Backspace and the arrow keys (Shift too), the keys that delete or move a block', () => {
    for (const k of ['Delete', 'Backspace', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) expect(stopsWhenLost(key(k))).toBe(true);
    expect(stopsWhenLost(key('ArrowUp', { shiftKey: true }))).toBe(true);
    expect(stopsWhenLost(key('Delete', { shiftKey: true }))).toBe(true);
  });

  it('lets every other key through: Shift, Ctrl, Meta and Alt alone, Ctrl+C, Ctrl+D, Ctrl+A, Escape, letters', () => {
    for (const k of ['Shift', 'Control', 'Meta', 'Alt', 'Escape', 'Enter', 'Tab', 'a']) expect(stopsWhenLost(key(k))).toBe(false);
    for (const k of ['c', 'd', 'a', 'v', 'x']) expect(stopsWhenLost(key(k, { ctrlKey: true }))).toBe(false);
    expect(stopsWhenLost(key('c', { metaKey: true }))).toBe(false);
  });

  it('lets through the arrows with Ctrl or ⌘ (switching boards) and Ctrl+Shift+Backspace (which asks first)', () => {
    expect(stopsWhenLost(key('ArrowRight', { ctrlKey: true }))).toBe(false);
    expect(stopsWhenLost(key('ArrowLeft', { metaKey: true }))).toBe(false);
    expect(stopsWhenLost(key('Backspace', { ctrlKey: true, shiftKey: true }))).toBe(false);
  });
});
