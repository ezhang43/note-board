import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { hasTicked } from '../model/checklist';
import { totalLabel } from '../model/estimate';
import { swatchFor } from '../model/theme';
import type { NoteCard, TodoCard } from '../model/types';
import { appStore, useAppState, useViewOnly } from '../store/appStore';
import { focusCard, useFocusCard } from '../store/focusCard';
import { useEscapeLayer } from './escapeLayer';
import { EstimateTotal } from './Estimate';
import { GrowTextarea } from './GrowTextarea';
import { CloseIcon } from './icons';
import { BoardReadOnly, boxProps } from './textBox';
import { useCoverBoard } from './textField';
import { NoteLinks, openLinkOnCtrlClick } from './TextLinks';
import { TodoBody, TodoTitle } from './TodoList';
import { usePhone } from './usePhone';

/** Counts non-empty words in plain note text for the quiet focus footer. */
function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Centered Focus Reader / Editor Modal (Wave 1, 3-state density: Collapsed <-> On Canvas <-> Focus Modal).
 * Opens over a soft dimmed backdrop for any Note or Checklist card without moving any blocks on the canvas.
 * Edits write directly through the store (live, saved, undoable). Escape, Close, or clicking the backdrop returns.
 */
export function CardFocusModal() {
  const cardId = useFocusCard();
  if (!cardId) return null;
  return <OpenFocusModal key={cardId} cardId={cardId} />;
}

function OpenFocusModal({ cardId }: { cardId: string }) {
  const card = useAppState((s) => s.board.cards[cardId]);
  const openBoard = useAppState((s) => s.boards.open);
  const previewing = useAppState((s) => s.ui.preview !== null);
  const readOnly = useViewOnly() || previewing;
  const theme = useAppState((s) => s.view.theme);
  const phone = usePhone();
  const [openedBoard] = useState(openBoard);
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const backdropPress = useRef(false);

  const valid = Boolean(card && (card.kind === 'note' || card.kind === 'todo') && openBoard === openedBoard);
  useEffect(() => {
    if (!valid) focusCard.close();
  }, [valid]);

  useCoverBoard(backdrop);
  useEscapeLayer(valid, () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('.item-note-wrap')) {
      const row = active.closest('[data-item-id]');
      row?.querySelector<HTMLTextAreaElement>('.item-text > textarea')?.focus();
      return true;
    }
    focusCard.close();
    return true;
  });

  // Put focus inside the modal on open (in the Note textarea on desktop when editable; on phones, focus the dialog
  // so opening a note to read doesn't immediately pop up the on-screen keyboard).
  useEffect(() => {
    if (!valid) return;
    if (card?.kind === 'note' && !readOnly && !phone && noteInput.current) {
      const el = noteInput.current;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    } else {
      dialog.current?.focus({ preventScroll: true });
    }
  }, [valid]);

  if (!valid || !card || (card.kind !== 'note' && card.kind !== 'todo')) return null;

  const tint = card.titleColor ? swatchFor(card.titleColor, theme) : null;
  const style = (
    tint
      ? {
          '--tint': tint.bg,
          '--tint-edge': tint.edge,
          '--tint-text': tint.text,
        }
      : undefined
  ) as CSSProperties | undefined;

  const dialogLabel = card.kind === 'todo' ? `Focus checklist: ${card.title || 'Untitled'}` : 'Focus note';
  const words = card.kind === 'note' ? wordCount(card.text) : 0;

  return (
    <div
      ref={backdrop}
      className="focus-backdrop"
      onPointerDown={(e) => {
        backdropPress.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropPress.current && e.target === e.currentTarget) focusCard.close();
        backdropPress.current = false;
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={dialogLabel}
        tabIndex={-1}
        className={`focus-modal${tint ? ' tinted' : ''}`}
        style={style}
      >
        <BoardReadOnly value={readOnly}>
          <div className="focus-modal-head">
            <div className="focus-modal-title">
              {card.kind === 'todo' ? (
                <>
                  <TodoTitle card={card as TodoCard} />
                  <EstimateTotal label={totalLabel((card as TodoCard).items)} quiet />
                </>
              ) : (
                <span className="focus-modal-kind">Note</span>
              )}
            </div>
            <button type="button" className="icon-button focus-modal-close" aria-label="Close focus mode" title="Close (Esc)" onClick={focusCard.close}>
              <CloseIcon />
            </button>
          </div>

          <div className="focus-modal-body">
            {card.kind === 'note' ? (
              <FocusNoteBody card={card as NoteCard} inputRef={noteInput} />
            ) : (
              <div className="focus-modal-todo" data-card-id={card.id}>
                <TodoBody card={card as TodoCard} />
                {!readOnly && hasTicked((card as TodoCard).items) && (
                  <div className="list-foot" data-todo-of={card.id}>
                    <button
                      type="button"
                      className="list-clean-up ci ci-broom"
                      title="Move this list's ticked items into the Completed panel, under today's date"
                      onClick={() => appStore.cleanUpList(card.id)}
                    >
                      Clean up
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="focus-modal-foot">
            <span>
              {card.kind === 'note' ? `${words} ${words === 1 ? 'word' : 'words'} · ` : ''}
              {readOnly ? 'View only' : 'Saved automatically'}
            </span>
            <span>Esc to close</span>
          </div>
        </BoardReadOnly>
      </div>
    </div>
  );
}

function FocusNoteBody({ card, inputRef }: { card: NoteCard; inputRef: React.RefObject<HTMLTextAreaElement | null> }) {
  return (
    <>
      <GrowTextarea
        ref={inputRef}
        className="note-text focus-note-text"
        aria-label="Note text"
        {...boxProps({ cardId: card.id }, card.style)}
        find={`focus-note:${card.id}`}
        placeholder="Write something…"
        value={card.text}
        onChange={(text) => appStore.setNoteText(card.id, text)}
        onClick={openLinkOnCtrlClick}
      />
      <NoteLinks text={card.text} />
    </>
  );
}
