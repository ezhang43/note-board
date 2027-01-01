import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MONTHS, dayKey } from '../model/calendar';
import { PALETTE } from '../model/palette';
import { VIZ_DEFAULT_RANGE, VIZ_GROUPS, VIZ_HUES, VIZ_RANGES, VIZ_SPEEDS, cardLines, chartPath, counts, groupsOf, doneItems, inRange, keepIfSame, loopOrder, perDay, recent, shortName, summaryOf, type DoneItem, type VizGroupBy, type VizRange } from '../model/visualizer';
import { makeAiCategorizer, ownBoards, toSend } from '../model/aiCategories';
import { categoryOf } from '../model/categorize';
import { ai, useAiSettings } from '../store/ai';
import { aiLabels } from '../store/aiLabels';
import { fetchCalendarDone } from '../store/calendar';
import { appStore, useAppState } from '../store/appStore';
import { collab, useSharing } from '../sync/collabSession';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon } from './icons';
import { useCoverBoard } from './textField';
import { closeVisualizer, readCalm, readGroupBy, readSpeed, saveCalm, saveGroupBy, saveSpeed } from './visualizerState';
import { readPalette, startComb } from './visualizerDraw';
import { VizAiSort } from './VizAiSort';

/**
 * The Visualizer (owner request 2026-11-12; a honeycomb in the app's own colors since 2027-01-01): a full-screen view
 * that loops over what Clean up moved into the Completed panels, oldest to newest. It only reads the boards: nothing here changes, saves
 * or syncs them, and whether it is open is not part of the board either (see visualizerState).
 */

const RANGE_NOUN: Record<VizRange, string> = { '7': 'Last 7 days', '30': 'Last 30 days', all: 'All time' };
/** How many "Just finished" rows show at once (owner request 2026-12-30: up to 8). */
const FEED_ROWS = 8;
const CHART_W = 320;
const CHART_H = 64;

/** "Nov 12" from a day key. */
const shortDay = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(8, 10))}`;

export function VisualizerOverlay() {
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useCoverBoard(backdrop);
  useEffect(() => dialog.current?.focus({ preventScroll: true }), []);
  useEscapeLayer(
    true,
    (e) => {
      if (e.isComposing) return false;
      closeVisualizer();
      return true;
    },
    'modal',
  );

  // Always full motion, whatever the system says (owner, 2026-11-13); only the Calm button turns the quiet drawing on.
  const [calm, setCalmNow] = useState(readCalm);
  const [speed, setSpeed] = useState(readSpeed);
  const setCalm = (on: boolean) => {
    setCalmNow(on);
    saveCalm(on);
  };
  const [range, setRange] = useState<VizRange>(VIZ_DEFAULT_RANGE);
  const [group, setGroup] = useState<VizGroupBy>(readGroupBy);
  // The real boards, even while Version history is showing an old one: this is a read, never a write.
  const ws = useSyncExternalStore(appStore.subscribe, appStore.workspace);
  const today = dayKey(new Date());
  useSharing(); // signing in or out redraws, so uid is current for the calendar fetch below
  const uid = collab.me()?.uid ?? null;
  // Past and deleted calendar events (owner, 2026-11-13): fetched off the animation path, one fetch per open
  // and range, using only access already kept on this device (never a Google window). They are not board data.
  // Tagged with the person it was fetched for, so one person's events never show next to another's across a sign-in change.
  const [cal, setCal] = useState<{ uid: string | null; events: DoneItem[]; note: 'none' | 'no-access' | 'error' }>({ uid, events: [], note: 'none' });
  useEffect(() => {
    const ac = new AbortController();
    let live = true;
    fetchCalendarDone(uid, range, today, ac.signal)
      .then((r) => live && setCal({ uid, events: r.status === 'ok' ? r.items : [], note: r.status === 'no-access' ? 'no-access' : r.status === 'error' ? 'error' : 'none' }))
      .catch(() => live && setCal({ uid, events: [], note: 'error' }));
    return () => {
      live = false;
      ac.abort();
    };
  }, [uid, range, today]);
  // Ignore events still in state from a previous person (the fetch for the new one has not landed yet).
  const calEvents = cal.uid === uid ? cal.events : [];
  const calNote = cal.uid === uid ? cal.note : 'none';
  const board = useMemo(() => doneItems(ws), [ws]);
  const all = useMemo(() => (calEvents.length ? [...board, ...calEvents] : board), [board, calEvents]);
  // The same list again when a board change elsewhere (a synced edit) left the finished items as they were, so the loop does not start over.
  const kept = useRef<DoneItem[] | undefined>(undefined);
  const items = useMemo(() => (kept.current = keepIfSame(kept.current, loopOrder(inRange(all, range, today)))), [all, range, today]);
  const numbers = useMemo(() => counts(all, items, today), [all, items, today]);
  // Sort with AI: the labels saved on this device are used only while this person has a key saved.
  useAiSettings();
  const hasKey = ai.hasKey(uid);
  const model = ai.getModel();
  const [labelsRev, setLabelsRev] = useState(0);
  // What Sort with AI has already run in this open (for each person, model and range): kept here, not in VizAiSort, so By board and back is not a second run.
  const autoTried = useRef(new Set<string>());
  // Labels someone else saved (before a sign-out or a change of person) are of no use here: drop them.
  useEffect(() => aiLabels.dropUnlessFor(uid), [uid]);
  const saved = useMemo(() => (hasKey ? aiLabels.view(model, uid) : null), [hasKey, model, uid, labelsRev]); // labelsRev: read again once a press ends
  const lookup = saved?.label ?? null;
  // Only the person's own boards (owner, 2026-11-13): nothing from a board someone else shared with them is sent or labeled.
  const shares = useAppState((s) => s.ui.shares);
  const sharesKnown = useAppState((s) => s.ui.sharesKnown);
  const isOwn = useMemo(() => ownBoards(shares, sharesKnown), [shares, sharesKnown]);
  const categorize = useMemo(() => (lookup ? makeAiCategorizer(items, lookup, isOwn) : categoryOf), [items, lookup, isOwn]);
  const comb = useMemo(() => groupsOf(items, group, categorize), [items, group, categorize]);
  // Asked before counts too (a label or no label came back), so the same text is not sent and billed again.
  const pending = useMemo(() => (saved ? toSend(items, (e) => saved.asked(e.text, e.parent), isOwn) : null), [items, saved, isOwn]);
  // The two lines of the small card for each item as it lands (plain text, drawn on the canvas).
  const names = useMemo(() => comb.wedges.map((w) => ({ full: w.name, short: shortName(w, group) })), [comb, group]);
  const cards = useMemo(() => items.map((item, i) => cardLines(item, names[comb.slots[i]]?.short, group)), [items, names, comb, group]);
  const days = useMemo(() => perDay(items, range, today), [items, range, today]);
  const chart = useMemo(() => chartPath(days, CHART_W, CHART_H), [days]);
  const peak = useMemo(() => days.reduce((best, d) => (d.count > best.count ? d : best), { date: '', count: 0 }), [days]);

  // How many have landed since it started. Only this and the feed re-render; the comb is drawn outside React.
  const [landed, setLanded] = useState(0);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    setLanded(0);
    return startComb({ canvas: el, wedges: comb.wedges, names, slots: comb.slots, palette: readPalette(el), speed, still: calm, cards, onLanded: setLanded });
  }, [comb, names, cards, calm, speed]);

  const feed = recent(landed, items.length, FEED_ROWS);
  const nowDay = feed.length ? days.findIndex((d) => d.date === items[feed[0]].date) : -1;
  const first = days[0];
  const last = days[days.length - 1];

  return (
    <div ref={backdrop} className="viz">
      <section ref={dialog} className="viz-panel" role="dialog" aria-modal="true" aria-label="Visualizer" tabIndex={-1}>
        <div className="viz-stage">
          <canvas ref={canvas} className="viz-canvas" role="img" aria-label={summaryOf(comb.wedges, items.length)} />
          {!items.length && <p className="viz-empty">Nothing cleaned up yet in this range. Tick items and press Clean up.</p>}
        </div>
        <div className="viz-info">
          <div className="viz-controls">
            <div className="viz-range" role="group" aria-label="Range">
              {VIZ_RANGES.map((r) => (
                <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => setRange(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            <div className="viz-range" role="group" aria-label="Group by">
              {VIZ_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={group === g.id}
                  onClick={() => {
                    setGroup(g.id);
                    saveGroupBy(g.id);
                  }}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <div className="viz-range" role="group" aria-label="Motion">
              <button type="button" aria-pressed={calm} title="Calm: nothing moves" onClick={() => setCalm(!calm)}>
                Calm
              </button>
              {VIZ_SPEEDS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={!calm && speed === s.id}
                  onClick={() => {
                    setCalm(false);
                    setSpeed(s.id);
                    saveSpeed(s.id);
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          {calNote !== 'none' && (
            <p className="viz-cal-note">{calNote === 'no-access' ? 'Open Calendar once to include your events.' : "Couldn't load your calendar events."}</p>
          )}
          {pending && group === 'category' && (
            <VizAiSort
              uid={uid}
              model={model}
              entries={pending.entries}
              total={pending.total}
              loading={!sharesKnown}
              range={range}
              tried={autoTried}
              known={comb.wedges.filter((w) => w.key.startsWith('ai:')).map((w) => w.name)}
              onSorted={() => setLabelsRev((n) => n + 1)}
            />
          )}
          <dl className="viz-counts">
            {(
              [
                ['Done today', numbers.today],
                ['This week', numbers.week],
                [RANGE_NOUN[range], numbers.inRange],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="viz-count">
                <dt className="viz-count-label">{label}</dt>
                <dd className="viz-count-number">{n}</dd>
              </div>
            ))}
          </dl>
          <div className="viz-chart">
            <h3>Done per day</h3>
            <svg viewBox={`0 0 ${CHART_W} ${CHART_H + 8}`} preserveAspectRatio="none" role="img" aria-label={peak.count ? `Done per day, ${shortDay(first.date)} to ${shortDay(last.date)}. Most: ${peak.count} on ${shortDay(peak.date)}.` : 'Done per day: nothing yet.'}>
              <g transform="translate(0 4)">
                <line className="viz-chart-base" x1="0" x2={CHART_W} y1={CHART_H} y2={CHART_H} />
                {chart.area && <path className="viz-chart-area" d={chart.area} />}
                {chart.line && <path className="viz-chart-line" d={chart.line} />}
                {nowDay >= 0 && chart.line && <line className="viz-chart-now" x1={chart.x(nowDay)} x2={chart.x(nowDay)} y1="0" y2={CHART_H} />}
              </g>
            </svg>
            {first && last && first !== last && (
              <p className="viz-chart-dates">
                <span>{shortDay(first.date)}</span>
                <span>{shortDay(last.date)}</span>
              </p>
            )}
          </div>
          <div className="viz-feed-wrap">
            <h3>Just finished</h3>
            <ul className="viz-feed">
              {feed.map((index) => {
                const item = items[index];
                const wedge = comb.wedges[comb.slots[index]];
                const swatch = PALETTE[VIZ_HUES[wedge.hue]];
                return (
                  <li key={index}>
                    <i className="viz-feed-dot" style={{ background: swatch.bg, borderColor: swatch.edge }} />
                    <span className="viz-feed-text">
                      {item.event && (
                        <svg className="viz-feed-mark" viewBox="0 0 16 16" width="12" height="12" role="img" aria-label="Calendar event">
                          <rect x="1.5" y="2.5" width="13" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
                          <line x1="1.5" y1="5.5" x2="14.5" y2="5.5" stroke="currentColor" strokeWidth="1.3" />
                          <line x1="4.5" y1="1" x2="4.5" y2="3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                          <line x1="11.5" y1="1" x2="11.5" y2="3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                        </svg>
                      )}
                      {item.text || 'Untitled item'}
                    </span>
                    <span className="viz-feed-where">{[group === 'category' ? wedge.name : undefined, item.list, item.boardName].filter(Boolean).join(' · ')}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        <button type="button" className="viz-close" aria-label="Close" title="Close (Escape)" onClick={closeVisualizer}>
          <CloseIcon />
        </button>
      </section>
    </div>
  );
}
