import { describe, expect, it } from 'vitest';
import { copyOntoList, sortLevel } from './itemTools';
import type { TodoItem } from './types';

const item = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({ id, text: id, done: false, children: [], ...over });
const ids = (items: TodoItem[]): string => items.map((i) => (i.children.length ? `${i.id}(${ids(i.children)})` : i.id)).join(' ');
let n = 0;
const makeId = (p: string) => `${p}${++n}`;

describe('sortLevel', () => {
  it('sorts the level the item is in, A to Z, ignoring case and reading numbers as numbers', () => {
    const list = [item('a', { text: 'item 10' }), item('b', { text: 'Item 2' }), item('c', { text: 'apple' })];
    expect(ids(sortLevel(list, 'a', 'az')!)).toBe('c b a');
  });

  it('keeps each item with its sub-items and leaves other levels as they are', () => {
    const list = [item('z', { children: [item('y'), item('x')] }), item('a')];
    expect(ids(sortLevel(list, 'z', 'az')!)).toBe('a z(y x)');
    expect(ids(sortLevel(list, 'y', 'az')!)).toBe('z(x y) a');
  });

  it('puts blank rows at the end', () => {
    const list = [item('e', { text: ' ' }), item('b'), item('a')];
    expect(ids(sortLevel(list, 'b', 'az')!)).toBe('a b e');
  });

  it('"ticked last" moves ticked and Won’t do items below the open ones, keeping their order', () => {
    const list = [item('a', { done: true }), item('b'), item('c', { wontDo: true }), item('d')];
    expect(ids(sortLevel(list, 'a', 'doneLast')!)).toBe('b d a c');
  });

  it('is null when nothing would move or the item is not there', () => {
    expect(sortLevel([item('a'), item('b')], 'a', 'az')).toBeNull();
    expect(sortLevel([item('a')], 'nope', 'az')).toBeNull();
  });

  it('does not change the list it is given', () => {
    const list = [item('b'), item('a')];
    sortLevel(list, 'a', 'az');
    expect(ids(list)).toBe('b a');
  });
});

describe('copyOntoList', () => {
  const branch = item('p', { estimate: 30, note: 'n', children: [item('q', { done: true, doneOn: '2027-01-02' })] });

  it('adds a copy with new ids at the end, keeping words, ticks, times and notes', () => {
    const out = copyOntoList([item('a')], branch, makeId);
    expect(out).toHaveLength(2);
    expect(out[1].id).not.toBe('p');
    expect(out[1]).toMatchObject({ text: 'p', estimate: 30, note: 'n' });
    expect(out[1].children[0]).toMatchObject({ text: 'q', done: true, doneOn: '2027-01-02' });
  });

  it.each<Partial<TodoItem>>([{ note: 'door code' }, { estimate: 5 }, { wontDo: true }])('keeps a wordless row that still holds something: %o', (kept) => {
    expect(copyOntoList([item('e', { text: '', ...kept })], branch, makeId)).toHaveLength(2);
  });

  it('takes the place of a list’s only blank item', () => {
    const out = copyOntoList([item('e', { text: '' })], branch, makeId);
    expect(out.map((i) => i.text)).toEqual(['p']);
  });
});
