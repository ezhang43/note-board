import { useEffect, useRef, useState } from 'react';
import { dropPlace, placeAmong, sortShift, type ListDrag } from '../model/listDrag';

/**
 * Dragging a row of a list up or down by its grip (view state): the row follows the pointer, the ones it passes
 * make room, and letting go calls `drop` with its new place. A press that doesn't move, or a drag back to where
 * it was, drops nothing. Mouse, pen and touch alike (the grip takes no scrolling: `touch-action: none`).
 * simple: the Journal's general notes have their own copy of this, which also keeps the text cursor; move them
 * onto this one when either changes.
 */
export function useListDrag(ids: string[], rowOf: (id: string) => HTMLElement | null | undefined, drop: (id: string, to: number) => void) {
  const [drag, setDrag] = useState<(ListDrag & { id: string }) | null>(null);
  /** Ends the drag under way without moving anything. */
  const cancel = useRef<(() => void) | null>(null);
  // The list as it is now, for the drop: another device may have changed it since the drag began.
  const now = useRef(ids);
  useEffect(() => {
    now.current = ids;
    if (drag && !ids.includes(drag.id)) cancel.current?.(); // the dragged row went (undo, another device)
  });
  useEffect(() => () => cancel.current?.(), []);

  const start = (id: string) => (ev: React.PointerEvent<HTMLElement>) => {
    if (ev.button !== 0 || cancel.current) return;
    const from = ids.indexOf(id);
    const rows = ids.map(rowOf);
    if (from < 0 || rows.some((el) => !el)) return;
    ev.preventDefault(); // no text selected, and the keyboard stays where it was
    // simple: the rows' places are read once, when the drag starts; scrolling the panel while dragging isn't followed.
    const rects = rows.map((el) => el!.getBoundingClientRect());
    const others = ids.filter((i) => i !== id);
    const startY = ev.clientY;
    const pointer = ev.pointerId;
    const grip = ev.currentTarget;
    grip.setPointerCapture(pointer);
    let to = from;
    let moved = false;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dy) < 4) return; // a small wobble is still a press
      moved = true;
      to = dropPlace(rects, from, dy);
      setDrag({ id, from, to, dy, h: rects[from].height });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      grip.removeEventListener('lostpointercapture', end);
      cancel.current = null;
      setDrag(null);
    };
    function end(e: PointerEvent) {
      if (e.pointerId !== pointer) return;
      stop();
      // Before the same neighbour as when the drag began, so a row added meanwhile doesn't shift it.
      if (e.type === 'pointerup' && moved && to !== from) drop(id, placeAmong(now.current, id, others, to));
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    grip.addEventListener('lostpointercapture', end); // the window lost the mouse: no pointerup is coming
    cancel.current = stop;
  };

  /** How row `i` looks while a row is dragged: `lifted` (the dragged one) or `sorting` (the others), and how far it is shifted. */
  const look = (id: string, i: number) => ({
    cls: !drag ? '' : drag.id === id ? ' lifted' : ' sorting',
    style: drag ? { transform: `translateY(${sortShift(i, drag, 0)}px)` } : undefined,
  });
  return { start, look };
}
