import { useEffect, useState } from 'react';
import { canAddTime, clockText, isCounting, isRunning, MAX_MINUTES, MIN_MINUTES, MIN_VOLUME, MORE_MINUTES, ROUNDS, type Phase, type Pomodoro } from '../model/pomodoro';
import { appStore, useAppState } from '../store/appStore';
import { pomodoro, setChimeVolume } from '../store/pomodoroStore';
import { usePomodoro } from '../store/pomodoro';
import { TimerIcon } from './icons';

// Focus timer (Pomodoro), owner request 2026-10-06: its button (in ⋯ on a phone) opens it
// in the side panel; it keeps running when the panel is closed, and the button shows the time left.

const PHASE_NAME: Record<Phase, string> = { focus: 'Focus', short: 'Short break', long: 'Long break' };

/** The time now, looked at again every second while the timer runs. */
function useNow(p: Pomodoro): number {
  const [, tick] = useState(0);
  const running = isRunning(p);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      pomodoro.check();
      tick((n) => n + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [running]);
  return Date.now();
}

/**
 * Opens the focus timer: a round button by the zoom control (the toolbar is full at 1280px), a
 * line in ⋯ on a phone. While a round is running or paused it shows the time left (18:42), or past 0:00 (+02:10).
 */
export function PomodoroButton({ labelled = false, onOpen }: { labelled?: boolean; onOpen?: () => void }) {
  const p = usePomodoro(pomodoro);
  const open = useAppState((s) => s.ui.sidePanel === 'pomodoro');
  const clock = clockText(p, useNow(p));
  const time = isRunning(p) || p.timer.left !== null ? clock : null;
  const said = isCounting(p) ? `${clock.slice(1)} past 0:00` : `${clock} left`;
  return (
    <button
      type="button"
      className={labelled ? 'tb-button' : `help-button dock-tool pomodoro-button${time ? ' with-time' : ''}`}
      aria-label={time ? `Focus timer, ${said}` : 'Focus timer'}
      title="Focus timer (Pomodoro)"
      aria-pressed={open}
      onClick={() => {
        appStore.toggleSidePanel('pomodoro');
        onOpen?.();
      }}
    >
      <TimerIcon />
      {(labelled || !time) && 'Timer'}
      {time && <span className="pomodoro-left">{time}</span>}
    </button>
  );
}

const LENGTHS: { which: Phase; label: string }[] = [
  { which: 'focus', label: 'Focus' },
  { which: 'short', label: 'Short break' },
  { which: 'long', label: 'Long break' },
];

/** What the side panel shows for the focus timer. */
export function PomodoroPanel() {
  const p = usePomodoro(pomodoro);
  const now = useNow(p);
  const running = isRunning(p);
  const counting = isCounting(p); // a focus round past 0:00
  return (
    <div className="pomodoro">
      <p className="pomodoro-phase">
        {counting ? 'Focus done' : PHASE_NAME[p.timer.phase]} · Round {p.timer.round} of {ROUNDS}
      </p>
      <div className="pomodoro-clock" role="timer" aria-label={counting ? 'Time past 0:00' : 'Time left'}>
        {clockText(p, now)}
      </div>
      <button type="button" className="tb-button pomodoro-more" title={`Make this round ${MORE_MINUTES} minutes longer`} aria-disabled={!canAddTime(p, now)} onClick={pomodoro.addTime}>
        +{MORE_MINUTES} min
      </button>
      <div className="pomodoro-actions">
        <button type="button" className="tb-button pomodoro-start" onClick={counting ? pomodoro.takeBreak : running ? pomodoro.pause : pomodoro.start}>
          {counting ? 'Take a break' : running ? 'Pause' : 'Start'}
        </button>
        <button type="button" className="tb-button" title="Back to the start of this round" onClick={pomodoro.reset}>
          Reset
        </button>
        {!counting && (
          <button type="button" className="tb-button" title="Go on to the next round" onClick={pomodoro.skip}>
            Skip
          </button>
        )}
      </div>

      <h3 className="pomodoro-heading">Lengths</h3>
      {LENGTHS.map(({ which, label }) => (
        <label key={which} className="pomodoro-length">
          <span>{label}</span>
          <input
            type="number"
            inputMode="numeric"
            min={MIN_MINUTES}
            max={MAX_MINUTES}
            step={1}
            aria-label={`${label} (minutes)`}
            defaultValue={p.settings[which]}
            onChange={(e) => pomodoro.setLength(which, e.currentTarget.valueAsNumber)}
            // A length that isn't a whole number of minutes from 1 to 120 goes back to the one in use.
            onBlur={(e) => (e.currentTarget.value = String(pomodoro.get().settings[which]))}
          />
          <span className="pomodoro-unit">min</span>
        </label>
      ))}
      <label className="pomodoro-chime">
        <input type="checkbox" checked={p.settings.keepCounting} onChange={(e) => pomodoro.setKeepCounting(e.currentTarget.checked)} />
        Keep counting past 0:00
      </label>
      <label className="pomodoro-chime">
        <input type="checkbox" checked={!p.settings.muted} onChange={(e) => pomodoro.setMuted(!e.currentTarget.checked)} />
        Chime when a round ends
      </label>
      <label className="pomodoro-volume">
        <span>Volume</span>
        <input
          type="range"
          min={MIN_VOLUME}
          max={100}
          step={10}
          aria-label="Chime volume"
          value={p.settings.volume}
          disabled={p.settings.muted}
          onChange={(e) => setChimeVolume(e.currentTarget.valueAsNumber)}
        />
      </label>
      <p className="history-note">It keeps running when this panel is closed. These settings are remembered on this device.</p>
    </div>
  );
}
