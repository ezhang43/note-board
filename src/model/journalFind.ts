import type { DayKey } from './calendar';
import { DIVIDER, journalDayKey, journalPeek, journalTitle } from './journal';
import { rangesIn } from './search';

// Finding things in the Journal (owner request, 2027-01-02): a search of the Journal alone, and a month of days to jump to.

/** How far into a line its first match may be before the line's start is cut off, so the match is in sight. */
const LEAD = 30;

/** The first line of a note's `body` that has `query` in it, and where (to mark it); null when none has. */
export function findPeek(body: string, query: string): { text: string; marks: [number, number][] } | null {
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    const first = line === DIVIDER ? undefined : rangesIn(line, query)[0];
    if (!first) continue;
    // From the last word that starts at least LEAD before the match.
    const cut = first[0] > LEAD ? line.lastIndexOf(' ', first[0] - LEAD) + 1 : 0;
    const text = cut ? `…${line.slice(cut)}` : line;
    return { text, marks: rangesIn(text, query) };
  }
  return null;
}

/** "3 days, 1 general note": what a search found. */
export function wordsFound(days: number, notes: number): string {
  const n = (count: number, word: string) => (count ? [`${count} ${word}${count === 1 ? '' : 's'}`] : []);
  return [...n(days, 'day'), ...n(notes, 'general note')].join(', ') || 'Nothing found';
}

/** A day's words, as searched: its title, if the date line has one, then what is written under it. */
export const dayWords = (e: { date: string; body: string }): string => `${journalTitle(e.date)}\n${e.body}`;

/** The days the picker offers: those with something written, and today (its note is there unless it was just undone). */
export function journalDays(entries: readonly { date: string; body: string }[], today: DayKey): Set<DayKey> {
  return new Set(
    entries.flatMap((e) => {
      const key = journalDayKey(e.date);
      return key && (key === today || journalPeek(dayWords(e))) ? key : [];
    }),
  );
}

/** The months ("2026-10") with a day the picker offers, and this month, newest first. */
export function journalFindMonths(days: ReadonlySet<DayKey>, today: DayKey): string[] {
  return [...new Set([today, ...days].map((d) => d.slice(0, 7)))].sort().reverse();
}

/**
 * The day an arrow key goes to from `from`, of the `days` that can be picked (oldest first): the next or the one
 * before, and with up and down the nearest at least a week away. `from` itself at the ends; null for any other key.
 */
export function stepDay(days: readonly DayKey[], from: DayKey, key: string): DayKey | null {
  const gap = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
  if (!gap) return null;
  const away = (d: DayKey) => Number(d.slice(8)) - Number(from.slice(8)); // the days are all in one month
  return (gap > 0 ? days.find((d) => away(d) >= gap) : [...days].reverse().find((d) => away(d) <= gap)) ?? from;
}
