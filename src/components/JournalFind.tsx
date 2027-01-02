import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { dayLabel, MONTH_NAMES, monthGrid, type DayKey } from '../model/calendar';
import { journalFindMonths, stepDay } from '../model/journalFind';
import { rangesIn } from '../model/search';
import { CloseIcon } from './icons';

// The Journal's Search (owner request, 2027-01-02): a search box for the Journal alone, and a month of days to jump to.

const monthName = (m: string) => `${MONTH_NAMES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

/** The search box, what it found and its ×. It stays in sight with the Formatting bar. */
export function JournalSearch({ input, query, found, onQuery, onDown, onClose }: { input: RefObject<HTMLInputElement | null>; query: string; found: string; onQuery: (q: string) => void; onDown: () => void; onClose: () => void }) {
  return (
    <div className="jf-row" role="search" aria-label="Search the Journal">
      <input
        ref={input}
        type="search"
        aria-label="Search the Journal"
        placeholder="Search the Journal"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          onDown();
        }}
      />
      <span className="jf-count" role="status">
        {found}
      </span>
      <button type="button" className="icon-button" aria-label="Close the search" title="Close the search (Esc)" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}

/** One month of days: those in `days` have writing (a dot under them) or are today, and can be picked. Weeks start on Monday, as the Journal's do. */
export function JournalDays({ days, today, onPick }: { days: ReadonlySet<DayKey>; today: DayKey; onPick: (day: DayKey) => void }) {
  const months = journalFindMonths(days, today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const root = useRef<HTMLDivElement>(null);
  const at = months.indexOf(month);
  const inMonth = [...days].filter((d) => d.startsWith(month)).sort();
  // One Tab stop for all the days; the arrow keys go between them.
  const stop = inMonth.includes(today) ? today : inMonth[0];
  const turn = (by: 1 | -1, label: string) => (
    // aria-disabled, not disabled: at the last month the button keeps the keyboard.
    <button type="button" className="icon-button" aria-label={label} title={label} aria-disabled={!months[at + by]} onClick={() => months[at + by] && setMonth(months[at + by])}>
      {by > 0 ? '‹' : '›'}
    </button>
  );
  return (
    <div className="jf-days" role="group" aria-label="Go to a day" ref={root}>
      <div className="jf-month">
        {turn(1, 'Earlier month')}
        <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </select>
        {turn(-1, 'Later month')}
      </div>
      <div
        className="jf-grid"
        onKeyDown={(e) => {
          const from = e.target instanceof HTMLElement ? e.target.dataset.day : undefined;
          const to = from && !e.altKey && !e.ctrlKey && !e.metaKey ? stepDay(inMonth, from, e.key) : null;
          if (!to) return;
          e.preventDefault();
          root.current?.querySelector<HTMLElement>(`[data-day="${to}"]`)?.focus();
        }}
      >
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <span key={d} className="jf-wd" aria-hidden>
            {d}
          </span>
        ))}
        {monthGrid(`${month}-01`, 'mon')
          .flat()
          .map((d) =>
            d.startsWith(month) ? (
              <button key={d} type="button" className="jf-day" data-day={d} disabled={!days.has(d)} tabIndex={d === stop ? 0 : -1} aria-label={`${dayLabel(d)} ${d.slice(0, 4)}`} aria-current={d === today ? 'date' : undefined} onClick={() => onPick(d)}>
                {Number(d.slice(8))}
              </button>
            ) : (
              <span key={d} />
            ),
          )}
      </div>
    </div>
  );
}

/** `text` with the places in `marks` marked, as the board's search marks them. */
export function Marked({ text, marks }: { text: string; marks: [number, number][] }) {
  return (
    <>
      {marks.map(([from, to], i) => (
        <span key={from}>
          {text.slice(i ? marks[i - 1][1] : 0, from)}
          <mark className="find-mark">{text.slice(from, to)}</mark>
        </span>
      ))}
      {text.slice(marks.length ? marks[marks.length - 1][1] : 0)}
    </>
  );
}

/**
 * Marks every place `query` is found in the notes open under `root`, drawn by the browser over the text (a CSS
 * highlight), so the text boxes' own content is never touched. A browser without them shows the notes unmarked.
 */
export function useJournalMarks(root: RefObject<HTMLElement | null>, query: string) {
  useLayoutEffect(() => {
    if (!('highlights' in CSS)) return;
    const ranges: Range[] = [];
    if (query.trim()) for (const line of root.current?.querySelectorAll('.rich > div:not([data-type="hr"])') ?? []) for (const [from, to] of rangesIn(line.textContent ?? '', query)) ranges.push(rangeIn(line, from, to));
    if (ranges.length) CSS.highlights.set('journal-find', new Highlight(...ranges));
    else CSS.highlights.delete('journal-find');
  });
  useLayoutEffect(() => () => void ('highlights' in CSS && CSS.highlights.delete('journal-find')), []);
}

/** The letters `from` to `to` of a line, which may sit in several runs of their own look. */
function rangeIn(line: Element, from: number, to: number): Range {
  const range = document.createRange();
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const end = at + t.textContent!.length;
    if (from >= at && from < end) range.setStart(t, from - at);
    if (to > at && to <= end) {
      range.setEnd(t, to - at);
      break;
    }
    at = end;
  }
  return range;
}
