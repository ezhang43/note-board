import { BoardReadOnly, ChecklistPanelSection, boxProps } from './textBox';
import { styleCss, TITLE_PX } from '../model/textStyle';
import { openLinkOnCtrlClick } from './TextLinks';
import { memo, use, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { canFold, canMoveItem, doneCount, hasFoldable, isFolded, isWontDo, ITEM_INDENT } from '../model/checklist';
import type { TodoCard, TodoItem } from '../model/types';
import { appStore, storeOfCard, useAppState } from '../store/appStore';
import { ITEMS_MARKER, JOURNAL_MARKER } from '../store/env';
import { AutoSizeInput } from './AutoSizeInput';
import { GrowTextarea } from './GrowTextarea';
import { useTakeFocus } from './useTakeFocus';
import { ChevronIcon, MoonIcon } from './icons';
import { heldAfterRemoving, removeItemByKey, rowAt, rowUnder, tickBoxClick, tickBoxPress, trackItemDrag } from './itemDom';
import { columnOf } from '../model/board';
import { followEdges, NO_EDGES } from './edgeFollow';
import { marksOf } from '../model/wordRange';
import { anchorOf, nearestPoint, offsetAt } from './wordPoint';
import { leaveField } from './lostCursor';
import { EstimateChip } from './Estimate';
import { totalLabel } from '../model/estimate';

/** The rows drawn: a folded item's sub-items are not (owner request, 2026-11-09). */
function flatten(items: TodoItem[], depth = 0): { item: TodoItem; depth: number }[] {
  return items.flatMap((item) => [{ item, depth }, ...(isFolded(item, depth) ? [] : flatten(item.children, depth + 1))]);
}

/** A to-do list's title. It sits on the card's button row (see CardView), so the list's body starts right under it. */
export function TodoTitle({ card }: { card: TodoCard }) {
  const title = useRef<HTMLInputElement>(null);
  useTakeFocus(card.id, title);
  // "3/5" after the title (owner request, 2026-11-03): worked out here, never saved. Plain text, so it is not editable, not focusable and not part of the title.
  // Screen readers get "3 of 5 done" as the title's description instead of the drawn numbers.
  const { done, total } = doneCount(card.items);
  const time = totalLabel(card.items); // drawn beside the count by whoever draws this title (CardView, CardFocusModal)
  const countId = useId();
  return (
    <>
      <AutoSizeInput
        className="card-title"
        ref={title}
        aria-label="List title"
        aria-describedby={total ? countId : undefined}
        {...boxProps({ cardId: card.id }, card.style, TITLE_PX)}
        find={`title:${card.id}`}
        placeholder="List title"
        value={card.title}
        onChange={(text) => storeOfCard(card.id).setCardTitle(card.id, text)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          storeOfCard(card.id).focusFirstItem(card.id);
        }}
      />
      {total > 0 && (
        <>
          <span className={done === total ? 'title-count all-done' : 'title-count'} style={{ '--ts': styleCss(card.style, TITLE_PX)['--ts'] } as CSSProperties} aria-hidden="true">
            {done}/{total}
          </span>
          <span id={countId} hidden>
            {done} of {total} done{time && `, time estimates: ${time} in total`}
          </span>
        </>
      )}
    </>
  );
}

/** A to-do list's body: its items in order, ticked ones in place (job 200). */
export function TodoBody({ card }: { card: TodoCard }) {
  return (
    <div className="todo-body" data-todo-of={card.id}>
      {/* A list with a top-level parent that can fold has the left room for its arrow (styles.css). */}
      <div className={hasFoldable(card.items) ? 'todo-items has-fold' : 'todo-items'}>
        {flatten(card.items).map(({ item, depth }) => (
          <ItemRow key={item.id} cardId={card.id} item={item} depth={depth} />
        ))}
      </div>
    </div>
  );
}

const ItemRow = memo(function ItemRow({ cardId, item, depth }: { cardId: string; item: TodoItem; depth: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const pendingNoteFocus = useRef(false);
  /** True during an Alt+click on the checkbox so React's synthetic onChange does not also fire toggleItem. */
  const altClick = useRef(false);
  /** The last key pressed was Ctrl+Shift+V (paste as plain text). */
  const plainPaste = useRef(false);
  const readOnly = use(BoardReadOnly);
  const [noteOpen, setNoteOpen] = useState(false);
  const [rowFocused, setRowFocused] = useState(false);
  const panelSection = use(ChecklistPanelSection);
  const wantsFocus = useAppState((s) => s.ui.focusItem === item.id);
  const focusOffset = useAppState((s) => (s.ui.focusItem === item.id ? s.ui.focusOffset : null));
  const picked = useAppState((s) => {
    const sel = s.ui.itemSel;
    if (!sel) return false;
    if (sel.lists) return sel.lists.some((l) => l.cardId === cardId && l.ids.includes(item.id));
    return sel.cardId === cardId && sel.ids.includes(item.id);
  });
  // A Word-style highlight in this list (owner request, 2026-11-01): which of this item's letters it covers, as text so the selector stays cheap to compare.
  // simple: this walks the list's items for every row while a highlight shows; fine for lists of a few hundred items.
  const words = useAppState((s) => {
    const sel = s.ui.itemSel;
    const card = s.board.cards[cardId];
    if (!sel?.words || sel.lists || sel.cardId !== cardId || card?.kind !== 'todo') return null;
    return marksOf(card.items, sel.words, item.id)?.join(',') ?? '';
  });
  const mark = useAppState((s) => {
    const h = s.ui.itemDrag?.hint;
    return h && 'markId' in h && h.markId === item.id ? h.markMode : null;
  });
  // A search match inside this folded item (its text or quiet note) rings the item (it stays folded: search only reads).
  const findTarget = useAppState((s) => {
    const m = s.ui.find?.current;
    return !!m && m.showInstead === item.id && (m.key.startsWith(`item:${cardId}:`) || m.key.startsWith(`item-note:${cardId}:`));
  });
  // Set only when the person ticks this item themselves (its box, or Ctrl+Enter): the tick animation (CSS) plays for it and
  // for no other row, and never for undo, redo, sync, Clean up or a parent ticked by its children. Display only.
  const [popped, setPopped] = useState(false);
  useEffect(() => {
    if (!popped) return;
    const t = setTimeout(() => setPopped(false), 260);
    return () => clearTimeout(t);
  }, [popped]);
  const tickPop = popped && item.done;
  const dimmed = useAppState((s) => !!s.ui.itemDrag && s.ui.itemDrag.cardId === cardId && s.ui.itemDrag.allIds.includes(item.id));
  // Lifted by press-and-hold (phone): the rows slide aside by this many px (0: back in place).
  const lifting = useAppState((s) => !!s.ui.itemDrag?.lift);
  const slide = useAppState((s) => s.ui.itemDrag?.slide?.[item.id] ?? 0);
  // Whether the hover arrows have anywhere to go: 1 = up, 2 = down (a number, so the selector stays cheap to compare).
  // simple: this walks the card's items for every row on each change; fine for lists of a few hundred items, cache per card if lists grow far larger.
  const moves = useAppState((s) => {
    const card = s.board.cards[cardId];
    if (card?.kind !== 'todo') return 0;
    return (canMoveItem(card.items, item.id, -1) ? 1 : 0) + (canMoveItem(card.items, item.id, 1) ? 2 : 0);
  });

  // Put the cursor in this item's text when asked: at the end (new item, Tab, Backspace) or at a
  // given spot (where two items were joined by Delete), or highlight the letters an undo left highlighted.
  useEffect(() => {
    const el = ref.current;
    if (!wantsFocus || !el || el.closest('[inert]')) return;
    // The Main checklist board and the Checklist panel can both show this list: only the copy the person is typing in takes the cursor (the panel itself counts as typing in the panel: the keyboard waits on it after Backspace on an empty item or Ctrl+Z on a new one).
    const typing = document.activeElement;
    const twin = document.querySelectorAll(`[data-item-id="${CSS.escape(item.id)}"]`).length > 1;
    if (twin && typing instanceof HTMLElement && (typing.closest('[data-item-id] :is(input, textarea)') || typing.matches('.checklist-panel')) && !!typing.closest('.checklist-panel') !== !!el.closest('.checklist-panel')) return;
    el.focus({ preventScroll: true });
    // In scrolling containers (Checklist panel or Focus modal), follow the cursor to an item below or above what it shows. The board pans by itself.
    if (el.closest('.checklist-panel, .focus-modal-body')) el.scrollIntoView({ block: 'nearest' });
    const [from, to] = Array.isArray(focusOffset) ? focusOffset : [focusOffset ?? el.value.length, focusOffset ?? el.value.length];
    el.setSelectionRange(from, to);
    storeOfCard(cardId).focusTaken(item.id);
  }, [wantsFocus, focusOffset, item.id]);

  useEffect(() => {
    if (!pendingNoteFocus.current || !noteRef.current) return;
    pendingNoteFocus.current = false;
    const el = noteRef.current;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [noteOpen]);

  const openNote = () => {
    if (readOnly) return;
    if (noteRef.current) {
      noteRef.current.focus({ preventScroll: true });
      noteRef.current.setSelectionRange(noteRef.current.value.length, noteRef.current.value.length);
      return;
    }
    pendingNoteFocus.current = true;
    setNoteOpen(true);
  };

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    plainPaste.current = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v';
    if ((e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Enter') && heldAfterRemoving(e)) {
      e.preventDefault(); // the held key that just removed an item (Enter on its trash can, job 222) goes no further
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey) {
      // Ctrl+Alt+Enter (⌘+Option+Enter): toggle "Won't do" (cancelled) state while keeping cursor in the item.
      e.preventDefault();
      storeOfCard(cardId).wontDoFromKeyboard(cardId, item.id, e.currentTarget.selectionStart);
    } else if (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      // Alt+Enter (Option+Enter): open/focus the quiet note directly beneath this bullet (Shift+Enter keeps newline).
      e.preventDefault();
      openNote();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      // Ctrl+Enter (⌘+Enter): tick or untick, like the Done box (owner request, 2026-10-15).
      // Ctrl+Shift+Enter: the item's whole group (its top-level item and every sub-item), or all untick when all are ticked (owner request, 2026-12-05).
      e.preventDefault();
      const el = e.currentTarget;
      setPopped(!item.done && !isWontDo(item));
      if (e.shiftKey) storeOfCard(cardId).tickGroupFromKeyboard(cardId, item.id, el.selectionStart);
      else storeOfCard(cardId).tickFromKeyboard(cardId, item.id, el.selectionStart);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      storeOfCard(cardId).itemEnter(cardId, item.id, el.selectionStart, el.selectionEnd);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !readOnly && canFold(item, depth) && (e.key === 'ArrowUp') !== isFolded(item, depth)) {
      // Ctrl+Up hides this item's sub-items, Ctrl+Down shows them (as in outliners such as Workflowy). With nothing
      // to fold or unfold, the key is left to the browser (jump by paragraph; on a Mac, to the start or end).
      e.preventDefault();
      e.stopPropagation(); // not the board's Ctrl+arrows
      storeOfCard(cardId).toggleFold(cardId, item.id);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation(); // not the board's Up / Down
      storeOfCard(cardId).moveItem(cardId, item.id, e.key === 'ArrowUp' ? -1 : 1, e.currentTarget.selectionStart);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      storeOfCard(cardId).itemTab(cardId, item.id, e.shiftKey);
    } else if (e.key === 'Delete' && item.done && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
      // Delete in a ticked item removes it, like its trash can (owner request 2026-10-29, job 218); selected letters are still just deleted.
      removeItemByKey(e, () => storeOfCard(cardId).deleteTickedItem(cardId, item.id));
    } else if (e.key === 'Backspace' && e.currentTarget.value === '') {
      if (storeOfCard(cardId).itemBackspace(cardId, item.id)) e.preventDefault();
    } else if (e.key === 'Backspace' && !e.shiftKey && atStart(e.currentTarget)) {
      if (storeOfCard(cardId).itemBackspaceAtStart(cardId, item.id)) e.preventDefault();
    } else if (e.key === 'Delete' && !e.shiftKey && atEnd(e.currentTarget)) {
      if (storeOfCard(cardId).itemDeleteAtEnd(cardId, item.id)) e.preventDefault();
    }
    // Up / Down arrows are handled board-wide (keyboardNav.ts), across items and cards.
  }

  // A top-level parent's own "1/3" after its text (owner request, 2026-11-03; top level only, 2026-11-10): everything under it, blank open items left out.
  const sub = depth === 0 ? doneCount(item.children) : { done: 0, total: 0 };
  const tail = sub.total && item.text.trim() !== '' ? { text: `${sub.done}/${sub.total}`, done: sub.done === sub.total } : null;
  const wontDo = isWontDo(item);
  const showNote = noteOpen || Boolean(item.note);
  const classes = [
    'todo-item',
    depth > 0 && 'sub',
    item.done && 'done',
    wontDo && 'wont-do',
    showNote && 'has-note',
    item.estimate && 'timed',
    tickPop && 'tick-pop',
    picked && 'picked',
    words !== null && 'words',
    mark && `mark-${mark}`,
    dimmed && 'dimmed',
    lifting && 'lifting',
    findTarget && 'find-target',
  ];
  const folded = isFolded(item, depth);
  const foldLabel = folded ? 'Show sub-items' : 'Hide sub-items';
  const tickLabel = wontDo
    ? item.text.trim()
      ? `Won’t do: ${item.text.trim()}`
      : 'Won’t do'
    : item.text.trim()
      ? `Done: ${item.text.trim()}`
      : 'Done';
  return (
    <div
      className={classes.filter(Boolean).join(' ')}
      data-item-id={item.id}
      // The row knows its text's size and typeface too, so the tick box can sit on the middle of the first line's letters.
      data-font={item.style?.font}
      style={{ '--indent': `${depth * ITEM_INDENT}px`, transform: lifting ? `translateY(${slide}px)` : undefined, '--ts': styleCss(item.style)['--ts'] } as CSSProperties}
      onPointerDown={rowPointerDown(cardId, item.id)}
      // A timed item's text box is only as wide as its words (comments.css): a press on the room left over still types in it.
      onClick={item.estimate ? (e) => typeAtEnd(e, cardId) : undefined}
      onFocus={() => setRowFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRowFocused(false);
      }}
    >
      {/* The label widens the area you can press to 24px; the box itself stays 16px. */}
      {/* A clicked box keeps the keyboard, in Safari too (which doesn't focus it), so Delete then removes this item, not the card; a tapped one leaves it where it was (job 218). */}
      {/* A parent item's arrow, just left of its tick box (owner request, 2026-11-09): hides or shows its sub-items. Top-level with 1+ (owner decision, 2026-11-23), nested with 2+ (owner request, 2026-11-11). A press keeps the cursor where it is. */}
      {canFold(item, depth) && (
        <button
          type="button"
          className="item-fold"
          aria-expanded={!folded}
          aria-label={foldLabel}
          title={foldLabel}
          disabled={readOnly}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => storeOfCard(cardId).toggleFold(cardId, item.id)}
        >
          <ChevronIcon collapsed={folded} color="currentColor" />
        </button>
      )}
      <label
        className="tick"
        {...tickBoxPress}
        onPointerDown={(e) => {
          altClick.current = e.altKey;
          tickBoxPress.onPointerDown(e);
        }}
        onContextMenu={(e) => {
          if (readOnly) return;
          e.preventDefault();
          storeOfCard(cardId).toggleWontDo(cardId, item.id);
        }}
      >
        <input
          type="checkbox"
          aria-label={tickLabel}
          title={readOnly ? undefined : wontDo ? 'Won’t do (click to reopen)' : 'Tick (Alt+click for Won’t do)'}
          checked={item.done}
          disabled={readOnly}
          onKeyDown={() => {
            altClick.current = false;
          }}
          onChange={() => {
            if (altClick.current) {
              altClick.current = false;
              if (!readOnly) storeOfCard(cardId).toggleWontDo(cardId, item.id);
              return;
            }
            setPopped(!item.done && !wontDo);
            storeOfCard(cardId).toggleItem(cardId, item.id);
          }}
          onClick={(e) => {
            tickBoxClick(e);
          }}
        />
      </label>
      <GrowTextarea
        ref={ref}
        className="item-text"
        aria-label="Item text"
        {...boxProps({ cardId, itemId: item.id }, item.style)}
        find={`item:${cardId}:${item.id}`}
        placeholder="Add an item"
        value={item.text}
        marks={words ? markParts(words) : null}
        tail={tail}
        onChange={(text) => storeOfCard(cardId).setItemText(cardId, item.id, text)}
        onKeyDown={onKeyDown}
        onClick={openLinkOnCtrlClick}
        onPaste={(e) => {
          // Copied checklist items go in as items (levels, ticks, formatting) only while our marker is still on the
          // clipboard, so text copied later or elsewhere pastes as text, as the browser does; so does Ctrl+Shift+V (plain text).
          const plain = plainPaste.current;
          plainPaste.current = false;
          // Lines copied from a Journal note (the same, with its marker) go in as items too: the marker holds them as JSON, so this works from another tab.
          const types = e.clipboardData.types;
          const done = !plain && (types.includes(ITEMS_MARKER) ? storeOfCard(cardId).pasteItemsInto(cardId, item.id) : types.includes(JOURNAL_MARKER) && storeOfCard(cardId).pasteJournalInto(cardId, item.id, e.clipboardData.getData(JOURNAL_MARKER)));
          if (done) {
            e.preventDefault();
            leaveField(e.currentTarget); // the pasted items are highlighted, as after pasting with items selected
          }
        }}
      />
      {/* Its time estimate (job saved-estimate-doneon): the pill after the text once set, else the clock in the hover strip (job item-estimate-clock; see Estimate.tsx and the styles). */}
      <EstimateChip cardId={cardId} itemId={item.id} estimate={item.estimate} />
      {/* Move up / down in a small pill over the free end of the row above (below the first row), on hover or keyboard focus, like the phone's item bar and Ctrl+Shift+Up / Down (owner request, 2026-10-18; the pill, 2026-10-22). */}
      {/* Faded (aria-disabled) at the end of its level; a list of one item has nothing to move, so no pill. The cursor goes into the item, as with the keyboard. */}
      {moves !== 0 && (
        <span className="item-arrows">
          {([-1, 1] as const).map((dir) => {
            const label = dir < 0 ? 'Move up' : 'Move down';
            const can = (moves & (dir < 0 ? 1 : 2)) !== 0;
            return (
              <button
                key={dir}
                type="button"
                className={dir < 0 ? 'item-arrow ci ci-up' : 'item-arrow ci ci-down'} // icons drawn by CSS (styles.css: .ci)
                aria-label={label}
                title={label}
                aria-disabled={!can || undefined}
                tabIndex={can ? undefined : -1}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => can && storeOfCard(cardId).moveItem(cardId, item.id, dir, document.activeElement === ref.current ? (ref.current?.selectionStart ?? 0) : item.text.length)}
              />
            );
          })}
        </span>
      )}
      {/* 1-click daytime <-> This Evening triage inside the Main checklist panel (never rendered on board cards). */}
      {panelSection !== null && depth === 0 && item.text.trim() !== '' && !readOnly && (
        <button
          type="button"
          className="item-evening"
          aria-label={panelSection === 'evening' ? 'Move to daytime' : 'Move to This Evening'}
          title={panelSection === 'evening' ? 'Move to daytime' : 'Move to This Evening'}
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const panel = e.currentTarget.closest<HTMLElement>('.checklist-panel');
            appStore.moveChecklistItemSection(cardId, item.id, panelSection === 'evening' ? 'main' : 'evening');
            queueMicrotask(() => {
              if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
            });
          }}
        >
          {panelSection === 'evening' ? (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="8" cy="8" r="3" />
              <path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2" />
            </svg>
          ) : (
            <MoonIcon />
          )}
        </button>
      )}
      {/* Every item has a trash can on hover (owner's request; the spec had it on completed items only). */}
      {/* A press doesn't take the cursor out of a text box (on a touch screen the trash only shows while the item has it); once the item is gone the cursor goes to the item above, else below (job 222). */}
      <button
        type="button"
        className="item-trash ci ci-trash"
        aria-label="Delete item"
        title="Delete item"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => storeOfCard(cardId).trashItem(cardId, item.id)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) e.preventDefault(); // does nothing (the browser would press it)
          else removeItemByKey(e, () => storeOfCard(cardId).trashItem(cardId, item.id));
        }}
      />
      <button type="button" className="item-grip ci ci-grip" aria-label="Drag item" tabIndex={-1} onPointerDown={gripPointerDown(cardId, item.id)} />
      {rowFocused && !readOnly && !showNote && (
        <button
          type="button"
          className="item-note-btn ci ci-note"
          aria-label="Add note"
          title="Add note (Alt+Enter)"
          tabIndex={-1}
          onPointerDown={(e) => e.preventDefault()}
          onClick={openNote}
        />
      )}
      {showNote && (
        <div className="item-note-wrap">
          <GrowTextarea
            ref={noteRef}
            className="item-note"
            aria-label="Item note"
            data-item-note="1"
            find={`item-note:${cardId}:${item.id}`}
            placeholder="Add a quiet note…"
            readOnly={readOnly}
            value={item.note ?? ''}
            onFocus={() => setNoteOpen(true)}
            onChange={(text) => storeOfCard(cardId).setItemNote(cardId, item.id, text)}
            onBlur={() => {
              if (!(item.note ?? '').trim() && item.note) storeOfCard(cardId).setItemNote(cardId, item.id, '');
              setNoteOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape' || (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey)) {
                e.preventDefault();
                e.stopPropagation();
                if (!(item.note ?? '').trim()) {
                  if (item.note) storeOfCard(cardId).setItemNote(cardId, item.id, '');
                  setNoteOpen(false);
                }
                ref.current?.focus();
              }
            }}
            onClick={openLinkOnCtrlClick}
          />
        </div>
      )}
    </div>
  );
});

/** The highlighted letters from the row's selector ("from,to,true"). */
function markParts(words: string): [number, number, boolean] {
  const [from, to, on] = words.split(',');
  return [Number(from), Number(to), on === 'true'];
}

/** The cursor is at the very start of the text, with nothing selected. */
function atStart(el: HTMLTextAreaElement) {
  return el.selectionStart === 0 && el.selectionEnd === 0;
}

/** The cursor is at the very end of the text, with nothing selected. */
function atEnd(el: HTMLTextAreaElement) {
  return el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
}

/**
 * Pressing a row: Shift+click extends the item selection; holding the mouse down and moving
 * over other rows selects the range between them.
 */
function typeAtEnd(e: ReactMouseEvent<HTMLElement>, cardId: string) {
  // Only the row itself, and not at the end of a drag that highlighted items.
  if (e.target !== e.currentTarget || e.shiftKey || storeOfCard(cardId).getState().ui.itemSel) return;
  const text = e.currentTarget.querySelector<HTMLTextAreaElement>('.item-text > textarea');
  if (!text || document.activeElement === text) return;
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
}

function rowPointerDown(cardId: string, itemId: string) {
  return (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button, .tick, input[type="checkbox"], .item-note-wrap')) return;
    e.stopPropagation(); // pressing a row never drags the card
    // By finger a bigger selection is kept for now, so holding the item moves the whole selection;
    // a quick tap narrows it to this card (blockHoldPointerDown). In the phone's list only a tap selects: this may be the start of a scroll.
    const sel = storeOfCard(cardId).getState().ui.selection;
    const waits = e.pointerType === 'touch' && ((sel.length > 1 && sel.includes(cardId)) || !!e.currentTarget.closest('.as-list'));
    if (!waits) storeOfCard(cardId).select(cardId);
    // Shift+click extends the selection, or starts one from the item being typed in.
    const typingEl = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null;
    const typingIn = typingEl?.closest<HTMLElement>(`[data-card-id="${CSS.escape(cardId)}"] [data-item-id]`)?.dataset.itemId;
    // Pressed on the item's text: the highlight is of letters, Word-style (owner request, 2026-11-01); elsewhere on the row, of whole items.
    const textEl = (e.target as Element).closest('.item-text') ? e.currentTarget.querySelector<HTMLTextAreaElement>('.item-text > textarea') : null;
    if (e.shiftKey) {
      const sel = storeOfCard(cardId).getState().ui.itemSel;
      if (textEl && !sel?.lists && (sel ? !!sel.words : typingIn !== itemId)) {
        // In the item being typed in (with no highlight) the browser extends its own selection, letter by letter.
        const from = typingIn && typingEl ? { id: typingIn, offset: anchorOf(typingEl) } : null;
        if (storeOfCard(cardId).extendWords(cardId, { id: itemId, offset: offsetAt(textEl, e.clientX, e.clientY) }, from)) {
          e.preventDefault();
          typingEl?.blur();
          return;
        }
      } else if (!textEl || sel) {
        if (storeOfCard(cardId).extendItemSelection(cardId, itemId, typingIn)) {
          e.preventDefault();
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          return;
        }
      } else return; // Shift+click in the item being typed in: the browser's own
    }
    storeOfCard(cardId).clearItemSelection();
    // By finger, moving moves the board instead (owner request), so no range selection.
    if (e.pointerType === 'touch') return;

    const anchor = textEl ? { id: itemId, offset: offsetAt(textEl, e.clientX, e.clientY) } : null;
    let selecting = false;
    const onMove = (ev: { clientX: number; clientY: number }) => {
      if (storeOfCard(cardId).getState().ui.drag) return; // a long press turned this into dragging the card
      const over = rowUnder(ev.clientX, ev.clientY, cardId);
      // Into another card of the same column: the selection carries on across the cards (owner request), as whole items.
      const elsewhere = over ? null : rowAt(ev.clientX, ev.clientY);
      const col = elsewhere && columnOf(storeOfCard(cardId).getState().board, cardId);
      if (elsewhere && col && col.id === columnOf(storeOfCard(cardId).getState().board, elsewhere.cardId)?.id) {
        if (!selecting && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        selecting = true;
        window.getSelection()?.removeAllRanges();
        return storeOfCard(cardId).selectAcross(col.id, { cardId, itemId }, elsewhere);
      }
      if (anchor) {
        // From the text: letter to letter, at the nearest line of the nearest item (between rows, above or below the text too).
        const to = nearestPoint(cardId, ev.clientX, ev.clientY);
        if (!selecting) {
          if (!to || to.id === itemId) return; // still in its own item: the browser selects the letters
          selecting = true;
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }
        window.getSelection()?.removeAllRanges();
        if (to) storeOfCard(cardId).selectWords(cardId, anchor, to);
        return;
      }
      if (!selecting) {
        if (!over || over === itemId) return;
        selecting = true;
        // Now selecting rows, not text.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }
      window.getSelection()?.removeAllRanges();
      if (over) storeOfCard(cardId).selectItemRange(cardId, itemId, over);
    };
    const inPanel = !!e.currentTarget.closest('.checklist-panel');
    // At the edge of the screen the board keeps moving and the selection keeps growing (not in the panel: the board stays put behind it).
    const edges = inPanel ? NO_EDGES : followEdges((p) => onMove(p), () => selecting);
    const onPointerMove = (ev: PointerEvent) => {
      edges.track(ev);
      onMove(ev);
    };
    const finish = () => {
      edges.stop();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };
}

/** Dragging an item by its grip (with its sub-items, or all selected items). */
function gripPointerDown(cardId: string, itemId: string) {
  return (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    storeOfCard(cardId).select(cardId);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    trackItemDrag(cardId, itemId, { x: e.clientX, y: e.clientY }, e.pointerId, undefined, !!e.currentTarget.closest('.checklist-panel'));
  };
}
