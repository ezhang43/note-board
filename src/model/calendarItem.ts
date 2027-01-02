import { newDraft, type DayKey, type Draft } from './calendar';
import { gapDraft, type FreeGap } from './calendarGaps';
import { titleTime } from './calendarTitleTime';
import type { TodoItem } from './types';

/**
 * The new event for checklist items let go on `day`, or on one of its free-time gaps (owner request, 2027-01-02): their
 * words as its title (sub-items and quiet notes stay out), for as long as their time estimates, else an hour from noon as
 * any new event, or the whole gap. On a day, a time in a single item's words ("Dinner 8pm") is its start, as when typed in the form.
 */
export function itemDraft(day: DayKey, gap: Pick<FreeGap, 'startTime' | 'endTime'> | null, items: TodoItem[]): Draft {
  const words = items.map((i) => i.text.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const draft = { ...(gap ? gapDraft(day, gap.startTime, gap.endTime) : newDraft(day)), title: words.join(', ') };
  const timed = gap || words.length > 1 ? (d: Draft) => d : titleTime;
  const minutes = items.reduce((sum, i) => sum + (i.estimate ?? 0), 0);
  if (minutes) {
    // The length counts from where the words start it, so a long one isn't cut short by the noon start.
    draft.startTime = timed(draft).startTime;
    draft.endTime = [addMinutes(draft.startTime, minutes), gap?.endTime ?? '23:59'].sort()[0];
  }
  return timed(draft);
}

/** 'HH:MM' that many minutes later, held to the same day. */
const addMinutes = (time: string, minutes: number) => {
  const end = Math.min(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes, 23 * 60 + 59);
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
};
