import { useEffect, useRef } from 'react';
import { archivedBoards, insideArchived } from '../model/archive';
import { shownName } from '../model/board';
import { appStore, useAppState } from '../store/appStore';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon } from './icons';
import { useCoverBoard } from './textField';

/**
 * Archived boards (owner request, 2027-01-02): opened by the Archived row in the Boards menu. Newest
 * first, each with Open (it stays archived) and Bring back. A dialog over the board (a bottom sheet on
 * a phone), in the Trash dialog's look; Escape, ×, or a press outside closes it.
 */
export function ArchivedDialog({ onClose }: { onClose: () => void }) {
  const backdrop = useRef<HTMLDivElement>(null);
  useCoverBoard(backdrop);
  useAppState((s) => s.boards); // drawn again when any board changes
  const ws = appStore.workspace();
  const rows = archivedBoards(ws);
  /** Focus on the first board's Open, else (none left) on ×. */
  const focusFirst = () => {
    const panel = backdrop.current;
    (panel?.querySelector<HTMLElement>('.trash-row button') ?? panel?.querySelector<HTMLElement>('.shortcuts-header .icon-button'))?.focus({ preventScroll: true });
  };
  useEffect(focusFirst, []);
  useEscapeLayer(
    true,
    () => {
      onClose();
      return true;
    },
    'modal',
  );
  const bringBack = (id: string) => {
    appStore.bringBackBoard(id);
    requestAnimationFrame(focusFirst); // once the list is drawn without it
  };
  const open = (id: string) => {
    onClose();
    appStore.openBoard(id);
  };
  const facts = (id: string) => {
    const cards = Object.values(ws.boards[id].cards).filter((c) => c.kind !== 'completed').length; // as on its board card
    const inside = insideArchived(ws, id).length;
    return `${cards} card${cards === 1 ? '' : 's'}${inside ? ` · ${inside} board${inside === 1 ? '' : 's'} inside` : ''}`;
  };
  return (
    <div className="shortcuts-backdrop templates-backdrop" ref={backdrop} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="shortcuts-panel templates-panel trash-panel" role="dialog" aria-modal="true" aria-label="Archived boards">
        <header className="shortcuts-header">
          <h2>Archived boards</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Escape)" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <p className="shortcuts-hint">Finished boards stay here, out of the Boards menu, until you bring them back.</p>
        {rows.length ? (
          <ul className="trash-list">
            {rows.map((id) => {
              const name = shownName(ws.boards[id].name);
              return (
                <li key={id} className="trash-row">
                  <div className="trash-text">
                    <span className="trash-name">{name}</span>
                    <span className="trash-dates">{facts(id)}</span>
                  </div>
                  <button type="button" className="tb-button" aria-label={`Open ${name}`} onClick={() => open(id)}>
                    Open
                  </button>
                  <button type="button" className="tb-button" aria-label={`Bring back ${name}`} onClick={() => bringBack(id)}>
                    Bring back
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="trash-empty">No archived boards.</p>
        )}
      </section>
    </div>
  );
}
