// Anonymous button-use counts (owner picks 2026-12-04, job 379):
// On the published site only, pressing an allowlisted main button sends only its name to the
// existing GoatCounter (busyants.goatcounter.com) as an event. Never runs in dev or tests; no board
// text, no card or board names, no user ID, no cookies.

export const PUBLISHED_HOST = 'ezhang43.github.io';
export const PUBLISHED_BASE = '/note-board/';

/** Fixed allowlist of main button names (single source of truth). Anything else is dropped. */
export const COUNTED_BUTTONS = [
  'Note',
  'Checklist',
  'Container',
  'Brain dump',
  'Undo',
  'Redo',
  'Color',
  'Arrange',
  'File',
  'Visualizer',
  'Appearance',
  'Share',
  'More',
  'Search',
  'Timer',
  'Checklist panel',
  'Calendar',
  'Journal',
  'Habits',
  'Fit to screen',
  'Version history',
  'Completed',
  'Feedback',
] as const;

export type CountedButton = (typeof COUNTED_BUTTONS)[number];

const ALLOWLIST: ReadonlySet<string> = new Set<string>(COUNTED_BUTTONS);

/** Maps existing aria-labels that differ from the short canonical event name. */
const LABEL_ALIASES: Readonly<Record<string, CountedButton>> = {
  'New container': 'Container',
  'Undo (Ctrl+Z)': 'Undo',
  'Redo (Ctrl+Y)': 'Redo',
  'Color of selected cards and containers': 'Color',
  'Focus timer': 'Timer',
  'Google Calendar': 'Calendar',
};

export interface GoatCounterEvent {
  path: CountedButton;
  title: CountedButton;
  event: true;
}

export interface GoatCounterApi {
  count?: (vars: GoatCounterEvent) => void;
}

declare global {
  interface Window {
    goatcounter?: GoatCounterApi;
  }
}

/** Matches scripts/goatcounter.ts: true only on the published GitHub Pages address. */
export function isPublishedLocation(loc: Pick<Location, 'hostname' | 'pathname'>): boolean {
  return loc.hostname === PUBLISHED_HOST && loc.pathname.startsWith(PUBLISHED_BASE);
}

/** Resolves a candidate label to its canonical allowlisted name, or null. */
function normalize(raw: string | null | undefined, button: HTMLButtonElement): CountedButton | null {
  const label = raw?.trim();
  if (!label) return null;
  if (label === 'Checklist' && (button.hasAttribute('aria-pressed') || button.closest('.dock-tools, .phone-tiles') !== null)) {
    return 'Checklist panel';
  }
  if (label.startsWith('Focus timer, ')) return 'Timer';
  if (Object.hasOwn(LABEL_ALIASES, label)) return LABEL_ALIASES[label];
  return ALLOWLIST.has(label) ? (label as CountedButton) : null;
}

/**
 * Returns the canonical allowlisted button name for a click target, or null.
 * Only inspects <button> elements outside cards, containers and the board list; never reads
 * inputs, textareas, card content, or any name outside COUNTED_BUTTONS.
 */
export function countedButtonName(target: EventTarget | null): CountedButton | null {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const button = el?.closest('button');
  if (!button) return null;
  if (button.disabled || button.getAttribute('aria-disabled') === 'true') return null;
  // Never count anything inside a card, container, or user board list (which hold user-typed text).
  if (button.closest('[data-card-id], [data-col-id], .boards-list')) return null;

  // Prefer explicit data-count, then aria-label; only fall back to button text inside app chrome
  // (e.g. Arrange, File, Feedback, and phone Add/More sheet buttons that have no aria-label).
  const dataCount = button.getAttribute('data-count');
  if (dataCount !== null) {
    const trimmed = dataCount.trim();
    return ALLOWLIST.has(trimmed) ? (trimmed as CountedButton) : null;
  }
  const ariaLabel = button.getAttribute('aria-label');
  if (ariaLabel !== null) return normalize(ariaLabel, button);
  if (!button.closest('header.toolbar, .phone-bar-wrap, .corner-controls')) return null;
  return normalize(button.textContent, button);
}

export interface StartButtonCountsOptions {
  dev?: boolean;
  location?: Pick<Location, 'hostname' | 'pathname'>;
  doc?: Document;
  win?: { goatcounter?: GoatCounterApi };
}

/**
 * Starts one capture-phase click listener on `doc` that counts allowlisted main button presses
 * via GoatCounter. Returns a stop function. Does nothing in dev or off the published address.
 */
export function startButtonCounts(opts: StartButtonCountsOptions = {}): () => void {
  const dev = opts.dev ?? import.meta.env.DEV;
  const loc = opts.location ?? (typeof location !== 'undefined' ? location : undefined);
  if (dev || !loc || !isPublishedLocation(loc)) return () => {};

  const doc = opts.doc ?? document;
  const win = opts.win ?? window;

  const onClick = (e: Event) => {
    const name = countedButtonName(e.target);
    if (!name) return;
    const count = win.goatcounter?.count;
    if (typeof count !== 'function') return;
    try {
      count({ path: name, title: name, event: true });
    } catch {
      // Never let analytics interfere with the app.
    }
  };

  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}
