import { useEffect, useState } from 'react';
import { appStore, useAppState } from '../store/appStore';
import { calendar, useCalendar } from '../store/calendar';
import { isSplitOfferValid, splitPaste, useSplitPaste } from '../store/splitPaste';
import { keepsBlockCursor } from './textField';

/** How long the Undo message stays (ms), not counting while the pointer or keyboard is on it. */
const UNDO_TOAST_MS = 6000;

/**
 * After a delete (job 170): "Deleted 1 card · Undo" at the bottom center. Undo is the same undo as
 * Ctrl+Z; the message goes when anything else changes (the store stops offering it), after 6 seconds,
 * or on Undo. It is said aloud by the page's live region (the store announces it).
 * The Google Calendar panel's "Event added / saved / deleted · Undo" (job 217) is the same message,
 * one at a time: whichever came last shows. A Ctrl+Z or Ctrl+Y on an event that didn't get through says so with
 * Try again instead, which tries that same undo or redo again (owner decision 2026-11-17).
 */
export function UndoToast() {
  const toast = useAppState(() => appStore.undoToast());
  const board = useAppState((s) => s.board);
  const openBoard = useAppState((s) => s.boards.open);
  const done = useCalendar().done;
  const offer = useSplitPaste();
  const offerValid = offer ? isSplitOfferValid(offer, board, openBoard) : false;
  // Any board edit that changes/deletes the pasted note, adds/removes blocks, or switches boards clears a stale split-paste offer.
  useEffect(() => {
    if (offer && !offerValid) splitPaste.dismiss();
  }, [offer, offerValid]);
  // The newer message replaces the others so only one pill shows at a time.
  useEffect(() => {
    if (toast) {
      calendar.dismissDone();
      splitPaste.dismiss();
    }
  }, [toast]);
  useEffect(() => {
    if (done) {
      appStore.dismissUndoToast();
      splitPaste.dismiss();
    }
  }, [done]);
  useEffect(() => {
    if (offer) {
      appStore.dismissUndoToast();
      calendar.dismissDone();
    }
  }, [offer]);
  // A new delete starts afresh (6 seconds, not held), even while the pointer is still where the last one was.
  if (toast)
    return (
      <Pill
        key={toast.edits}
        text={toast.text}
        onDismiss={appStore.dismissUndoToast}
        onUndo={(kept) => {
          // The message goes with this button; focus moves to Redo (always there, and what comes next) instead of dropping to the top of the page.
          appStore.undoDelete();
          if (kept) document.querySelector<HTMLElement>('button[aria-label^="Redo"]')?.focus({ preventScroll: true });
        }}
      />
    );
  if (offer && offerValid)
    return (
      <Pill
        key={`split${offer.n}`}
        text="Pasted as 1 note"
        label={`Split into ${offer.lines.length} cards`}
        onDismiss={splitPaste.dismiss}
        onUndo={(kept) => {
          const { cardId, lines } = offer;
          splitPaste.dismiss();
          appStore.splitNoteIntoCards(cardId, lines);
          if (kept) document.querySelector<HTMLElement>('button[aria-label^="Undo"]')?.focus({ preventScroll: true });
        }}
      />
    );
  const run = done && (done.undo ? calendar.undo : done.retry ? calendar.retry : null);
  return (
    done && (
      <Pill
        key={`cal${done.n}`}
        text={done.text}
        label={done.undo ? 'Undo' : 'Try again'}
        onDismiss={calendar.dismissDone}
        onUndo={
          run &&
          ((kept) => {
            // The keyboard goes to the side panel (the calendar, where the change shows) as the button goes.
            if (kept) document.querySelector<HTMLElement>('.side-panel')?.focus({ preventScroll: true });
            void run();
          })
        }
      />
    )
  );
}

function Pill({ text, label = 'Undo', onUndo, onDismiss }: { text: string; label?: string; onUndo: ((kept: boolean) => void) | null; onDismiss: () => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  useEffect(() => {
    if (held) return;
    const t = setTimeout(onDismiss, UNDO_TOAST_MS);
    return () => clearTimeout(t);
  }, [held, onDismiss]);
  return (
    <div className="undo-toast" onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      <span>{text}</span>
      {onUndo && (
        <button type="button" onClick={(e) => onUndo(document.activeElement === e.currentTarget)} {...keepsBlockCursor}>
          {label}
        </button>
      )}
    </div>
  );
}
