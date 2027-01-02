import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { JOURNAL_KNOWN_KEY, JOURNAL_NOTES, NOTE_NAME_MAX, UNTITLED_NOTE, groupJournal, isGroupOpen, isoWeek, journalBody, journalDateLine, journalDayKey, journalEntries, journalLongDate, journalPeek, journalWords, noteName, openDay, openToday, parseJournalOpen, toggleGroup, type JournalOpen } from '../model/journal';
import { dayWords, findPeek, journalDays, wordsFound } from '../model/journalFind';
import { insertTemplate } from '../model/journalTemplates';
import { buildSummaryRich, collectTodaySummary } from '../model/journalSummary';
import { newId } from '../model/cards';
import { dayKey } from '../model/completed';
import type { DayKey } from '../model/calendar';
import { rangesIn } from '../model/search';
import { deepEqual } from '../model/merge';
import { dropPlace, placeAmong, sortShift, type ListDrag } from '../model/listDrag';
import { HIGHLIGHTS, fromPlain, journalRich, sizePx, type Look, type Rich, type Toggle } from '../model/richText';
import { fontChoices } from '../model/textStyle';
import { appStore, useAppState } from '../store/appStore';
import { pomodoro } from '../store/pomodoroStore';
import { BOARD_SAVE_DELAY } from '../store/store';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { CaretIcon, CollapseAllIcon, PlusIcon, SearchIcon, TrashIcon } from './icons';
import { TemplateMenu, TemplateSheet } from './JournalTemplates';
import { JournalDays, JournalSearch, Marked, useJournalMarks } from './JournalFind';
import { RichEditor, RichReader, yellow, type RichEditorHandle } from './RichEditor';
import { SidePanel } from './SidePanel';
import { SizeBox } from './SizeBox';
import { isTextField } from './textField';
import { usePhone } from './usePhone';

/** Which year, month and week groups are open: kept on this device only, never in the board's data (owner request, 2026-10-19). */
const OPEN_KEY = 'note-board:journal-open';
const PLAIN: Look = { type: 'p', b: false, i: false, u: false, s: false };
const PLACEHOLDER = 'Write about today…';
const NOTES_PLACEHOLDER = 'Notes to keep, not tied to a day…';
/**
 * The folds the person left in this session (owner request, 2026-12-04: the first open folds everything but today's page).
 * Kept in memory only, so a reload or a closed tab starts over: nothing is saved, synced, backed up or undoable.
 * Null until the panel has been opened once.
 */
let sessionFolds: { notes: ReadonlySet<string>; days: ReadonlySet<string>; firstId: string } | null = null;
const count = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`;

/**
 * The Journal side panel (owner request, 2026-10-18): the dated notes on the Journal board, newest
 * day first. Typing goes through the store like typing on the board, so it is saved and undoable.
 * The Journal alone has rich text (owner request, 2026-10-19): the Formatting bar acts on the note
 * last typed in. The page-and-timeline design (owner pick, 2026-10-22): today is a page of its own
 * on top, with its date as the heading and the cursor ready; the earlier days are a timeline below
 * it, grouped Month > Week (Year too for other years), each day a row that shows its first line and
 * opens in place to read, with an Edit button (owner request, 2027-01-02). Only the groups holding today start open.
 */
export function JournalPanel({ onClose }: { onClose: () => void }) {
  const board = useAppState((s) => {
    const id = s.ui.journalBoard;
    if (!id) return undefined;
    return id === s.boards.open ? s.board : s.boards.others[id];
  });
  // The general notes, with those this device remembers when an older app has dropped their places
  // (2026-11-10 follow-up; see generalNotes). They are never days, whatever their names.
  // Another tab may remember them in another order (2026-11-10 follow-up): read again when it does.
  const [otherTab, setOtherTab] = useState(0);
  useEffect(() => {
    const changed = (e: StorageEvent) => {
      if (e.key === null || e.key.endsWith(JOURNAL_KNOWN_KEY)) setOtherTab((n) => n + 1);
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  const written = useMemo(() => (board ? appStore.journalGeneralNotes(board) : []), [board, otherTab]);
  useEffect(() => appStore.rememberJournalNotes(), [board]);
  // Pin today's date for this open panel so typing across midnight never folds today's note shut mid-sentence.
  const [opened] = useState(() => ({ dateLine: journalDateLine(new Date()), today: dayKey(new Date()) }));
  const entries = useMemo(() => (board ? journalEntries(board, opened.dateLine, written) : []), [board, opened.dateLine, written]);
  const { today } = opened;
  const years = useMemo(() => groupJournal(entries, today), [entries, today]);
  /** Today's note, which has the page on top (always the first entry when there is one). */
  const todayEntry = entries[0] && journalDayKey(entries[0].date) === today ? entries[0] : undefined;
  // Opening the panel shows today, so a shut group holding today opens again.
  const [choices, setChoices] = useState<JournalOpen>(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(OPEN_KEY);
    } catch {
      // Blocked storage: the defaults are used.
    }
    return openToday(parseJournalOpen(saved), today);
  });
  const isOpen = (id: string) => isGroupOpen(choices, id, today);
  const toggle = (id: string) => setChoices((was) => toggleGroup(was, id, today));
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(choices));
    } catch {
      // Not saved: it still works until the page is closed.
    }
  }, [choices]);
  const head = (id: string, label: string, level: 'year' | 'month' | 'week', entriesIn?: number) => (
    <button type="button" className={`jg-head jg-${level}`} aria-expanded={isOpen(id)} onClick={() => toggle(id)}>
      {label}
      {entriesIn !== undefined && (
        <span className="jg-count" aria-hidden>
          {count(entriesIn)}
        </span>
      )}
    </button>
  );
  // The general notes (owner request, 2026-10-29; several, with names, 2026-11-10): all folded the first time the
  // panel opens in a session, then kept as the person left them (2026-12-04; view state, like a day's fold). With none
  // written yet, one "General notes" note is shown, under the id it gets when it is first written, renamed, or has a
  // note added above it, so its sheet stays the same. Its id is kept for the session, so a fold left on it stays too.
  const [firstId] = useState(() => sessionFolds?.firstId ?? newId('k'));
  const generals = written.length ? written : [firstId];
  /** The notes shown now, for a name field that goes with its note (see finish). */
  const shown = useRef(generals);
  shown.current = generals;
  /** General notes folded, by id: all of them the first time the panel opens in a session, then as the person left them. */
  const [shutNotes, setShutNotes] = useState<ReadonlySet<string>>(() => sessionFolds?.notes ?? new Set(generals));
  /** The name being typed in a general note's header (view state until Enter or leaving the field saves it). */
  const [renaming, setRenaming] = useState<{ key: string; draft: string } | null>(null);
  // A name field has the cursor, with its text selected, each time it appears (owner decision, 2026-11-10):
  // when opened, and when its note comes back (redo, or from another device) with the name being typed.
  // It doesn't take the cursor from a field outside the panel (one typed in while the note was gone).
  const renameField = useCallback((el: HTMLInputElement | null) => {
    const now = el?.ownerDocument.activeElement;
    if (!el || (now && now !== el.ownerDocument.body && !el.closest('.side-panel')?.contains(now))) return;
    el.focus();
    el.select();
  }, []);
  /** The general note whose name button takes the keyboard back once its name field goes (Enter or Escape). */
  const refocusName = useRef<string | null>(null);
  /** The general note just moved with Alt+arrows, and which of its header buttons gets the keyboard back. */
  const refocusMove = useRef<{ key: string; cls: 'jg-notes' | 'jn-name' } | null>(null);
  /**
   * The general note being dragged by its grip (owner request, 2026-11-21; view state): its place when the
   * drag began, the place it would land in, how far the pointer has gone and its height (the others make that much room).
   */
  const [drag, setDrag] = useState<(ListDrag & { key: string }) | null>(null);
  /** Ends the drag under way (its listeners and the shifts), if there is one. */
  const dragEnd = useRef<(() => void) | null>(null);
  useEffect(() => () => dragEnd.current?.(), []);
  // Days whose fold was turned over (view state: not saved, not undoable, kept until the page is reloaded):
  // today starts open and every earlier day starts folded, showing its first line. Today's page opens again
  // each time the panel opens, with the cursor in it.
  const [turned, setTurned] = useState<ReadonlySet<string>>(() => {
    const days = new Set(sessionFolds?.days);
    if (todayEntry) days.delete(todayEntry.id);
    return days;
  });
  useEffect(() => {
    // Only earlier days' open states are carried across opens; today always opens, and folding today
    // must not leave it marked as an unfolded earlier day if the date rolls over before a reload.
    const days = new Set(turned);
    if (todayEntry) days.delete(todayEntry.id);
    sessionFolds = { notes: shutNotes, days, firstId };
  }, [shutNotes, turned, firstId, todayEntry?.id]);
  /**
   * The one day, other than today, that can be typed in now (owner request, 2027-01-02: an old day opens for reading, so
   * it isn't changed by accident). View state, kept only while its text box is shown (see the layout effect below).
   */
  const [editing, setEditing] = useState<string | null>(null);
  /** The template being written in its sheet above today's page (owner request, 2027-01-02; view state), and whether it was just made. */
  const [template, setTemplate] = useState<{ id: string; isNew: boolean; ask: number } | null>(null);
  /** The sheet was just asked for (New, Save or a pencil), so it takes the keyboard; not when it only comes back (after a search, a redo). */
  const wantSheet = useRef(false);
  const templates = useMemo(() => (board ? appStore.journalTemplates(board) : []), [board, written]);
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<RichEditorHandle>(null);
  /** The entry being typed in, so the panel keeps the keyboard if undo takes that entry away. */
  const typing = useRef<HTMLElement | null>(null);
  /** The note the Formatting bar acts on, and how its selection looks. */
  const active = useRef<RichEditorHandle | null>(null);
  const handles = useRef(new Map<string, RichEditorHandle>());
  const [look, setLook] = useState<Look>(PLAIN);
  // "Saved" shows for a moment once a change in today's page has been written.
  const [saved, setSaved] = useState(false);
  const [summaryNote, setSummaryNote] = useState('');
  const savedTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const summaryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flashSaved = () => {
    savedTimers.current.forEach(clearTimeout);
    setSaved(false);
    savedTimers.current = [setTimeout(() => setSaved(true), BOARD_SAVE_DELAY + 50), setTimeout(() => setSaved(false), BOARD_SAVE_DELAY + 1700)];
  };
  useEffect(
    () => () => {
      savedTimers.current.forEach(clearTimeout);
      clearTimeout(summaryTimer.current);
    },
    [],
  );
  // The Aa menu (style, size, font, highlight).
  const [styleOpen, setStyleOpen] = useState(false);
  // The size box's list (owner pick, 2026-10-30), open under the box.
  const [sizesOpen, setSizesOpen] = useState(false);
  const tools = useRef<HTMLDivElement>(null);

  useEffect(() => {
    active.current = first.current;
    first.current?.focusEnd();
  }, []);

  // Edit puts the cursor at the end of that day, as on today's page.
  useLayoutEffect(() => {
    if (editing) handles.current.get(editing)?.focusEnd();
  }, [editing]);

  useLayoutEffect(() => {
    // The day being edited was folded, its group was shut, or its note went away: it opens for reading next time.
    if (editing && !handles.current.has(editing)) setEditing(null);
    if (refocusName.current && !renaming) {
      root.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(refocusName.current)}"] .jn-name`)?.focus();
      refocusName.current = null;
    }
    // A note moved with Alt+arrows keeps the keyboard on the header button it was pressed on.
    if (refocusMove.current) {
      const { key, cls } = refocusMove.current;
      refocusMove.current = null;
      root.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(key)}"] .${cls}`)?.focus();
    }
    if (typing.current && !typing.current.isConnected) {
      typing.current = null;
      root.current?.focus();
    }
    // A group was shut over the note the Formatting bar was acting on: the bar shows no look.
    if (active.current && !active.current.el?.isConnected) {
      active.current = null;
      setLook(PLAIN);
    }
  });

  /**
   * The Journal's Search (owner request, 2027-01-02; view state): null while it is shut. With words in it the panel lists
   * the notes they were in when typed (`ids`; kept until the words change, so a note edited there doesn't go away), all
   * folded but those in `open`; the folds outside the search stay as they were.
   */
  const [find, setFind] = useState<{ query: string; ids: ReadonlySet<string>; open: ReadonlySet<string> } | null>(null);
  const searching = !!find?.query.trim();
  const findInput = useRef<HTMLInputElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const scroller = () => root.current?.closest('.side-panel');
  /** How far the panel was scrolled when Search opened. */
  const scrolled = useRef(0);
  /** Where the panel goes once Search has closed: the day picked, or back to how far it was scrolled. */
  const landing = useRef<{ day: string } | { scroll: number } | null>(null);
  const phone = usePhone();
  const openFind = () => {
    scrolled.current = scroller()?.scrollTop ?? 0;
    setFind({ query: '', ids: new Set(), open: new Set() });
  };
  const closeFind = (day?: string) => {
    if (!find) return;
    landing.current = day ? { day } : { scroll: scrolled.current };
    setFind(null);
  };
  const setQuery = (query: string) => {
    const has = (text: string) => !!findPeek(text, query);
    const notes = written.filter((id) => {
      const c = board?.cards[id];
      return c?.kind === 'note' && (has(noteName(c.text)) || has(journalBody(c.text)));
    });
    setFind({ query, ids: new Set([...notes, ...entries.filter((e) => has(dayWords(e))).map((e) => e.id)]), open: new Set() });
  };
  const pickDay = (key: DayKey) => {
    const ids = entries.filter((e) => journalDayKey(e.date) === key).map((e) => e.id);
    if (!ids.length) return;
    setChoices((was) => openDay(was, key, today));
    setTurned((was) => {
      const next = new Set([...was, ...ids]);
      if (key === today && todayEntry) next.delete(todayEntry.id); // turned over, today's page would be folded
      return next;
    });
    closeFind(ids[0]);
  };
  // On a phone or touch screen the search box waits for a tap, so the keyboard doesn't cover the days (as in Habits).
  useEffect(() => {
    if (!find) return;
    scroller()?.scrollTo(0, 0);
    if (!phone && !window.matchMedia?.('(pointer: coarse)').matches) findInput.current?.focus();
  }, [!find]);
  useEffect(() => {
    if (searching) scroller()?.scrollTo(0, 0);
  }, [find?.query]);
  useLayoutEffect(() => {
    const to = landing.current;
    landing.current = null;
    const box = scroller();
    if (!to || !box) return;
    if ('scroll' in to) return void (box.scrollTop = to.scroll);
    const row = root.current?.querySelector(`[data-entry="${CSS.escape(to.day)}"]`);
    if (!row || !top.current) return;
    if (to.day === todayEntry?.id) first.current?.focusEnd();
    else row.querySelector<HTMLElement>('.jg-day')?.focus({ preventScroll: true });
    box.scrollTop += row.getBoundingClientRect().top - top.current.getBoundingClientRect().bottom - 8;
  });
  useEscapeLayer(!!find, (e) => {
    const el = e.target;
    // A first Escape leaves a note's text box (or ends an input method's own typing), and one on the board or another panel isn't the search's.
    if (e.isComposing || !(el instanceof Element) || (el !== document.body && !scroller()?.contains(el)) || (isTextField(el) && el !== findInput.current)) return false;
    closeFind();
    findButton.current?.focus();
    return true;
  });
  useJournalMarks(root, find?.query ?? '');
  /** The line shown after a folded note's date or name: the one found while searching, else the first with words. */
  const peekOf = (body: string, searched = body) => {
    const hit = find && searching ? findPeek(searched, find.query) : null;
    return hit ? <Marked {...hit} /> : journalPeek(body);
  };
  const turnFound = (id: string) =>
    setFind((was) => {
      if (!was) return was;
      const open = new Set(was.open);
      if (!open.delete(id)) open.add(id);
      return { ...was, open };
    });

  // A press outside the bar, or Escape, shuts the menu.
  useOutsidePointerDown(styleOpen, tools, () => setStyleOpen(false));
  useEscapeLayer(styleOpen, () => {
    const inTools = !!tools.current?.contains(document.activeElement);
    setStyleOpen(false);
    if (inTools) leaveTools();
    return true;
  });

  /** The day being read whose words were selected last, until the cursor or another selection is made outside the bar (its size box takes the focus, and the selection with it). */
  const readSelected = useRef<Element | null>(null);
  useEffect(() => {
    const onSelection = () => {
      if (tools.current?.contains(document.activeElement)) return;
      const sel = document.getSelection();
      const read = sel && !sel.isCollapsed ? [...(root.current?.querySelectorAll('article.rich') ?? [])] : [];
      readSelected.current = read.find((el) => sel!.containsNode(el, true)) ?? null;
    };
    document.addEventListener('selectionchange', onSelection);
    return () => document.removeEventListener('selectionchange', onSelection);
  }, []);

  const act = (fn: (h: RichEditorHandle) => void) => {
    // With words of a day being read selected, the bar does nothing: that day can't be changed, and the note typed in last isn't the one meant.
    if (readSelected.current?.isConnected) return;
    const h = active.current?.el?.isConnected ? active.current : first.current;
    if (h) fn(h);
  };
  /** Takes the keyboard from the bar's menu back to the note, or to the panel when the bar has no note to work on. */
  const leaveTools = () => {
    let back = false;
    act((h) => {
      h.el?.focus({ preventScroll: true });
      back = true;
    });
    if (!back) root.current?.focus({ preventScroll: true });
  };
  // Pressing a button must not take the cursor (or the highlighted words) away from the note; the size input can take focus to type a size.
  const keep = (e: React.SyntheticEvent) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  };
  /** Whether a menu's choice is the selection's (none is when the selection has more than one: Mixed). */
  const is = (key: 'font' | 'hl', value: string) => !look.mixed?.includes(key) && (look[key] ?? '') === value;
  // The size box: the selection's size in px as shown (the old Small and Large show as 14 and 21), empty when it has more than one.
  const mixedSize = !!look.mixed?.includes('size');
  const px = Math.round(sizePx(look.size, look.type));
  const markButton = (mark: Toggle, label: string, keys: string, glyph: string) => (
    <button type="button" className={`jt-${mark}`} aria-label={label} title={`${label} (${keys})`} aria-pressed={look[mark]} onClick={() => act((h) => h.toggle(mark))}>
      {glyph}
    </button>
  );
  const listButton = (type: 'bullet' | 'number', label: string, keys: string, glyph: string) => (
    <button type="button" aria-label={label} title={`${label} (${keys})`} aria-pressed={look.type === type} onClick={() => act((h) => h.list(type))}>
      {glyph}
    </button>
  );
  const choice = (label: string, on: boolean, run: () => void, style?: React.CSSProperties) => (
    <button key={label} type="button" aria-pressed={on} style={style} onClick={run}>
      {label}
    </button>
  );

  const keepHandle = (key: string, h: RichEditorHandle | null) => {
    if (h) handles.current.set(key, h);
    else handles.current.delete(key);
  };
  /** What every text box in the panel shares: the Formatting bar follows it, and Escape leaves it. */
  const wire = (key: string) => ({
    ref: (h: RichEditorHandle | null) => keepHandle(key, h),
    onLook: (l: Look) => {
      active.current = handles.current.get(key) ?? null;
      setLook((was) => (deepEqual(was, l) ? was : l));
    },
    onFocus: (el: HTMLElement) => {
      typing.current = el;
      active.current = handles.current.get(key) ?? null;
    },
    onBlur: (el: HTMLElement) => {
      // After a blur caused by the entry going away, `typing` still names it (see above).
      queueMicrotask(() => {
        if (el.isConnected && typing.current === el) typing.current = null;
      });
    },
    // Escape leaves the text (a second Escape closes the panel), as on the board.
    onEscape: () => root.current?.focus(),
  });
  const richOf = (id: string) => {
    const card = board?.cards[id];
    return card?.kind === 'note' ? journalRich(card.text, card.rich) : fromPlain('');
  };

  const entry = (e: (typeof entries)[number], isToday: boolean) => {
    const card = board?.cards[e.id];
    const value = journalRich(card?.kind === 'note' ? card.text : '', card?.kind === 'note' ? card.rich : undefined);
    const shut = find && searching ? !find.open.has(e.id) : isToday === turned.has(e.id);
    const fold = (ev: React.MouseEvent<HTMLButtonElement>) => {
      // Folding the day holding the cursor takes the cursor to this header, not to the panel (see the layout effect above).
      if (!shut) typing.current = null;
      ev.currentTarget.focus();
      if (searching) return turnFound(e.id);
      setTurned((was) => {
        const next = new Set(was);
        if (!next.delete(e.id)) next.add(e.id);
        return next;
      });
    };
    const peek = shut ? peekOf(e.body, dayWords(e)) : '';
    const key = journalDayKey(e.date);
    const label = `Journal, ${e.date}`;
    const canType = isToday || editing === e.id;
    const text = shut ? null : !canType ? (
      <RichReader value={value} label={label} />
    ) : (
      <RichEditor
        {...wire(e.id)}
        ref={(h) => {
          if (e.id === (todayEntry ?? entries[0])?.id) first.current = h;
          keepHandle(e.id, h);
        }}
        value={value}
        label={label}
        placeholder={isToday && !e.body.trim() ? PLACEHOLDER : undefined}
        onChange={(rich, typed) => {
          appStore.setJournal(e.id, rich, typed);
          if (isToday) flashSaved();
        }}
      />
    );
    if (isToday) {
      const words = journalWords(e.body);
      const insertSummary = () => {
        clearTimeout(summaryTimer.current);
        const s = appStore.getState();
        const ws = { home: s.boards.home, boards: { ...s.boards.others, [s.boards.open]: s.board } };
        const shared = s.ui.shares.flatMap((sh) => sh.boards);
        const summary = collectTodaySummary(ws, shared, today, pomodoro.get().todayFocus);
        const nextRich = buildSummaryRich(value, summary);
        if (!nextRich) {
          setSummaryNote('Nothing logged for today yet.');
          summaryTimer.current = setTimeout(() => setSummaryNote(''), 4000);
          return;
        }
        setSummaryNote('');
        appStore.setJournal(e.id, nextRich, false);
        flashSaved();
        queueMicrotask(() => first.current?.focusEnd());
      };
      const insert = (rich: Rich) => {
        const put = insertTemplate(value, rich);
        if (put.rich !== value) {
          appStore.setJournal(e.id, put.rich, false);
          flashSaved();
        }
        queueMicrotask(() => first.current?.focusAt(put.at));
      };
      const openTemplate = (id: string | null, isNew: boolean) => {
        if (!id) return;
        closeFind();
        landing.current = null; // the sheet scrolls itself into view, not back to where the search was opened
        wantSheet.current = true;
        setTemplate((was) => ({ id, isNew, ask: (was?.ask ?? 0) + 1 }));
      };
      return (
        <section key={e.id} data-entry={e.id} className={`journal-entry journal-page${shut ? ' shut' : ''}`}>
          <h3>
            <button type="button" className="jg-head jg-day" aria-expanded={!shut} onClick={fold}>
              <span className="sr-only">{e.date}</span>
              <span className="jp-title" aria-hidden>
                {key ? journalLongDate(key) : e.date}
              </span>
              {peek && <span className="jg-peek">{peek}</span>}
              {key && (
                <span className="jp-week" aria-hidden>
                  Week {isoWeek(key)}
                </span>
              )}
            </button>
          </h3>
          {text}
          {!shut && (
            <div className="journal-foot">
              <button type="button" className="journal-summary-btn" onClick={insertSummary}>
                + Insert today’s summary
              </button>
              <TemplateMenu own={templates} blank={!e.body.trim()} onInsert={insert} onInsertOwn={(id) => insert(richOf(id))} onEdit={(id) => openTemplate(id, false)} onNew={() => openTemplate(appStore.addJournalTemplate(value), true)} />
              <span className="journal-foot-meta">
                <span>{words === 1 ? '1 word' : `${words} words`}</span>
                <span className={`journal-saved${saved ? ' on' : ''}`}>✓ Saved</span>
              </span>
              <span className="journal-summary-note" role="status">
                {summaryNote}
              </span>
            </div>
          )}
        </section>
      );
    }
    return (
      <section key={e.id} data-entry={e.id} className={`journal-entry journal-row${shut ? ' shut' : ''}`}>
        <h3>
          <button type="button" className="jg-head jg-day" aria-expanded={!shut} onClick={fold}>
            <span className="sr-only">{e.date}</span>
            <span className="jd" aria-hidden>
              <b>{key ? Number(key.slice(8)) : ''}</b>
              <span>{e.date.slice(0, 3)}</span>
            </span>
            {peek && <span className="jg-peek">{peek}</span>}
          </button>
        </h3>
        {!shut && (
          <button
            type="button"
            className="journal-edit"
            aria-label={`${canType ? 'Done editing' : 'Edit'} ${e.date}`}
            onClick={(ev) => {
              // Done: the keyboard stays on this button, not in the text box that goes (a click doesn't focus a button in Safari).
              typing.current = null;
              ev.currentTarget.focus();
              setEditing(canType ? null : e.id);
            }}
          >
            {canType ? 'Done' : 'Edit'}
          </button>
        )}
        {text}
      </section>
    );
  };

  /**
   * Dragging a general note by its grip (owner request, 2026-11-21): the note follows the pointer, up or down,
   * the others make room for it, and letting go moves it there (one undo step). A press that doesn't move, or a
   * drag back to where it was, moves nothing. Mouse, pen and touch alike (the grip takes no scrolling).
   */
  const startDrag = (key: string) => (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (ev.button !== 0 || dragEnd.current) return;
    const ids = generals;
    const els = ids.map((k) => root.current?.querySelector<HTMLElement>(`section[data-note="${CSS.escape(k)}"]`));
    const from = ids.indexOf(key);
    if (from < 0 || els.some((el) => !el)) return;
    ev.preventDefault(); // no text selected, and the cursor stays where it was typing
    // simple: the sheets' places are read once, when the drag starts; scrolling the panel while dragging isn't followed.
    const rects = els.map((el) => el!.getBoundingClientRect());
    const others = ids.filter((k) => k !== key);
    const h = rects[from].height;
    const startY = ev.clientY;
    const pointer = ev.pointerId;
    const grip = ev.currentTarget;
    grip.setPointerCapture(pointer);
    let to = from;
    let moved = false;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dy) < 4) return; // a small wobble is still a press
      moved = true;
      to = dropPlace(rects, from, dy);
      setDrag({ key, from, to, dy, h });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      grip.removeEventListener('lostpointercapture', end);
      dragEnd.current = null;
      setDrag(null);
    };
    function end(e: PointerEvent) {
      if (e.pointerId !== pointer) return;
      stop();
      if (e.type !== 'pointerup' || !moved || to === from) return;
      // The cursor stays where it was typing, even if the browser dropped it while the sheets took their new order.
      const doc = grip.ownerDocument;
      const now = doc.activeElement;
      const was = now instanceof HTMLElement && root.current?.contains(now) ? now : null;
      const sel = doc.getSelection();
      const range = was && sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      // Before the same neighbour as when the drag began, so a note added meanwhile (another device) doesn't shift it.
      appStore.moveJournalNote(key, placeAmong(appStore.journalGeneralNotes(), key, others, to));
      if (was?.isConnected && doc.activeElement !== was) {
        was.focus();
        if (range && was.contains(range.startContainer)) {
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      }
    }
    // On the window, so the drag ends even when the grip goes mid-drag (Ctrl+Z took its note away; see also dragEnd).
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    grip.addEventListener('lostpointercapture', end);
    dragEnd.current = stop;
  };
  // The dragged note went (undo, another device): the drag ends, and nothing stays shifted.
  useEffect(() => {
    if (drag && !generals.includes(drag.key)) dragEnd.current?.();
  });

  /** One general note's sheet: an arrow that folds it, its name (click to rename), the grip that drags it and the trash. */
  const generalSheet = (key: string, count: number) => {
    const card = board?.cards[key];
    const text = card?.kind === 'note' ? card.text : `${JOURNAL_NOTES}\n\n`;
    const name = noteName(text) || UNTITLED_NOTE;
    const value = journalRich(text, card?.kind === 'note' ? card.rich : undefined);
    const peek = journalPeek(journalBody(text));
    const open = find && searching ? find.open.has(key) : !shutNotes.has(key);
    const editing = renaming?.key === key ? renaming : null;
    const finish = (save: boolean) => {
      // Enter or Escape unmounts the field; a blur that follows finds `renaming` already gone. A field that
      // goes with its note (undo, or from another device) keeps the name being typed, for when the note comes back.
      if (!editing || !shown.current.includes(key)) return;
      if (save) appStore.renameJournalNote(key, editing.draft);
      setRenaming(null);
    };
    const place = generals.indexOf(key);
    const shift = drag ? sortShift(place, drag, 8) : 0; // 8px between sheets
    const lifted = drag?.key === key;
    /** Alt+Up / Alt+Down on the header's buttons move the note one place, the keyboard staying on that button. */
    const moveKeys = (ev: React.KeyboardEvent<HTMLElement>) => {
      if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
      // Only on the arrow and the name (the name field keeps its own keys).
      if (!(ev.target instanceof HTMLElement) || !ev.target.matches('.jg-notes, .jn-name')) return;
      ev.preventDefault();
      const to = place + (ev.key === 'ArrowUp' ? -1 : 1);
      if (count < 2 || to < 0 || to >= count) return;
      refocusMove.current = { key, cls: ev.target.classList.contains('jn-name') ? 'jn-name' : 'jg-notes' };
      appStore.moveJournalNote(key, to);
      if (appStore.journalGeneralNotes()[to] !== key) refocusMove.current = null; // it didn't move
    };
    return (
      <section
        key={key}
        data-note={key}
        className={`journal-notes${open ? '' : ' shut'}${lifted ? ' lifted' : drag ? ' sorting' : ''}`}
        style={shift ? { transform: `translateY(${shift}px)` } : undefined}
      >
        <h3 className="jn-head" onKeyDown={moveKeys}>
          <button
            type="button"
            className="jg-head jg-notes"
            aria-expanded={open}
            aria-label={name}
            title={open ? 'Fold' : 'Open'}
            onClick={(ev) => {
              // Folding it while it holds the cursor takes the cursor to this arrow, as a day's fold does.
              if (open) typing.current = null;
              ev.currentTarget.focus();
              if (searching) return turnFound(key);
              setShutNotes((was) => {
                const next = new Set(was);
                if (!next.delete(key)) next.add(key);
                return next;
              });
            }}
          />
          {editing ? (
            <input
              ref={renameField}
              className="jn-rename"
              aria-label="Name"
              value={editing.draft}
              maxLength={NOTE_NAME_MAX}
              onChange={(ev) => setRenaming({ key, draft: ev.target.value })}
              onKeyDown={(ev) => {
                // A key in an input method (IME), such as the Enter that picks a character, is part of the typing.
                if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
                if (ev.key === 'Enter') {
                  ev.preventDefault();
                  refocusName.current = key;
                  finish(true);
                } else if (ev.key === 'Escape') {
                  refocusName.current = key;
                  finish(false);
                }
              }}
              onBlur={() => finish(true)}
            />
          ) : (
            <button type="button" className="jn-name jp-title" aria-label={`Rename ${name}`} title="Rename" onClick={() => setRenaming({ key, draft: name })}>
              {find && searching ? <Marked text={name} marks={rangesIn(name, find.query)} /> : name}
            </button>
          )}
          {!open && !editing && peek && <span className="jg-peek">{peekOf(journalBody(text))}</span>}
          <span className="jn-tools">
            {count > 1 && (
              // Not in the Tab order: the keyboard moves a note with Alt+Up / Alt+Down on its header instead.
              <button type="button" className="jn-grip ci ci-grip" aria-label={`Drag to move “${name}”`} title="Drag to move (Alt+↑ / Alt+↓)" tabIndex={-1} onPointerDown={startDrag(key)} />
            )}
            {count > 1 && (
              <button
                type="button"
                className="jn-del"
                aria-label={`Delete “${name}”`}
                title="Delete"
                onClick={() => {
                  appStore.deleteJournalNote(key);
                  root.current?.focus(); // the button goes with its note; Ctrl+Z in the panel brings it back
                }}
              >
                <TrashIcon />
              </button>
            )}
          </span>
        </h3>
        {open && (
          <RichEditor {...wire(key)} value={value} label={name} placeholder={peek ? undefined : NOTES_PLACEHOLDER} onChange={(rich, typed) => appStore.setJournalNotes(rich, typed, key)} />
        )}
      </section>
    );
  };

  const thisYear = today.slice(0, 4);
  const timeline = years.flatMap((y) => {
    const months = y.months
      .map((m) => ({ ...m, weeks: m.weeks.map((w) => ({ ...w, rest: w.entries.filter((e) => e.id !== todayEntry?.id) })).filter((w) => w.rest.length) }))
      .filter((m) => m.weeks.length)
      .map((m) => ({ ...m, total: m.weeks.reduce((n, w) => n + w.rest.length, 0) })); // counts are the rows under the header (today's note is on its page)
    if (!months.length) return [];
    const inner = months.map((m) => (
      <div key={m.id} className="jg">
        {head(m.id, m.label, 'month', m.total)}
        {isOpen(m.id) &&
          m.weeks.map((w) => (
            <div key={w.id} className="jg">
              {head(w.id, w.label, 'week', isOpen(w.id) ? undefined : w.rest.length)}
              {isOpen(w.id) && w.rest.map((e) => entry(e, false))}
            </div>
          ))}
      </div>
    ));
    // This year has no header of its own (its months are enough); another year is a group like the rest.
    return y.id === thisYear
      ? inner
      : [
          <div key={y.id} className="jg">
            {head(y.id, y.label, 'year')}
            {isOpen(y.id) && inner}
          </div>,
        ];
  });

  // The one + for all the general notes (owner request, 2026-11-11; moved into the panel's header, beside the ×, the same day):
  // adds a note at the top of the list. Only with a Journal board to write into, like the days.
  const addButton = board && (
    <button
      type="button"
      className="icon-button jn-add"
      aria-label="Add a general note"
      title="Add a general note"
      onClick={() => {
        closeFind();
        const added = appStore.addJournalNote(generals[0]);
        if (added) setRenaming({ key: added, draft: UNTITLED_NOTE });
      }}
    >
      <PlusIcon />
    </button>
  );

  // Fold all (owner request, 2026-11-21: "General notes only"): directly left of the +, it folds every general
  // note at once, or, when every one is folded, opens them all. The days are left as they are. View state, as each fold is.
  const allShut = generals.every((k) => shutNotes.has(k));
  const foldAllLabel = allShut ? 'Unfold all general notes' : 'Fold all general notes';
  const foldAllButton = board && (
    <button
      type="button"
      className="icon-button jn-fold-all"
      aria-label={foldAllLabel}
      title={foldAllLabel}
      onClick={(ev) => {
        // Folding the note that holds the cursor: the keyboard stays on this button (a click doesn't focus a button in Safari).
        if (!allShut && typing.current?.closest('.journal-notes')) typing.current = null;
        ev.currentTarget.focus();
        closeFind();
        setShutNotes(allShut ? new Set() : new Set(generals));
      }}
    >
      <CollapseAllIcon expand={allShut} />
    </button>
  );

  // The template being written. Gone (deleted, undone, or from another device), so is its sheet.
  const writing = template && templates.find((t) => t.id === template.id);
  const doneTemplate = () => {
    typing.current = null;
    setTemplate(null);
    // Today's page folded: the panel takes the keyboard, so Ctrl+Z stays the Journal's.
    if (first.current) first.current.focusEnd();
    else root.current?.focus();
  };
  const templateSheet = template && writing && (
    <TemplateSheet
      key={writing.id}
      name={writing.name}
      isNew={template.isNew}
      ask={template.ask}
      claim={() => {
        const wanted = wantSheet.current;
        wantSheet.current = false;
        return wanted;
      }}
      onRename={(name) => appStore.renameJournalTemplate(writing.id, name)}
      onDelete={() => {
        appStore.deleteJournalTemplate(writing.id);
        // The panel takes the keyboard, not a text box (as a general note's trash): on a phone the Undo message stays in sight.
        typing.current = null;
        setTemplate(null);
        root.current?.focus();
      }}
      onDone={doneTemplate}
      toText={() => handles.current.get(writing.id)?.focusEnd()}
      // From the name field the Formatting bar acts on this template, not on the note typed in before.
      onName={() => {
        active.current = handles.current.get(writing.id) ?? null;
        setLook(PLAIN);
      }}
    >
      <RichEditor {...wire(writing.id)} value={richOf(writing.id)} label={`Template, ${writing.name}`} placeholder="Headings or questions to start a page with…" onChange={(rich, typed) => appStore.setJournal(writing.id, rich, typed)} />
    </TemplateSheet>
  );

  // The notes found, in place of the whole Journal: general notes, today's page, then the days under their month.
  const noteHits = find && searching ? written.filter((id) => find.ids.has(id)) : [];
  const dayHits = find && searching ? entries.filter((e) => find.ids.has(e.id)) : [];
  const results = (
    <>
      {noteHits.map((id) => generalSheet(id, 1))}
      {todayEntry && dayHits.includes(todayEntry) && entry(todayEntry, true)}
      {groupJournal(
        dayHits.filter((e) => e !== todayEntry),
        today,
      ).flatMap((y) =>
        y.months.map((m) => (
          <div key={m.id} className="jg">
            <div className="jg-month jf-in">
              {m.label} {y.label}
            </div>
            {m.weeks.flatMap((w) => w.entries.map((e) => entry(e, false)))}
          </div>
        )),
      )}
    </>
  );
  const findLabel = 'Search the Journal or go to a day';

  return (
    <SidePanel
      title="Journal"
      onClose={onClose}
      actions={
        <>
          {board && (
            <button type="button" className="icon-button" aria-label={findLabel} title={findLabel} aria-expanded={!!find} ref={findButton} onClick={() => (find ? closeFind() : openFind())}>
              <SearchIcon />
            </button>
          )}
          {foldAllButton}
          {addButton}
        </>
      }
    >
      <div className="journal-panel" tabIndex={-1} ref={root}>
        <div className="journal-top" ref={top}>
          <div className="journal-tools" role="toolbar" aria-label="Formatting" ref={tools} onPointerDown={keep} onMouseDown={keep}>
            {markButton('b', 'Bold', 'Ctrl+B', 'B')}
            {markButton('i', 'Italic', 'Ctrl+I', 'I')}
            {markButton('u', 'Underline', 'Ctrl+U', 'U')}
            {markButton('s', 'Strikethrough', 'Ctrl+Shift+X', 'S')}
            <span className="jt-sep" aria-hidden />
            {listButton('bullet', 'Bulleted list', 'Ctrl+Shift+8', '•')}
            {listButton('number', 'Numbered list', 'Ctrl+Shift+7', '1.')}
            <button type="button" aria-label="Divider" title="Divider (Alt+I, then R)" onClick={() => act((h) => h.divider())}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
                <path d="M2 8h12" />
                <path d="M4 3.5h8M4 12.5h8" opacity="0.45" />
              </svg>
            </button>
            <span className="jt-sep" aria-hidden />
            <button type="button" className="jt-hl" aria-label="Highlight yellow" title="Highlight yellow (Ctrl+Shift+H)" aria-pressed={yellow(look)} onClick={() => act((h) => h.highlight())}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M3 11.5l5.6-5.6 2.5 2.5L5.5 14H3zM9.2 5.3L11 3.5l2 2-1.8 1.8M3 14h3" />
              </svg>
            </button>
            <button type="button" className="jt-aa" aria-label="Text style" title="Style, size, font and highlight" aria-haspopup="true" aria-expanded={styleOpen} onClick={() => {
                setSizesOpen(false); // the size list starts shut each time the menu opens
                setStyleOpen((o) => !o);
              }}>
              <span aria-hidden>
                <b>A</b>
                <small>a</small>
              </span>
              <CaretIcon />
            </button>
            {styleOpen && (
              <div className="jt-menu" role="group" aria-label="Text style">
                <div className="jt-row">
                  <span className="jt-label">Style</span>
                  <div className="jt-mini" role="group" aria-label="Style">
                    {choice('Normal', look.type === 'p', () => act((h) => h.setType('p')))}
                    {choice('Heading 1', look.type === 'h1', () => act((h) => h.setType('h1')))}
                    {choice('Heading 2', look.type === 'h2', () => act((h) => h.setType('h2')))}
                  </div>
                </div>
                <div className="jt-row">
                  <span className="jt-label">Size</span>
                  <SizeBox
                    px={mixedSize ? null : px}
                    open={sizesOpen}
                    onToggle={() => setSizesOpen((o) => !o)}
                    onStep={(dir) => act((h) => h.stepSize(dir))}
                    onPick={(n) => {
                      act((h) => h.setSize(n));
                      setSizesOpen(false);
                    }}
                    onDone={() => {
                      setSizesOpen(false);
                    leaveTools();
                    }}
                  />
                </div>
                <div className="jt-row">
                  <span className="jt-label">Font</span>
                  <div className="jt-fonts" role="group" aria-label="Font">
                    {fontChoices(false, look.font).map((f) => choice(f.label, is('font', f.key === 'sans' ? '' : f.key), () => act((h) => h.setMark('font', f.key === 'sans' ? undefined : f.key)), { fontFamily: `var(--font${f.key === 'sans' ? '' : `-${f.key}`})` }))}
                  </div>
                </div>
                <div className="jt-row">
                  <span className="jt-label">Highlight</span>
                  <div className="jt-hls" role="group" aria-label="Highlight">
                    {HIGHLIGHTS.map((c) => (
                      <button key={c} type="button" className="jt-dot" data-hl={c} aria-label={c[0].toUpperCase() + c.slice(1)} title={c[0].toUpperCase() + c.slice(1)} aria-pressed={is('hl', c)} onClick={() => act((h) => h.setMark('hl', c))} />
                    ))}
                    {choice('None', is('hl', ''), () => act((h) => h.setMark('hl', undefined)))}
                  </div>
                </div>
              </div>
            )}
          </div>
          {find && (
            <JournalSearch
              input={findInput}
              query={find.query}
              found={searching ? wordsFound(dayHits.length, noteHits.length) : ''}
              onQuery={setQuery}
              onDown={() => root.current?.querySelector<HTMLElement>(searching ? '.journal-notes .jg-notes, .journal-entry .jg-day' : '.jf-day[tabindex="0"]')?.focus()}
              onClose={() => {
                closeFind();
                findButton.current?.focus();
              }}
            />
          )}
        </div>
        {find && !searching && <JournalDays days={journalDays(entries, today)} today={today} onPick={pickDay} />}
        {searching ? (
          results
        ) : (
          <>
            {board && generals.map((id) => generalSheet(id, generals.length))}
            {templateSheet}
            {todayEntry && entry(todayEntry, true)}
            {timeline}
          </>
        )}
      </div>
    </SidePanel>
  );
}
