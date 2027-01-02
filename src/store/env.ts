// Small bridges to the browser, each safe where there is none (as in unit tests).

/** Runs a function soon, after the current work (and, in the browser, after drawing). */
export type Schedule = (fn: () => void) => void;
export const later: Schedule = (fn) => setTimeout(fn, 0);

/**
 * Where the cursor is being typed: null when it isn't in a text box (or there is no browser, as in unit tests);
 * else the checklist item whose text box has it (empty ids for any other text box), and `caret`, where it is in a text box's text
 * (`end`: where the highlighted letters end, if any).
 */
// simple: the same test as the components' isTextField, without `instanceof`, which the store can't import.
export function typingAt(): { cardId: string; itemId: string; caret?: number; end?: number } | null {
  const el = globalThis.document?.activeElement as HTMLElement | null | undefined;
  if (!el || !(el.isContentEditable || el.matches('textarea, input:not([type="checkbox"])'))) return null;
  // A quiet note textarea inside a checklist row is not the bullet's text box; leave it out so Ctrl+Z keeps focus there instead of jumping into the bullet.
  const row = el.dataset?.itemNote === '1' ? null : el.closest<HTMLElement>('[data-item-id]');
  const caret = (el as HTMLTextAreaElement).selectionStart ?? undefined; // where the cursor is in the text (`caret`)
  const end = (el as HTMLTextAreaElement).selectionEnd ?? undefined; // where highlighted letters end (the same as `caret` for none)
  return { cardId: row?.closest<HTMLElement>('[data-card-id]')?.dataset.cardId ?? '', itemId: row?.dataset.itemId ?? '', caret, end };
}

/** This device's localStorage, or null where it is blocked or missing (as in unit tests). */
export function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Put on the clipboard with copied checklist items: a paste into an item makes them items only while it is still there, so a newer copy elsewhere wins.
 * Its value is the items as JSON (see journalPaste), so a Journal note can paste them too, also from another tab.
 */
export const ITEMS_MARKER = 'application/x-note-board-items';
/** Put on the clipboard with lines copied from a Journal note; its value is the lines with their looks as JSON (see journalPaste). */
export const JOURNAL_MARKER = 'application/x-note-board-journal';

/**
 * Puts text on the computer's clipboard, so it can be pasted into other apps (does nothing without one).
 * With a `marker`, the text goes out through the browser's own copy so the marker type rides along with it
 * (as for copied blocks), holding `markerValue`; where that is refused it is only text. Says whether it got there.
 */
export async function copyText(text: string, marker?: string, markerValue = '1'): Promise<boolean> {
  if (marker && copyMarked(text, marker, markerValue)) return true;
  try {
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard access: copying within the board still works.
    return false;
  }
}

/** Writes `text` and `marker` together during a copy event (it replaces whatever was copied before). Must run inside the key press. */
function copyMarked(text: string, marker: string, markerValue: string): boolean {
  let written = false;
  const put = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData('text/plain', text);
    e.clipboardData.setData(marker, markerValue);
    e.preventDefault();
    written = true;
  };
  try {
    document.addEventListener('copy', put, { once: true });
    document.execCommand('copy');
  } catch {
    // No page to copy from (unit tests), or the browser said no: fall back to plain text.
  } finally {
    try {
      document.removeEventListener('copy', put);
    } catch {
      // nothing to remove
    }
  }
  return written;
}

/** Whether the computer is set to dark mode (false where there is no browser, as in unit tests). */
export function prefersDark(): boolean {
  try {
    return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  } catch {
    return false;
  }
}

/**
 * A short, soft two-note chime, made with Web Audio (no sound file). Does nothing where the
 * browser can't play sound. `volume` is 1 to 100; 50 is as loud as it was before there was a choice.
 */
// simple: a browser may keep sound off until the page has been clicked; after a reload the
// first chime can then be silent (the round still moves on). A notification still shows.
export function chime(volume: number) {
  const peak = 0.48 * (volume / 100) ** 2; // squared, so every step of the slider sounds about as big
  try {
    const audio = new AudioContext();
    void audio.resume().catch(() => {});
    const t = audio.currentTime;
    [660, 880].forEach((freq, i) => {
      const at = t + i * 0.18;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.type = 'sine';
      tone.frequency.value = freq;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
      tone.connect(gain).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 1.25);
    });
    setTimeout(() => void audio.close().catch(() => {}), 1600);
  } catch {
    // No sound here.
  }
}

/** Asks once whether the page may show notifications (the browser remembers the answer). */
export function askToNotify() {
  try {
    if (globalThis.Notification?.permission === 'default') void Notification.requestPermission().catch(() => {});
  } catch {
    // No notifications here.
  }
}

/** Shows a notification while the tab is behind another, if the person allowed them. */
// simple: phones that only allow notifications from a service worker show none (the chime still plays).
export function notifyIfHidden(title: string, body: string) {
  try {
    if (document.hidden && globalThis.Notification?.permission === 'granted') new Notification(title, { body, icon: `${import.meta.env.BASE_URL}busyants-192.png` });
  } catch {
    // Not allowed here.
  }
}
