import { describe, expect, it } from 'vitest';
import { createListView } from './listView';

const fake = (start: Record<string, string> = {}) => {
  const data = { ...start };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
};

describe('the List button of a phone', () => {
  it('starts off, and is remembered on this device', () => {
    const storage = fake();
    const list = createListView(storage);
    expect(list.get()).toBe(false);
    let told = 0;
    list.subscribe(() => told++);
    list.toggle();
    expect(list.get()).toBe(true);
    expect(told).toBe(1);
    expect(createListView(storage).get()).toBe(true);
    list.toggle();
    expect(createListView(storage).get()).toBe(false);
  });
  it('an unknown saved value is off', () => {
    expect(createListView(fake({ 'note-board:list-view': '{' })).get()).toBe(false);
  });
  it('still works when the browser blocks storage', () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    const list = createListView(blocked);
    list.toggle();
    expect(list.get()).toBe(true);
    expect(createListView(null).get()).toBe(false);
  });
});
