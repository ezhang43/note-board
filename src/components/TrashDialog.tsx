import { useEffect, useRef } from 'react';
import { shownName } from '../model/board';
import { activeTrash, formatTrashDates } from '../model/trash';
import { appStore, useAppState } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { ask } from './ConfirmDialog';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon } from './icons';
import { useCoverBoard } from './textField';

/**
 * Trash (job 376, owner decisions 2026-12-04): opened by the Trash row in the Boards menu. Deleted
 * boards, newest first, each with Restore and Delete now. A dialog over the board (a bottom sheet
 * on a phone), like "Start a board"; Escape, ×, or a press outside closes it.
 */
export function TrashDialog({ onClose }: { onClose: () => void }) {
  const backdrop = useRef<HTMLDivElement>(null);
  useCoverBoard(backdrop);
  const trash = useAppState((s) => s.boards.trash);
  // Re-read when the boards change too (a board still live elsewhere in a share isn't listed).
  useAppState((s) => s.boards.others);
  const entries = activeTrash(trash, Date.now(), appStore.workspace().boards);
  /** Focus on the first board's Restore, else (Trash empty) on ×. */
  const focusFirst = () => {
    const panel = backdrop.current;
    (panel?.querySelector<HTMLElement>('.trash-restore') ?? panel?.querySelector<HTMLElement>('.shortcuts-header .icon-button'))?.focus({ preventScroll: true });
  };
  /** After a board leaves the list (once it is drawn without it). */
  const refocus = () => requestAnimationFrame(focusFirst);
  useEffect(focusFirst, []);
  useEscapeLayer(
    true,
    () => {
      onClose();
      return true;
    },
    'modal',
  );
  const restore = (id: string) => {
    if (appStore.restoreTrashedBoard(id) === 'loading') return collab.setNotice('Your shared boards are still loading. Try again in a moment.');
    refocus();
  };
  const deleteNow = async (id: string, name: string) => {
    const yes = await ask({ title: `Delete “${name}” for good?`, body: 'This can’t be undone.', action: 'Delete', cancel: 'Cancel', danger: true });
    if (!yes) return;
    appStore.deleteTrashedBoard(id);
    refocus();
  };
  return (
    <div className="shortcuts-backdrop templates-backdrop" ref={backdrop} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="shortcuts-panel templates-panel trash-panel" role="dialog" aria-modal="true" aria-label="Trash">
        <header className="shortcuts-header">
          <h2>Trash</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Escape)" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <p className="shortcuts-hint">Deleted boards wait here for 30 days, then go for good.</p>
        {entries.length ? (
          <ul className="trash-list">
            {entries.map(({ id, entry }) => {
              const name = shownName(entry.board.name);
              return (
                <li key={id} className="trash-row">
                  <div className="trash-text">
                    <span className="trash-name">{name}</span>
                    <span className="trash-dates">{formatTrashDates(entry.deletedAt)}</span>
                  </div>
                  <button type="button" className="tb-button trash-restore" onClick={() => restore(id)}>
                    Restore
                  </button>
                  <button type="button" className="tb-button trash-delete" onClick={() => void deleteNow(id, name)}>
                    Delete now
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="trash-empty">Nothing in Trash.</p>
        )}
      </section>
    </div>
  );
}
