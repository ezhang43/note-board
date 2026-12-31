import { useEffect, useMemo, useRef, useState } from 'react';
import { dayKey, dayLabel, type DayKey } from '../model/calendar';
import { FIRST_WEIGHT_DAY, isWeightDay, parseKg, parseLbs, weightCard, weightChart, weightEntries, type HabitView } from '../model/habits';
import {
  formatRate,
  formatWeight,
  isNewLow,
  kgToDisplay,
  readWeightUnit,
  saveWeightUnit,
  weeklyTrendRate,
  weightGoalProgress,
  weightTrendSeries,
  type WeightUnit,
} from '../model/weightTrend';
import type { Board } from '../model/types';
import { appStore } from '../store/appStore';

/**
 * The Weight card above the habits (owner request, 2026-10-21; "weight B", owner pick 2026-10-22,
 * job 179; EWMA trend Wave 1 #07a; synced goal + lossless kg|lbs Wave 2 #07b).
 */
const W = 300;
const H = 108;
const LEFT = 4;
const RIGHT = 262;
const TOP = 6;
const BOTTOM = 86;
const INSET = 0.12;
const short = (d: DayKey) => dayLabel(d).slice(4); // "19 Oct"

const badWeightMsg = (unit: WeightUnit) =>
  unit === 'lbs' ? 'Enter a weight from 44.1 to 881.8 lbs.' : 'Enter a weight from 20.0 to 400.0 kg.';

type Note = {
  text: string;
  ok: boolean;
  undo?: { before: Board | undefined; after?: Board };
} | null;

const signed = (n: number) => (n === 0 ? '0.0' : `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}`);

export function WeightCard({ board, view, shown, today, onShow }: { board: Board | undefined; view: HabitView; shown: DayKey; today: DayKey; onShow: (day: DayKey) => void }) {
  const entries = useMemo(() => weightEntries(board && weightCard(board)), [board]);
  const trendSeries = useMemo(() => weightTrendSeries(entries), [entries]);
  const trendByDay = useMemo(() => new Map(trendSeries.map((e) => [e.day, e.trendKg])), [trendSeries]);
  const chart = weightChart(entries, view, shown, today);
  const goal = board?.weightGoal;

  const [unit, setUnit] = useState<WeightUnit>(() => readWeightUnit());
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<DayKey | null>(null);
  const date = chosen ?? today;
  const [picked, setEditing] = useState(false);
  const editing = picked && entries.some((e) => e.day === date);
  const [note, setNote] = useState<Note>(null);

  const [goalOpen, setGoalOpen] = useState(false);
  const [goalTarget, setGoalTarget] = useState('');
  const [goalStart, setGoalStart] = useState('');
  const [goalError, setGoalError] = useState('');

  const box = useRef<HTMLInputElement>(null);
  const goalBtn = useRef<HTMLButtonElement>(null);
  const focusBox = useRef(false);
  // Keep exact canonical kg for untouched or unit-switched inputs so switching kg <-> lbs never drifts (review L3).
  const exactInputKg = useRef<number | null>(null);
  const exactGoalTargetKg = useRef<number | null>(null);
  const exactGoalStartKg = useRef<number | null>(null);
  const none = chart.points.length === 0;
  const first = chart.points[0];
  const latest = chart.points[chart.points.length - 1];
  const overallLatest = entries[entries.length - 1];
  const hasTrend = chart.points.length >= 2;
  const latestTrendKg = latest ? (trendByDay.get(latest.day) ?? latest.kg) : null;
  const rateKgWk = latest ? weeklyTrendRate(trendSeries, latest.day) : null;
  const newLow = latest ? isNewLow(entries, latest.day) : false;

  const goalProgress = goal && overallLatest ? weightGoalProgress(goal, overallLatest.kg, entries[0]?.kg, unit) : null;

  const switchUnit = (next: WeightUnit) => {
    if (next === unit) return;
    // Convert any unsaved typed value cleanly between units without drifting or clearing an active Undo note.
    if (text.trim()) {
      const kg = exactInputKg.current ?? (unit === 'lbs' ? parseLbs(text) : parseKg(text));
      if (kg !== null) {
        exactInputKg.current = kg;
        setText(formatWeight(kg, next));
      }
    }
    if (goalOpen) {
      if (goalTarget.trim()) {
        const kg = exactGoalTargetKg.current ?? (unit === 'lbs' ? parseLbs(goalTarget) : parseKg(goalTarget));
        if (kg !== null) {
          exactGoalTargetKg.current = kg;
          setGoalTarget(formatWeight(kg, next));
        }
      }
      if (goalStart.trim()) {
        const kg = exactGoalStartKg.current ?? (unit === 'lbs' ? parseLbs(goalStart) : parseKg(goalStart));
        if (kg !== null) {
          exactGoalStartKg.current = kg;
          setGoalStart(formatWeight(kg, next));
        }
      }
    }
    setUnit(next);
    saveWeightUnit(next);
  };

  // Side axis labels always show actual logged readings; trend & nearby goal line stay inside the drawing frame.
  const dataValues = chart.points.map((p) => p.kg);
  const dataMin = dataValues.length ? Math.min(...dataValues) : null;
  const dataMax = dataValues.length ? Math.max(...dataValues) : null;
  const baseValues = hasTrend ? [...dataValues, ...chart.points.map((p) => trendByDay.get(p.day) ?? p.kg)] : dataValues;
  const baseMin = baseValues.length ? Math.min(...baseValues) : null;
  const baseMax = baseValues.length ? Math.max(...baseValues) : null;
  const nearBand = baseMin !== null && baseMax !== null ? Math.max(2.5, (baseMax - baseMin) * 0.5) : 0;
  const showGoalLine =
    goal !== undefined &&
    baseMin !== null &&
    baseMax !== null &&
    goal.targetKg >= baseMin - nearBand &&
    goal.targetKg <= baseMax + nearBand;
  const yValues = showGoalLine ? [...baseValues, goal.targetKg] : baseValues;
  const yMin = yValues.length ? Math.min(...yValues) : null;
  const yMax = yValues.length ? Math.max(...yValues) : null;
  const normY = (kg: number) => (yMin === null || yMax === null || yMax === yMin ? 0.5 : (kg - yMin) / (yMax - yMin));
  const px = (x: number) => LEFT + x * (RIGHT - LEFT);
  const py = (y: number) => BOTTOM - (INSET + (1 - 2 * INSET) * y) * (BOTTOM - TOP);

  const changeDisplay =
    latest && chart.points.length > 1
      ? Math.round((kgToDisplay(latest.kg, unit) - kgToDisplay(first.kg, unit)) * 10) / 10
      : null;
  const many = chart.points.length > 14;
  const name = (d: DayKey, now = today) => (d === now ? 'Today' : d ? `${dayLabel(d)}${d.slice(0, 4) === now.slice(0, 4) ? '' : ` ${d.slice(0, 4)}`}` : 'Pick a day');

  useEffect(() => {
    setNote((n) => {
      if (!n?.undo) return n;
      if (!n.undo.after) return board !== n.undo.before ? { ...n, undo: { ...n.undo, after: board } } : n;
      return board === n.undo.after ? n : null;
    });
  }, [board, note]);

  useEffect(() => {
    if (!focusBox.current) return;
    focusBox.current = false;
    box.current?.focus();
    box.current?.select();
  });

  const reset = () => {
    exactInputKg.current = null;
    setText('');
    setChosen(null);
    setEditing(false);
  };
  const leave = (el: HTMLElement) => el.closest<HTMLElement>('.habits-panel')?.focus();

  const choose = (day: DayKey, fill = false) => {
    const e = entries.find((x) => x.day === day);
    setChosen(day === dayKey(new Date()) && !e ? null : day);
    setNote(null);
    if (e) {
      if (fill || editing || !text.trim()) {
        exactInputKg.current = e.kg;
        setText(formatWeight(e.kg, unit));
      }
      setEditing(true);
    } else if (editing) {
      exactInputKg.current = null;
      setText('');
      setEditing(false);
    }
  };

  const save = () => {
    if (!text.trim()) return;
    // Re-read today at save time so a panel left open past midnight saves to the new day (owner, 2026-12-29).
    const now = dayKey(new Date());
    const day = chosen ?? now;
    if (!isWeightDay(day, now)) return setNote({ text: 'Pick today or an earlier day.', ok: false });
    const kg = exactInputKg.current ?? (unit === 'lbs' ? parseLbs(text) : parseKg(text));
    if (kg === null) return setNote({ text: badWeightMsg(unit), ok: false });
    const was = entries.find((e) => e.day === day);
    if (was && Math.abs(was.kg - kg) < 1e-6) {
      reset();
      return setNote({ text: `${name(day, now)}: ${formatWeight(kg, unit)} ${unit}, no change`, ok: true });
    }
    if (appStore.saveWeight(text, day, unit, exactInputKg.current) === null) return setNote({ text: badWeightMsg(unit), ok: false });
    setNote({
      text: `${name(day, now)}: ${was ? `${formatWeight(was.kg, unit)} → ${formatWeight(kg, unit)}` : `saved ${formatWeight(kg, unit)}`} ${unit}`,
      ok: true,
      undo: { before: board },
    });
    reset();
    if (day < chart.from || day > chart.to) onShow(day);
  };

  const remove = () => {
    const was = entries.find((e) => e.day === date);
    if (!was) return;
    appStore.removeWeight(date);
    setNote({ text: `${name(date, dayKey(new Date()))}: removed ${formatWeight(was.kg, unit)} ${unit}`, ok: true, undo: { before: board } });
    reset();
  };

  const closeGoalEditor = (restoreFocus = false) => {
    setGoalOpen(false);
    setGoalError('');
    if (restoreFocus) goalBtn.current?.focus();
  };

  const openGoalEditor = () => {
    setGoalError('');
    exactGoalTargetKg.current = goal?.targetKg ?? null;
    setGoalTarget(goal ? formatWeight(goal.targetKg, unit) : '');
    const defaultStart = goal?.startKg ?? overallLatest?.kg;
    exactGoalStartKg.current = defaultStart ?? null;
    setGoalStart(defaultStart !== undefined ? formatWeight(defaultStart, unit) : '');
    setGoalOpen((o) => !o);
  };

  const saveGoal = () => {
    const saved = appStore.setWeightGoal(goalTarget, goalStart, unit, exactGoalTargetKg.current, exactGoalStartKg.current);
    if (!saved) {
      setGoalError(badWeightMsg(unit));
      return;
    }
    closeGoalEditor(true);
    setNote({ text: `Goal saved: ${formatWeight(saved.targetKg, unit)} ${unit}`, ok: true, undo: { before: board } });
  };

  const clearGoal = () => {
    appStore.clearWeightGoal();
    closeGoalEditor(true);
    setNote({ text: 'Goal cleared.', ok: true, undo: { before: board } });
  };

  const labelDates = (anchor: number) => chart.todayX === null || Math.abs(px(chart.todayX) - anchor) >= 36;
  const before = new Map(entries.map((e, i) => [e.day, i > 0 ? entries[i - 1].kg : null]));
  const rows = [...chart.points].reverse().map((p) => {
    const prevKg = before.get(p.day);
    return {
      ...p,
      delta: prevKg == null ? null : Math.round((kgToDisplay(p.kg, unit) - kgToDisplay(prevKg, unit)) * 10) / 10,
    };
  });

  const strip = (
    <form
      className={`weight-new${editing ? ' editing' : ''}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="weight-new-row">
        <span className="weight-day">
          <span className="weight-day-text">{name(date)}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <input
            type="date"
            aria-label="Date of weight"
            min={FIRST_WEIGHT_DAY}
            max={today}
            value={date}
            onChange={(e) => choose(e.currentTarget.value)}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker();
              } catch {
                // fallback
              }
            }}
          />
        </span>
        <label className="weight-kg">
          <input
            ref={box}
            type="text"
            inputMode="decimal"
            aria-label={`Weight in ${unit}`}
            placeholder="Weight"
            enterKeyHint="done"
            value={text}
            onChange={(e) => {
              exactInputKg.current = null;
              setText(e.currentTarget.value);
              setNote(null);
            }}
            onFocus={(e) => editing && e.currentTarget.select()}
            onKeyDown={(e) => e.key === 'Escape' && leave(e.currentTarget)}
          />
          <span aria-hidden>{unit}</span>
        </label>
        <button type="submit" className={`weight-save${text.trim() ? ' ready' : ''}`} aria-label="Save weight">
          Save
        </button>
      </div>
      {editing && (
        <div className="weight-acts">
          <button
            type="button"
            className="weight-remove"
            onClick={(e) => {
              leave(e.currentTarget);
              remove();
            }}
          >
            Remove
          </button>
          <button
            type="button"
            className="weight-cancel"
            onClick={(e) => {
              leave(e.currentTarget);
              reset();
              setNote(null);
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {note && (
        <p className="weight-msg" role={note.ok ? 'status' : 'alert'}>
          <span className="weight-msg-text">{note.text}</span>
          {note.undo && (
            <button
              type="button"
              className="weight-undo"
              onClick={(e) => {
                leave(e.currentTarget);
                appStore.undoHabits();
                setNote({ text: 'Undone.', ok: true });
              }}
            >
              Undo
            </button>
          )}
        </p>
      )}
    </form>
  );

  const maxLabelY = dataMax === null ? py(0.5) : py(normY(dataMax));
  const minLabelY = dataMin === null ? py(0.5) : py(normY(dataMin));
  const separateLabels = dataMax !== null && dataMin !== null && dataMax !== dataMin && Math.abs(minLabelY - maxLabelY) >= 12;

  return (
    <section className="weight" aria-label="Weight">
      <div className="weight-top">
        <div className="weight-title">Weight</div>
        <div className="weight-top-right">
          <button ref={goalBtn} type="button" className="weight-goal-btn" aria-expanded={goalOpen} onClick={openGoalEditor}>
            {goal ? 'Edit goal' : 'Set goal'}
          </button>
          <div className="weight-unit-seg" role="group" aria-label="Weight unit">
            <button type="button" aria-pressed={unit === 'kg'} onClick={() => switchUnit('kg')}>
              kg
            </button>
            <button type="button" aria-pressed={unit === 'lbs'} onClick={() => switchUnit('lbs')}>
              lbs
            </button>
          </div>
        </div>
      </div>
      {none && <div className="weight-change">None saved this {view}</div>}
      {changeDisplay !== null && (
        <div className="weight-change">
          {changeDisplay === 0 ? 'No change' : `${changeDisplay < 0 ? '↓' : '↑'} ${Math.abs(changeDisplay).toFixed(1)} ${unit}`} this {view}
        </div>
      )}
      {!none && (
        <div className="weight-hero">
          <div className="weight-num">
            <b>{formatWeight(latest.kg, unit)}</b> {unit}
          </div>
          <div className="weight-when">{latest.day === today ? 'Today' : dayLabel(latest.day)}</div>
        </div>
      )}
      {!none && (hasTrend || newLow) && (
        <div className="weight-trend-meta">
          {hasTrend && latestTrendKg !== null && (
            <span className="weight-trend-val">
              Trend {formatWeight(latestTrendKg, unit)} {unit}
            </span>
          )}
          {hasTrend && rateKgWk !== null && <span className="weight-trend-rate">{formatRate(rateKgWk, unit)}</span>}
          {newLow && <span className="weight-new-low">★ New low</span>}
        </div>
      )}
      {goal && (
        <div className="weight-goal" aria-label="Weight goal progress">
          <div className="weight-goal-head">
            <span>
              Goal {formatWeight(goal.targetKg, unit)} {unit}
            </span>
            <span className={goalProgress?.reached ? 'weight-goal-reached' : 'weight-goal-rem'}>
              {!goalProgress
                ? goal.startKg !== undefined
                  ? `Start ${formatWeight(goal.startKg, unit)} ${unit}`
                  : 'Log a weight to track'
                : goalProgress.reached
                  ? '★ Goal reached'
                  : `${formatWeight(goalProgress.remainingKg, unit)} ${unit} to go · ${Math.round(goalProgress.pct)}%`}
            </span>
          </div>
          <div className="weight-goal-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(goalProgress?.pct ?? 0)}>
            <div className="weight-goal-fill" style={{ width: `${goalProgress?.pct ?? 0}%` }} />
            <div className="weight-milestones">
              {(goalProgress?.milestones ?? ([25, 50, 75, 100] as const).map((mark) => ({ mark, reached: false, kg: goal.targetKg }))).map((m) => (
                <span
                  key={m.mark}
                  className={`weight-milestone${m.reached ? ' reached' : ''}`}
                  style={{ left: `${m.mark}%` }}
                  title={`${m.mark}% milestone (${formatWeight(m.kg, unit)} ${unit})`}
                />
              ))}
            </div>
          </div>
        </div>
      )}
      {goalOpen && (
        <form
          className="weight-goal-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            saveGoal();
          }}
        >
          <div className="weight-goal-fields">
            <label className="weight-kg">
              <span className="weight-goal-lbl">Start</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label={`Starting weight in ${unit}`}
                placeholder={overallLatest ? formatWeight(overallLatest.kg, unit) : 'Optional'}
                value={goalStart}
                onChange={(e) => {
                  exactGoalStartKg.current = null;
                  setGoalStart(e.currentTarget.value);
                  setGoalError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    closeGoalEditor(true);
                  }
                }}
              />
              <span aria-hidden>{unit}</span>
            </label>
            <label className="weight-kg">
              <span className="weight-goal-lbl">Goal</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label={`Target weight in ${unit}`}
                placeholder="Target"
                autoFocus
                value={goalTarget}
                onChange={(e) => {
                  exactGoalTargetKg.current = null;
                  setGoalTarget(e.currentTarget.value);
                  setGoalError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    closeGoalEditor(true);
                  }
                }}
              />
              <span aria-hidden>{unit}</span>
            </label>
          </div>
          <div className="weight-acts">
            <button type="submit" className="weight-save ready">
              Save goal
            </button>
            {goal && (
              <button type="button" className="weight-remove" onClick={clearGoal}>
                Clear goal
              </button>
            )}
            <button type="button" className="weight-cancel" onClick={() => closeGoalEditor(true)}>
              Cancel
            </button>
          </div>
          {goalError && (
            <p className="weight-msg" role="alert">
              <span className="weight-msg-text">{goalError}</span>
            </p>
          )}
        </form>
      )}
      {!none && (
        <svg
          className="weight-chart"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Weight chart, ${chart.points.length} ${chart.points.length === 1 ? 'entry' : 'entries'}, ${formatWeight(dataMin!, unit)} to ${formatWeight(dataMax!, unit)} ${unit}`}
        >
          <line className="weight-grid" x1={LEFT} x2={RIGHT} y1={BOTTOM} y2={BOTTOM} />
          {showGoalLine && <line className="weight-goal-line" x1={LEFT} x2={RIGHT} y1={py(normY(goal.targetKg))} y2={py(normY(goal.targetKg))} />}
          {chart.todayX !== null && <line className="weight-today-line" x1={px(chart.todayX)} x2={px(chart.todayX)} y1={TOP} y2={BOTTOM} />}
          <g className="weight-axis">
            {dataMax === dataMin ? (
              <text x={RIGHT + 6} y={maxLabelY + 4}>
                {formatWeight(dataMax!, unit)}
              </text>
            ) : (
              <>
                <text x={RIGHT + 6} y={(separateLabels ? maxLabelY : Math.max(TOP + 6, maxLabelY - 6)) + 4}>
                  {formatWeight(dataMax!, unit)}
                </text>
                <text x={RIGHT + 6} y={(separateLabels ? minLabelY : Math.min(BOTTOM - 2, minLabelY + 6)) + 4}>
                  {formatWeight(dataMin!, unit)}
                </text>
              </>
            )}
            {labelDates(LEFT) && (
              <text x={LEFT} y={H - 6}>
                {short(chart.from)}
              </text>
            )}
            {labelDates(RIGHT) && (
              <text x={RIGHT} y={H - 6} textAnchor="end">
                {short(chart.to)}
              </text>
            )}
            {chart.todayX !== null && (
              <text className="weight-today-label" x={Math.min(Math.max(px(chart.todayX), LEFT + 14), RIGHT - 14)} y={H - 6} textAnchor="middle">
                Today
              </text>
            )}
          </g>
          {hasTrend && (
            <>
              <path
                className="weight-area"
                d={`M${px(first.x)},${BOTTOM} ${chart.points.map((p) => `L${px(p.x)},${py(normY(trendByDay.get(p.day) ?? p.kg))}`).join(' ')} L${px(latest.x)},${BOTTOM} Z`}
              />
              {chart.points.map((p) => {
                const tKg = trendByDay.get(p.day) ?? p.kg;
                return (
                  <line
                    key={`stem:${p.day}`}
                    className="weight-stem"
                    x1={px(p.x)}
                    x2={px(p.x)}
                    y1={py(normY(p.kg))}
                    y2={py(normY(tKg))}
                  />
                );
              })}
              <polyline
                className="weight-trend-line"
                points={chart.points.map((p) => `${px(p.x)},${py(normY(trendByDay.get(p.day) ?? p.kg))}`).join(' ')}
              />
            </>
          )}
          {chart.points.map((p) => {
            const picked = editing && p.day === date;
            const tKg = trendByDay.get(p.day) ?? p.kg;
            return (
              <circle
                key={p.day}
                className={`weight-point${p === latest ? ' latest' : ''}${picked ? ' selected' : ''}${many && p !== latest && !picked ? ' faint' : ''}`}
                cx={px(p.x)}
                cy={py(normY(p.kg))}
                r={picked ? 3.7 : p === latest ? 3.2 : 2.2}
              >
                <title>
                  {hasTrend
                    ? `${dayLabel(p.day)}: ${formatWeight(p.kg, unit)} ${unit} (trend ${formatWeight(tKg, unit)} ${unit})`
                    : `${dayLabel(p.day)}: ${formatWeight(p.kg, unit)} ${unit}`}
                </title>
              </circle>
            );
          })}
        </svg>
      )}
      {strip}
      {!none && (
        <details className="weight-history">
          <summary>
            History · {chart.points.length}
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
              <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>
          <ul>
            {rows.map((p) => (
              <li key={p.day}>
                <button
                  type="button"
                  className="weight-row"
                  aria-pressed={editing && date === p.day}
                  aria-label={`Change or remove ${dayLabel(p.day)}, ${formatWeight(p.kg, unit)} ${unit}`}
                  onClick={() => {
                    focusBox.current = true;
                    choose(p.day);
                  }}
                >
                  <span>{dayLabel(p.day)}</span>
                  <b>
                    {formatWeight(p.kg, unit)} {unit}
                  </b>
                  <span className="weight-row-change">{p.delta === null ? '' : signed(p.delta)}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
