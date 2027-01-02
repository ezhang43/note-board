import { describe, expect, it } from 'vitest';
import { MAX_ESTIMATE, clockFits, estimateLabel, readDay, readEstimate, tickedOn, totalEstimate, totalLabel } from './estimate';
import type { TodoItem } from './types';

// Time estimates on notes and checklist items, and the day an item was ticked (job saved-estimate-doneon).

describe('readEstimate: only whole minutes from 1 to a day', () => {
  it('keeps whole minutes from 1 to 24 hours', () => {
    expect(MAX_ESTIMATE).toBe(24 * 60);
    for (const m of [1, 5, 30, 90, MAX_ESTIMATE]) expect(readEstimate(m)).toBe(m);
  });

  it('drops anything else (nothing, zero, negative, part minutes, over a day, text, NaN, Infinity)', () => {
    for (const v of [undefined, null, 0, -5, 1.5, MAX_ESTIMATE + 1, '30', NaN, Infinity, true, {}, []]) expect(readEstimate(v)).toBeUndefined();
  });
});

describe('readDay: a real "YYYY-MM-DD" day', () => {
  it('keeps real days', () => {
    for (const d of ['2026-11-11', '2024-02-29', '1999-12-31']) expect(readDay(d)).toBe(d);
  });

  it('drops days that don’t exist and anything that isn’t a day', () => {
    for (const v of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', '2026-11-00', '2026-1-1', '20261111', '2026-11-11T10:00', ' 2026-11-11', 20261111, null, undefined, {}]) {
      expect(readDay(v)).toBeUndefined();
    }
  });
});

describe('estimateLabel', () => {
  it('minutes under an hour, hours, and hours with minutes', () => {
    expect(estimateLabel(5)).toBe('5m');
    expect(estimateLabel(45)).toBe('45m');
    expect(estimateLabel(60)).toBe('1h');
    expect(estimateLabel(90)).toBe('1h 30m');
    expect(estimateLabel(MAX_ESTIMATE)).toBe('24h');
  });
});

describe('totalEstimate and totalLabel: a list’s time estimates added up', () => {
  const item = (text: string, estimate?: number, more: Partial<TodoItem> = {}): TodoItem => ({ id: text || 'blank', text, done: false, children: [], ...(estimate ? { estimate } : {}), ...more });

  it('nothing while no item has an estimate (owner, 2027-01-02), and a total from the first one on', () => {
    expect(totalLabel([])).toBeNull();
    expect(totalLabel([item('a'), item('b', undefined, { children: [item('c')] })])).toBeNull();
    expect(totalLabel([item('a', 45), item('b')])).toBe('45m');
    expect(totalLabel([item('a', 45), item('b', 90)])).toBe('2h 15m');
  });

  it('adds every one entered: on a parent, on sub-items at every level (folded too), on ticked items', () => {
    const deep = item('trip', 30, { folded: true, children: [item('fly', 60, { done: true, children: [item('bag', 5)] }), item('hotel')] });
    expect(totalEstimate([deep, item('milk', 10, { done: true })])).toBe(105);
  });

  it('leaves out what the list’s count leaves out: Won’t-do items with everything under them, and blank items', () => {
    const wontDo = item('skip', 60, { wontDo: true, children: [item('under', 15)] });
    expect(totalEstimate([wontDo, item('', 20), item('   ', 20), item('keep', 30)])).toBe(30);
    expect(totalLabel([wontDo, item('', 20)])).toBeNull();
    expect(totalEstimate([item('', 20, { children: [item('under a blank one', 10)] })])).toBe(10);
  });

  it('goes past a day', () => {
    expect(totalLabel([item('a', MAX_ESTIMATE), item('b', 90)])).toBe('25h 30m');
  });
});

describe('tickedOn: the day an item was ticked, only while it is ticked', () => {
  const item = { id: 'a', text: 'a', children: [] };
  it('a ticked item with a day gives the day', () => {
    expect(tickedOn({ ...item, done: true, doneOn: '2026-11-11' })).toBe('2026-11-11');
  });
  it('ticked with no day (a habit, an import, an older save) gives null', () => {
    expect(tickedOn({ ...item, done: true })).toBeNull();
  });
  it('a day left on an open item (another device unticked it at the same time) counts for nothing', () => {
    expect(tickedOn({ ...item, done: false, doneOn: '2026-11-11' })).toBeNull();
  });
});

describe('clockFits: whether items in the Checklist panel have room for the clock', () => {
  it('at Normal at every width, and at bigger text as long as the panel is wide enough', () => {
    for (const [width, scale] of [[300, 0.9], [300, 1], [300, 1.3], [420, 1.5], [420, 2], [800, 2]]) expect(clockFits(width, scale), `${width}px at ${scale}`).toBe(true);
    for (const [width, scale] of [[300, 1.5], [300, 2], [340, 1.75], [400, 2]]) expect(clockFits(width, scale), `${width}px at ${scale}`).toBe(false);
  });
  it('never from 225% up, as on a board', () => {
    for (const scale of [2.25, 3, 4]) expect(clockFits(2000, scale)).toBe(false);
  });
});
