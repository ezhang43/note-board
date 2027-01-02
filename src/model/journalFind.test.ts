import { describe, expect, it } from 'vitest';
import { dayWords, findPeek, journalDays, journalFindMonths, stepDay, wordsFound } from './journalFind';
import { openDay, type JournalOpen } from './journal';

describe('findPeek: the line of a note a search found', () => {
  it('is the first line with the words in it, whatever their case, with the places to mark', () => {
    expect(findPeek('rain all day\nBought MILK, more milk', ' milk ')).toEqual({ text: 'Bought MILK, more milk', marks: [[7, 11], [18, 22]] });
  });
  it('is null when the words are not there, and for an empty search', () => {
    expect(findPeek('rain', 'milk')).toBeNull();
    expect(findPeek('rain', '  ')).toBeNull();
    expect(findPeek('', 'milk')).toBeNull();
  });
  it('never finds a divider, whose --- is not shown', () => {
    expect(findPeek('one\n---\ntwo - three', '-')).toEqual({ text: 'two - three', marks: [[4, 5]] });
  });
  it('starts a long line near the first match, at a word, so the match is in sight', () => {
    const line = 'We walked the long way round by the river because the bridge was shut, then found milk at last';
    const got = findPeek(line, 'milk')!;
    expect(got.text.startsWith('…')).toBe(true);
    expect(got.text.endsWith('milk at last')).toBe(true);
    expect(line).toContain(` ${got.text.slice(1)}`); // cut between words
    expect(got.marks.map(([a, b]) => got.text.slice(a, b))).toEqual(['milk']);
    expect(got.marks[0][0]).toBeLessThan(40);
  });
  it('leaves the spaces of an indented list item out', () => {
    expect(findPeek('• food\n  • milk', 'milk')).toEqual({ text: '• milk', marks: [[2, 6]] });
  });
});

describe('dayWords: what is searched in a day', () => {
  it('is its title and its words, never its date', () => {
    expect(dayWords({ date: 'Sun 18 Oct 2026 Trip to Rome', body: 'sun' })).toBe('Trip to Rome\nsun');
    expect(dayWords({ date: 'Sun 18 Oct 2026', body: 'rain' })).toBe('\nrain');
  });
});

describe('wordsFound: what the search says it found', () => {
  it('counts days and general notes', () => {
    expect(wordsFound(3, 0)).toBe('3 days');
    expect(wordsFound(1, 2)).toBe('1 day, 2 general notes');
    expect(wordsFound(0, 1)).toBe('1 general note');
    expect(wordsFound(0, 0)).toBe('Nothing found');
  });
});

describe('the day picker', () => {
  const entries = [
    { date: 'Wed 14 Oct 2026', body: '' },
    { date: 'Tue 13 Oct 2026', body: 'milk' },
    { date: 'Mon 12 Oct 2026', body: ' \n' },
    { date: 'Fri 2 Jan 2026 a title', body: 'new year' },
  ];
  it('offers the days with something written, and today', () => {
    expect([...journalDays(entries, '2026-10-14')].sort()).toEqual(['2026-01-02', '2026-10-13', '2026-10-14']);
  });
  it('offers a day with only a title, and leaves today out while it has no note (its adding was undone)', () => {
    expect([...journalDays([{ date: 'Fri 2 Jan 2026 Trip to Rome', body: '' }], '2026-10-14')]).toEqual(['2026-01-02']);
  });
  it('steps through the months that hold such a day, this month among them, newest first', () => {
    expect(journalFindMonths(journalDays(entries, '2026-10-14'), '2026-10-14')).toEqual(['2026-10', '2026-01']);
    expect(journalFindMonths(journalDays([], '2026-10-14'), '2026-10-14')).toEqual(['2026-10']);
  });
  it('arrow keys go to the next day that can be picked, a week at a time with up and down', () => {
    const days = ['2026-10-01', '2026-10-05', '2026-10-06', '2026-10-13', '2026-10-30'];
    expect(stepDay(days, '2026-10-05', 'ArrowRight')).toBe('2026-10-06');
    expect(stepDay(days, '2026-10-05', 'ArrowLeft')).toBe('2026-10-01');
    expect(stepDay(days, '2026-10-06', 'ArrowDown')).toBe('2026-10-13');
    expect(stepDay(days, '2026-10-05', 'ArrowDown')).toBe('2026-10-13'); // none on the 12th: the next one after it
    expect(stepDay(days, '2026-10-13', 'ArrowUp')).toBe('2026-10-06');
    expect(stepDay(days, '2026-10-30', 'ArrowDown')).toBe('2026-10-30');
    expect(stepDay(days, '2026-10-01', 'ArrowLeft')).toBe('2026-10-01');
    expect(stepDay(days, '2026-10-01', 'a')).toBeNull();
  });
});

describe('openDay: the groups of a day picked', () => {
  const today = '2026-10-14';
  it('opens its year, month and week, keeping the other choices', () => {
    const was: JournalOpen = { '2026-09': true };
    expect(openDay(was, '2025-03-04', today)).toEqual({ '2026-09': true, '2025': true, '2025-03': true, '2025-03/2025-03-03': true });
  });
  it('keeps only choices that differ from the default', () => {
    expect(openDay({ '2026-10/2026-10-12': false }, '2026-10-13', today)).toEqual({});
  });
});
