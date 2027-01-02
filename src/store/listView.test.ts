import { describe, expect, it } from 'vitest';
import { createListView } from './listView';

const fake = (start: Record<string, string> = {}) => {
  const data = { ...start };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
};

describe('the List button of a phone', () => {
  it('starts on (owner request 2027-01-03), and is remembered on this device', () => {
    const storage = fake();
    const list = createListView(storage);
    expect(list.get()).toBe(true);
    let told = 0;
    list.subscribe(() => told++);
    list.toggle();
    expect(list.get()).toBe(false);
    expect(told).toBe(1);
    expect(createListView(storage).get()).toBe(false);
    list.toggle();
    expect(createListView(storage).get()).toBe(true);
  });
  it('someone who turned it off keeps the board', () => {
    expect(createListView(fake({ 'note-board:list-view': '0' })).get()).toBe(false);
  });
  it('an unknown saved value is the usual one, on', () => {
    expect(createListView(fake({ 'note-board:list-view': '{' })).get()).toBe(true);
  });
  it('still works when the browser blocks storage', () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    const list = createListView(blocked);
    list.toggle();
    expect(list.get()).toBe(false);
    expect(createListView(null).get()).toBe(true);
  });
});
