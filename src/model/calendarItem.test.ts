import { describe, expect, it } from 'vitest';
import { itemDraft } from './calendarItem';
import type { TodoItem } from './types';

const DAY = '2026-11-19';
const item = (text: string, more: Partial<TodoItem> = {}): TodoItem => ({ id: text, text, done: false, children: [], ...more });

describe('itemDraft: a new event from checklist items let go on a calendar day', () => {
  it('takes the item’s words as the title, an hour from noon like any new event', () => {
    expect(itemDraft(DAY, null, [item('Call the bank')])).toEqual({
      title: 'Call the bank',
      allDay: false,
      startDate: DAY,
      startTime: '12:00',
      endDate: DAY,
      endTime: '13:00',
      guests: [],
    });
  });

  it('puts an item of several lines on one line, and leaves its sub-items and quiet note out', () => {
    const shop = item('  Shop\n for   dinner ', { children: [item('milk')], note: 'the big one' });
    expect(itemDraft(DAY, null, [shop]).title).toBe('Shop for dinner');
  });

  it('joins several dragged items, skipping blank ones', () => {
    expect(itemDraft(DAY, null, [item('Milk'), item(' '), item('Eggs')]).title).toBe('Milk, Eggs');
    expect(itemDraft(DAY, null, [item('')]).title).toBe('');
  });

  it('lasts as long as the time estimate, held to that day', () => {
    expect(itemDraft(DAY, null, [item('Report', { estimate: 90 })])).toMatchObject({ startTime: '12:00', endTime: '13:30', endDate: DAY });
    expect(itemDraft(DAY, null, [item('a', { estimate: 30 }), item('b'), item('c', { estimate: 45 })])).toMatchObject({ endTime: '13:15' });
    expect(itemDraft(DAY, null, [item('Move house', { estimate: 1440 })])).toMatchObject({ startTime: '12:00', endTime: '23:59', endDate: DAY });
  });

  it('reads a time in the item’s words, as typing it in the form’s title does', () => {
    expect(itemDraft(DAY, null, [item('Dinner with Sam 8pm')])).toMatchObject({ title: 'Dinner with Sam', startTime: '20:00', endTime: '21:00' });
    expect(itemDraft(DAY, null, [item('Dinner at 8pm', { estimate: 30 })])).toMatchObject({ title: 'Dinner', startTime: '20:00', endTime: '20:30' });
    expect(itemDraft(DAY, null, [item('Class 8-10pm', { estimate: 30 })])).toMatchObject({ title: 'Class', startTime: '20:00', endTime: '22:00' });
  });

  it('keeps a long estimate whole when the words start it early', () => {
    expect(itemDraft(DAY, null, [item('Hike 6am', { estimate: 14 * 60 })])).toMatchObject({ title: 'Hike', startTime: '06:00', endTime: '20:00' });
  });

  it('leaves times in the words of several items, which could each have their own', () => {
    expect(itemDraft(DAY, null, [item('Dentist 3pm'), item('Milk')])).toMatchObject({ title: 'Dentist 3pm, Milk', startTime: '12:00', endTime: '13:00' });
    expect(itemDraft(DAY, null, [item('Milk'), item('3pm'), item('Eggs')]).title).toBe('Milk, 3pm, Eggs');
  });

  it('on a free-time gap fills the gap, or only as much of it as the estimate; the gap’s time wins over one in the words', () => {
    const gap = { startTime: '09:15', endTime: '10:00' };
    expect(itemDraft(DAY, gap, [item('Call')])).toMatchObject({ startTime: '09:15', endTime: '10:00' });
    expect(itemDraft(DAY, gap, [item('Call', { estimate: 15 })])).toMatchObject({ startTime: '09:15', endTime: '09:30' });
    expect(itemDraft(DAY, gap, [item('Call', { estimate: 120 })])).toMatchObject({ startTime: '09:15', endTime: '10:00' });
    expect(itemDraft(DAY, gap, [item('Call 3pm')])).toMatchObject({ title: 'Call 3pm', startTime: '09:15', endTime: '10:00' });
  });
});
