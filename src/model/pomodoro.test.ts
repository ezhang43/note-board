import { describe, expect, it } from 'vitest';
import {
  addTime,
  canAddTime,
  clockText,
  DEFAULT_POMODORO,
  endRound,
  formatTime,
  isCounting,
  isRunning,
  pause,
  readPomodoro,
  recordFocusRound,
  reset,
  roundEnded,
  setLength,
  setVolume,
  skip,
  start,
  takeBreak,
  timeLeft,
  type Pomodoro,
} from './pomodoro';

const MIN = 60_000;

/** Runs the timer from `p` to the end of its round and moves on, as the clock would. */
function finishRound(p: Pomodoro, now: number): [Pomodoro, number] {
  const running = start(p, now);
  const end = now + timeLeft(running, now);
  expect(roundEnded(running, end - 1)).toBe(false);
  expect(roundEnded(running, end)).toBe(true);
  return [skip(running), end];
}

describe('pomodoro timer', () => {
  it('starts as a 25-minute focus round, round 1, stopped', () => {
    const p = DEFAULT_POMODORO;
    expect(p.timer.phase).toBe('focus');
    expect(p.timer.round).toBe(1);
    expect(isRunning(p)).toBe(false);
    expect(timeLeft(p, 0)).toBe(25 * MIN);
    expect(p.settings).toEqual({ focus: 25, short: 5, long: 15, muted: false, volume: 50, keepCounting: true });
  });

  it('counts down from the end time, so the time left is right whenever it is looked at', () => {
    const p = start(DEFAULT_POMODORO, 1000);
    expect(p.timer.endsAt).toBe(1000 + 25 * MIN);
    expect(timeLeft(p, 1000 + 6 * MIN + 18_000)).toBe(18 * MIN + 42_000);
    expect(timeLeft(p, 1000 + 99 * MIN)).toBe(0);
  });

  it('pausing keeps the time left; starting again carries on from there', () => {
    const paused = pause(start(DEFAULT_POMODORO, 0), 10 * MIN);
    expect(isRunning(paused)).toBe(false);
    expect(timeLeft(paused, 50 * MIN)).toBe(15 * MIN);
    const again = start(paused, 50 * MIN);
    expect(timeLeft(again, 55 * MIN)).toBe(10 * MIN);
  });

  it('a paused round keeps the time it has left when its length changes (job #156)', () => {
    const paused = pause(start(DEFAULT_POMODORO, 0), 5 * MIN);
    expect(timeLeft(setLength(paused, 'focus', 10), 99 * MIN)).toBe(20 * MIN);
  });

  it('starting a running timer or pausing a stopped one changes nothing', () => {
    const running = start(DEFAULT_POMODORO, 0);
    expect(start(running, 5 * MIN)).toBe(running);
    expect(pause(DEFAULT_POMODORO, 5 * MIN)).toBe(DEFAULT_POMODORO);
  });

  it('reset stops the round and puts it back to its full length, keeping the round', () => {
    const [onBreak] = finishRound(DEFAULT_POMODORO, 0);
    const r = reset(start(onBreak, 0));
    expect(r.timer.phase).toBe('short');
    expect(isRunning(r)).toBe(false);
    expect(timeLeft(r, 99 * MIN)).toBe(5 * MIN);
  });

  it('goes focus, break, focus… with a long break after every 4 focus rounds', () => {
    let p = DEFAULT_POMODORO;
    let now = 0;
    const seen: string[] = [];
    for (let i = 0; i < 9; i++) {
      seen.push(`${p.timer.phase}${p.timer.round}`);
      [p, now] = finishRound(p, now);
    }
    expect(seen).toEqual(['focus1', 'short1', 'focus2', 'short2', 'focus3', 'short3', 'focus4', 'long4', 'focus1']);
  });

  it('a new round waits stopped at its full length', () => {
    const [p] = finishRound(DEFAULT_POMODORO, 0);
    expect(p.timer.phase).toBe('short');
    expect(isRunning(p)).toBe(false);
    expect(timeLeft(p, 0)).toBe(5 * MIN);
  });

  it('skip moves on to the next round straight away, as if it had ended', () => {
    const p = skip(start(DEFAULT_POMODORO, 0));
    expect(p.timer.phase).toBe('short');
    expect(isRunning(p)).toBe(false);
  });

  it('lengths can be changed (whole minutes, 1 to 120); a stopped round takes the new length', () => {
    let p = setLength(DEFAULT_POMODORO, 'focus', 50);
    expect(timeLeft(p, 0)).toBe(50 * MIN);
    p = setLength(p, 'long', 20);
    expect(p.settings.long).toBe(20);
    for (const bad of [0, -5, 121, 2.5, Number.NaN]) expect(setLength(p, 'short', bad)).toBe(p);
  });

  it('changing a length leaves a running round as it is', () => {
    const running = start(DEFAULT_POMODORO, 0);
    const p = setLength(running, 'focus', 10);
    expect(timeLeft(p, 5 * MIN)).toBe(20 * MIN);
  });

  it('shows the time as minutes and seconds, rounding part-seconds up', () => {
    expect(formatTime(25 * MIN)).toBe('25:00');
    expect(formatTime(18 * MIN + 41_200)).toBe('18:42');
    expect(formatTime(9_000)).toBe('00:09');
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(120 * MIN)).toBe('120:00');
  });
  it('records completed focus rounds per day and persists them cleanly', () => {
    let p = recordFocusRound(DEFAULT_POMODORO, '2026-12-31');
    expect(p.todayFocus).toEqual({ day: '2026-12-31', rounds: 1, minutes: 25 });
    p = recordFocusRound(setLength(p, 'focus', 30), '2026-12-31');
    expect(p.todayFocus).toEqual({ day: '2026-12-31', rounds: 2, minutes: 55 });
    // Break rounds do not increment todayFocus.
    const onBreak = skip(p);
    expect(recordFocusRound(onBreak, '2026-12-31').todayFocus).toEqual({ day: '2026-12-31', rounds: 2, minutes: 55 });
    // A new day resets the counter.
    const nextDay = recordFocusRound(p, '2027-01-01');
    expect(nextDay.todayFocus).toEqual({ day: '2027-01-01', rounds: 1, minutes: 30 });
    // Valid todayFocus round-trips through readPomodoro; malformed todayFocus is dropped.
    expect(readPomodoro(JSON.stringify(p)).todayFocus).toEqual({ day: '2026-12-31', rounds: 2, minutes: 55 });
    expect(readPomodoro(JSON.stringify({ ...p, todayFocus: { day: 'bad', rounds: -1, minutes: 0 } })).todayFocus).toBeUndefined();
  });
});

// Owner request, 2027-01-02: "focus timer that keeps counting", with a +5 minute button and a chime volume.
describe('counting past 0:00', () => {
  const DAY = '2027-01-02';
  const dayOf = () => DAY;
  /** A focus round that reached 0:00 at `25 * MIN` and keeps counting. */
  const counting = () => endRound(start(DEFAULT_POMODORO, 0), 25 * MIN, dayOf);

  it('a focus round that reaches 0:00 is counted as done and carries on counting up', () => {
    const p = counting();
    expect(isCounting(p)).toBe(true);
    expect(isRunning(p)).toBe(true);
    expect(p.timer).toMatchObject({ phase: 'focus', round: 1 });
    expect(p.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 25 });
    expect(roundEnded(p, 26 * MIN)).toBe(false); // 0:00 is not reached a second time
    expect(clockText(p, 25 * MIN)).toBe('+00:00');
    expect(clockText(p, 27 * MIN + 10_900)).toBe('+02:10'); // part-seconds past the end round down
    expect(clockText(start(DEFAULT_POMODORO, 0), 6 * MIN + 18_000)).toBe('18:42');
  });

  it('with the setting off, and for every break, the next round is set up and waits as before', () => {
    const off = { ...DEFAULT_POMODORO, settings: { ...DEFAULT_POMODORO.settings, keepCounting: false } };
    const p = endRound(start(off, 0), 25 * MIN, dayOf);
    expect(p.timer).toEqual({ phase: 'short', round: 1, endsAt: null, left: null });
    expect(p.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 25 });
    const afterBreak = endRound(start(skip(DEFAULT_POMODORO), 0), 5 * MIN, dayOf);
    expect(afterBreak.timer).toEqual({ phase: 'focus', round: 2, endsAt: null, left: null });
    expect(afterBreak.todayFocus).toBeUndefined();
  });

  it('Take a break starts the break at once and adds the whole extra minutes to today', () => {
    const p = takeBreak(counting(), 32 * MIN + 50_000);
    expect(p.timer).toMatchObject({ phase: 'short', round: 1, endsAt: 37 * MIN + 50_000 });
    expect(isCounting(p)).toBe(false);
    expect(p.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 32 });
    const running = start(DEFAULT_POMODORO, 0);
    expect(takeBreak(running, MIN)).toBe(running); // only while counting past 0:00
  });

  it('after the 4th focus round the break is the long one', () => {
    const fourth = { ...DEFAULT_POMODORO, timer: { ...DEFAULT_POMODORO.timer, round: 4 } };
    const p = takeBreak(endRound(start(fourth, 0), 25 * MIN, dayOf), 26 * MIN);
    expect(p.timer).toMatchObject({ phase: 'long', round: 4, endsAt: 41 * MIN });
  });

  it('Reset and Skip leave without adding the extra minutes', () => {
    for (const p of [reset(counting()), skip(counting())]) {
      expect(isCounting(p)).toBe(false);
      expect(isRunning(p)).toBe(false);
      expect(p.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 25 });
    }
    expect(clockText(reset(counting()), 99 * MIN)).toBe('25:00');
  });

  it('there is nothing to pause while counting up', () => {
    const p = counting();
    expect(pause(p, 30 * MIN)).toBe(p);
  });

  it('stops by itself after 2 hours past 0:00 (walked away), without adding those minutes', () => {
    const p = counting();
    expect(roundEnded(p, (25 + 120) * MIN - 1)).toBe(false);
    expect(roundEnded(p, (25 + 120) * MIN)).toBe(true);
    const gone = endRound(p, (25 + 120) * MIN, dayOf);
    expect(gone.timer).toEqual({ phase: 'short', round: 1, endsAt: null, left: null });
    expect(gone.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 25 });
    // The same when the page only finds out later (closed, or the computer slept).
    expect(endRound(start(DEFAULT_POMODORO, 0), 9 * 60 * MIN, dayOf)).toEqual(gone);
  });

  it('is read back after a reload; an unknown mark is dropped', () => {
    const p = counting();
    expect(readPomodoro(JSON.stringify(p))).toEqual(p);
    const odd = JSON.stringify({ ...p, timer: { ...p.timer, past: 'sideways' } });
    expect(isCounting(readPomodoro(odd))).toBe(false);
    // Counting up needs a running focus round: anything else is a damaged timer.
    for (const timer of [{ phase: 'focus', round: 2, endsAt: null, left: null, past: 'counting' }, { phase: 'short', round: 2, endsAt: 5, left: null, past: 'counting' }])
      expect(readPomodoro(JSON.stringify({ timer })).timer).not.toHaveProperty('past');
  });
});

describe('+5 minutes', () => {
  const DAY = '2027-01-02';
  const dayOf = () => DAY;

  it('adds 5 minutes to a running, paused or stopped round', () => {
    expect(timeLeft(addTime(start(DEFAULT_POMODORO, 0), 10 * MIN), 10 * MIN)).toBe(20 * MIN);
    const paused = addTime(pause(start(DEFAULT_POMODORO, 0), 10 * MIN), 50 * MIN);
    expect(isRunning(paused)).toBe(false);
    expect(timeLeft(paused, 99 * MIN)).toBe(20 * MIN);
    const stopped = addTime(DEFAULT_POMODORO, 0);
    expect(isRunning(stopped)).toBe(false);
    expect(timeLeft(stopped, 0)).toBe(30 * MIN);
    expect(timeLeft(reset(stopped), 0)).toBe(25 * MIN); // this round only: the length stays 25
    expect(stopped.settings).toEqual(DEFAULT_POMODORO.settings);
    expect(timeLeft(addTime(skip(DEFAULT_POMODORO), 0), 0)).toBe(10 * MIN); // a break too
  });

  it('a round not started yet still takes a new length at once, which replaces the added minutes', () => {
    const longer = addTime(addTime(DEFAULT_POMODORO, 0), 0);
    expect(timeLeft(longer, 0)).toBe(35 * MIN);
    expect(timeLeft(readPomodoro(JSON.stringify(longer)), 0)).toBe(35 * MIN);
    expect(timeLeft(setLength(longer, 'short', 7), 0)).toBe(35 * MIN); // another round's length
    const p = setLength(longer, 'focus', 50);
    expect(timeLeft(p, 0)).toBe(50 * MIN);
    expect(endRound(start(p, 0), 50 * MIN, dayOf).todayFocus).toMatchObject({ minutes: 50 });
    // Damaged: never more than 120 minutes in all.
    for (const extra of [100, -5, 'lots']) expect(timeLeft(readPomodoro(JSON.stringify({ ...longer, timer: { ...longer.timer, extra } })), 0)).toBe(25 * MIN);
  });

  it('the added minutes count in the focus minutes of the day', () => {
    for (const p of [addTime(start(DEFAULT_POMODORO, 0), MIN), start(addTime(DEFAULT_POMODORO, 0), 0)])
      expect(endRound(p, 30 * MIN, dayOf).todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 30 });
  });

  it('past 0:00 it counts down 5 more minutes of the same round, which is not counted twice', () => {
    const counting = endRound(start(DEFAULT_POMODORO, 0), 25 * MIN, dayOf);
    const more = addTime(counting, 28 * MIN);
    expect(isCounting(more)).toBe(false);
    expect(clockText(more, 28 * MIN)).toBe('05:00');
    expect(more.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 28 });
    expect(roundEnded(more, 33 * MIN)).toBe(true);
    expect(readPomodoro(JSON.stringify(more))).toEqual(more);
    // Even past midnight the minutes stay with their round.
    const again = endRound(more, 33 * MIN, () => '2027-01-03');
    expect(isCounting(again)).toBe(true);
    expect(again.todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 33 });
    // The next focus round is a new one.
    const next = start(skip(takeBreak(again, 33 * MIN)), 40 * MIN);
    expect(endRound(next, 65 * MIN, dayOf).todayFocus).toEqual({ day: DAY, rounds: 2, minutes: 58 });
  });

  it('never goes over 120 minutes left', () => {
    const long = setLength(DEFAULT_POMODORO, 'focus', 116);
    expect(canAddTime(long, 0)).toBe(false);
    expect(addTime(long, 0)).toBe(long);
    const running = start(long, 0);
    expect(canAddTime(running, MIN)).toBe(true);
    expect(timeLeft(addTime(running, MIN), MIN)).toBe(120 * MIN);
  });

  it('a round made longer than 120 minutes in all keeps its minutes through a reload', () => {
    let p = start(setLength(DEFAULT_POMODORO, 'focus', 115), 0);
    p = addTime(addTime(p, 60 * MIN), 60 * MIN);
    expect(endRound(readPomodoro(JSON.stringify(p)), 125 * MIN, dayOf).todayFocus).toEqual({ day: DAY, rounds: 1, minutes: 125 });
  });
});

describe('chime volume', () => {
  it('is a whole number from 10 to 100; anything else changes nothing', () => {
    expect(setVolume(DEFAULT_POMODORO, 80).settings.volume).toBe(80);
    for (const bad of [0, 9, 101, 50.5, Number.NaN]) expect(setVolume(DEFAULT_POMODORO, bad)).toBe(DEFAULT_POMODORO);
  });

  it('settings saved before there was a volume get the usual one and keep counting; bad values too', () => {
    const before = { focus: 40, short: 5, long: 15, muted: true };
    expect(readPomodoro(JSON.stringify({ settings: before })).settings).toEqual({ ...before, volume: 50, keepCounting: true });
    expect(readPomodoro(JSON.stringify({ settings: { ...before, volume: 'loud', keepCounting: 'no' } })).settings).toEqual({ ...before, volume: 50, keepCounting: true });
    expect(readPomodoro(JSON.stringify({ settings: { ...before, volume: 20, keepCounting: false } })).settings).toEqual({ ...before, volume: 20, keepCounting: false });
  });
});

describe('reading the saved timer', () => {
  it('reads back what was saved', () => {
    const p: Pomodoro = { ...setLength(start(DEFAULT_POMODORO, 5000), 'short', 7), asked: true };
    p.settings.muted = true;
    expect(readPomodoro(JSON.stringify(p))).toEqual(p);
  });

  it('falls back to the defaults for missing or damaged data', () => {
    for (const bad of [null, '', 'not json', '42', '[]', 'null', '{"settings":"x","timer":7}']) expect(readPomodoro(bad)).toEqual(DEFAULT_POMODORO);
  });

  it('a bad length falls back to its default; the good ones are kept', () => {
    const p = readPomodoro(JSON.stringify({ settings: { focus: 'lots', short: 3, long: 999, muted: 'yes' } }));
    expect(p.settings).toEqual({ focus: 25, short: 3, long: 15, muted: false, volume: 50, keepCounting: true });
  });

  it('a damaged timer starts again as a stopped focus round', () => {
    for (const timer of [{ phase: 'nap', round: 1, endsAt: null, left: null }, { phase: 'short', round: 9, endsAt: null, left: null }, { phase: 'focus', round: 1, endsAt: 'soon', left: null }, { phase: 'focus', round: 1, endsAt: null, left: -4 }])
      expect(readPomodoro(JSON.stringify({ settings: DEFAULT_POMODORO.settings, timer })).timer).toEqual(DEFAULT_POMODORO.timer);
  });
});
