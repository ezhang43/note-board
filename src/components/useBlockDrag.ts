import type React from 'react';
import { blockOf } from '../model/board';
import { DRAG_THRESHOLD } from '../model/constants';
import { isLocked } from '../model/lock';
import { MOVE_FULL_NOTE } from '../store/actions/moveToBoard';
import { appStore, useDragState } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { boardCardUnder, clientToBoard, columnUnder, dropIndex, isListed, listUnder } from './canvasDom';
import { followEdges } from './edgeFollow';
import { trackItemDrag } from './itemDom';
import { isTextField } from './textField';
import { holdOrPan, onLostFinger } from './touchHold';
import { isPhone } from './usePhone';

const INTERACTIVE = 'input, textarea, button, a, select, label, video';
/** What a finger presses, never what it lifts a card by. */
const PRESSED = 'button, .tick, input[type="checkbox"], a';

/**
 * Pointer handling for a card or column. Pressing selects it (Ctrl / Shift + click adds or removes
 * it from the selection); pressing a blank part and moving at least 5px drags it, together with
 * the rest of the selection.
 */
export function blockPointerDown(kind: 'card' | 'column', id: string) {
  return (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation(); // the board underneath must not pan or clear the selection
    // In the phone's list a finger landing on a card may be the start of a scroll: a tap selects it, as the finger lifts (blockHoldPointerDown).
    if (e.pointerType === 'touch' && isListed()) return;
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    // A collapsed card's title, not yet typed in, is dragged by a mouse like the blank card around it; a click without a drag types in it.
    const title = additive || e.pointerType === 'touch' ? null : (e.target as Element).closest<HTMLInputElement>('.preview-title input');
    const typeIn =
      title && title !== document.activeElement
        ? () => {
            title.focus({ preventScroll: true });
            title.setSelectionRange(title.value.length, title.value.length);
          }
        : undefined;
    const interactive = !typeIn && !!(e.target as Element).closest(INTERACTIVE);
    // Clicking into a text field selects just that block; a modifier-click toggles it. By finger the
    // selection is kept for now: a long press on the text must move the whole selection, and a quick
    // tap narrows it to this block when the finger lifts (blockHoldPointerDown).
    if (interactive && !additive) {
      const sel = appStore.getState().ui.selection;
      if (e.pointerType === 'touch' && sel.length > 1 && sel.includes(id)) return;
      return appStore.select(id);
    }
    appStore.pressBlock(id, additive);
    if (interactive) return;

    // Pressing blank card space: no text selection, and leave any text box being edited.
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // By finger the board moves instead, unless the finger rests first (blockHoldPointerDown).
    // Nor in the phone's list: a card's place is on the board, and the list only reads it.
    if (additive || e.pointerType === 'touch') return;
    if (isListed()) return typeIn?.();
    // On a read-only board (job 161) dragging a block moves the board.
    if (appStore.viewOnly()) return trackPan({ x: e.clientX, y: e.clientY }, typeIn);
    // So does dragging a locked block; a plain click still narrows a bigger selection to it.
    if (isLocked(appStore.getState().board, id))
      return trackPan({ x: e.clientX, y: e.clientY }, () => {
        appStore.select(id);
        typeIn?.();
      });

    trackDrag(kind, id, e.currentTarget, { x: e.clientX, y: e.clientY }, e.pointerId, undefined, typeIn);
  };
}

/**
 * Touch screens: one finger moving straight away moves the board around; resting it on a card or
 * column for a moment, then moving, drags it (owner requests). Works on text too (not the text being typed in), since a card is
 * mostly text boxes; a quick tap still types. Grip, tick boxes and buttons keep their own meaning.
 * On a phone, resting on a checklist item lifts the item instead (the rest of the card still drags the card).
 * A capture handler, so checklist rows can't swallow the press; a column leaves presses on its
 * cards to them.
 */
export function blockHoldPointerDown(kind: 'card' | 'column', id: string) {
  return (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'touch' || e.button !== 0) return;
    const target = e.target as Element;
    if (kind === 'column' && target.closest('[data-card-id]')) return;
    if (target.closest(PRESSED)) {
      if (isListed()) holdOrPan(e.nativeEvent, null, () => appStore.select(id)); // as pressing it does on the board
      return;
    }
    // Resting on the text being typed in is the phone's own: moving the cursor, selecting. It never lifts or picks
    // anything up (job 197: on an iPhone that took the touch over, and the lifted item was left floating); a swipe still moves the board.
    const active = document.activeElement;
    const typing = isTextField(active) && active!.contains(target);
    const el = e.currentTarget;
    const onText = !!target.closest('input, textarea, select, label');
    // On a phone, resting on a checklist item lifts that item, not the whole card (owner request, job 114).
    const itemId = kind === 'card' && isPhone() ? target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId : undefined;
    // A locked block has nothing to lift (its checklist items still do), so a finger on it moves the board, with no buzz.
    const fixed = !itemId && isLocked(appStore.getState().board, id);
    holdOrPan(
      e.nativeEvent,
      typing || fixed
        ? null
        : (start, at, done) => {
            if (appStore.viewOnly()) return done(); // nothing to lift on a read-only board (job 161)
            if (itemId) return trackItemDrag(id, itemId, start, e.pointerId, { at, done });
            if (isListed()) return done(); // a card or container keeps its place in the phone's list
            // A block that is part of a bigger selection keeps it, so the whole selection moves.
            appStore.pressBlock(id, false);
            trackDrag(kind, id, el, start, e.pointerId, { at, done });
          },
      () => {
        if (!onText && !isListed()) return; // pressing it did (blockPointerDown)
        if (!onText && isTextField(document.activeElement)) (document.activeElement as HTMLElement).blur();
        appStore.select(id);
      },
    );
  };
}

/** Moves the board with the pointer from `start` until it lets go; `click` is for a press that never moved. */
function trackPan(start: { x: number; y: number }, click?: () => void) {
  let at = start;
  let moved = false;
  const onMove = (ev: PointerEvent) => {
    moved ||= Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= DRAG_THRESHOLD;
    appStore.panBy(ev.clientX - at.x, ev.clientY - at.y);
    at = { x: ev.clientX, y: ev.clientY };
  };
  const finish = (ev: PointerEvent) => {
    if (!moved && ev.type === 'pointerup') click?.();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

/**
 * Follow the pointer from `start`: past 5px the block is dragged; letting go drops it. After a
 * long press (`hold`) the block lifts at once, under the finger at `hold.at`.
 */
function trackDrag(kind: 'card' | 'column', id: string, el: HTMLElement, start: { x: number; y: number }, pointerId: number, hold?: { at: { x: number; y: number }; done: () => void }, click?: () => void) {
  let offset: { x: number; y: number } | null = null;

  const onMove = (ev: { clientX: number; clientY: number }) => {
    if (!offset) {
      if (!hold && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
      const r = el.getBoundingClientRect();
      const topLeft = clientToBoard(r.left, r.top);
      const grab = clientToBoard(start.x, start.y);
      offset = { x: grab.x - topLeft.x, y: grab.y - topLeft.y };
      // Start from the block's saved position when it has one, so a group keeps its spacing exactly.
      const s = appStore.getState().board;
      const saved = s.order.includes(id) ? blockOf(s, id) : null;
      appStore.startDrag(kind, id, saved?.x ?? topLeft.x, saved?.y ?? topLeft.y);
    }
    const p = clientToBoard(ev.clientX, ev.clientY);
    // Follow the pointer exactly; the store works out the grid spot it will land on.
    const card = kind === 'card';
    appStore.moveDrag(
      Math.round(p.x - offset.x),
      Math.round(p.y - offset.y),
      card ? columnUnder(ev.clientX, ev.clientY) : null,
      card ? listUnder(ev.clientX, ev.clientY) : null,
      boardCardUnder(ev.clientX, ev.clientY),
    );
  };

  // At the edge of the screen the board keeps moving, and the block with it (owner request).
  const edges = followEdges((p) => onMove(p), () => !!offset);
  const onPointerMove = (ev: PointerEvent) => {
    edges.track(ev);
    onMove(ev);
  };
  const finish = (ev: PointerEvent) => {
    edges.stop();
    stopLost();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    hold?.done();
    if (!offset) {
      // A plain click on a block that was part of a bigger selection selects just that block.
      if (ev.type === 'pointerup') {
        appStore.select(id);
        click?.();
      }
      return;
    }
    if (ev.type === 'pointercancel') return appStore.cancelDrag();
    const over = appStore.getState().ui.drag?.overColumn;
    if (appStore.dropDrag(over ? dropIndex(over, ev.clientY) : null) === 'full') collab.setNotice(MOVE_FULL_NOTE);
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  // A finger lost without its lift-off reaching the page ends the drag as cancelled (job 197).
  const stopLost = onLostFinger(pointerId, finish);
  if (hold) onMove({ clientX: hold.at.x, clientY: hold.at.y });
}

/**
 * Where to draw a block while another block is being dragged: its preview spot if it is being
 * pushed out of the way, otherwise its own position (moved along if it is part of a group drag).
 */
export function useDragPosition(id: string, own: { x: number; y: number }): { x: number; y: number } {
  const [dx, dy] = useGroupOffset(id);
  const bx = useDragState((s) => s.ui.drag?.bumped[id]?.x);
  const by = useDragState((s) => s.ui.drag?.bumped[id]?.y);
  if (bx !== undefined && by !== undefined) return { x: bx, y: by };
  return { x: own.x + dx, y: own.y + dy };
}

/** How far this block is being moved as part of a group drag (0, 0 when it isn't). */
function useGroupOffset(id: string): [number, number] {
  const dx = useDragState((s) => (s.ui.drag?.group.includes(id) ? s.ui.drag.x - s.ui.drag.startX : 0));
  const dy = useDragState((s) => (s.ui.drag?.group.includes(id) ? s.ui.drag.y - s.ui.drag.startY : 0));
  return [dx, dy];
}
