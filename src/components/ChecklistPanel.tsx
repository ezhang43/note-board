import { use, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties } from 'react';
import { ITEMS_MARKER, JOURNAL_MARKER } from '../store/env';
import { TeaAnt } from './ants';
import { EstimateTotal } from './Estimate';
import { GrowTextarea } from './GrowTextarea';
import { BoardReadOnly, ChecklistPanelSection } from './textBox';
import { doneCount, hasTicked } from '../model/checklist';
import { clockFits, totalLabel } from '../model/estimate';
import { FONT_SCALE } from '../model/font';
import { checklistCardOf, eveningCardOf, laterCardOf } from '../model/mainChecklist';
import type { ItemDrag } from '../store/store';
import { appStore, BoardScope, storeOfCard, useAppState } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { useEscapeLayer } from './escapeLayer';
import { ChevronIcon, ClipboardCheckIcon, CloseIcon, MoonIcon } from './icons';
import { ghostBeside, ghostExtra } from './itemDom';
import { isTextField } from './textField';
import { TodoBody } from './TodoList';
import { usePhone } from './usePhone';

/**
 * The main checklist (owner request, 2026-11-12): one checklist, the same whichever board is open, in a
 * panel on the left, the only panel there, so it can stay open beside the Journal, Habits, the calendar or
 * any other panel on the right. On a phone it fills the screen, one panel at a time. Its list (and its
 * collapsible "Later" divider section at the bottom) are kept on a board of their own, "Main checklist"
 * (hidden from the Boards menu), so they are saved, synced and backed up like any board; every checklist
 * feature works on them as on the board, with their own undo. `width` is the panel's, in px, as shown (not on a phone).
 */
export function ChecklistPanel({ width }: { width: number }) {
  // The saved list, never an old version being looked at (shown in place of the board while its board is open).
  const id = useAppState(() => appStore.checklistBoard());
  const card = useAppState(() => {
    const board = id && appStore.workspace().boards[id];
    return board ? checklistCardOf(board) : null;
  });
  const eveningCard = useAppState(() => {
    const board = id && appStore.workspace().boards[id];
    return board ? eveningCardOf(board) : null;
  });
  const laterCard = useAppState(() => {
    const board = id && appStore.workspace().boards[id];
    return board ? laterCardOf(board) : null;
  });
  const [emptyEveningCollapsed, setEmptyEveningCollapsed] = useState(false);
  const eveningCollapsed = eveningCard ? eveningCard.collapsed : emptyEveningCollapsed;
  const [emptyLaterCollapsed, setEmptyLaterCollapsed] = useState(false);
  const laterCollapsed = laterCard ? laterCard.collapsed : emptyLaterCollapsed;
  const close = () => appStore.openChecklist();
  // While Version history shows an old version nothing can be changed (as on the board), so the panel says so (PR 274 check).
  const previewing = useAppState((s) => s.ui.preview !== null);
  // Its own text size (Ctrl + / − / 0 in the panel), apart from A− / A+ on the board's cards; not on a phone, where rows keep their size.
  const fontSize = useAppState((s) => s.view.checklistFontSize);
  const toggleEvening = () => {
    if (previewing) return;
    if (eveningCard) appStore.toggleEvening();
    else setEmptyEveningCollapsed((c) => !c);
  };
  const toggleLater = () => {
    if (previewing) return;
    if (laterCard) appStore.toggleLater();
    else setEmptyLaterCollapsed((c) => !c);
  };
  useEscapeLayer(
    true,
    (e) => {
      if (isTextField(e.target)) return false;
      // Items selected in it: this Escape drops the selection (as on the board); the next one closes the panel.
      const sel = appStore.getState().ui.itemSel;
      // On the Main checklist board its list is the board's own, so its selection is in the board's store: it counts too.
      if (sel && (storeOfCard(sel.cardId) !== appStore || sel.cardId === card?.id || sel.cardId === eveningCard?.id || sel.cardId === laterCard?.id)) return false;
      // With a panel open on the right, Escape outside the Checklist closes that one instead (owner request, 2026-11-12).
      const inChecklist = e.target instanceof Element && e.target.closest('.checklist-panel') !== null;
      const { sidePanel, historyOpen } = appStore.getState().ui;
      if (!inChecklist && (sidePanel !== null || historyOpen)) return false;
      close();
      return true;
    },
    'panel',
  );
  const phone = usePhone();
  // The item box the keyboard was in. When a step (Ctrl+Z on a new item) takes it off the page, focus goes to the panel itself,
  // not to the page, so the next Ctrl+Z is still the checklist's and never the board's (as in the Journal panel).
  const root = useRef<HTMLElement>(null);
  const typing = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const was = typing.current;
    if (was && !was.isConnected) {
      typing.current = null;
      if (document.activeElement === document.body || !document.activeElement) root.current?.focus({ preventScroll: true });
    }
  });
  const { done, total } = card ? doneCount(card.items) : { done: 0, total: 0 };
  const eveningCount = eveningCard ? doneCount(eveningCard.items) : { done: 0, total: 0 };
  const laterCount = laterCard ? doneCount(laterCard.items) : { done: 0, total: 0 };
  // Everything for today is ticked: the main list and This Evening. Later isn't today.
  const today = total + eveningCount.total;
  const allDone = !previewing && today > 0 && done + eveningCount.done === today;
  const anyTicked =
    !!id && ((!!card && hasTicked(card.items)) || (!!eveningCard && hasTicked(eveningCard.items)) || (!!laterCard && hasTicked(laterCard.items)));
  const dropOnMain = useAppState((s) => {
    const h = s.ui.itemDrag?.hint;
    return !!s.ui.itemDrag?.inPanel && !!h && 'panelSection' in h && h.panelSection === 'main';
  });
  const dropOnEvening = useAppState((s) => {
    const h = s.ui.itemDrag?.hint;
    if (!s.ui.itemDrag?.inPanel || !h) return false;
    if ('panelSection' in h && h.panelSection === 'evening') return true;
    return !!eveningCard && 'cardId' in h && h.cardId === eveningCard.id && h.markId === null;
  });
  const dropOnLater = useAppState((s) => {
    const h = s.ui.itemDrag?.hint;
    if (!s.ui.itemDrag?.inPanel || !h) return false;
    if ('panelSection' in h && h.panelSection === 'later') return true;
    return !!laterCard && 'cardId' in h && h.cardId === laterCard.id && h.markId === null;
  });
  return (
    // tabIndex -1: a click on its heading or blank space keeps the keyboard in the panel, so keys meant for it never reach the board.
    <aside
      ref={root}
      className="checklist-panel"
      style={phone ? undefined : ({ '--fs': FONT_SCALE[fontSize] } as CSSProperties)}
      data-no-clock={!phone && !clockFits(width, FONT_SCALE[fontSize]) ? '' : undefined}
      aria-label="Checklist"
      tabIndex={-1}
      onFocusCapture={(e) => (typing.current = isTextField(e.target) ? e.target : null)}
      onBlurCapture={(e) => e.target.isConnected && (typing.current = null)}
    >
      <header className="history-head">
        <h2>Checklist</h2>
        {total > 0 && (
          <span className="title-count checklist-count" aria-label={`${done} of ${total} done`}>
            {done}/{total}
          </span>
        )}
        <EstimateTotal label={card && totalLabel(card.items)} />
        {previewing && <span className="role-badge checklist-old">Viewing an old version</span>}
        {!previewing && anyTicked && (
          <button
            type="button"
            className="list-clean-up"
            title="Move the ticked items into the Completed panel, under today's date"
            onClick={() => appStore.cleanUpChecklist()}
          >
            Clean up
          </button>
        )}
        <button type="button" className="icon-button" aria-label="Close checklist" title="Close (Esc)" onClick={close}>
          <CloseIcon />
        </button>
      </header>
      <BoardReadOnly value={previewing}>
        {card && id ? (
          <BoardScope value={id}>
            <ChecklistPanelSection value="main">
              {/* The list's own box, so its rows, keys and drags work as in a list on the board (data-card-id). */}
              <div className="card checklist-sheet" data-card-id={card.id} data-kind="todo">
                <TodoBody card={card} />
              </div>
            </ChecklistPanelSection>
          </BoardScope>
        ) : (
          <EmptyList phone={phone} section="main" dropOver={dropOnMain} />
        )}
        <section
          className={dropOnEvening ? 'checklist-later checklist-evening drop-over' : 'checklist-later checklist-evening'}
          aria-label="This Evening"
          data-todo-of={eveningCard?.id}
          data-panel-section={eveningCard ? undefined : 'evening'}
        >
          <button
            type="button"
            className="checklist-later-head checklist-evening-head"
            aria-expanded={!eveningCollapsed}
            disabled={previewing}
            onClick={toggleEvening}
          >
            <ChevronIcon collapsed={eveningCollapsed} color="currentColor" />
            <span className="checklist-evening-moon" aria-hidden="true">
              <MoonIcon />
            </span>
            <span className="checklist-later-title">This Evening</span>
            {eveningCount.total > 0 && (
              <span className="title-count checklist-later-count" aria-label={`${eveningCount.done} of ${eveningCount.total} done`}>
                {eveningCount.done}/{eveningCount.total}
              </span>
            )}
            <EstimateTotal label={eveningCard && totalLabel(eveningCard.items)} />
            <span className="checklist-later-rule" aria-hidden="true" />
          </button>
          {!eveningCollapsed &&
            (eveningCard && id ? (
              <BoardScope value={id}>
                <ChecklistPanelSection value="evening">
                  <div className="card checklist-sheet checklist-later-sheet" data-card-id={eveningCard.id} data-kind="todo">
                    <TodoBody card={eveningCard} />
                  </div>
                </ChecklistPanelSection>
              </BoardScope>
            ) : (
              <EmptyList phone={phone} section="evening" dropOver={false} />
            ))}
          {/* Under what it counts, so nothing moves under the finger that ticks the last item; in this section, so an item dropped on it lands here. */}
          {allDone && (
            <div className="ant-rest all-done">
              <TeaAnt />
              <h3>All done for today</h3>
              <p>Put your feet up.</p>
            </div>
          )}
        </section>
        <section
          className={dropOnLater ? 'checklist-later drop-over' : 'checklist-later'}
          aria-label="Later"
          data-todo-of={laterCard?.id}
          data-panel-section={laterCard ? undefined : 'later'}
        >
          <button
            type="button"
            className="checklist-later-head"
            aria-expanded={!laterCollapsed}
            disabled={previewing}
            onClick={toggleLater}
          >
            <ChevronIcon collapsed={laterCollapsed} color="currentColor" />
            <span className="checklist-later-title">Later</span>
            {laterCount.total > 0 && (
              <span className="title-count checklist-later-count" aria-label={`${laterCount.done} of ${laterCount.total} done`}>
                {laterCount.done}/{laterCount.total}
              </span>
            )}
            <EstimateTotal label={laterCard && totalLabel(laterCard.items)} />
            <span className="checklist-later-rule" aria-hidden="true" />
          </button>
          {!laterCollapsed && (
            laterCard && id ? (
              <BoardScope value={id}>
                <ChecklistPanelSection value="later">
                  <div className="card checklist-sheet checklist-later-sheet" data-card-id={laterCard.id} data-kind="todo">
                    <TodoBody card={laterCard} />
                  </div>
                </ChecklistPanelSection>
              </BoardScope>
            ) : (
              <EmptyList phone={phone} section="later" dropOver={false} />
            )
          )}
        </section>
        {id && <PanelGhost />}
      </BoardReadOnly>
    </aside>
  );
}

/**
 * No list yet (never typed in, or its board deleted): an empty item to type in. Nothing is made until the first
 * letter, so opening the panel changes nothing (PR 274 check: a device with an old offline copy would otherwise
 * upload it over newer boards). Typing, pasting (copied items go in as items) or Enter there acts as in a list.
 */
function EmptyList({ phone, section, dropOver }: { phone: boolean; section: 'main' | 'evening' | 'later'; dropOver: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const composing = useRef(false);
  const plainPaste = useRef(false);
  const readOnly = use(BoardReadOnly);
  const isSub = section !== 'main';
  useEffect(() => {
    if (isSub) return;
    // The cursor starts in the main list when the panel opens, as in a list (not on a phone), but never taken from a text box
    // elsewhere, as when the list is deleted by another device while the person types on the board.
    const at = document.activeElement;
    if (!phone && !(at instanceof HTMLElement && at.closest('input, textarea, [contenteditable="true"]'))) ref.current?.focus({ preventScroll: true });
  }, []);
  // A word being composed (an input method, or a phone keyboard) starts the list once it is done, not halfway.
  const start = (text: string) => {
    if (!text) return;
    if (section === 'evening') appStore.startEvening(text);
    else if (section === 'later') appStore.startLater(text);
    else appStore.startChecklist(text);
  };
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const types = e.clipboardData.types;
    const journal = types.includes(JOURNAL_MARKER);
    // Ctrl+Shift+V pastes plain text, as in a list.
    if (plainPaste.current || (!types.includes(ITEMS_MARKER) && !journal)) return;
    e.preventDefault();
    const plain = e.clipboardData.getData('text/plain');
    const made = section === 'evening' ? appStore.startEvening('') : section === 'later' ? appStore.startLater('') : appStore.startChecklist('');
    if (!made) return;
    const s = appStore.storeFor(made.board);
    const done = journal ? s.pasteJournalInto(made.card, made.item, e.clipboardData.getData(JOURNAL_MARKER)) : s.pasteItemsInto(made.card, made.item);
    if (!done) s.setItemText(made.card, made.item, plain);
  };
  const ariaLabel = section === 'evening' ? 'Add an evening item' : section === 'later' ? 'Add a later item' : 'Item text';
  return (
    <div
      className={['card checklist-sheet', isSub && 'checklist-later-sheet', dropOver && 'drop-over'].filter(Boolean).join(' ')}
      data-kind="todo"
      data-panel-section={isSub ? undefined : 'main'}
    >
      <div className="todo-body">
        <div className="todo-items">
          <div className="todo-item">
            <label className="tick">
              <input type="checkbox" aria-label="Done" checked={false} disabled readOnly />
            </label>
            {/* The first letter swaps this box for the new list's first item, which takes the cursor. */}
            <GrowTextarea
              ref={ref}
              className="item-text"
              aria-label={ariaLabel}
              placeholder="Add an item"
              readOnly={readOnly}
              value={draft}
              onChange={(text) => {
                if (readOnly) return;
                setDraft(text);
                if (!composing.current) start(text);
              }}
              onCompositionStart={() => (composing.current = true)}
              onCompositionEnd={(e) => {
                composing.current = false;
                if (!readOnly) start(e.currentTarget.value);
              }}
              // Enter in an empty item adds nothing, as in a list (and puts no line break in the first item).
              onKeyDown={(e) => {
                plainPaste.current = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v';
                if (e.key === 'Enter') e.preventDefault();
              }}
              onPaste={paste}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The ghost of items dragged in the panel, drawn at the pointer (the board's own ghost is under the panel). */
function PanelGhost() {
  const drag = useAppState((s) => (s.ui.itemDrag?.inPanel ? s.ui.itemDrag : null));
  if (!drag) return null;
  return (
    <div className={drag.lift ? 'item-ghost moving lifted panel-ghost' : 'item-ghost moving panel-ghost'} data-testid="item-ghost" style={ghostStyle(drag)}>
      <span className="item-ghost-label">{drag.label}</span>
      {ghostExtra(drag) && <span className="item-ghost-extra">{ghostExtra(drag)}</span>}
    </div>
  );
}

function ghostStyle({ at, lift }: ItemDrag): CSSProperties {
  if (!lift) return { translate: ghostBeside(at.x, at.y) };
  const x = Math.max(8, Math.min(at.x - lift.width / 2, window.innerWidth - lift.width - 8));
  return { width: lift.width, translate: `${x}px max(8px, calc(${at.y + 12}px - 100%))` };
}

/** Opens and closes the Checklist panel: in the bottom pill beside Journal and Habits, and an icon at the right of the phone's top bar (`topBar`). */
export function ChecklistButton({ topBar = false }: { topBar?: boolean }) {
  const open = useAppState((s) => s.ui.checklistOpen);
  const phone = usePhone();
  return (
    <button
      type="button"
      className={topBar ? 'tb-button quiet icon-only phone-top-button' : 'help-button dock-tool'}
      aria-label="Checklist"
      title={topBar ? 'Checklist' : 'Your main checklist'}
      aria-pressed={open}
      onClick={() => {
        if (appStore.openChecklist(phone) === 'loading') collab.setNotice('Your shared boards are still loading. Try again in a moment.');
      }}
    >
      <ClipboardCheckIcon />
      {!topBar && 'Checklist'}
    </button>
  );
}
