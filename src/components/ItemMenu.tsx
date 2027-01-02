import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { appStore, storeOfCard, useViewOnly } from '../store/appStore';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { arrowThroughMenu } from './menuArrows';
import { toast } from './useShortcuts';

// A checklist item's menu (idea #29): sort its level once, or copy it to the Main checklist. It opens from
// a click or tap on the item's dots (a drag still drags), or Ctrl+. while typing in the item.

type Target = { cardId: string; itemId: string; x: number; y: number; back: HTMLElement | null };

let show: ((t: Target) => void) | null = null;

/** Opens the menu for the item the row `el` is in, under `anchor`. `back` gets the cursor again when it closes. */
export function openItemMenu(el: Element, anchor: Element, back: HTMLElement | null | undefined = null) {
  const itemId = el.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
  const cardId = el.closest<HTMLElement>('[data-card-id]')?.dataset.cardId;
  if (!itemId || !cardId) return;
  const r = anchor.getBoundingClientRect();
  show?.({ cardId, itemId, x: r.left, y: r.bottom + 4, back: back ?? null });
}

/** Further than this between press and click and it was a drag (as in `trackItemDrag`). */
const MOVED = 4;

export function ItemMenu() {
  const [target, setTarget] = useState<Target | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const viewOnly = useViewOnly();

  useEffect(() => {
    show = setTarget;
    // Read at the press: by the release the item may have lost the cursor, and with it (on a touch screen) its dots.
    let press: { grip: Element; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const grip = e.button === 0 && e.target instanceof Element ? e.target.closest('.item-grip') : null;
      press = grip && { grip, x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      const down = press;
      press = null;
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= MOVED) return; // a drag
      // After the press's own click, so that it can't land on a row of the menu just opened. No `back`: the cursor
      // wasn't asked for, and in an item's text or on its dots a Delete meant to dismiss would delete words or the item.
      setTimeout(() => openItemMenu(down.grip, down.grip));
    };
    const onKey = (e: KeyboardEvent) => {
      const box = e.target;
      if (e.key !== '.' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || !(box instanceof HTMLTextAreaElement) || !box.closest('.item-text')) return;
      e.preventDefault();
      openItemMenu(box, box, box);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('keydown', onKey);
    return () => {
      show = null;
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const close = (giveBack = true) => {
    setTarget(null);
    if (giveBack && target?.back?.isConnected) target.back.focus({ preventScroll: true });
  };
  useEscapeLayer(!!target, () => {
    // Opened from the dots, which selected the card: let it go, so the next Delete doesn't delete it.
    if (target && !target.back) storeOfCard(target.cardId).clearSelection();
    close();
    return true;
  });
  useOutsidePointerDown(!!target, menu, () => close(false));

  // Kept on screen, then the keyboard goes to its first row.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el || !target) return;
    el.style.left = `${Math.max(8, Math.min(target.x, window.innerWidth - el.offsetWidth - 8))}px`;
    const view = window.visualViewport?.height ?? window.innerHeight;
    el.style.top = `${Math.max(8, Math.min(target.y, view - el.offsetHeight - 8))}px`;
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [target]);

  if (!target) return null;
  const { cardId, itemId } = target;
  const st = storeOfCard(cardId);
  const inMain = st !== appStore || appStore.checklistBoard() === appStore.getState().boards.open;
  const readOnly = st === appStore && viewOnly;
  const caret = target.back instanceof HTMLTextAreaElement ? target.back.selectionStart : null;
  const row = (label: string, act: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        close();
        act();
      }}
    >
      {label}
    </button>
  );
  return (
    <div ref={menu} className="file-menu item-menu" role="menu" aria-label="Item" onKeyDown={arrowThroughMenu}>
      {!readOnly && row('Sort A to Z', () => st.sortItems(cardId, itemId, 'az', caret))}
      {!readOnly && row('Sort ticked last', () => st.sortItems(cardId, itemId, 'doneLast', caret))}
      {!inMain &&
        row('Copy to Main checklist', () => {
          const result = st.copyToChecklist(cardId, itemId);
          if (result) toast(result === 'copied' ? 'Copied to your Main checklist.' : 'Your shared boards are still loading. Try again in a moment.');
        })}
    </div>
  );
}
