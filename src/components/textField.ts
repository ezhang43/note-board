import { useEffect, useState, type RefObject } from 'react';

/** True while the user is typing in a text box (checkboxes and radio buttons don't count). */
export function isTextField(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  if (target.tagName !== 'INPUT') return false;
  const type = (target as HTMLInputElement).type;
  return type !== 'checkbox' && type !== 'radio' && type !== 'range';
}

/**
 * For the Undo and Redo buttons (owner, 2026-11-09), and the toolbar's others that act at once (Tidy with AI, Clean up):
 * pressed with a pointer while typing in a block (a checklist item, a note, a title), they leave the cursor there, as
 * Ctrl+Z does, so the undo can put it back where it belongs and a Backspace after it edits text, never deleting the
 * selected card. Reached with Tab, a button still takes the keyboard focus and shows its ring.
 * Text boxes outside the board (a panel's, the board name) lose the cursor as before: some save on leaving.
 */
function keepBlockCursor(e: { preventDefault(): void }) {
  const el = document.activeElement;
  if (isTextField(el) && el.closest('[data-card-id], [data-col-id]')) e.preventDefault();
}
export const keepsBlockCursor = { onPointerDown: keepBlockCursor, onMouseDown: keepBlockCursor };

/**
 * True while a panel covers the board (Send feedback, Delete account), or a calendar event is being
 * dragged (`body.cal-dragging`, whose Escape is the drag's): board keys then leave it alone.
 */
export const panelCovers = () => document.querySelector('[aria-modal="true"], body.cal-dragging') !== null;

/**
 * While a panel covers the board, everything beside it is `inert`: Tab, clicks and Enter on a
 * focused button can't reach the board behind it, wherever focus is.
 * simple: only what is beside the panel when it opens; something that appears later stays live.
 */
export function useCoverBoard(panel: RefObject<HTMLElement | null>) {
  // What had focus when the panel opened (read while drawing, before a field inside it takes focus).
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    const backdrop = panel.current;
    const others = [...(backdrop?.parentElement?.children ?? [])].filter((el): el is HTMLElement => el !== backdrop && el instanceof HTMLElement);
    others.forEach((el) => (el.inert = true));
    return () => {
      others.forEach((el) => (el.inert = false));
      // Closing gives focus back, if that is still on the page (it isn't when its menu closed on the way in).
      // Only when the panel really went: in development React runs this once at the start too, with the panel still there.
      if (backdrop && !backdrop.isConnected && opener instanceof HTMLElement && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [panel, opener]);
}
