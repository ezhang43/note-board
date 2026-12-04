import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { TIDY_CHANGED, TIDY_KEY_CHANGED, checkTidyInput, tidyNote } from '../model/aiTidy';
import { ai, askClaude } from '../store/ai';
import { appStore, useAppState } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon } from './icons';
import { useCoverBoard } from './textField';
import { isPhone } from './usePhone';

// "Tidy with AI" dialog (owner decision H1, job 377): sends only the note's text to Anthropic with the
// person's own key, shows Before ("Now") and After ("Tidied") side by side (stacked on a phone), and
// applies the tidied text as one undoable change only when the person presses Keep.

type Phase =
  | { kind: 'loading' }
  | { kind: 'ready'; tidied: string }
  | { kind: 'empty'; message: string }
  | { kind: 'already-tidy'; message: string }
  | { kind: 'error'; message: string };

export function AiTidyDialog() {
  const target = useAppState((s) => s.ui.tidyNote);
  return target ? (
    <Dialog key={`${target.boardId}:${target.cardId}`} boardId={target.boardId} cardId={target.cardId} />
  ) : null;
}

function Dialog({ boardId, cardId }: { boardId: string; cardId: string }) {
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [opener] = useState(() => document.activeElement);
  const [fromMenu] = useState(() => ({
    phone: opener instanceof Element && opener.closest('.phone-sheet') !== null,
    toolbarMore: opener instanceof Element && opener.closest('.toolbar-more') !== null,
  }));
  useCoverBoard(backdrop);

  // If the Tidy button is gone on close (for example opened from a closed ⋯ menu or the key was forgotten),
  // return focus safely: on a phone go back to ⋯ More (never the textarea, which pops up the keyboard);
  // from a folded desktop ⋯ menu go back to ⋯; otherwise focus the note's text box or a card-header button (never a hidden resize grip).
  useEffect(() => {
    const el = backdrop.current;
    return () => {
      if (!el || el.isConnected) return;
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) return;
      if (fromMenu.phone || isPhone()) {
        document.querySelector<HTMLElement>('.phone-bar button[aria-label="More"]')?.focus({ preventScroll: true });
        return;
      }
      if (fromMenu.toolbarMore) {
        document.querySelector<HTMLElement>('header.toolbar button[aria-label="More"]')?.focus({ preventScroll: true });
        return;
      }
      const card = document.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(cardId)}"]`);
      (card?.querySelector<HTMLElement>('.note-text textarea') ?? card?.querySelector<HTMLElement>('.card-header > .icon-button'))?.focus({ preventScroll: true });
    };
  }, [cardId, opener, fromMenu]);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  const close = appStore.closeTidyNote;
  const openBoard = useAppState((s) => s.boards.open);
  const previewing = useAppState((s) => s.ui.preview !== null);
  const uid = useSyncExternalStore(collab.subscribe, () => collab.me()?.uid ?? null);
  const initialUid = useRef(uid);

  // Close (and abort any in-flight request) if the person signs out, switches account, switches board, or previews an old version.
  useEffect(() => {
    if (openBoard !== boardId || previewing || uid !== initialUid.current) close();
  }, [openBoard, boardId, previewing, uid, close]);

  useEscapeLayer(
    true,
    (e) => {
      if (e.isComposing) return false;
      close();
      return true;
    },
    'modal',
  );

  // Snapshot the note's text when the dialog opens so Keep can verify it did not change meanwhile.
  const [original] = useState<string | null>(() => {
    const card = appStore.getState().board.cards[cardId];
    return card?.kind === 'note' ? card.text : null;
  });

  const [phase, setPhase] = useState<Phase>(() => {
    if (original === null) return { kind: 'error', message: TIDY_CHANGED };
    const check = checkTidyInput(original);
    if (!check.ok) {
      return check.reason === 'empty'
        ? { kind: 'empty', message: check.message }
        : { kind: 'error', message: check.message };
    }
    return { kind: 'loading' };
  });

  useEffect(() => {
    if (original === null) return;
    if (!checkTidyInput(original).ok) return;

    const ctrl = new AbortController();
    const personUid = initialUid.current;
    // Watch for any key replacement or forget inside ai.ts (never reading the key here): catches same-suffix and short keys too.
    const off = ai.watchKey(personUid, () => {
      setPhase((p) => (p.kind === 'loading' ? { kind: 'error', message: TIDY_KEY_CHANGED } : p));
      ctrl.abort();
    });

    // Start on the next tick so React's development double-mount neither sends twice nor counts two uses.
    const timer = setTimeout(() => {
      void tidyNote({ ask: askClaude, uid: personUid, text: original, signal: ctrl.signal }).then((outcome) => {
        if (ctrl.signal.aborted) return;
        if (outcome.kind === 'cancelled') return;
        if (outcome.kind === 'ready') setPhase({ kind: 'ready', tidied: outcome.text });
        else if (outcome.kind === 'already-tidy') setPhase({ kind: 'already-tidy', message: outcome.message });
        else if (outcome.kind === 'empty') setPhase({ kind: 'empty', message: outcome.message });
        else setPhase({ kind: 'error', message: outcome.message });
      });
    }, 0);

    return () => {
      clearTimeout(timer);
      off();
      ctrl.abort();
    };
  }, [original]);

  const keep = () => {
    if (phase.kind !== 'ready' || original === null) return;
    const res = appStore.applyTidiedNote(boardId, cardId, original, phase.tidied);
    if (res === 'changed') setPhase({ kind: 'error', message: TIDY_CHANGED });
  };

  return (
    <div
      ref={backdrop}
      className="shortcuts-backdrop ai-tidy-backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <section
        ref={panel}
        className={`shortcuts-panel ai-tidy${phase.kind === 'ready' ? ' ai-tidy-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Tidy with AI"
        tabIndex={-1}
      >
        <header className="shortcuts-header">
          <h2>Tidy with AI</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close"
            title="Close (Escape)"
            onClick={close}
          >
            <CloseIcon />
          </button>
        </header>

        {phase.kind === 'loading' && (
          <>
            <p className="ai-tidy-status" role="status">
              Tidying…
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-cancel" onClick={close}>
                Cancel
              </button>
            </div>
          </>
        )}

        {phase.kind === 'ready' && (
          <>
            <div className="ai-tidy-compare">
              <div className="ai-tidy-pane">
                <h3 id="ai-tidy-now-label">Now</h3>
                <div className="ai-tidy-text" role="region" aria-labelledby="ai-tidy-now-label" tabIndex={0}>
                  {original}
                </div>
              </div>
              <div className="ai-tidy-pane">
                <h3 id="ai-tidy-after-label">Tidied</h3>
                <div className="ai-tidy-text" role="region" aria-labelledby="ai-tidy-after-label" tabIndex={0}>
                  {phase.tidied}
                </div>
              </div>
            </div>
            <div className="confirm-actions">
              <button type="button" className="confirm-cancel" onClick={close}>
                Cancel
              </button>
              <button type="button" className="confirm-send" onClick={keep}>
                Keep
              </button>
            </div>
          </>
        )}

        {(phase.kind === 'empty' || phase.kind === 'already-tidy') && (
          <>
            <p className="ai-tidy-status" role="status">
              {phase.message}
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-cancel" onClick={close}>
                Close
              </button>
            </div>
          </>
        )}

        {phase.kind === 'error' && (
          <>
            <p className="ai-tidy-status ai-bad" role="alert">
              {phase.message}
            </p>
            <div className="confirm-actions">
              <button type="button" className="confirm-cancel" onClick={close}>
                Close
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
