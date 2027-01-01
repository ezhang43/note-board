import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { dayLabel, monthGrid, MONTH_NAMES, MONTHS, weekDays, weekStart, type DayKey } from '../model/calendar';
import { archivedHabits, doneToday, habitColor, habitList, habitViewLabel, habitYear, isHabitViewNow, moveHabitView, periodCount, tickedDays, weekCount, type HabitView } from '../model/habits';
import { journalLongDate } from '../model/journal';
import { BOLD_KEYS, PALETTE, type BoldKey } from '../model/palette';
import type { TodoCard } from '../model/types';
import { appStore, useAppState } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { AntLine } from './ants';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { CheckIcon, HabitsIcon, MoreIcon, PlusIcon, TrashIcon } from './icons';
import { useListDrag } from './useListDrag';
import { usePhone } from './usePhone';
import { useToday } from './useToday';
import { WeightCard } from './WeightCard';

/**
 * The Habits button (owner request, 2026-10-19): opens the Habits side panel, or closes it. By the
 * zoom control, or a tile in the ⋯ panel on a phone (`labelled`), next to Journal.
 */
export function HabitsButton({ labelled = false, onOpen }: { labelled?: boolean; onOpen?: () => void }) {
  const open = useAppState((s) => s.ui.sidePanel === 'habits');
  return (
    <button
      type="button"
      className={labelled ? 'tb-button' : 'help-button dock-tool'}
      aria-label="Habits"
      title="Track daily habits"
      aria-pressed={open}
      onClick={() => {
        if (appStore.openHabits() === 'loading') collab.setNotice('Your shared boards are still loading. Try again in a moment.');
        onOpen?.();
      }}
    >
      <HabitsIcon />
      Habits
    </button>
  );
}

/**
 * The Habits side panel (owner request, 2026-10-19; Month and Year views 2026-10-20; the Ledger
 * design, owner pick 2026-10-22): each habit on the Habits board as a row of one sheet, for a week
 * (the weekdays once at the top, a tick for each day), a month (days to tick) or a year (view only),
 * and a row to add one. Every change goes through the store, so it is saved, synced and undoable
 * (Ctrl+Z here). Which view and which week, month or year is shown is view state: it isn't saved,
 * and the panel opens on this week.
 */
const VIEWS: HabitView[] = ['week', 'month', 'year'];
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** What a habit's count says: "3 of 7 this week" (or "3/7" in a narrow panel), "18 of 21 days", "233 days". */
function Count({ habit, view, shown, today }: { habit: TodoCard; view: HabitView; shown: DayKey; today: DayKey }) {
  if (view === 'week') {
    const n = weekCount(habit, shown);
    return (
      <span className="habit-count">
        <span className="habit-count-long">{n} of 7 this week</span>
        <span className="habit-count-short" aria-hidden>
          {n}/7
        </span>
      </span>
    );
  }
  const { ticked, of } = periodCount(habit, view, shown, today);
  return <span className="habit-count">{view === 'month' && of > 0 ? `${ticked} of ${Math.max(of, ticked)} days` : `${ticked} ${ticked === 1 ? 'day' : 'days'}`}</span>;
}

/** The ⋯ on a habit: rename it, give it one of the 8 bold colors (or the default green), archive it, or delete it. */
function HabitMenu({ habit, onRename }: { habit: TodoCard; onRename: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const color = habitColor(habit);
  // A press outside, or Escape, shuts it.
  useOutsidePointerDown(open, root, () => setOpen(false));
  useEscapeLayer(open, () => {
    setOpen(false);
    button.current?.focus();
    return true;
  });
  const pick = (key: BoldKey | null) => {
    appStore.setHabitColor(habit.id, key);
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div className="habit-menu-wrap" ref={root}>
      <button ref={button} type="button" className="icon-button habit-more" aria-label={`More for ${habit.title || 'habit'}`} aria-haspopup="true" aria-expanded={open} title="More" onClick={() => setOpen((o) => !o)}>
        <MoreIcon />
      </button>
      {open && (
        <div className="habit-menu" role="group" aria-label={`Options for ${habit.title || 'habit'}`}>
          <button
            type="button"
            className="habit-menu-item"
            onClick={() => {
              setOpen(false);
              onRename();
            }}
          >
            Rename
          </button>
          <div className="habit-menu-label">Color</div>
          <div className="habit-swatches" role="radiogroup" aria-label="Color">
            <button type="button" role="radio" aria-checked={color === null} aria-label="Default" title="Default" className="habit-swatch" onClick={() => pick(null)} />
            {BOLD_KEYS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={color === k} aria-label={PALETTE[k].label} title={PALETTE[k].label} className="habit-swatch" data-hc={k} onClick={() => pick(k)} />
            ))}
          </div>
          <button
            type="button"
            className="habit-menu-item"
            onClick={() => {
              setOpen(false);
              button.current?.focus(); // as for Delete below
              appStore.archiveHabit(habit.id);
            }}
          >
            Archive habit
          </button>
          <button
            type="button"
            className="habit-menu-item habit-menu-delete"
            onClick={() => {
              setOpen(false);
              button.current?.focus(); // the habit's row goes; focus is then kept in the panel (see `focused`)
              appStore.deleteHabit(habit.id); // at once, with the Undo message (owner, 2026-10-22)
            }}
          >
            Delete habit
          </button>
        </div>
      )}
    </div>
  );
}

/** The archived habits (owner request, 2027-01-02), folded under the sheet: each with how many days it keeps, Restore and Delete. */
function Archived({ habits }: { habits: TodoCard[] }) {
  if (!habits.length) return null;
  return (
    <details className="habits-archived">
      <summary>
        Archived · {habits.length}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <ul>
        {habits.map((h) => {
          const kept = tickedDays(h).size;
          const name = h.title || 'Habit';
          return (
            <li key={h.id} data-hc={habitColor(h) ?? undefined}>
              <span className="habit-old-name">{name}</span>
              <span className="habit-count">
                {kept} {kept === 1 ? 'day' : 'days'}
              </span>
              <button type="button" className="habit-restore" aria-label={`Restore “${name}”`} title="Put it back in the list" onClick={() => appStore.restoreHabit(h.id)}>
                Restore
              </button>
              <button type="button" className="icon-button habit-old-delete" aria-label={`Delete “${name}”`} title="Delete" onClick={() => appStore.deleteHabit(h.id)}>
                <TrashIcon />
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function HabitsPanel() {
  const board = useAppState((s) => {
    const id = appStore.habitsBoard();
    if (!id) return undefined;
    return id === s.boards.open ? s.board : s.boards.others[id];
  });
  const habits = useMemo(() => (board ? habitList(board) : []), [board]);
  const archived = useMemo(() => (board ? archivedHabits(board) : []), [board]);
  const today = useToday();
  const [view, setView] = useState<HabitView>('week');
  const [shown, setShown] = useState<DayKey>(today); // any day in the week, month or year on show
  // A new day in another week, month or year: what is shown moves on with it, unless the person was looking at another one.
  const [lastToday, setLastToday] = useState(today);
  if (today !== lastToday) {
    setLastToday(today);
    if (isHabitViewNow(view, shown, lastToday) && !isHabitViewNow(view, shown, today)) setShown(today);
  }
  const year = useMemo(() => (view === 'year' ? habitYear(shown) : []), [view, shown]);
  const [name, setName] = useState('');
  // On a phone or touch screen the keyboard would pop up and cover the day boxes, so it waits for a tap.
  const phone = usePhone();
  const touch = phone || (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  const root = useRef<HTMLDivElement>(null);
  const newBox = useRef<HTMLInputElement>(null);
  /** With no habits the sheet shows only "Add a habit"; pressing it swaps in the box (one way to add, job 185). */
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (adding) newBox.current?.focus();
  }, [adding]);
  // The first habit moves the box from the empty card to the foot of the list: the cursor goes with it, ready for the next.
  const keepCursor = useRef(false);
  /** What in the panel had the keyboard last, so it stays in the panel when undo or delete takes that away. */
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (focused.current && !focused.current.isConnected) {
      focused.current = null;
      root.current?.focus();
    }
  });
  // The new-habit box has the cursor when the panel opens (it sits below the habits, so the panel isn't scrolled to it).
  const touchAtOpen = useRef(touch);
  useEffect(() => {
    if (!touchAtOpen.current) newBox.current?.focus({ preventScroll: true });
  }, []);
  // The weekdays stick under the view bar while the habits scroll: the bar's height tells where.
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const set = () => root.current?.style.setProperty('--bar-h', `${el.offsetHeight - 8}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const add = () => {
    if (appStore.addHabit(name)) {
      setName('');
      if (adding) keepCursor.current = true;
      setAdding(false);
    }
  };
  // Escape leaves a text box (a second Escape closes the panel), as on the board.
  const leave = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') root.current?.focus();
  };

  const n = habits.length;
  useEffect(() => {
    if (n > 0 && keepCursor.current) {
      keepCursor.current = false;
      newBox.current?.focus();
    }
  }, [n]);
  const done = doneToday(habits, today);
  const weekday = journalLongDate(today).split(',')[0];
  const newRow = (
    <form
      className="habit-new"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <PlusIcon size={16} />
      <input ref={newBox} type="text" aria-label="New habit" placeholder="New habit" enterKeyHint="done" value={name} onChange={(e) => setName(e.currentTarget.value)} onKeyDown={leave} onBlur={() => !name.trim() && setAdding(false)} />
    </form>
  );

  /** One habit's name (editable in place), its count and its ⋯; `inputs` has the name boxes so Rename can focus one. */
  const inputs = useRef(new Map<string, HTMLInputElement>());
  // Rearranging (owner request, 2027-01-02): the grip drags a habit's row in the Week view, and Alt+Up / Alt+Down on
  // its name or ⋯ move it one place in any view.
  const sort = useListDrag(
    habits.map((h) => h.id),
    (id) => inputs.current.get(id)?.closest<HTMLElement>('.habit'),
    (id, to) => {
      appStore.moveHabit(id, to);
      // The keyboard may have been in the New habit box or on the board behind, where Ctrl+Z would undo something else.
      root.current?.focus({ preventScroll: true });
    },
  );
  const moveKeys = (place: number) => (e: React.KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const from = e.target;
    if (!(from instanceof HTMLElement) || !from.matches('input, .habit-more')) return;
    e.preventDefault();
    const to = place + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= n) return;
    flushSync(() => appStore.moveHabit(habits[place].id, to));
    from.focus(); // the browser drops the keyboard as the row moves
  };
  const head = (h: TodoCard, place: number) => (
    <div className="habit-head" onKeyDown={moveKeys(place)}>
      <input
        type="text"
        aria-label="Habit name"
        placeholder="Habit name"
        value={h.title}
        ref={(el) => {
          if (el) inputs.current.set(h.id, el);
          else inputs.current.delete(h.id);
        }}
        onChange={(e) => appStore.renameHabit(h.id, e.currentTarget.value)}
        onKeyDown={leave}
      />
      <Count habit={h} view={view} shown={shown} today={today} />
      {view === 'week' && n > 1 && (
        // Not in the Tab order: the keyboard uses Alt+Up / Alt+Down. Only in the Week view, where the habits are one plain list.
        <button type="button" className="habit-grip ci ci-grip" aria-label={`Drag to move “${h.title || 'Habit'}”`} title="Drag to move (Alt+↑ / Alt+↓)" tabIndex={-1} onPointerDown={sort.start(h.id)} />
      )}
      <HabitMenu
        habit={h}
        onRename={() => {
          inputs.current.get(h.id)?.focus();
          inputs.current.get(h.id)?.select();
        }}
      />
    </div>
  );

  return (
    <div
      className={`habits-panel${phone ? ' is-phone' : ''}`}
      tabIndex={-1}
      ref={root}
      onFocus={(e) => (focused.current = e.target)}
      onBlur={(e) => {
        // Leaving the panel; a blur caused by the box going away keeps `focused` (see above).
        const el = e.target;
        queueMicrotask(() => {
          if (el.isConnected && focused.current === el && !root.current?.contains(document.activeElement)) focused.current = null;
        });
      }}
    >
      <p className="habits-sub">
        {n === 0 ? (
          journalLongDate(today)
        ) : done === n ? (
          <>
            {weekday} ·{' '}
            <span className="habits-alldone">
              <CheckIcon /> All {n} done
            </span>
          </>
        ) : (
          `${weekday} · ${done} of ${n} done`
        )}
      </p>
      <div className="habit-viewbar" ref={bar}>
        <div className="habit-seg" role="group" aria-label="View">
          <span className="habit-seg-thumb" style={{ transform: `translateX(${VIEWS.indexOf(view) * 100}%)` }} aria-hidden />
          {VIEWS.map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        <div className="habit-nav">
          <span className="habit-nav-label" aria-live="polite">
            {habitViewLabel(view, shown)}
          </span>
          {!isHabitViewNow(view, shown, today) && (
            <button type="button" className="habit-today" onClick={() => setShown(today)}>
              Today
            </button>
          )}
          <span className="habit-steps">
            <button type="button" className="habit-step" aria-label={`Previous ${view}`} title={`Previous ${view}`} onClick={() => setShown(moveHabitView(view, shown, -1))}>
              ‹
            </button>
            <button type="button" className="habit-step" aria-label={`Next ${view}`} title={`Next ${view}`} onClick={() => setShown(moveHabitView(view, shown, 1))}>
              ›
            </button>
          </span>
        </div>
      </div>
      <WeightCard board={board} view={view} shown={shown} today={today} onShow={setShown} />
      <div className={`habit-sheet habit-sheet-${view}`}>
        {n === 0 && (
          <div className="habits-empty">
            <AntLine />
            <h3>{archived.length ? 'No habits in your list' : 'No habits yet'}</h3>
            <p>Add one, then tick each day you do it.</p>
            {adding ? (
              newRow
            ) : (
              <button type="button" className="tb-button habits-empty-add" onClick={() => setAdding(true)}>
                <PlusIcon /> Add a habit
              </button>
            )}
          </div>
        )}
        {n > 0 && view === 'week' && (
          <div className="habit-days-head" aria-hidden>
            {weekDays(weekStart(shown)).map((d, i) => (
              <span key={d} className={`habit-dh${d === today ? ' today' : ''}`}>
                <span className="habit-wd">{WEEKDAYS[i]}</span>
                <span className="habit-dn">{Number(d.slice(8))}</span>
              </span>
            ))}
          </div>
        )}
        <div className="habit-rows">
          {habits.map((h, place) => {
            const { cls, style } = sort.look(h.id, place);
            const ticked = tickedDays(h);
            const color = habitColor(h);
            const dayButton = (d: DayKey, children: React.ReactNode) => (
              <button
                key={d}
                type="button"
                className={`habit-day${d > today ? ' ahead' : ''}`}
                aria-label={`${h.title || 'Habit'}, ${dayLabel(d)}`}
                aria-pressed={ticked.has(d)}
                aria-current={d === today ? 'date' : undefined}
                onClick={() => appStore.toggleHabitDay(h.id, d)}
              >
                {children}
              </button>
            );
            return (
              <section key={h.id} className={`habit${cls}`} style={style} data-hc={color ?? undefined}>
                {head(h, place)}
                {view === 'week' && (
                  <div className="habit-week">
                    {weekDays(weekStart(shown)).map((d) =>
                      dayButton(
                        d,
                        <span className="habit-tk" aria-hidden>
                          <CheckIcon />
                        </span>,
                      ),
                    )}
                  </div>
                )}
                {view === 'month' && (
                  <div className="habit-cal">
                    {WEEKDAYS.map((w, i) => (
                      <span key={i} className="habit-cal-wd" aria-hidden>
                        {w}
                      </span>
                    ))}
                    {monthGrid(shown, 'mon')
                      .flat()
                      .map((d) =>
                        d.slice(0, 7) === shown.slice(0, 7)
                          ? dayButton(
                              d,
                              <span className="habit-num" aria-hidden>
                                {Number(d.slice(8))}
                              </span>,
                            )
                          : <span key={d} />,
                      )}
                  </div>
                )}
                {view === 'year' && (
                  <div className="habit-year">
                    <span aria-hidden />
                    {Array.from({ length: 31 }, (_, i) => (
                      <span key={i} className="habit-year-day" aria-hidden>
                        {i === 0 || (i + 1) % 5 === 0 ? i + 1 : ''}
                      </span>
                    ))}
                    {year.map(({ month, days: inMonth }, m) => (
                      <Fragment key={month}>
                        <button
                          type="button"
                          className="habit-year-month"
                          aria-label={`${MONTH_NAMES[m]} ${month.slice(0, 4)}, ${inMonth.filter((d) => ticked.has(d)).length} ticked`}
                          aria-current={month.slice(0, 7) === today.slice(0, 7) ? 'date' : undefined}
                          onClick={() => {
                            setView('month');
                            setShown(month);
                          }}
                        >
                          {MONTHS[m]}
                        </button>
                        {Array.from({ length: 31 }, (_, i) => {
                          const d = inMonth[i];
                          const cls = !d ? 'none' : `${ticked.has(d) ? 'on' : ''} ${d > today ? 'ahead' : ''} ${d === today ? 'today' : ''}`;
                          return <span key={i} className={`habit-sq ${cls}`} aria-hidden />;
                        })}
                      </Fragment>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        {n > 0 && newRow}
      </div>
      <Archived habits={archived} />
    </div>
  );
}
