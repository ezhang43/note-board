import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockText, POMODORO_KEY, timeLeft } from '../model/pomodoro';
import { createPomodoro } from './pomodoro';
import { createStore } from './store';

const MIN = 60_000;

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
}

describe('the side panel', () => {
  it('takes the right-hand spot from Version history, and it takes it back: one at a time', () => {
    const s = createStore(null);
    const open = () => {
      const { sidePanel, historyOpen } = s.getState().ui;
      return { sidePanel, historyOpen };
    };
    s.toggleSidePanel('pomodoro');
    expect(open()).toEqual({ sidePanel: 'pomodoro', historyOpen: false });
    s.toggleHistory();
    expect(open()).toEqual({ sidePanel: null, historyOpen: true });
    s.toggleSidePanel('pomodoro');
    expect(open()).toEqual({ sidePanel: 'pomodoro', historyOpen: false });
    s.toggleSidePanel('pomodoro');
    expect(open()).toEqual({ sidePanel: null, historyOpen: false });
  });

  it('closeSidePanel closes only the panel named (the calendar on a sign-out, code review 2026-11-29), and is not undoable', () => {
    const s = createStore(null);
    s.toggleSidePanel('calendar');
    s.closeSidePanel('journal');
    expect(s.getState().ui.sidePanel).toBe('calendar');
    s.closeSidePanel('calendar');
    expect(s.getState().ui.sidePanel).toBeNull();
    s.closeSidePanel('calendar');
    expect(s.getState().ui.sidePanel).toBeNull();
    expect(s.undoMarks().undo).toBe(0);
  });
});

/** What a device has saved with "Keep counting past 0:00" unticked: a focus round moves on to its break by itself. */
const MOVES_ON = { [POMODORO_KEY]: JSON.stringify({ settings: { keepCounting: false } }) };

describe('the focus timer on this device', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it('saves the end time when started, under its own key', () => {
    const storage = memory();
    const t = createPomodoro(storage);
    t.start();
    expect(JSON.parse(storage.data[POMODORO_KEY]).timer.endsAt).toBe(1_000_000 + 25 * MIN);
  });

  it('when a round ends it moves on to the break and says so once', () => {
    const onRoundEnd = vi.fn();
    const t = createPomodoro(memory(MOVES_ON), { onRoundEnd });
    const seen = vi.fn();
    t.subscribe(seen);
    t.start();
    vi.advanceTimersByTime(25 * MIN - 1);
    expect(onRoundEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onRoundEnd).toHaveBeenCalledTimes(1);
    expect(onRoundEnd).toHaveBeenCalledWith('focus', expect.objectContaining({ timer: expect.objectContaining({ phase: 'short' }) }));
    expect(t.get().timer.phase).toBe('short');
    expect(seen).toHaveBeenCalled();
  });

  it('a paused round keeps its time left through a long wait and a reload (job #156)', () => {
    const storage = memory();
    const t = createPomodoro(storage);
    t.start();
    vi.advanceTimersByTime(5 * MIN);
    t.pause();
    vi.setSystemTime(Date.now() + 3 * 60 * MIN);
    const again = createPomodoro(memory(storage.data));
    expect(again.get().timer).toMatchObject({ phase: 'focus', endsAt: null, left: 20 * MIN });
  });

  it('pausing or resetting stops the round from ending', () => {
    const onRoundEnd = vi.fn();
    const t = createPomodoro(memory(), { onRoundEnd });
    t.start();
    t.pause();
    vi.advanceTimersByTime(60 * MIN);
    t.start();
    t.reset();
    vi.advanceTimersByTime(60 * MIN);
    expect(onRoundEnd).not.toHaveBeenCalled();
  });

  it('keeps running across a reload: a new page picks up the saved end time', () => {
    const storage = memory();
    createPomodoro(storage).start();
    vi.advanceTimersByTime(10 * MIN);
    const onRoundEnd = vi.fn();
    const again = createPomodoro(memory(storage.data), { onRoundEnd }); // the old page is gone: a copy of what it saved
    expect(timeLeft(again.get(), Date.now())).toBe(15 * MIN);
    vi.advanceTimersByTime(15 * MIN);
    expect(onRoundEnd).toHaveBeenCalledTimes(1);
  });

  it('a round that ended while the page was closed has moved on when it opens, without a chime', () => {
    const storage = memory(MOVES_ON);
    createPomodoro(storage).start();
    vi.setSystemTime(Date.now() + 40 * MIN);
    const onRoundEnd = vi.fn();
    const again = createPomodoro(storage, { onRoundEnd });
    expect(again.get().timer.phase).toBe('short');
    expect(onRoundEnd).not.toHaveBeenCalled();
  });

  it('asks to show notifications on the first Start only', () => {
    const storage = memory();
    const askToNotify = vi.fn();
    const t = createPomodoro(storage, { askToNotify });
    t.start();
    t.pause();
    t.start();
    createPomodoro(storage, { askToNotify }).start();
    expect(askToNotify).toHaveBeenCalledTimes(1);
  });

  it('remembers the lengths and the mute switch', () => {
    const storage = memory();
    const t = createPomodoro(storage);
    t.setLength('focus', 40);
    t.setMuted(true);
    expect(createPomodoro(storage).get().settings).toEqual({ focus: 40, short: 5, long: 15, muted: true, volume: 50, keepCounting: true });
  });

  it('a saved round longer than any allowed length (the clock was wrong) starts again stopped', () => {
    const storage = memory();
    createPomodoro(storage).start();
    vi.setSystemTime(Date.now() - 365 * 24 * 60 * MIN); // the clock is put back a year
    const again = createPomodoro(storage, { onRoundEnd: vi.fn() });
    expect(again.get().timer).toEqual({ phase: 'focus', round: 1, endsAt: null, left: null });
  });

  it('follows changes made in another tab, and only one tab chimes for a round', () => {
    const storage = memory(MOVES_ON);
    const ends = vi.fn();
    const a = createPomodoro(storage, { onRoundEnd: ends });
    const b = createPomodoro(storage, { onRoundEnd: ends });
    a.start();
    b.reload(); // the browser tells tab B that the saved timer changed
    expect(b.get().timer.endsAt).toBe(a.get().timer.endsAt);
    b.setLength('short', 7); // doesn't stop tab A's round
    a.reload();
    expect(a.get().timer.endsAt).not.toBeNull();
    vi.advanceTimersByTime(25 * MIN);
    expect(a.get().timer.phase).toBe('short');
    expect(b.get().timer.phase).toBe('short');
    expect(ends).toHaveBeenCalledTimes(1); // the second tab finds it already done
  });

  it('keeps going, with its chime, when the device storage is full (nothing could be saved)', () => {
    const data: Record<string, string> = { ...MOVES_ON };
    let full = false;
    const storage = {
      getItem: (k: string) => data[k] ?? null,
      setItem: (k: string, v: string) => {
        if (full) throw new Error('QuotaExceededError');
        data[k] = v;
      },
    };
    const onRoundEnd = vi.fn();
    const t = createPomodoro(storage, { onRoundEnd });
    full = true;
    t.start();
    vi.advanceTimersByTime(25 * MIN);
    expect(onRoundEnd).toHaveBeenCalledTimes(1);
    expect(t.get().timer.phase).toBe('short');
  });

  // Owner request, 2027-01-02: "focus timer that keeps counting".
  it('a focus round counts on past 0:00, chiming once, until Take a break starts the break', () => {
    const onRoundEnd = vi.fn();
    const storage = memory();
    const t = createPomodoro(storage, { onRoundEnd });
    t.start();
    vi.advanceTimersByTime(25 * MIN);
    expect(onRoundEnd).toHaveBeenCalledTimes(1);
    expect(onRoundEnd).toHaveBeenCalledWith('focus', expect.objectContaining({ timer: expect.objectContaining({ phase: 'focus', past: 'counting' }) }));
    vi.advanceTimersByTime(7 * MIN);
    expect(onRoundEnd).toHaveBeenCalledTimes(1);
    expect(clockText(t.get(), Date.now())).toBe('+07:00');
    // A reload carries on counting.
    expect(clockText(createPomodoro(memory(storage.data)).get(), Date.now())).toBe('+07:00');
    t.takeBreak();
    expect(t.get().timer).toMatchObject({ phase: 'short', endsAt: Date.now() + 5 * MIN });
    expect(t.get().todayFocus).toMatchObject({ rounds: 1, minutes: 32 });
  });

  it('a focus round that reached 0:00 while the page was closed is counting when it opens, without a chime', () => {
    const storage = memory();
    createPomodoro(storage).start();
    vi.setSystemTime(Date.now() + 40 * MIN);
    const onRoundEnd = vi.fn();
    const again = createPomodoro(storage, { onRoundEnd });
    expect(clockText(again.get(), Date.now())).toBe('+15:00');
    expect(onRoundEnd).not.toHaveBeenCalled();
  });

  it('left alone for 2 hours past 0:00 it moves on to the waiting break, without a second chime', () => {
    const onRoundEnd = vi.fn();
    const t = createPomodoro(memory(), { onRoundEnd });
    t.start();
    vi.advanceTimersByTime((25 + 120) * MIN);
    expect(t.get().timer).toEqual({ phase: 'short', round: 1, endsAt: null, left: null });
    expect(t.get().todayFocus).toMatchObject({ rounds: 1, minutes: 25 });
    expect(onRoundEnd).toHaveBeenCalledTimes(1);
  });

  it('after a sleep that stopped its timeout, a press or the next look only catches up: the night is never logged', () => {
    for (const catchUp of ['takeBreak', 'addTime', 'reset', 'check'] as const) {
      const t = createPomodoro(memory());
      t.start();
      vi.advanceTimersByTime(26 * MIN);
      vi.setSystemTime(Date.now() + 8 * 60 * MIN); // the clock moves on, the timeout doesn't
      t[catchUp]();
      expect(t.get().timer).toEqual({ phase: 'short', round: 1, endsAt: null, left: null });
      expect(t.get().todayFocus).toMatchObject({ rounds: 1, minutes: 25 });
    }
    // Looking before the end changes nothing.
    const t = createPomodoro(memory());
    t.start();
    const before = t.get();
    t.check();
    expect(t.get()).toBe(before);
  });

  it('+5 minutes past 0:00 chimes again at the new end, and the round still counts once', () => {
    const onRoundEnd = vi.fn();
    const t = createPomodoro(memory(), { onRoundEnd });
    t.start();
    vi.advanceTimersByTime(27 * MIN);
    t.addTime();
    expect(timeLeft(t.get(), Date.now())).toBe(5 * MIN);
    vi.advanceTimersByTime(5 * MIN);
    expect(onRoundEnd).toHaveBeenCalledTimes(2);
    expect(t.get().todayFocus).toMatchObject({ rounds: 1, minutes: 32 });
  });

  it('with two tabs open, one chimes at 0:00 and both count on', () => {
    const storage = memory();
    const ends = vi.fn();
    const a = createPomodoro(storage, { onRoundEnd: ends });
    const b = createPomodoro(storage, { onRoundEnd: ends });
    a.start();
    b.reload();
    vi.advanceTimersByTime(26 * MIN);
    expect(ends).toHaveBeenCalledTimes(1);
    for (const t of [a, b]) expect(clockText(t.get(), Date.now())).toBe('+01:00');
    expect(b.get().todayFocus).toMatchObject({ rounds: 1, minutes: 25 });
    b.takeBreak();
    a.reload();
    expect(a.get().timer.phase).toBe('short');
  });

  it('remembers the chime volume and the keep-counting switch', () => {
    const storage = memory();
    const t = createPomodoro(storage);
    t.setVolume(20);
    t.setKeepCounting(false);
    expect(createPomodoro(storage).get().settings).toMatchObject({ volume: 20, keepCounting: false });
  });

  it('works without storage', () => {
    const t = createPomodoro(null);
    t.start();
    expect(t.get().timer.endsAt).not.toBeNull();
  });

  it('records todayFocus only when a focus round naturally finishes, using endsAt and its original length', () => {
    // Start a 25-min focus round at 23:20 local time -> ends at 23:45 the same day.
    const start2320 = new Date(2026, 11, 30, 23, 20, 0).getTime();
    vi.setSystemTime(start2320);
    const storage = memory();
    const t = createPomodoro(storage);
    t.start();
    // Skip and reset must NEVER log a focus round.
    t.reset();
    expect(t.get().todayFocus).toBeUndefined();
    t.start();
    t.skip();
    expect(t.get().todayFocus).toBeUndefined();

    // Start fresh on focus round 2 at 23:20, change focus length to 90 mid-round, then simulate sleep past midnight.
    t.skip(); // short -> focus
    t.start();
    t.setLength('focus', 90);
    // Jump clock to 08:00 the next morning before the timer callback fires (computer slept overnight).
    vi.setSystemTime(new Date(2026, 11, 31, 8, 0, 0).getTime());
    vi.advanceTimersByTime(25 * MIN);
    // Filed under 2026-12-30 (when the round actually ended at 23:45), with original 25 minutes (not 90).
    expect(t.get().todayFocus).toEqual({ day: '2026-12-30', rounds: 1, minutes: 25 });

    // A round that finishes while the page is closed is also recorded under endsAt's day.
    const storage2 = memory();
    vi.setSystemTime(new Date(2026, 11, 31, 10, 0, 0).getTime());
    createPomodoro(storage2).start();
    vi.setSystemTime(new Date(2026, 11, 31, 11, 0, 0).getTime());
    const reloaded = createPomodoro(storage2);
    expect(reloaded.get().todayFocus).toEqual({ day: '2026-12-31', rounds: 1, minutes: 25 });
  });
});
