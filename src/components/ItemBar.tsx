import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { appStore, storeOfCard, useAppState, useViewOnly } from '../store/appStore';
import { panToShow } from '../model/view';
import { canvasRect, isGliding, isListed, panBoard } from './canvasDom';
import { caretLine } from './caret';
import { ArrowIcon, CheckIcon, IndentIcon, TrashIcon, UndoIcon } from './icons';
import { leaveField } from './lostCursor';
import { pressKind, type Touch } from '../model/tapZoom';
import { HOLD_MS } from './touchHold';

type Typing = { field: HTMLInputElement | HTMLTextAreaElement; item: { cardId: string; itemId: string } | null };

/** The text box on the board (or in the Checklist panel) being typed in, if any, and its checklist item if it is one. */
function typingIn(): Typing | null {
  const field = document.activeElement;
  if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) || !field.closest('.canvas, .checklist-panel')) return null;
  const itemId = field.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
  const cardId = field.closest<HTMLElement>('[data-card-id]')?.dataset.cardId;
  return { field, item: itemId && cardId ? { cardId, itemId } : null };
}

/** How much of the bottom of the window the on-screen keyboard covers (0 with no keyboard up). */
export function keyboardCover() {
  const v = window.visualViewport;
  return v ? Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop)) : 0;
}

/**
 * Phone layout (owner request): while typing in a checklist item, a row of buttons for what a
 * keyboard would do on a computer (Undo, Tab, Shift+Tab, Ctrl+Shift+Up / Down, ticking, deleting),
 * and Done to put the keyboard away. It sits just above the on-screen keyboard. Ticking and deleting
 * move the cursor on to another item (owner request, 2026-10-19), so the keyboard stays up.
 */
export function ItemBar() {
  const [typing, setTyping] = useState<Typing | null>(null);
  const [cover, setCover] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const press = useRef<Touch | null>(null); // where and when the finger on a button went down
  const canUndo = useAppState((s) => s.ui.canUndo);
  const viewOnly = useViewOnly();

  // Keep the line being typed in on screen (owner request, "audit job B"): below the top bar (or the
  // part of the page the phone has scrolled away), above the keyboard and this bar, and between the
  // sides. The board moves just enough. The browser's own scrolling can't do it: the board is moved, not scrolled.
  const keepCaretClear = () => {
    // The board is still sliding to a block's top (tapping into it): positions are not final, so look again next frame.
    if (isGliding()) return follow();
    const field = typingIn()?.field;
    const v = window.visualViewport;
    // The Checklist panel scrolls itself and the board stays put, but the browser doesn't know this bar covers
    // its bottom: scroll the panel just enough to keep the line being typed in above the bar and the keyboard.
    const panel = field?.closest<HTMLElement>('.checklist-panel');
    if (field && panel) {
      if (v && v.scale > 1.01) return; // pinched in on purpose, as on the board
      const p = panel.getBoundingClientRect();
      const bottom = Math.min(p.bottom, bar.current?.getBoundingClientRect().top ?? Infinity, v ? v.offsetTop + v.height : Infinity);
      const move = panToShow(caretLine(field), { left: p.left, right: p.right, top: Math.max(p.top, v?.offsetTop ?? 0), bottom }, 12);
      if (move.y) panel.scrollTop -= Math.round(move.y);
      return;
    }
    const canvas = canvasRect();
    if (!field || !canvas) return;
    // The page is pinched in: the person is looking around on purpose, so leave the board alone.
    if (v && v.scale > 1.01) return;
    const area = {
      left: canvas.left,
      right: canvas.right,
      top: Math.max(canvas.top, v?.offsetTop ?? 0),
      bottom: Math.min(canvas.bottom, bar.current?.getBoundingClientRect().top ?? Infinity, v ? v.offsetTop + v.height : Infinity),
    };
    // The cursor is never outside its box, so a box that is in view needs no measuring.
    const boxMove = panToShow(field.getBoundingClientRect(), area, 12);
    if (!boxMove.x && !boxMove.y) return;
    const move = panToShow(caretLine(field), area, 12);
    if (move.x || move.y) panBoard(Math.round(move.x), Math.round(move.y));
  };
  // A note or item grows as it is typed in, and the cursor can move within it or on to another item: check again after each.
  // (These read only refs and the page, so the copies the listeners below keep from the first draw are as good as new ones.)
  const frame = useRef(0);
  const follow = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(keepCaretClear);
  };

  useEffect(() => {
    // After a change the item's text box can be redrawn, so look again once focus has settled.
    let later = 0;
    const update = () => {
      clearTimeout(later);
      later = window.setTimeout(() => setTyping(typingIn()));
    };
    const v = window.visualViewport;
    const onViewport = () => {
      setCover(keyboardCover());
      follow();
    };
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    document.addEventListener('input', follow);
    document.addEventListener('selectionchange', follow);
    v?.addEventListener('resize', onViewport);
    v?.addEventListener('scroll', onViewport);
    return () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(later);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      document.removeEventListener('input', follow);
      document.removeEventListener('selectionchange', follow);
      v?.removeEventListener('resize', onViewport);
      v?.removeEventListener('scroll', onViewport);
    };
  }, []);

  // While typing in the Checklist panel or the board's list (any box there: a note too), it gets room below its end for this
  // bar and the keyboard, so the last line can be scrolled up clear of them (their bottom padding reads --item-bar-clear).
  const inPanelNow = !!typing && (typing.field.closest('.checklist-panel') ? !!typing.item : isListed());
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    if (inPanelNow) root.setProperty('--item-bar-clear', `${cover + (bar.current?.offsetHeight ?? 52)}px`);
    return () => void root.removeProperty('--item-bar-clear');
  }, [inPanelNow, cover]);

  // The board's list has room below its end for the keyboard whatever is being typed in (search, say), so its last card can be shown above it.
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--keyboard-cover', `${cover}px`);
    return () => void root.removeProperty('--keyboard-cover');
  }, [cover]);

  // After the room above is made, so the panel can scroll far enough.
  useLayoutEffect(() => {
    if (typing) keepCaretClear();
  }, [typing, cover]);

  // Nothing to do to an item on a read-only board (job 161); the Checklist panel's board is always the person's own.
  if (!typing?.item || (viewOnly && storeOfCard(typing.item.cardId) === appStore)) return null;
  const { field } = typing;
  const { cardId, itemId } = typing.item;
  // An item in the Checklist panel is on its own board, with its own undo (owner request, 2026-11-12).
  const st = storeOfCard(cardId);
  const inPanel = st !== appStore;
  const run = (act: () => void, disabled: boolean) => {
    if (disabled) return;
    act();
    // The cursor can land in another item, or the one it is in can move: look again once it is drawn.
    // simple: one look about a frame after the tap. A Tick with motion on closes the list up 280ms later, which only moves the items
    // below it up into the ticked item's place (already in view), so the cursor item stays in view. Upgrade if a button ever moves
    // the cursor to an item that a late reflow carries out of view: look again when that settles.
    follow();
  };
  const button = (label: string, icon: ReactNode, act: () => void, disabled = false) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-disabled={disabled || undefined}
      // Pressing a button keeps the cursor (and the phone keyboard) in the item.
      onPointerDown={(e) => {
        e.preventDefault();
        if (e.pointerType === 'touch') press.current = { x: e.clientX, y: e.clientY, t: performance.now() };
      }}
      onMouseDown={(e) => e.preventDefault()}
      // Safari on an iPhone sends no click after that cancelled pointerdown (as for the tick box, job 224), so a finger tap acts on
      // its touchend, and cancelling that touchend stops any click of the browser's own (no second action). Only a real tap acts:
      // one finger, quick, not moved. A mouse, a pen or the keyboard still go through the click below.
      onTouchEnd={(e) => {
        const down = press.current;
        press.current = null;
        if (!down) return;
        e.preventDefault();
        const t = e.changedTouches[0];
        if (e.touches.length === 0 && e.changedTouches.length === 1 && pressKind(down, { x: t.clientX, y: t.clientY, t: performance.now() }, false, HOLD_MS) === 'tap') run(act, disabled);
      }}
      onClick={() => run(act, disabled)}
    >
      {icon}
    </button>
  );
  const caret = () => field.selectionStart ?? 0;
  return (
    <div ref={bar} className="item-bar" role="toolbar" aria-label="Item actions" style={{ bottom: cover }}>
      {button('Undo', <UndoIcon />, () => st.undoInItem(cardId, itemId, caret(), field.selectionEnd ?? caret()), !canUndo && !inPanel)}
      {button('Outdent', <IndentIcon out />, () => st.itemTab(cardId, itemId, true))}
      {button('Indent', <IndentIcon />, () => st.itemTab(cardId, itemId, false))}
      {button('Move up', <ArrowIcon />, () => st.moveItem(cardId, itemId, -1, caret()))}
      {button('Move down', <ArrowIcon down />, () => st.moveItem(cardId, itemId, 1, caret()))}
      {/* The cursor stays in the ticked item, as Ctrl+Enter does, so the keyboard stays up. */}
      {button('Tick', <CheckIcon />, () => st.tickFromKeyboard(cardId, itemId, caret()))}
      {button('Delete item', <TrashIcon />, () => st.trashItem(cardId, itemId))}
      {button('Done typing', 'Done', () => leaveField(field))}
    </div>
  );
}
